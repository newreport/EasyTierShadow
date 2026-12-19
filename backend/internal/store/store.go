// Package store SQLite 存储：节点元数据、时序采样、事件、设置、账号与会话。
//
// 用纯 Go 的 modernc.org/sqlite（不依赖 cgo），保证 mygo 全平台打包一致。
package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"easytier-shadow/internal/model"
	"easytier-shadow/internal/topo"
)

// Store 数据库句柄。
type Store struct {
	db *sql.DB
	mu sync.Mutex
}

const schema = `
-- 必须在建表之前设置：只有新库（或之后 VACUUM 过一次）才会真正启用增量回收。
-- 不开的话删除数据后文件不会变小，容量上限会把采样误删光（见 Prune）。
PRAGMA auto_vacuum=INCREMENTAL;
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS nodes (
  network       TEXT NOT NULL,
  node_key      TEXT NOT NULL,
  hostname      TEXT NOT NULL,
  virtual_ip    TEXT,
  version       TEXT,
  inst_id       TEXT,
  nat_udp       TEXT,
  nat_tcp       TEXT,
  public_ips    TEXT,
  port_min      INTEGER,
  port_max      INTEGER,
  listeners     TEXT,
  first_seen    INTEGER NOT NULL,
  last_seen     INTEGER NOT NULL,
  online        INTEGER NOT NULL DEFAULT 1,
  geo_source    TEXT NOT NULL DEFAULT 'unknown',
  lat           REAL,
  lon           REAL,
  city          TEXT,
  country       TEXT,
  alias         TEXT NOT NULL DEFAULT '',
  hidden        INTEGER NOT NULL DEFAULT 0,
  excluded      INTEGER NOT NULL DEFAULT 0,
  custom_lat    REAL,
  custom_lon    REAL,
  custom_city   TEXT,
  PRIMARY KEY (network, node_key)
);

CREATE TABLE IF NOT EXISTS node_peer_history (
  network    TEXT NOT NULL,
  node_key   TEXT NOT NULL,
  peer_id    INTEGER NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  PRIMARY KEY (network, node_key, peer_id)
);

CREATE TABLE IF NOT EXISTS edges (
  network    TEXT NOT NULL,
  edge_key   TEXT NOT NULL,
  a_key      TEXT NOT NULL,
  b_key      TEXT NOT NULL,
  link_type  TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  PRIMARY KEY (network, edge_key)
);

CREATE TABLE IF NOT EXISTS edge_samples (
  ts           INTEGER NOT NULL,
  network      TEXT NOT NULL,
  edge_key     TEXT NOT NULL,
  flow_dir     INTEGER NOT NULL,
  rate_bps     REAL,
  pkts_ps      REAL,
  block_bytes  REAL,
  bytes_total  INTEGER,
  latency_ms   REAL,
  loss_rate    REAL,
  tunnel_proto TEXT,
  source_node  TEXT,
  mismatch     INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_edge_samples_ts ON edge_samples(network, ts);
CREATE INDEX IF NOT EXISTS idx_edge_samples_edge ON edge_samples(network, edge_key, ts);

CREATE TABLE IF NOT EXISTS node_samples (
  ts           INTEGER NOT NULL,
  network      TEXT NOT NULL,
  node_key     TEXT NOT NULL,
  online       INTEGER NOT NULL,
  path_latency REAL,
  cost         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_node_samples_ts ON node_samples(network, ts);

CREATE TABLE IF NOT EXISTS events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       INTEGER NOT NULL,
  network  TEXT NOT NULL,
  type     TEXT NOT NULL,
  node_key TEXT,
  edge_key TEXT,
  message  TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(network, ts);

CREATE TABLE IF NOT EXISTS users (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  must_change   INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(username);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`

