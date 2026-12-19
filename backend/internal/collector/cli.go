package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CLI 通过调用 easytier-cli 取数。
//
// 只用官方 `-o json` 输出，不复刻其 RPC 帧协议：
//   - 零协议实现、随 EasyTier 升级自动兼容
//   - 代价是每周期 fork 子进程（毫秒级，可接受）
type CLI struct {
	Bin     string
	RPCAddr string // 本机 RPC 门户，如 127.0.0.1:15888
	// Instance 对应 --instance-name；为空表示不指定（单实例或旧版本）。
	Instance string
	// Enhanced 构造时的初始增强节点列表（host:port）。
	// 运行期一律走 SetEnhanced / EnhancedAddrs：采集协程每轮都在读，
	// 界面上登记新节点时必须能热更新，不能和采集协程抢同一个切片。
	Enhanced []string
	Timeout  time.Duration

	// selectorOK 记录本机 CLI 是否支持实例选择器（PR #1427 之后才有）
	selectorOK bool
	probed     bool

	verOnce sync.Once
	version string

	mu     sync.RWMutex
	enh    []string
	enhSet bool
}

func (c *CLI) Name() string { return "easytier-cli" }

func (c *CLI) Close() error { return nil }

// SetEnhanced 热更新增强节点列表：界面上登记后立即生效，不用重启 Shadow。
// 传空切片表示「一个都不连」，不会回落到构造时的初始值。
func (c *CLI) SetEnhanced(list []string) {
	c.mu.Lock()
	c.enh = make([]string, len(list))
	copy(c.enh, list)
	c.enhSet = true
	c.mu.Unlock()
}

// EnhancedAddrs 当前生效的增强节点列表（副本）。
func (c *CLI) EnhancedAddrs() []string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	src := c.Enhanced
	if c.enhSet {
		src = c.enh
	}
	out := make([]string, len(src))
	copy(out, src)
	return out
}

// ProbeResult 探测一个 RPC 门户的结果。
type ProbeResult struct {
	OK       bool   `json:"ok"`
	Addr     string `json:"addr"`
	Hostname string `json:"hostname,omitempty"`
	Version  string `json:"version,omitempty"`
	Peers    int    `json:"peers"`
	Ms       int64  `json:"ms"`
	Error    string `json:"error,omitempty"`
}

// Probe 立刻试连一个 RPC 门户（不要求已经登记），给界面上的「测试连接」用。
func (c *CLI) Probe(addr string) (res ProbeResult) {
	res.Addr = addr
	start := time.Now()
	defer func() { res.Ms = time.Since(start).Milliseconds() }()

	raw, err := c.runV(addr, "peer")
	if err != nil {
		res.Error = err.Error()
		return res
	}
	reps, _, _, err := parsePeerFull(raw, addr, 0)
	if err != nil {
		res.Error = err.Error()
		return res
	}
	res.OK = true
	res.Peers = len(reps)
	if nraw, err := c.run(addr, "node"); err == nil {
		if n, err := parseNode(nraw); err == nil {
			res.Hostname, res.Version = n.Hostname, n.Version
		}
	}
	return res
}

// Version 返回 `easytier-cli --version` 的输出（只查一次）。
func (c *CLI) Version() string {
	c.verOnce.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), c.timeout())
		defer cancel()
		if out, err := exec.CommandContext(ctx, c.Bin, "--version").Output(); err == nil {
			c.version = strings.TrimSpace(string(out))
		}
	})
	return c.version
}

func (c *CLI) timeout() time.Duration {
	if c.Timeout > 0 {
		return c.Timeout
	}
	return 4 * time.Second
}

// run 执行一次 CLI 并返回 stdout。
func (c *CLI) run(addr string, args ...string) ([]byte, error) {
	return c.exec(addr, nil, args...)
}

// runV 带 -v（verbose）执行。v2.6.x 的默认输出是给人看的扁平表格
// （流量带单位、延迟是字符串），verbose 才是结构化的完整数据。
func (c *CLI) runV(addr string, args ...string) ([]byte, error) {
	return c.exec(addr, []string{"-v"}, args...)
}

func (c *CLI) exec(addr string, extra []string, args ...string) ([]byte, error) {
	return c.execTimeout(addr, c.timeout(), extra, args...)
}

// execTimeout 与 exec 相同，但超时可以单独给（增强节点用更短的超时）。
func (c *CLI) execTimeout(addr string, d time.Duration, extra []string, args ...string) ([]byte, error) {
	base := []string{"-p", addr, "-o", "json"}
	base = append(base, extra...)
	base = append(base, args...)
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.Bin, base...)
	var out, errb bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errb
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			return nil, fmt.Errorf("easytier-cli %s: timeout", strings.Join(args, " "))
		}
		msg := strings.TrimSpace(errb.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("easytier-cli %s: %s", strings.Join(args, " "), msg)
	}
	return out.Bytes(), nil
}

