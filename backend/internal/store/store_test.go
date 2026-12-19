package store

import (
	"path/filepath"
	"testing"
	"time"

	"easytier-shadow/internal/model"
	"easytier-shadow/internal/topo"
)

func open(t *testing.T) (*Store, string) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "t.db")
	s, err := Open(p)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, p
}

func TestNodeMetaRoundTrip(t *testing.T) {
	s, _ := open(t)
	now := time.Now().Unix()
	lat, lon := 31.23, 121.47
	err := s.UpsertNodes("net", []model.Node{{
		Key: "k1", Hostname: "h1", IPv4: "10.0.0.1", Online: true,
		FirstSeen: now, LastSeen: now,
		Geo: model.Geo{Source: "unknown"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := s.NodeMeta("net", "k1"); !ok {
		t.Fatal("应能读到节点元数据")
	}
	if err := s.SetNodeLocation("net", "k1", lat, lon, "上海"); err != nil {
		t.Fatal(err)
	}
	m, _ := s.NodeMeta("net", "k1")
	if m.CustomLat == nil || *m.CustomLat != lat || m.CustomCity != "上海" {
		t.Fatalf("手工位置没写进去：%+v", m)
	}
	if err := s.SetNodeFlags("net", "k1", "别名", true, false); err != nil {
		t.Fatal(err)
	}
	m, _ = s.NodeMeta("net", "k1")
	if m.Alias != "别名" || !m.Hidden || m.Excluded {
		t.Fatalf("别名 / 显隐没写进去：%+v", m)
	}
	if n, err := s.ClearNodeLocation("net", "k1"); err != nil || n != 1 {
		t.Fatalf("清除应命中 1 行：n=%d err=%v", n, err)
	}
	if m, _ := s.NodeMeta("net", "k1"); m.CustomLat != nil {
		t.Fatal("清除后不该还有手工位置")
	}
	// 网络 / 节点不存在时必须报 0 行，不能假装成功。
	if n, err := s.ClearNodeLocation("net", "nope"); err != nil || n != 0 {
		t.Fatalf("未知节点应命中 0 行：n=%d err=%v", n, err)
	}
	if n, err := s.ClearNodeLocation("", "k1"); err != nil || n != 0 {
		t.Fatalf("空网络应命中 0 行：n=%d err=%v", n, err)
	}
	var _ topo.Meta = m
}

func TestSamplesAndHistory(t *testing.T) {
	s, _ := open(t)
	base := time.Now().Add(-10 * time.Minute).Unix()
	rate := 1000.0
	blk := 1400.0
	for i := 0; i < 5; i++ {
		snap := &model.Snapshot{
			Ts:      base + int64(i*60),
			Network: "net",
			Nodes: []model.Node{{
				Key: "k1", Hostname: "h1", Online: true,
				FirstSeen: base, LastSeen: base,
				Geo: model.Geo{Source: "unknown"},
			}},
			Edges: []model.Edge{{
				Key: "k1~k2", A: "k1", B: "k2", Type: "direct", Proto: "udp",
				Latency: 10, Loss: 0, HasFlow: true,
				RateAB: &rate, BlockAB: &blk, Srcs: []string{"self"},
			}},
		}
		if err := s.UpsertNodes("net", snap.Nodes); err != nil {
			t.Fatal(err)
		}
		if err := s.UpsertEdges("net", snap.Edges, snap.Ts); err != nil {
			t.Fatal(err)
		}
		if err := s.WriteSamples(snap); err != nil {
			t.Fatal(err)
		}
	}

	from, to := base-60, base+600
	tp, err := s.Traffic("net", from, to, "", 60)
	if err != nil {
		t.Fatal(err)
	}
	if len(tp) != 5 {
		t.Fatalf("应有 5 个流量点：%d", len(tp))
	}
	lp, err := s.Latency("net", from, to, "", 60)
	if err != nil || len(lp) != 5 {
		t.Fatalf("延迟点不对：%d %v", len(lp), err)
	}
	up, err := s.Uptime("net", from, to)
	if err != nil || len(up) != 1 || up[0].Uptime != 1 {
		t.Fatalf("在线时长不对：%+v %v", up, err)
	}
	lt, err := s.LinkTypes("net", from, to)
	if err != nil || len(lt) != 1 || lt[0].Type != "direct" {
		t.Fatalf("连接类型分布不对：%+v %v", lt, err)
	}
	// 按节点过滤
	tp2, err := s.Traffic("net", from, to, "k1", 60)
	if err != nil || len(tp2) != 5 {
		t.Fatalf("按节点过滤不对：%d %v", len(tp2), err)
	}
}

func TestEventsAndPrune(t *testing.T) {
	s, path := open(t)
	now := time.Now().Unix()
	old := now - 40*24*3600

	if err := s.WriteEvents("net", []model.Event{
		{Ts: old, Type: "node_down", NodeKey: "k1", Message: "旧事件"},
		{Ts: now, Type: "node_up", NodeKey: "k1", Message: "新事件"},
	}); err != nil {
		t.Fatal(err)
	}
	ev, err := s.Events("net", 0, now+10, 100)
	if err != nil || len(ev) != 2 {
		t.Fatalf("事件查询不对：%d %v", len(ev), err)
	}
	if ev[0].Type != "node_up" {
		t.Fatalf("应按时间倒序：%+v", ev[0])
	}

	// 保留 7 天 → 旧事件被删
	n, err := s.Prune(path, 7, 0)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("应删掉 1 条旧事件，实际 %d", n)
	}
	ev, _ = s.Events("net", 0, now+10, 100)
	if len(ev) != 1 || ev[0].Type != "node_up" {
		t.Fatalf("清理后应只剩新事件：%+v", ev)
	}
}

func TestSettings(t *testing.T) {
	s, _ := open(t)
	if got := s.GetSetting("missing", "def"); got != "def" {
		t.Fatalf("缺省值不对：%s", got)
	}
	if err := s.SetSetting("k", "v1"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetSetting("k", "v2"); err != nil {
		t.Fatal(err)
	}
	if got := s.GetSetting("k", ""); got != "v2" {
		t.Fatalf("覆盖写不对：%s", got)
	}
	all, err := s.AllSettings()
	if err != nil || all["k"] != "v2" {
		t.Fatalf("全量读取不对：%+v %v", all, err)
	}
}

func countSamples(t *testing.T, s *Store) int {
	t.Helper()
	var n int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM edge_samples`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// TestPruneSizeGuard 容量上限触发时，删除必须伴随空间回收；
// 回收没生效时要停下来，而不是一路把采样删光。
func TestPruneSizeGuard(t *testing.T) {
	s, path := open(t)

	var av int
	if err := s.DB().QueryRow(`PRAGMA auto_vacuum`).Scan(&av); err != nil {
		t.Fatal(err)
	}
	if av != 2 {
		t.Fatalf("新库应启用增量回收（auto_vacuum=2），实际 %d", av)
	}

	// 塞 6 万行边采样，让库明显超过 3MB
	tx, err := s.DB().Begin()
	if err != nil {
		t.Fatal(err)
	}
	stmt, err := tx.Prepare(`INSERT INTO edge_samples
	  (ts,network,edge_key,flow_dir,rate_bps,pkts_ps,block_bytes,bytes_total,
	   latency_ms,loss_rate,tunnel_proto,source_node,mismatch)
	  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)`)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Now().Unix()
	const rows = 60000
	for i := 0; i < rows; i++ {
		if _, err := stmt.Exec(base-int64(i), "net", "e1", 0, 1234.5, 12.5, 1400.0,
			int64(i)*100, 12.3, 0.1, "udp", "b2"); err != nil {
			t.Fatal(err)
		}
	}
	stmt.Close()
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	before := countSamples(t, s)
	size0, _ := fileSize(path)
	if size0 < 3*1024*1024 {
		t.Skipf("样本库只有 %d 字节，撑不到容量阈值，跳过", size0)
	}

	n, err := s.Prune(path, 0, 3)
	if err != nil {
		t.Fatal(err)
	}
	after := countSamples(t, s)
	size1, _ := fileSize(path)
	t.Logf("行数 %d → %d（删 %d），占用 %d → %d", before, after, n, size0, size1)

	if n == 0 {
		t.Fatal("超过容量上限却一行都没删")
	}
	if after == 0 {
		t.Fatal("容量清理把采样删光了：回收没生效时不该继续删")
	}
	if size1 > size0 {
		t.Fatalf("清理后占用反而变大：%d → %d", size0, size1)
	}
}