// Open 打开（必要时创建）数据库。
func Open(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite 写串行，避免锁冲突
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	// 老库（auto_vacuum=none）需要 VACUUM 一次才会应用上面的 INCREMENTAL 设置，
	// 否则 Prune 删完数据文件不变小，容量上限会失效。只会触发一次。
	var av int
	if err := db.QueryRow(`PRAGMA auto_vacuum`).Scan(&av); err == nil && av == 0 {
		if _, err := db.Exec(`VACUUM`); err == nil {
			log.Printf("[store] 已对 %s 执行一次性 VACUUM，启用增量回收", path)
		}
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) DB() *sql.DB { return s.db }

/* ================================================================
 * 节点元数据（实现 topo.MetaStore）
 * ================================================================ */

// NodeMeta 读取用户设置（别名 / 显隐 / 手工位置）。
func (s *Store) NodeMeta(network, key string) (topo.Meta, bool) {
	var m topo.Meta
	var lat, lon sql.NullFloat64
	var city sql.NullString
	err := s.db.QueryRow(
		`SELECT alias, hidden, excluded, custom_lat, custom_lon, custom_city
		   FROM nodes WHERE network=? AND node_key=?`, network, key,
	).Scan(&m.Alias, &m.Hidden, &m.Excluded, &lat, &lon, &city)
	if err != nil {
		return m, false
	}
	if lat.Valid && lon.Valid {
		la, lo := lat.Float64, lon.Float64
		m.CustomLat, m.CustomLon = &la, &lo
	}
	if city.Valid {
		m.CustomCity = city.String
	}
	return m, true
}

// UpsertNodes 把一轮快照里的节点写回节点表（保留用户设置的字段）。
func (s *Store) UpsertNodes(network string, nodes []model.Node) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	stmt, err := tx.Prepare(`
INSERT INTO nodes (network,node_key,hostname,virtual_ip,version,inst_id,nat_udp,nat_tcp,
                   public_ips,port_min,port_max,listeners,first_seen,last_seen,online,
                   geo_source,lat,lon,city,country)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(network,node_key) DO UPDATE SET
  hostname=excluded.hostname, virtual_ip=excluded.virtual_ip, version=excluded.version,
  inst_id=excluded.inst_id, nat_udp=excluded.nat_udp, nat_tcp=excluded.nat_tcp,
  public_ips=excluded.public_ips, port_min=excluded.port_min, port_max=excluded.port_max,
  listeners=excluded.listeners, last_seen=excluded.last_seen, online=excluded.online,
  geo_source=excluded.geo_source, lat=excluded.lat, lon=excluded.lon, city=excluded.city,
  country=excluded.country`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	hist, err := tx.Prepare(`
INSERT INTO node_peer_history (network,node_key,peer_id,first_seen,last_seen)
VALUES (?,?,?,?,?)
ON CONFLICT(network,node_key,peer_id) DO UPDATE SET last_seen=excluded.last_seen`)
	if err != nil {
		return err
	}
	defer hist.Close()

	for _, n := range nodes {
		pubs, _ := json.Marshal(n.PublicIPs)
		lis, _ := json.Marshal(n.Listeners)
		var pmin, pmax int
		if len(n.Ports) > 0 {
			pmin = n.Ports[0]
			pmax = n.Ports[len(n.Ports)-1]
		}
		online := 0
		if n.Online {
			online = 1
		}
		if _, err := stmt.Exec(network, n.Key, n.Hostname, n.IPv4, n.Version, n.InstID,
			n.NAT, n.NATTCP, string(pubs), pmin, pmax, string(lis),
			n.FirstSeen, n.LastSeen, online,
			n.Geo.Source, n.Geo.Lat, n.Geo.Lon, n.Geo.City, n.Geo.Country); err != nil {
			return err
		}
		if n.PeerID != 0 {
			if _, err := hist.Exec(network, n.Key, int64(n.PeerID), n.FirstSeen, n.LastSeen); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// SetNodeLocation 手工设置位置。
//
// 用 UPSERT 而不是 UPDATE：节点可能还没被 UpsertNodes 落库（历史写入是 10s 一次），
// 这时纯 UPDATE 会影响 0 行、接口却返回成功，用户会以为设置生效了。
func (s *Store) SetNodeLocation(network, key string, lat, lon float64, city string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	_, err := s.db.Exec(
		`INSERT INTO nodes (network,node_key,hostname,first_seen,last_seen,online,
		                    custom_lat,custom_lon,custom_city)
		 VALUES (?,?,?,?,?,1,?,?,?)
		 ON CONFLICT(network,node_key) DO UPDATE SET
		   custom_lat=excluded.custom_lat, custom_lon=excluded.custom_lon,
		   custom_city=excluded.custom_city`,
		network, key, key, now, now, lat, lon, city)
	return err
}

// ClearNodeLocation 清除手工位置，恢复自动定位。返回命中的行数，
// 0 表示该网络下没有这个节点（调用方应回 404，而不是假装成功）。
func (s *Store) ClearNodeLocation(network, key string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`UPDATE nodes SET custom_lat=NULL, custom_lon=NULL, custom_city=NULL WHERE network=? AND node_key=?`,
		network, key)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// SetNodeFlags 更新别名 / 隐藏 / 剔除。同样用 UPSERT，避免节点尚未落库时静默失效。
func (s *Store) SetNodeFlags(network, key, alias string, hidden, excluded bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	_, err := s.db.Exec(
		`INSERT INTO nodes (network,node_key,hostname,first_seen,last_seen,online,
		                    alias,hidden,excluded)
		 VALUES (?,?,?,?,?,1,?,?,?)
		 ON CONFLICT(network,node_key) DO UPDATE SET
		   alias=excluded.alias, hidden=excluded.hidden, excluded=excluded.excluded`,
		network, key, key, now, now, alias, boolInt(hidden), boolInt(excluded))
	return err
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

/* ================================================================
 * 采样写入
 * ================================================================ */

// UpsertEdges 维护边表（连接类型分布与「边存在过」的历史都靠它）。
func (s *Store) UpsertEdges(network string, edges []model.Edge, ts int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	st, err := tx.Prepare(`
INSERT INTO edges (network,edge_key,a_key,b_key,link_type,first_seen,last_seen)
VALUES (?,?,?,?,?,?,?)
ON CONFLICT(network,edge_key) DO UPDATE SET
  link_type=excluded.link_type, last_seen=excluded.last_seen`)
	if err != nil {
		return err
	}
	defer st.Close()
	for _, e := range edges {
		if _, err := st.Exec(network, e.Key, e.A, e.B, e.Type, ts, ts); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// WriteSamples 写入一轮采样（边两个方向 + 节点在线状态）。
func (s *Store) WriteSamples(snap *model.Snapshot) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	es, err := tx.Prepare(`INSERT INTO edge_samples
(ts,network,edge_key,flow_dir,rate_bps,pkts_ps,block_bytes,bytes_total,latency_ms,loss_rate,tunnel_proto,source_node,mismatch)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer es.Close()

	ns, err := tx.Prepare(`INSERT INTO node_samples (ts,network,node_key,online,path_latency,cost)
VALUES (?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer ns.Close()

	for _, e := range snap.Edges {
		src := ""
		if len(e.Srcs) > 0 {
			src = e.Srcs[0]
		}
		mm := boolInt(e.Mismatch)
		if _, err := es.Exec(snap.Ts, snap.Network, e.Key, 0, e.RateAB, e.PktsAB, e.BlockAB, nil,
			e.Latency, e.Loss, e.Proto, src, mm); err != nil {
			return err
		}
		if _, err := es.Exec(snap.Ts, snap.Network, e.Key, 1, e.RateBA, e.PktsBA, e.BlockBA, nil,
			e.Latency, e.Loss, e.Proto, src, mm); err != nil {
			return err
		}
	}
	for _, n := range snap.Nodes {
		if _, err := ns.Exec(snap.Ts, snap.Network, n.Key, boolInt(n.Online), n.PathLatency, n.Cost); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// WriteEvents 写入事件。
func (s *Store) WriteEvents(network string, events []model.Event) error {
	if len(events) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	st, err := tx.Prepare(`INSERT INTO events (ts,network,type,node_key,edge_key,message) VALUES (?,?,?,?,?,?)`)
	if err != nil {
		return err
	}
	defer st.Close()
	for _, e := range events {
		if _, err := st.Exec(e.Ts, network, e.Type, e.NodeKey, e.EdgeKey, e.Message); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/* ================================================================
 * 历史查询
 * ================================================================ */

// TrafficPoint 流量趋势的一个点。
type TrafficPoint struct {
	Ts   int64   `json:"ts"`
	Rate float64 `json:"rate"`
}

// LatencyPoint 延迟趋势的一个点。
type LatencyPoint struct {
	Ts      int64   `json:"ts"`
	Latency float64 `json:"latency"`
	Loss    float64 `json:"loss"`
}

// UptimeRow 节点在线时长。
type UptimeRow struct {
	NodeKey  string  `json:"nodeKey"`
	Hostname string  `json:"hostname"`
	Online   int     `json:"online"`
	Total    int     `json:"total"`
	Uptime   float64 `json:"uptime"`
}

// LinkTypeRow 连接类型分布。
type LinkTypeRow struct {
	Type  string `json:"type"`
	Count int    `json:"count"`
}

// Traffic 按时间桶聚合全网（或某节点相关边）的总速率。
func (s *Store) Traffic(network string, from, to int64, nodeKey string, bucketSec int) ([]TrafficPoint, error) {
	if bucketSec <= 0 {
		bucketSec = 60
	}
	q := `SELECT (ts/?)*? AS b, SUM(COALESCE(rate_bps,0))
	        FROM edge_samples WHERE network=? AND ts>=? AND ts<=?`
	args := []any{bucketSec, bucketSec, network, from, to}
	if nodeKey != "" {
		q += ` AND (edge_key LIKE ? OR edge_key LIKE ?)`
		args = append(args, nodeKey+"~%", "%~"+nodeKey)
	}
	q += ` GROUP BY b ORDER BY b`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []TrafficPoint
	for rows.Next() {
		var p TrafficPoint
		if err := rows.Scan(&p.Ts, &p.Rate); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Latency 按时间桶聚合平均延迟与丢包。
func (s *Store) Latency(network string, from, to int64, nodeKey string, bucketSec int) ([]LatencyPoint, error) {
	if bucketSec <= 0 {
		bucketSec = 60
	}
	q := `SELECT (ts/?)*? AS b, AVG(latency_ms), AVG(loss_rate)
	        FROM edge_samples WHERE network=? AND ts>=? AND ts<=? AND flow_dir=0`
	args := []any{bucketSec, bucketSec, network, from, to}
	if nodeKey != "" {
		q += ` AND (edge_key LIKE ? OR edge_key LIKE ?)`
		args = append(args, nodeKey+"~%", "%~"+nodeKey)
	}
	q += ` GROUP BY b ORDER BY b`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LatencyPoint
	for rows.Next() {
		var p LatencyPoint
		var lat, loss sql.NullFloat64
		if err := rows.Scan(&p.Ts, &lat, &loss); err != nil {
			return nil, err
		}
		p.Latency, p.Loss = lat.Float64, loss.Float64
		out = append(out, p)
	}
	return out, rows.Err()
}

// Uptime 节点在线时长占比。
func (s *Store) Uptime(network string, from, to int64) ([]UptimeRow, error) {
	rows, err := s.db.Query(`
SELECT s.node_key, COALESCE(n.hostname, s.node_key), SUM(s.online), COUNT(*)
  FROM node_samples s LEFT JOIN nodes n
    ON n.network=s.network AND n.node_key=s.node_key
 WHERE s.network=? AND s.ts>=? AND s.ts<=?
 GROUP BY s.node_key ORDER BY 4 DESC`, network, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UptimeRow
	for rows.Next() {
		var r UptimeRow
		if err := rows.Scan(&r.NodeKey, &r.Hostname, &r.Online, &r.Total); err != nil {
			return nil, err
		}
		if r.Total > 0 {
			r.Uptime = float64(r.Online) / float64(r.Total)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// LinkTypes 连接类型分布（按边去重，取每个边最近一次类型）。
func (s *Store) LinkTypes(network string, from, to int64) ([]LinkTypeRow, error) {
	rows, err := s.db.Query(`
SELECT e.link_type, COUNT(*) FROM edges e
 WHERE e.network=? AND e.last_seen>=? AND e.last_seen<=?
 GROUP BY e.link_type`, network, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LinkTypeRow
	for rows.Next() {
		var r LinkTypeRow
		if err := rows.Scan(&r.Type, &r.Count); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Events 查询事件。
func (s *Store) Events(network string, from, to int64, limit int) ([]model.Event, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := s.db.Query(
		`SELECT ts,type,COALESCE(node_key,''),COALESCE(edge_key,''),COALESCE(message,'')
		   FROM events WHERE network=? AND ts>=? AND ts<=? ORDER BY ts DESC LIMIT ?`,
		network, from, to, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.Event
	for rows.Next() {
		var e model.Event
		if err := rows.Scan(&e.Ts, &e.Type, &e.NodeKey, &e.EdgeKey, &e.Message); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

/* ================================================================
 * 设置与元信息
 * ================================================================ */

func (s *Store) GetSetting(key, def string) string {
	var v string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&v); err != nil {
		return def
	}
	return v
}

func (s *Store) SetSetting(key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
	  ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

// DeleteSetting 删除一个设置项（回到「从未设置过」的状态）。
func (s *Store) DeleteSetting(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM settings WHERE key=?`, key)
	return err
}

func (s *Store) AllSettings() (map[string]string, error) {
	rows, err := s.db.Query(`SELECT key, value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

func (s *Store) GetMeta(key, def string) string {
	var v string
	if err := s.db.QueryRow(`SELECT value FROM meta WHERE key=?`, key).Scan(&v); err != nil {
		return def
	}
	return v
}

func (s *Store) SetMeta(key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO meta(key,value) VALUES(?,?)
	  ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

/* ================================================================
 * 数据保留
 * ================================================================ */

// Prune 按「保存天数 + 数据容量」两个上限清理，两者同时生效取最小者。
// 返回删除的行数。
func (s *Store) Prune(dbPath string, retainDays, retainSizeMB int) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var deleted int64
	if retainDays > 0 {
		cutoff := time.Now().Add(-time.Duration(retainDays) * 24 * time.Hour).Unix()
		for _, tbl := range []string{"edge_samples", "node_samples", "events"} {
			res, err := s.db.Exec(`DELETE FROM `+tbl+` WHERE ts < ?`, cutoff)
			if err != nil {
				return deleted, err
			}
			n, _ := res.RowsAffected()
			deleted += n
		}
	}

	if retainSizeMB > 0 {
		limit := int64(retainSizeMB) * 1024 * 1024
		for {
			size, err := fileSize(dbPath)
			if err != nil || size <= limit {
				break
			}
			// 每次删最旧的一批，删到低于阈值为止
			res, err := s.db.Exec(`DELETE FROM edge_samples WHERE rowid IN
			  (SELECT rowid FROM edge_samples ORDER BY ts ASC LIMIT 20000)`)
			if err != nil {
				return deleted, err
			}
			n, _ := res.RowsAffected()
			deleted += n
			if n == 0 {
				break
			}
			// 必须立刻回收空间再量：只删不回收的话文件不会变小，
			// 循环会一路把采样删光（老库没开 auto_vacuum 时就是这样）。
			s.reclaim()
			if after, err := fileSize(dbPath); err == nil && after >= size {
				// 回收没生效（比如 WAL 被其他读事务占着），再删下去只是白删
				log.Printf("[store] 容量清理：删除 %d 行后占用未下降（%d → %d），本轮到此为止", n, size, after)
				break
			}
			// 兜底：单轮最多删 100 万行
			if deleted > 1_000_000 {
				break
			}
		}
	}

	if deleted > 0 {
		s.reclaim()
	}
	// 注意：这里已经持有写锁，不能再走 SetMeta（它会再拿一次锁）
	_, _ = s.db.Exec(`INSERT INTO meta(key,value) VALUES('last_prune',?)
	  ON CONFLICT(key) DO UPDATE SET value=excluded.value`, fmt.Sprint(time.Now().Unix()))
	return deleted, nil
}

// reclaim 把删掉的页还给文件系统：增量回收 + 截断 WAL。
// 调用方必须已持有写锁。
//
// 注意 incremental_vacuum 必须用 Query 把结果集读完才会真正回收：
// 用 Exec 只会走一步，实测 freelist 只减 1 页，文件几乎不变小。
func (s *Store) reclaim() {
	if rows, err := s.db.Query(`PRAGMA incremental_vacuum`); err == nil {
		for rows.Next() {
		}
		rows.Close()
	}
	// 回收后的页还在 WAL 里，checkpoint 截断后主库文件才会真的变小
	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
}

// Vacuum 全量回收空间（低峰期调用）。
func (s *Store) Vacuum() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`VACUUM`)
	return err
}

// fileSize 主库 + WAL 的总占用。
func fileSize(path string) (int64, error) {
	st, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	total := st.Size()
	if w, err := os.Stat(path + "-wal"); err == nil {
		total += w.Size()
	}
	return total, nil
}

// Stats 存储占用信息。
type Stats struct {
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	LastPrune int64  `json:"lastPrune"`
	EdgeRows  int64  `json:"edgeRows"`
	NodeRows  int64  `json:"nodeRows"`
	EventRows int64  `json:"eventRows"`
}

func (s *Store) Stats(dbPath string) Stats {
	var st Stats
	st.Path = dbPath
	st.SizeBytes, _ = fileSize(dbPath)
	st.LastPrune = parseInt64(s.GetMeta("last_prune", "0"))
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM edge_samples`).Scan(&st.EdgeRows)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM node_samples`).Scan(&st.NodeRows)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&st.EventRows)
	return st
}

func parseInt64(v string) int64 {
	var n int64
	fmt.Sscan(v, &n)
	return n
}