// runInstance 带实例选择器执行；不支持时自动退回不带选择器。
func (c *CLI) runInstance(args ...string) ([]byte, error) {
	return c.runInstanceOpt(nil, args...)
}

// runInstanceV 带实例选择器 + verbose 执行。
func (c *CLI) runInstanceV(args ...string) ([]byte, error) {
	return c.runInstanceOpt([]string{"-v"}, args...)
}

func (c *CLI) runInstanceOpt(extra []string, args ...string) ([]byte, error) {
	if c.Instance != "" {
		if !c.probed {
			c.probed = true
			if _, err := c.exec(c.RPCAddr, nil, append([]string{"--instance-name", c.Instance}, args...)...); err == nil {
				c.selectorOK = true
			}
		}
		if c.selectorOK {
			full := append([]string{"--instance-name", c.Instance}, args...)
			return c.exec(c.RPCAddr, extra, full...)
		}
	}
	return c.exec(c.RPCAddr, extra, args...)
}

// Snapshot 取一轮：节点清单 + 自身边 + 拓扑 + 增强节点上报。
func (c *CLI) Snapshot() (*RawSnapshot, error) {
	snap := &RawSnapshot{Ts: time.Now().Unix(), Topology: "star"}

	// 1) 自身信息
	if raw, err := c.runInstance("node"); err == nil {
		if n, err := parseNode(raw); err == nil {
			snap.Self = n
			snap.HasSelf = true
		} else {
			snap.Warnings = append(snap.Warnings, "node: "+err.Error())
		}
	} else {
		snap.Warnings = append(snap.Warnings, "node: "+err.Error())
	}

	// 2) 全网节点清单
	nodesOK := false
	if raw, err := c.runInstance("route", "list"); err == nil {
		ns, err := parseRouteList(raw)
		if err != nil {
			snap.Warnings = append(snap.Warnings, "route list: "+err.Error())
		} else {
			snap.Nodes = ns
			nodesOK = true
		}
	} else {
		snap.Warnings = append(snap.Warnings, "route list: "+err.Error())
	}
	if !nodesOK && snap.HasSelf {
		snap.Nodes = []RawNode{snap.Self}
	}

	// 3) 自身所有边（含累计计数）+ 对端节点信息
	if raw, err := c.runInstanceV("peer"); err == nil {
		reps, index, peers, err := parsePeerFull(raw, "self", selfPeerID(snap))
		if err != nil {
			snap.Warnings = append(snap.Warnings, "peer: "+err.Error())
		} else {
			snap.Reports = append(snap.Reports, reps...)
			// route list 不带 peer_id / inst_id，用 peer 输出补全，
			// 否则 peer-center 的拓扑边（按 peer_id）一条都关联不上
			for i := range snap.Nodes {
				nd := &snap.Nodes[i]
				if nd.PeerID == 0 {
					nd.PeerID = lookupPeerID(index, *nd)
				}
				if info, ok := peers[nd.PeerID]; ok {
					mergePeerInfo(nd, info)
				}
			}
		}
	} else {
		snap.Warnings = append(snap.Warnings, "peer: "+err.Error())
	}

	// 4) 拓扑：优先 peer-center，空或失败时降级 dump-route
	if raw, err := c.runInstance("peer-center"); err == nil {
		edges, err := parsePeerCenter(raw)
		if err != nil {
			snap.Warnings = append(snap.Warnings, "peer-center: "+err.Error())
		} else if len(edges) > 0 {
			snap.Topo = edges
			snap.Topology = "peer-center"
		} else {
			snap.Warnings = append(snap.Warnings, "peer-center: 本机不是汇聚中心，返回空")
		}
	} else {
		snap.Warnings = append(snap.Warnings, "peer-center: "+err.Error())
	}
	if snap.Topology == "star" {
		if raw, err := c.runInstance("route", "dump"); err == nil {
			edges, err := parseRouteDump(raw)
			if err != nil {
				snap.Warnings = append(snap.Warnings, "route dump: "+err.Error())
			} else if len(edges) > 0 {
				snap.Topo = edges
				snap.Topology = "dump-route"
			}
		} else {
			snap.Warnings = append(snap.Warnings, "route dump: "+err.Error())
		}
	}

	// 5) 增强节点上报（可选）
	reps, warns := c.enhancedReports()
	snap.Reports = append(snap.Reports, reps...)
	snap.Warnings = append(snap.Warnings, warns...)

	if !nodesOK && len(snap.Reports) == 0 {
		return snap, errors.New("easytier-cli 没有返回任何可用数据")
	}
	return snap, nil
}

// Edges 只跑 peer（+ 增强节点），用于 1s 级的快采样。
func (c *CLI) Edges() ([]RawReport, error) {
	var out []RawReport
	raw, err := c.runInstanceV("peer")
	if err != nil {
		return nil, err
	}
	reps, err := parsePeer(raw, "self", 0)
	if err != nil {
		return nil, err
	}
	out = append(out, reps...)
	if er, _ := c.enhancedReports(); len(er) > 0 {
		out = append(out, er...)
	}
	return out, nil
}

// enhancedTimeout 增强节点单独用更短的超时：一个连不上的地址不该把整轮采集拖成 4 秒。
func (c *CLI) enhancedTimeout() time.Duration {
	if d := c.timeout(); d < 2500*time.Millisecond {
		return d
	}
	return 2500 * time.Millisecond
}

// enhancedReports 并发问一轮增强节点，返回上报与警告。
// 串行的话，界面上登记几个连不上的地址就会让每一轮采集都排队等超时。
func (c *CLI) enhancedReports() ([]RawReport, []string) {
	addrs := c.EnhancedAddrs()
	if len(addrs) == 0 {
		return nil, nil
	}
	type result struct {
		reps []RawReport
		warn string
	}
	results := make([]result, len(addrs))
	var wg sync.WaitGroup
	for i, addr := range addrs {
		wg.Add(1)
		go func(i int, addr string) {
			defer wg.Done()
			raw, err := c.execTimeout(addr, c.enhancedTimeout(), []string{"-v"}, "peer")
			if err != nil {
				results[i] = result{warn: "enhanced " + addr + ": " + err.Error()}
				return
			}
			reps, err := parsePeer(raw, addr, 0)
			if err != nil {
				results[i] = result{warn: "enhanced " + addr + ": " + err.Error()}
				return
			}
			results[i] = result{reps: reps}
		}(i, addr)
	}
	wg.Wait()

	var reps []RawReport
	var warns []string
	for _, r := range results {
		reps = append(reps, r.reps...)
		if r.warn != "" {
			warns = append(warns, r.warn)
		}
	}
	return reps, warns
}

func selfPeerID(s *RawSnapshot) uint32 {
	if s.HasSelf {
		return s.Self.PeerID
	}
	return 0
}

/* ================================================================
 * 宽松解析：字段可能缺失、可能是字符串、可能换名字
 * ================================================================ */

type flexInt int64

func (f *flexInt) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	if s == "null" || s == `""` {
		*f = 0
		return nil
	}
	s = strings.Trim(s, `"`)
	if s == "" {
		*f = 0
		return nil
	}
	if v, err := strconv.ParseInt(s, 10, 64); err == nil {
		*f = flexInt(v)
		return nil
	}
	if v, err := strconv.ParseFloat(s, 64); err == nil {
		*f = flexInt(v)
		return nil
	}
	*f = 0
	return nil
}

type flexFloat float64

func (f *flexFloat) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	if s == "null" || s == `""` {
		*f = 0
		return nil
	}
	s = strings.Trim(s, `"`)
	if s == "" {
		*f = 0
		return nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		*f = 0
		return nil
	}
	*f = flexFloat(v)
	return nil
}

// pick 从若干候选键里取第一个存在的字段。
func pick(m map[string]json.RawMessage, keys ...string) json.RawMessage {
	for _, k := range keys {
		if v, ok := m[k]; ok && len(v) > 0 && string(v) != "null" {
			return v
		}
	}
	return nil
}

func decodeAny(raw json.RawMessage, dst any) error {
	if len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, dst)
}

func asMap(raw json.RawMessage) map[string]json.RawMessage {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil
	}
	return m
}

// asSlice 把「数组」或「单个对象」都归一成数组。
func asSlice(raw json.RawMessage) []json.RawMessage {
	if len(raw) == 0 {
		return nil
	}
	var arr []json.RawMessage
	if err := json.Unmarshal(raw, &arr); err == nil {
		return arr
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err == nil {
		return []json.RawMessage{raw}
	}
	return nil
}

func str(m map[string]json.RawMessage, keys ...string) string {
	raw := pick(m, keys...)
	if raw == nil {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	return strings.Trim(string(raw), `"`)
}

func num(m map[string]json.RawMessage, keys ...string) int64 {
	raw := pick(m, keys...)
	if raw == nil {
		return 0
	}
	var f flexInt
	if err := json.Unmarshal(raw, &f); err != nil {
		return 0
	}
	return int64(f)
}

func fnum(m map[string]json.RawMessage, keys ...string) float64 {
	raw := pick(m, keys...)
	if raw == nil {
		return 0
	}
	var f flexFloat
	if err := json.Unmarshal(raw, &f); err != nil {
		return 0
	}
	return float64(f)
}

func strList(m map[string]json.RawMessage, keys ...string) []string {
	raw := pick(m, keys...)
	if raw == nil {
		return nil
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err == nil {
		return out
	}
	// 有些版本是 [{addr: "..."}] 或 [{url: "..."}]
	var objs []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &objs); err == nil {
		for _, o := range objs {
			if s := str(o, "addr", "url", "address", "listener"); s != "" {
				out = append(out, s)
			}
		}
	}
	return out
}

func parseNode(raw []byte) (RawNode, error) {
	m := asMap(raw)
	if m == nil {
		return RawNode{}, errors.New("不是 JSON 对象")
	}
	return nodeFromMap(m), nil
}

// nodeFromMap 从一个节点对象里抽字段（node / route list / peer -v 的 route 都用它）。
func nodeFromMap(m map[string]json.RawMessage) RawNode {
	var n RawNode
	// 有些版本把内容包在 node_info 里
	if inner := pick(m, "node_info", "node"); inner != nil {
		if im := asMap(inner); im != nil {
			m = im
		}
	}
	n.PeerID = uint32(num(m, "peer_id", "peerId", "id"))
	n.Hostname = str(m, "hostname", "host_name")
	n.IPv4 = ipv4String(m, "ipv4_addr", "ipv4", "virtual_ip", "ip")
	n.Version = str(m, "version", "ver")
	n.InstID = str(m, "inst_id", "instance_id", "instId")
	n.Listeners = strList(m, "listeners", "listener")

	if st := pick(m, "stun_info", "stunInfo"); st != nil {
		sm := asMap(st)
		n.PublicIPs = strList(sm, "public_ip", "public_ips", "publicIp")
		n.PortMin = int(num(sm, "min_port", "minPort"))
		n.PortMax = int(num(sm, "max_port", "maxPort"))
		// v2.6.x 的 stun_info 里 NAT 类型是数字枚举
		n.NATUDP = natName(str(sm, "udp_nat_type", "udpNatType"))
		n.NATTCP = natName(str(sm, "tcp_nat_type", "tcpNatType"))
	}
	return n
}

// ipv4String 取 IPv4，兼容三种写法：
// "10.126.126.2/24"、"10.126.126.2"、{"address":{"addr":176061954},"network_length":24}
func ipv4String(m map[string]json.RawMessage, keys ...string) string {
	raw := pick(m, keys...)
	if raw == nil {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return stripCIDR(s)
	}
	var obj struct {
		Address struct {
			Addr uint32 `json:"addr"`
		} `json:"address"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil && obj.Address.Addr != 0 {
		return u32ToIP(obj.Address.Addr)
	}
	var v uint32
	if err := json.Unmarshal(raw, &v); err == nil && v != 0 {
		return u32ToIP(v)
	}
	return ""
}

func u32ToIP(v uint32) string {
	return fmt.Sprintf("%d.%d.%d.%d", v>>24, (v>>16)&0xff, (v>>8)&0xff, v&0xff)
}

func parseRouteList(raw []byte) ([]RawNode, error) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		// 有些版本是 {"routes": [...]} 或 {"peers": [...]}
		m := asMap(raw)
		if m == nil {
			return nil, errors.New("无法解析路由表")
		}
		found := pick(m, "routes", "peers", "nodes", "list")
		items = asSlice(found)
	}
	out := make([]RawNode, 0, len(items))
	for _, it := range items {
		m := asMap(it)
		if m == nil {
			continue
		}
		// route 条目里节点信息常在 route.peer 里
		if inner := pick(m, "route"); inner != nil {
			if im := asMap(inner); im != nil {
				if p := pick(im, "peer"); p != nil {
					if pm := asMap(p); pm != nil {
						for k, v := range pm {
							if _, ok := m[k]; !ok {
								m[k] = v
							}
						}
					}
				}
				for k, v := range im {
					if _, ok := m[k]; !ok {
						m[k] = v
					}
				}
			}
		}
		n, err := parseNode(it)
		if err != nil {
			continue
		}
		// v2.6.x 的 route list 没有 cost，用 path_len（1=直连，>1=经中继）
		n.Cost = int(num(m, "cost", "metric", "path_len", "pathLen"))
		n.NextHopPeer = uint32(num(m, "next_hop_peer_id", "nextHopPeerId"))
		if raw := pick(m, "path_latency", "pathLatency"); raw != nil {
			v := fnum(m, "path_latency", "pathLatency")
			n.PathLatency = &v
		}
		out = append(out, n)
	}
	return out, nil
}

// parsePeer 兼容三种输出形态，返回「我与对端」的连接上报。
func parsePeer(raw []byte, source string, selfID uint32) ([]RawReport, error) {
	reps, _, _, err := parsePeerFull(raw, source, selfID)
	return reps, err
}

// parsePeerFull 额外返回两份东西：
//   - peer_id 索引（"ip:10.0.0.1" / "h:主机名" → peer_id），用来给 route list 补 peer_id
//   - 每个对端的节点信息（仅 verbose 形态有）：inst_id、公网地址、cost、next_hop
//
// v2.6.x 的 `route list` 不带 peer_id 和 inst_id，而 peer-center 的边全靠 peer_id，
// 所以必须用 peer 输出把两者对上，否则拓扑边会全部关联失败。
func parsePeerFull(raw []byte, source string, selfID uint32) ([]RawReport, map[string]uint32, map[uint32]RawNode, error) {
	var arr []json.RawMessage
	if err := json.Unmarshal(raw, &arr); err == nil {
		if hasRoutePeer(arr) {
			reps, index, nodes := parsePeerVerbose(arr, source, selfID)
			return reps, index, nodes, nil
		}
		reps, index := parsePeerFlat(arr, source, selfID)
		return reps, index, nil, nil
	}
	reps, err := parsePeerLegacy(raw, source, selfID)
	return reps, nil, nil, err
}

// hasRoutePeer 判断是不是 verbose 形态（每项含 route / peer）。
func hasRoutePeer(items []json.RawMessage) bool {
	for _, it := range items {
		m := asMap(it)
		if m == nil {
			continue
		}
		if pick(m, "route") != nil || pick(m, "peer") != nil {
			return true
		}
	}
	return false
}

// parsePeerVerbose 解析 `peer -v -o json`：
//
//	[{ "route": { "peer_id": 1, "hostname": "...", "ipv4_addr": {...},
//	              "inst_id": "...", "stun_info": {...}, "cost": 1,
//	              "next_hop_peer_id": 1, "path_latency": 8 },
//	   "peer":  { "peer_id": 1, "conns": [ { "tunnel": {...},
//	              "stats": { "rx_bytes": 1, "tx_bytes": 2, "rx_packets": 3,
//	                         "tx_packets": 4, "latency_us": 5 },
//	              "loss_rate": 0.0 } ] } }, ...]
func parsePeerVerbose(items []json.RawMessage, source string, selfID uint32) ([]RawReport, map[string]uint32, map[uint32]RawNode) {
	// 自己那一侧的 peer_id 可以从任意一条连接的 my_peer_id 拿到
	if selfID == 0 {
		for _, it := range items {
			m := asMap(it)
			if m == nil {
				continue
			}
			pm := asMap(pick(m, "peer"))
			if pm == nil {
				continue
			}
			for _, cr := range asSlice(pick(pm, "conns", "connections")) {
				if cm := asMap(cr); cm != nil {
					if id := uint32(num(cm, "my_peer_id", "myPeerId")); id != 0 {
						selfID = id
						break
					}
				}
			}
			if selfID != 0 {
				break
			}
		}
	}

	var reps []RawReport
	index := map[string]uint32{}
	nodes := map[uint32]RawNode{}

	for _, it := range items {
		m := asMap(it)
		if m == nil {
			continue
		}
		rm := asMap(pick(m, "route"))
		pm := asMap(pick(m, "peer"))

		var n RawNode
		if rm != nil {
			n = nodeFromMap(rm)
			n.Cost = int(num(rm, "cost", "metric"))
			n.NextHopPeer = uint32(num(rm, "next_hop_peer_id", "nextHopPeerId"))
			if pick(rm, "path_latency", "pathLatency") != nil {
				v := fnum(rm, "path_latency", "pathLatency")
				n.PathLatency = &v
			}
		}
		if n.PeerID == 0 && pm != nil {
			n.PeerID = uint32(num(pm, "peer_id", "peerId", "id"))
		}
		if n.PeerID == 0 {
			continue
		}

		var conns []RawConn
		if pm != nil {
			for _, cr := range asSlice(pick(pm, "conns", "connections")) {
				cm := asMap(cr)
				if cm == nil {
					continue
				}
				var conn RawConn
				if t := pick(cm, "tunnel"); t != nil {
					tm := asMap(t)
					conn.TunnelType = normalizeProto(str(tm, "tunnel_type", "tunnelType", "type"))
					conn.LocalAddr = urlOf(tm, "local_addr", "localAddr")
					conn.RemoteAddr = urlOf(tm, "remote_addr", "remoteAddr")
					conn.Resolved = urlOf(tm, "resolved_remote_addr", "resolvedRemoteAddr")
				}
				if s := pick(cm, "stats"); s != nil {
					sm := asMap(s)
					conn.RxBytes = uint64(num(sm, "rx_bytes", "rxBytes"))
					conn.TxBytes = uint64(num(sm, "tx_bytes", "txBytes"))
					conn.RxPackets = uint64(num(sm, "rx_packets", "rxPackets"))
					conn.TxPackets = uint64(num(sm, "tx_packets", "txPackets"))
					conn.LatencyUs = num(sm, "latency_us", "latencyUs")
				}
				conn.LossRate = fnum(cm, "loss_rate", "lossRate")
				conns = append(conns, conn)

				// 对端实际连上的地址：如果是公网 IP，就能拿来做地理定位
				if ip := publicIPFromURL(conn.Resolved); ip != "" {
					n.PublicIPs = appendUniqueIP(n.PublicIPs, ip)
				}
				if ip := publicIPFromURL(conn.RemoteAddr); ip != "" {
					n.PublicIPs = appendUniqueIP(n.PublicIPs, ip)
				}
			}
		}

		if n.IPv4 != "" {
			index["ip:"+n.IPv4] = n.PeerID
		}
		if n.Hostname != "" {
			index["h:"+n.Hostname] = n.PeerID
		}
		nodes[n.PeerID] = n

		if n.PeerID == selfID {
			continue
		}
		reps = append(reps, RawReport{
			Source: source, ReporterID: selfID, PeerID: n.PeerID, Conns: conns,
		})
	}
	return reps, index, nodes
}

// mergePeerInfo 用 peer -v 的对端信息补全一个节点。
func mergePeerInfo(dst *RawNode, src RawNode) {
	if dst.InstID == "" {
		dst.InstID = src.InstID
	}
	if dst.Version == "" {
		dst.Version = src.Version
	}
	if dst.Hostname == "" {
		dst.Hostname = src.Hostname
	}
	if dst.IPv4 == "" {
		dst.IPv4 = src.IPv4
	}
	if src.Cost != 0 {
		dst.Cost = src.Cost
	}
	if src.NextHopPeer != 0 {
		dst.NextHopPeer = src.NextHopPeer
	}
	if src.PathLatency != nil {
		dst.PathLatency = src.PathLatency
	}
	if dst.NATUDP == "" {
		dst.NATUDP = src.NATUDP
	}
	if dst.NATTCP == "" {
		dst.NATTCP = src.NATTCP
	}
	if dst.PortMin == 0 {
		dst.PortMin = src.PortMin
	}
	if dst.PortMax == 0 {
		dst.PortMax = src.PortMax
	}
	for _, ip := range src.PublicIPs {
		dst.PublicIPs = appendUniqueIP(dst.PublicIPs, ip)
	}
}

// urlOf 取 {"url": "tcp://1.2.3.4:11010"} 或直接是字符串的地址字段。
func urlOf(m map[string]json.RawMessage, keys ...string) string {
	raw := pick(m, keys...)
	if raw == nil {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var obj struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil {
		return obj.URL
	}
	return ""
}

// publicIPFromURL 从 "tcp://47.113.151.18:21243" 里取公网 IPv4；内网 / 回环返回空。
func publicIPFromURL(u string) string {
	if u == "" {
		return ""
	}
	s := u
	if i := strings.Index(s, "://"); i >= 0 {
		s = s[i+3:]
	}
	if i := strings.LastIndex(s, ":"); i > 0 {
		s = s[:i]
	}
	s = strings.Trim(s, "[]")
	ip := net.ParseIP(s)
	if ip == nil || ip.To4() == nil {
		return ""
	}
	if ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
		return ""
	}
	return ip.String()
}

func appendUniqueIP(list []string, ip string) []string {
	for _, v := range list {
		if v == ip {
			return list
		}
	}
	return append(list, ip)
}

// parsePeerFlat 解析 v2.6.x 的扁平数组：
//
//	[{ "id": "678795746", "hostname": "...", "ipv4": "10.126.126.2/24",
//	   "cost": "p2p" | "relay(2)" | "Local", "lat_ms": "2.85" | "-",
//	   "loss_rate": "0.0%" | "-", "rx_bytes": "737 B" | "10.33 kB",
//	   "tx_bytes": "...", "tunnel_proto": "tcp", "nat_type": "Symmetric",
//	   "version": "2.6.4-..." }, ...]
func parsePeerFlat(items []json.RawMessage, source string, selfID uint32) ([]RawReport, map[string]uint32) {
	// 快轮（Edges）不知道自己的 peer_id，从 cost=Local 的那一项推断。
	// 否则 ReporterID=0，上报的边在拓扑层会因为查不到节点而被整条丢掉。
	if selfID == 0 {
		for _, it := range items {
			m := asMap(it)
			if m == nil || !strings.EqualFold(str(m, "cost"), "local") {
				continue
			}
			if id := uint32(num(m, "id", "peer_id", "peerId")); id != 0 {
				selfID = id
				break
			}
		}
	}

	var out []RawReport
	index := map[string]uint32{}
	for _, it := range items {
		m := asMap(it)
		if m == nil {
			continue
		}
		id := uint32(num(m, "id", "peer_id", "peerId"))
		if id == 0 {
			continue
		}
		host := str(m, "hostname", "host_name")
		ip := stripCIDR(str(m, "ipv4", "ipv4_addr", "virtual_ip"))
		if ip != "" {
			index["ip:"+ip] = id
		}
		if host != "" {
			index["h:"+host] = id
		}
		// 自己那一项（cost=Local 或 id 等于自身）不构成边
		if id == selfID || strings.EqualFold(str(m, "cost"), "local") {
			continue
		}
		conn := RawConn{
			TunnelType: normalizeProto(str(m, "tunnel_proto", "tunnelProto", "proto")),
			RxBytes:    parseBytes(str(m, "rx_bytes", "rxBytes")),
			TxBytes:    parseBytes(str(m, "tx_bytes", "txBytes")),
			LatencyUs:  int64(fnum(m, "lat_ms", "latency_ms", "latency") * 1000),
			LossRate:   parsePercent(str(m, "loss_rate", "lossRate")),
		}
		out = append(out, RawReport{
			Source: source, ReporterID: selfID, PeerID: id,
			Conns: []RawConn{conn},
		})
	}
	return out, index
}

// lookupPeerID 用 peer 列表的索引补全一个节点的 peer_id。
func lookupPeerID(index map[string]uint32, n RawNode) uint32 {
	if len(index) == 0 {
		return 0
	}
	if ip := stripCIDR(n.IPv4); ip != "" {
		if id, ok := index["ip:"+ip]; ok {
			return id
		}
	}
	if n.Hostname != "" {
		if id, ok := index["h:"+n.Hostname]; ok {
			return id
		}
	}
	return 0
}

// parsePeerLegacy 解析旧版对象形态：
// {"node_info": {...}, "peer_routes": [{"peer": {"peer_id": 1, "conns": [...]}}]}
func parsePeerLegacy(raw []byte, source string, selfID uint32) ([]RawReport, error) {
	m := asMap(raw)
	if m == nil {
		return nil, errors.New("不是 JSON 对象")
	}
	// 自身 peer_id：node_info 里
	reporter := selfID
	if ni := pick(m, "node_info", "node"); ni != nil {
		if nm := asMap(ni); nm != nil {
			if id := uint32(num(nm, "peer_id", "peerId", "id")); id != 0 {
				reporter = id
			}
		}
	}

	list := asSlice(pick(m, "peer_routes", "peerRoutes", "peers"))
	if len(list) == 0 {
		return nil, nil
	}
	out := make([]RawReport, 0, len(list))
	for _, it := range list {
		im := asMap(it)
		if im == nil {
			continue
		}
		pm := im
		if p := pick(im, "peer"); p != nil {
			if pmm := asMap(p); pmm != nil {
				pm = pmm
			}
		}
		peerID := uint32(num(pm, "peer_id", "peerId", "id"))
		if peerID == 0 {
			continue
		}
		rep := RawReport{Source: source, ReporterID: reporter, PeerID: peerID}
		for _, cr := range asSlice(pick(pm, "conns", "connections")) {
			cm := asMap(cr)
			if cm == nil {
				continue
			}
			var conn RawConn
			if t := pick(cm, "tunnel"); t != nil {
				tm := asMap(t)
				conn.TunnelType = normalizeProto(str(tm, "tunnel_type", "tunnelType", "type"))
				conn.LocalAddr = str(tm, "local_addr", "localAddr")
				conn.RemoteAddr = str(tm, "remote_addr", "remoteAddr")
				conn.Resolved = str(tm, "resolved_remote_addr", "resolvedRemoteAddr")
			}
			if s := pick(cm, "stats"); s != nil {
				sm := asMap(s)
				conn.RxBytes = uint64(num(sm, "rx_bytes", "rxBytes"))
				conn.TxBytes = uint64(num(sm, "tx_bytes", "txBytes"))
				conn.RxPackets = uint64(num(sm, "rx_packets", "rxPackets"))
				conn.TxPackets = uint64(num(sm, "tx_packets", "txPackets"))
				conn.LatencyUs = num(sm, "latency_us", "latencyUs")
			}
			conn.LossRate = fnum(cm, "loss_rate", "lossRate")
			rep.Conns = append(rep.Conns, conn)
		}
		out = append(out, rep)
	}
	return out, nil
}

func parsePeerCenter(raw []byte) ([]RawTopoEdge, error) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		m := asMap(raw)
		if m == nil {
			return nil, errors.New("无法解析 peer-center")
		}
		items = asSlice(pick(m, "nodes", "list", "peers"))
	}
	seen := map[[2]uint32]bool{}
	var out []RawTopoEdge
	for _, it := range items {
		m := asMap(it)
		if m == nil {
			continue
		}
		a := uint32(num(m, "node_id", "nodeId", "peer_id", "id"))
		if a == 0 {
			continue
		}
		for _, pr := range asSlice(pick(m, "direct_peers", "directPeers", "peers")) {
			pm := asMap(pr)
			if pm == nil {
				continue
			}
			b := uint32(num(pm, "node_id", "nodeId", "peer_id", "id"))
			if b == 0 || a == b {
				continue
			}
			lo, hi := a, b
			if lo > hi {
				lo, hi = hi, lo
			}
			if seen[[2]uint32{lo, hi}] {
				continue
			}
			seen[[2]uint32{lo, hi}] = true
			out = append(out, RawTopoEdge{A: lo, B: hi, LatencyMs: fnum(pm, "latency_ms", "latencyMs", "latency")})
		}
	}
	return out, nil
}

// parseRouteDump 解析 `route dump` 的输出。
// 该命令输出的是 Rust 调试字符串，格式随版本可能变；这里做宽松的
// 「peer_id 数字对」提取，只在 peer-center 不可用时作为降级来源。
func parseRouteDump(raw []byte) ([]RawTopoEdge, error) {
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		s = string(raw)
	}
	if !strings.Contains(s, "peer_id") && !strings.Contains(s, "PeerId") {
		return nil, errors.New("未识别到连接表")
	}
	// 形如 `peer_id: 1234` 的出现位置，两两配对不可靠，因此只提取
	// 「conns」块里成对出现的 id；找不到就返回空，让上层退回星型视图。
	var out []RawTopoEdge
	seen := map[[2]uint32]bool{}
	for _, line := range strings.Split(s, "\n") {
		ids := extractIDs(line)
		if len(ids) < 2 {
			continue
		}
		for i := 0; i+1 < len(ids); i++ {
			a, b := ids[i], ids[i+1]
			if a == b || a == 0 || b == 0 {
				continue
			}
			lo, hi := a, b
			if lo > hi {
				lo, hi = hi, lo
			}
			if seen[[2]uint32{lo, hi}] {
				continue
			}
			seen[[2]uint32{lo, hi}] = true
			out = append(out, RawTopoEdge{A: lo, B: hi})
		}
	}
	if len(out) == 0 {
		return nil, errors.New("连接表为空")
	}
	return out, nil
}

func extractIDs(line string) []uint32 {
	var out []uint32
	rest := line
	for {
		i := strings.Index(rest, "peer_id")
		if i < 0 {
			break
		}
		rest = rest[i+len("peer_id"):]
		j := 0
		for j < len(rest) && (rest[j] == ':' || rest[j] == ' ' || rest[j] == '(') {
			j++
		}
		k := j
		for k < len(rest) && rest[k] >= '0' && rest[k] <= '9' {
			k++
		}
		if k > j {
			if v, err := strconv.ParseUint(rest[j:k], 10, 32); err == nil {
				out = append(out, uint32(v))
			}
		}
		rest = rest[k:]
	}
	return out
}

// normalizeProto 把隧道类型归一到前端认识的协议族。
func normalizeProto(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	switch {
	case s == "":
		return "unknown"
	case strings.Contains(s, "faketcp"), strings.Contains(s, "fake_tcp"):
		return "faketcp"
	case strings.Contains(s, "wss"):
		return "wss"
	case strings.Contains(s, "quic"):
		return "quic"
	case strings.Contains(s, "wireguard"), s == "wg":
		return "wg"
	case strings.Contains(s, "ws"), strings.Contains(s, "websocket"):
		return "ws"
	case strings.Contains(s, "udp"):
		return "udp"
	case strings.Contains(s, "tcp"):
		return "tcp"
	default:
		return "unknown"
	}
}

// stripCIDR 去掉 IPv4 后面的掩码："10.126.126.2/24" → "10.126.126.2"。
func stripCIDR(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '/'); i >= 0 {
		return s[:i]
	}
	return s
}

// parseBytes 解析 CLI 表格化后的字节数："737 B" / "10.33 kB" / "1.2 MB" / "-" / "12345"。
// 单位按 1024 换算；因为速率是差分算出来的，换算口径只影响总量、不影响速率。
func parseBytes(s string) uint64 {
	s = strings.TrimSpace(s)
	if s == "" || s == "-" {
		return 0
	}
	mult := 1.0
	lower := strings.ToLower(s)
	switch {
	case strings.HasSuffix(lower, "tb"):
		mult, lower = 1<<40, strings.TrimSpace(lower[:len(lower)-2])
	case strings.HasSuffix(lower, "gb"):
		mult, lower = 1<<30, strings.TrimSpace(lower[:len(lower)-2])
	case strings.HasSuffix(lower, "mb"):
		mult, lower = 1<<20, strings.TrimSpace(lower[:len(lower)-2])
	case strings.HasSuffix(lower, "kb"):
		mult, lower = 1<<10, strings.TrimSpace(lower[:len(lower)-2])
	case strings.HasSuffix(lower, "b"):
		lower = strings.TrimSpace(lower[:len(lower)-1])
	}
	lower = strings.ReplaceAll(lower, ",", "")
	v, err := strconv.ParseFloat(lower, 64)
	if err != nil || v < 0 {
		return 0
	}
	return uint64(v * mult)
}

// parsePercent 解析丢包率："0.0%" → 0，"12.5%" → 12.5，"-" → 0。
func parsePercent(s string) float64 {
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "%"))
	if s == "" || s == "-" {
		return 0
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || v < 0 {
		return 0
	}
	return v
}

// natName 把 stun_info 里的 NAT 数字枚举换成可读名字；已经是名字就原样返回。
func natName(v string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return ""
	}
	if _, err := strconv.Atoi(v); err != nil {
		return v
	}
	switch v {
	case "0":
		return "Unknown"
	case "1":
		return "OpenInternet"
	case "2":
		return "NoPat"
	case "3":
		return "FullCone"
	case "4":
		return "Restricted"
	case "5":
		return "PortRestricted"
	case "6":
		return "Symmetric"
	case "7":
		return "SymmetricEasyInc"
	case "8":
		return "SymmetricEasyDec"
	default:
		return v
	}
}
