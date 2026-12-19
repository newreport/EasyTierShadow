// Package topo 把一轮原始采集结果变成全网快照。
//
// 负责：
//   - 节点身份归一（inst_id 优先，否则 hostname|虚拟IP）与同 hostname 多 peer_id 合并
//   - 重启关联：peer_id 每次启动都会变，用指纹在「最近离线的节点」里找回来
//   - 离线判定（EasyTier 本身没有离线状态，连续 N 轮缺失才判离线）
//   - 边合并去重：无向对归一、方向归一、多来源延迟中位数 / 丢包取最大 / 流量取最新
//   - 速率与块大小（flow.Meter）
//   - 事件生成（上下线、连接类型变化）
package topo

import (
	"sort"
	"strings"
	"time"

	"easytier-shadow/internal/collector"
	"easytier-shadow/internal/flow"
	"easytier-shadow/internal/model"
)

// Meta 节点的持久化元数据（别名、显隐、手工位置）。
type Meta struct {
	Alias      string
	Hidden     bool
	Excluded   bool
	CustomLat  *float64
	CustomLon  *float64
	CustomCity string
}

// MetaStore 由 store 实现：把用户在界面上设置的东西喂回来。
type MetaStore interface {
	NodeMeta(network, key string) (Meta, bool)
}

// GeoResolver 离线 GeoIP 查询。ok=false 表示查不到。
type GeoResolver interface {
	Resolve(ip string) (lat, lon float64, city, country string, ok bool)
}

// Builder 维护跨轮次的状态。
type Builder struct {
	network string
	rounds  int
	meter   *flow.Meter
	meta    MetaStore
	geo     GeoResolver

	nodes map[string]*nodeState
	// byPeer  当前轮 peer_id → node_key
	byPeer map[uint32]string
	// edges 上一轮的边（用于事件与类型变化检测）
	edges map[string]*edgeState
	// flowKeys 本轮实际用到的有向流（用于回收基线）
	flowKeys map[string]bool
	// lastTopo / lastTopology 上一轮完整采样拿到的直连表与来源
	// （快采样轮不取拓扑，沿用上一轮，避免连接类型被误判成中继）
	lastTopo     []collector.RawTopoEdge
	lastTopology string
	lastWarnings []string

	now func() time.Time
}

type nodeState struct {
	key       string
	hostname  string
	ipv4      string
	version   string
	instID    string
	natUDP    string
	natTCP    string
	pubIPs    []string
	portMin   int
	portMax   int
	listeners []string
	cost      int
	nextHop   uint32
	pathLat   *float64

	peerIDs   map[uint32]int64 // peer_id → last_seen
	curPeer   uint32
	firstSeen int64
	lastSeen  int64

	online   bool
	missing  int
	enhanced bool
	self     bool
	role     string
	host     string

	geo model.Geo
}

type edgeState struct {
	key       string
	a, b      string
	typ       string
	firstSeen int64
	lastSeen  int64
}

// New 构造一个网络的拓扑构建器。
func New(network string, offlineRounds int, meta MetaStore, geo GeoResolver) *Builder {
	if offlineRounds < 1 {
		offlineRounds = 3
	}
	return &Builder{
		network: network,
		rounds:  offlineRounds,
		meter:   flow.NewMeter(),
		meta:    meta,
		geo:     geo,
		nodes:   map[string]*nodeState{},
		byPeer:  map[uint32]string{},
		edges:   map[string]*edgeState{},
		now:     time.Now,
	}
}

// SetClock 仅测试用。
func (b *Builder) SetClock(f func() time.Time) { b.now = f }

func edgeKey(a, b string) (string, string, string) {
	if a > b {
		a, b = b, a
	}
	return a + "~" + b, a, b
}

// nodeKeyFor 按主键策略生成 node_key。
func nodeKeyFor(n collector.RawNode) string {
	if n.InstID != "" {
		return "i:" + n.InstID
	}
	return "h:" + n.Hostname + "|" + n.IPv4
}

/* ================================================================
 * 一轮构建
 * ================================================================ */

// Apply 吃进一轮原始数据，产出快照与事件。
func (b *Builder) Apply(raw *collector.RawSnapshot) (*model.Snapshot, []model.Event) {
	ts := b.now()
	nowSec := ts.Unix()
	var events []model.Event

	seen := map[string]bool{}
	if raw.Full || len(b.byPeer) == 0 {
		b.byPeer = map[uint32]string{}
	}

	// ---------- 1) 节点身份归一 ----------
	for _, rn := range raw.Nodes {
		ns := b.resolveNode(rn, ts)
		if ns == nil {
			continue
		}
		seen[ns.key] = true
		b.byPeer[rn.PeerID] = ns.key
		b.fillNode(ns, rn)
	}
	if raw.HasSelf {
		if ns := b.resolveNode(raw.Self, ts); ns != nil {
			ns.self = true
			ns.role = "mgmt"
			seen[ns.key] = true
			if raw.Self.PeerID != 0 {
				b.byPeer[raw.Self.PeerID] = ns.key
			}
			b.fillNode(ns, raw.Self)
		}
	}

	// ---------- 1.5) 同主机识别：与 B2 公网 IP 相同的普通节点标记 host ----------
	b.markCoLocated()

	// ---------- 2) 离线判定（只有完整轮才做） ----------
	if raw.Full {
		for key, ns := range b.nodes {
			if seen[key] {
				if !ns.online {
					ns.online = true
					ns.missing = 0
					events = append(events, model.Event{
						Ts: nowSec, Type: "node_up", NodeKey: key,
						Message: ns.hostname + " 重新上线",
					})
				}
				ns.missing = 0
				ns.lastSeen = nowSec
				continue
			}
			ns.missing++
			if ns.online && ns.missing >= b.rounds {
				ns.online = false
				events = append(events, model.Event{
					Ts: nowSec, Type: "node_down", NodeKey: key,
					Message: ns.hostname + " 离线",
				})
			}
		}
	}

	// ---------- 3) 边：上报合并 ----------
	edges := b.buildEdges(raw, ts)

	// ---------- 4) 拓扑补充（peer-center / dump-route） ----------
	if raw.Full {
		b.lastTopo = raw.Topo
		if raw.Topology != "" {
			b.lastTopology = raw.Topology
		}
		b.lastWarnings = raw.Warnings
	}
	b.applyTopology(raw, edges)

	// ---------- 5) 边状态同步与事件（新增 / 类型变化 / 消失） ----------
	b.syncEdgeStates(edges, nowSec, &events)
	for key, es := range b.edges {
		if _, ok := edges[key]; !ok {
			events = append(events, model.Event{
				Ts: nowSec, Type: "edge_down", EdgeKey: key,
				Message: b.nameOf(es.a) + " ⇄ " + b.nameOf(es.b) + " 连线消失",
			})
			delete(b.edges, key)
		}
	}

	// ---------- 6) 输出 ----------
	snap := &model.Snapshot{
		Ts:      nowSec,
		Network: b.network,
		Source: model.SourceInfo{
			Topology:      b.lastTopology,
			EnhancedNodes: b.countEnhanced(),
			Warnings:      b.lastWarnings,
		},
	}
	for _, ns := range b.nodes {
		snap.Nodes = append(snap.Nodes, b.exportNode(ns))
	}
	sort.Slice(snap.Nodes, func(i, j int) bool {
		if snap.Nodes[i].Self != snap.Nodes[j].Self {
			return snap.Nodes[i].Self
		}
		return snap.Nodes[i].Hostname < snap.Nodes[j].Hostname
	})

	for _, e := range edges {
		snap.Edges = append(snap.Edges, *e)
	}
	sort.Slice(snap.Edges, func(i, j int) bool { return snap.Edges[i].Key < snap.Edges[j].Key })

	snap.Metrics = computeMetrics(snap)

	// 回收已消失的流基线，避免长时间空窗后第一轮算出假速率
	b.meter.Prune(b.flowKeys)
	return snap, events
}

// markCoLocated 把与 Shadow 自带 core（B2）公网 IP 相同的节点标成同主机，
// 前端据此把 B1 画在 B2 的同心内圈里。
func (b *Builder) markCoLocated() {
	var selfKey string
	for k, ns := range b.nodes {
		if ns.self {
			selfKey = k
			break
		}
	}
	if selfKey == "" {
		return
	}
	self := b.nodes[selfKey]
	for k, ns := range b.nodes {
		if k == selfKey || ns.self {
			continue
		}
		if sameIPOrSlash24(self.pubIPs, ns.pubIPs) && len(self.pubIPs) > 0 {
			ns.host = selfKey
		} else if ns.host != "" {
			ns.host = ""
		}
	}
}

func (b *Builder) nameOf(key string) string {
	if ns, ok := b.nodes[key]; ok {
		return ns.hostname
	}
	return key
}

func (b *Builder) countEnhanced() int {
	n := 0
	for _, ns := range b.nodes {
		if ns.online && ns.enhanced {
			n++
		}
	}
	return n
}

/* ================================================================
 * 节点身份
 * ================================================================ */

// resolveNode 把一个原始节点映射到已有的或新的 nodeState。
func (b *Builder) resolveNode(rn collector.RawNode, ts time.Time) *nodeState {
	// 1) 当前代次已知
	if rn.PeerID != 0 {
		if key, ok := b.byPeer[rn.PeerID]; ok {
			return b.nodes[key]
		}
	}
	// 2) 主键命中
	key := nodeKeyFor(rn)
	if ns, ok := b.nodes[key]; ok {
		b.bindPeer(ns, rn.PeerID, ts)
		return ns
	}
	// 3) 同一 hostname + 同一虚拟 IP 的其它代次（重启残留）→ 合并
	for _, ns := range b.nodes {
		if ns.hostname == rn.Hostname && ns.ipv4 == rn.IPv4 && rn.Hostname != "" {
			b.bindPeer(ns, rn.PeerID, ts)
			return ns
		}
	}
	// 4) 重启关联：与最近离线的节点做指纹匹配
	if cand := b.matchRestart(rn, ts); cand != nil {
		b.bindPeer(cand, rn.PeerID, ts)
		return cand
	}
	// 5) 新节点
	ns := &nodeState{
		key:       key,
		hostname:  rn.Hostname,
		ipv4:      rn.IPv4,
		firstSeen: ts.Unix(),
		lastSeen:  ts.Unix(),
		online:    true,
		role:      "normal",
		peerIDs:   map[uint32]int64{},
	}
	b.nodes[key] = ns
	b.bindPeer(ns, rn.PeerID, ts)
	return ns
}

func (b *Builder) bindPeer(ns *nodeState, peerID uint32, ts time.Time) {
	if peerID == 0 {
		return
	}
	if ns.peerIDs == nil {
		ns.peerIDs = map[uint32]int64{}
	}
	ns.peerIDs[peerID] = ts.Unix()
	ns.curPeer = peerID
}

// matchRestart 在「最近 N 分钟内离线」的节点里按指纹找同一台机器。
// 歧义（两个候选得分接近）时不自动合并，返回 nil 交给人工确认。
func (b *Builder) matchRestart(rn collector.RawNode, ts time.Time) *nodeState {
	const window = 30 * time.Minute
	type scored struct {
		ns    *nodeState
		score int
	}
	var cands []scored
	for _, ns := range b.nodes {
		if ns.online {
			continue
		}
		if ts.Sub(time.Unix(ns.lastSeen, 0)) > window {
			continue
		}
		s := 0
		if ns.ipv4 != "" && ns.ipv4 == rn.IPv4 {
			s += 5
		}
		if ns.hostname != "" && ns.hostname == rn.Hostname {
			s += 5
		}
		if sameIPOrSlash24(ns.pubIPs, rn.PublicIPs) {
			s += 3
		}
		if ns.portMin == rn.PortMin && ns.portMax == rn.PortMax && rn.PortMin != 0 {
			s += 2
		}
		if ns.natUDP == rn.NATUDP && ns.version == rn.Version && rn.Version != "" {
			s += 1
		}
		if s >= 8 {
			cands = append(cands, scored{ns: ns, score: s})
		}
	}
	if len(cands) == 0 {
		return nil
	}
	sort.Slice(cands, func(i, j int) bool { return cands[i].score > cands[j].score })
	if len(cands) > 1 && cands[0].score-cands[1].score < 2 {
		// 歧义：不自动合并
		return nil
	}
	return cands[0].ns
}

func sameIPOrSlash24(a, b []string) bool {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return true
			}
			if slash24(x) != "" && slash24(x) == slash24(y) {
				return true
			}
		}
	}
	return false
}

func slash24(ip string) string {
	p := strings.Split(ip, ".")
	if len(p) != 4 {
		return ""
	}
	return p[0] + "." + p[1] + "." + p[2]
}

func (b *Builder) fillNode(ns *nodeState, rn collector.RawNode) {
	if rn.Hostname != "" {
		ns.hostname = rn.Hostname
	}
	if rn.IPv4 != "" {
		ns.ipv4 = rn.IPv4
	}
	if rn.Version != "" {
		ns.version = rn.Version
	}
	if rn.InstID != "" {
		ns.instID = rn.InstID
	}
	if rn.NATUDP != "" {
		ns.natUDP = rn.NATUDP
	}
	if rn.NATTCP != "" {
		ns.natTCP = rn.NATTCP
	}
	if len(rn.PublicIPs) > 0 {
		ns.pubIPs = rn.PublicIPs
	}
	if rn.PortMin != 0 {
		ns.portMin = rn.PortMin
	}
	if rn.PortMax != 0 {
		ns.portMax = rn.PortMax
	}
	if len(rn.Listeners) > 0 {
		ns.listeners = rn.Listeners
	}
	if rn.Cost != 0 {
		ns.cost = rn.Cost
	}
	if rn.PathLatency != nil {
		ns.pathLat = rn.PathLatency
	}
	if rn.NextHopPeer != 0 {
		ns.nextHop = rn.NextHopPeer
	}
	// 位置：手工 > 离线库 > 未定位。
	// 每轮都先清空再重算：nodeState 是跨轮复用的，如果只在 Source 为空时才回落 unknown，
	// 清除手工位置后旧的 custom 值会一直残留（前端「清除自定义」就失效了）。
	ns.geo = model.Geo{Source: "unknown"}
	if b.meta != nil {
		if m, ok := b.meta.NodeMeta(b.network, ns.key); ok {
			if m.CustomLat != nil && m.CustomLon != nil {
				ns.geo = model.Geo{
					Source: "custom", Lat: m.CustomLat, Lon: m.CustomLon, City: m.CustomCity,
				}
				return
			}
		}
	}
	// 逐个试：stun_info.public_ip 里 IPv6 常排在前面，而离线库只认 IPv4
	if b.geo != nil {
		for _, ip := range ns.pubIPs {
			if lat, lon, city, country, ok := b.geo.Resolve(ip); ok {
				la, lo := lat, lon
				ns.geo = model.Geo{Source: "ip", Lat: &la, Lon: &lo, City: city, Country: country}
				return
			}
		}
	}
}

func (b *Builder) exportNode(ns *nodeState) model.Node {
	n := model.Node{
		Key:         ns.key,
		Hostname:    ns.hostname,
		IPv4:        ns.ipv4,
		Version:     ns.version,
		NAT:         ns.natUDP,
		NATTCP:      ns.natTCP,
		PublicIPs:   ns.pubIPs,
		Ports:       portsOf(ns),
		Listeners:   ns.listeners,
		Online:      ns.online,
		Enhanced:    ns.enhanced,
		Self:        ns.self,
		Role:        ns.role,
		Host:        ns.host,
		Geo:         ns.geo,
		PeerID:      ns.curPeer,
		InstID:      ns.instID,
		Cost:        ns.cost,
		PathLatency: ns.pathLat,
		FirstSeen:   ns.firstSeen,
		LastSeen:    ns.lastSeen,
	}
	if b.meta != nil {
		if m, ok := b.meta.NodeMeta(b.network, ns.key); ok {
			n.Alias = m.Alias
			n.Hidden = m.Hidden
			n.Excluded = m.Excluded
		}
	}
	return n
}

func portsOf(ns *nodeState) []int {
	if ns.portMin == 0 && ns.portMax == 0 {
		return nil
	}
	return []int{ns.portMin, ns.portMax}
}

/* ================================================================
 * 边
 * ================================================================ */

type edgeAcc struct {
	key   string
	a, b  string
	typ   string
	proto string
	lat   []float64
	loss  []float64
	srcs  []string

	rateAB, rateBA   *float64
	pktsAB, pktsBA   *float64
	blockAB, blockBA *float64
	bytesAB, bytesBA uint64
	hasFlow          bool
	mismatch         bool
	// 记录各来源的速率，用于「两端差值 > 20%」判定
	rateABBySrc map[string]float64
	rateBABySrc map[string]float64
}

func (b *Builder) buildEdges(raw *collector.RawSnapshot, ts time.Time) map[string]*model.Edge {
	acc := map[string]*edgeAcc{}
	b.flowKeys = map[string]bool{}

	for _, rep := range raw.Reports {
		repKey, ok := b.byPeer[rep.ReporterID]
		if !ok {
			continue
		}
		peerKey, ok := b.byPeer[rep.PeerID]
		if !ok || peerKey == repKey {
			continue
		}
		// 离线节点不产生边
		if !b.online(repKey) || !b.online(peerKey) {
			continue
		}
		if rep.Source != "self" {
			if ns := b.nodes[repKey]; ns != nil {
				ns.enhanced = true
			}
		}

		key, a, bk := edgeKey(repKey, peerKey)
		e := acc[key]
		if e == nil {
			e = &edgeAcc{
				key: key, a: a, b: bk, typ: "unknown",
				rateABBySrc: map[string]float64{},
				rateBABySrc: map[string]float64{},
			}
			acc[key] = e
		}
		e.srcs = appendUnique(e.srcs, rep.Source)

		// 聚合这条上报里所有连接
		var txBytes, rxBytes, txPkts, rxPkts uint64
		var lats []float64
		var lossMax float64
		proto := ""
		for _, c := range rep.Conns {
			txBytes += c.TxBytes
			rxBytes += c.RxBytes
			txPkts += c.TxPackets
			rxPkts += c.RxPackets
			if c.LatencyUs > 0 {
				lats = append(lats, float64(c.LatencyUs)/1000.0)
			}
			if c.LossRate > lossMax {
				lossMax = c.LossRate
			}
			if proto == "" && c.TunnelType != "" {
				proto = c.TunnelType
			}
		}
		if proto != "" && e.proto == "" {
			e.proto = proto
		}
		if len(lats) > 0 {
			e.lat = append(e.lat, median(lats))
		}
		if lossMax > 0 {
			e.loss = append(e.loss, lossMax)
		}

		// 方向归一：reporter 的 tx = reporter→peer
		fwdKey := rep.Source + "|" + repKey + "->" + peerKey
		revKey := rep.Source + "|" + peerKey + "->" + repKey
		b.flowKeys[fwdKey] = true
		b.flowKeys[revKey] = true
		fwd := b.meter.Update(fwdKey, txBytes, txPkts, ts)
		rev := b.meter.Update(revKey, rxBytes, rxPkts, ts)

		var rateF, rateR *float64
		if fwd.RateBps != nil {
			rateF = fwd.RateBps
		}
		if rev.RateBps != nil {
			rateR = rev.RateBps
		}
		if rateF != nil {
			e.hasFlow = true
			b.assignRate(e, repKey == a, *rateF, fwd, rep.Source)
		}
		if rateR != nil {
			e.hasFlow = true
			b.assignRate(e, peerKey == a, *rateR, rev, rep.Source)
		}
	}

	out := map[string]*model.Edge{}
	for key, e := range acc {
		me := &model.Edge{
			Key:     key,
			A:       e.a,
			B:       e.b,
			Type:    e.typ,
			Proto:   orDefault(e.proto, "unknown"),
			Latency: round1(median(e.lat)),
			Loss:    round1(maxOf(e.loss)),
			HasFlow: e.hasFlow,
			RateAB:  e.rateAB,
			RateBA:  e.rateBA,
			PktsAB:  e.pktsAB,
			PktsBA:  e.pktsBA,
			BlockAB: e.blockAB,
			BlockBA: e.blockBA,
			Srcs:    e.srcs,
			Mgmt:    b.isMgmt(e.a) || b.isMgmt(e.b),
		}
		me.Mismatch = e.mismatch
		if me.BlockAB == nil && me.RateAB != nil {
			me.Estimated = true
		}
		out[key] = me
	}
	return out
}

// assignRate 把 reporter 视角的速率写进归一后的方向。
// isForwardToA：这条流是不是「流向 a」。
func (b *Builder) assignRate(e *edgeAcc, isForwardToA bool, rate float64, r flow.Result, src string) {
	if isForwardToA {
		if e.rateAB == nil || src == "self" {
			e.rateAB = &rate
			e.pktsAB = r.PktsPerSec
			e.blockAB = r.BlockBytes
			e.bytesAB = r.BytesTotal
		}
		e.rateABBySrc[src] = rate
		if mismatch(e.rateABBySrc) {
			e.mismatch = true
		}
		return
	}
	if e.rateBA == nil || src == "self" {
		e.rateBA = &rate
		e.pktsBA = r.PktsPerSec
		e.blockBA = r.BlockBytes
		e.bytesBA = r.BytesTotal
	}
	e.rateBABySrc[src] = rate
	if mismatch(e.rateBABySrc) {
		e.mismatch = true
	}
}

// mismatch 两端上报的速率差 > 20% 时标记。
func mismatch(m map[string]float64) bool {
	if len(m) < 2 {
		return false
	}
	var lo, hi float64 = -1, -1
	for _, v := range m {
		if lo < 0 || v < lo {
			lo = v
		}
		if v > hi {
			hi = v
		}
	}
	if lo <= 0 {
		return false
	}
	return (hi-lo)/lo > 0.2
}

func (b *Builder) online(key string) bool {
	ns, ok := b.nodes[key]
	return ok && ns.online
}

func (b *Builder) isMgmt(key string) bool {
	ns, ok := b.nodes[key]
	return ok && (ns.self || ns.role == "mgmt")
}

// applyTopology 用 peer-center / dump-route 的直连关系补全边与连接类型。
func (b *Builder) applyTopology(raw *collector.RawSnapshot, edges map[string]*model.Edge) {
	direct := map[string]float64{}
	topoSrc := b.lastTopo
	if raw.Full && len(raw.Topo) > 0 {
		topoSrc = raw.Topo
	}
	for _, t := range topoSrc {
		ka, ok1 := b.byPeer[t.A]
		kb, ok2 := b.byPeer[t.B]
		if !ok1 || !ok2 || ka == kb {
			continue
		}
		key, _, _ := edgeKey(ka, kb)
		direct[key] = t.LatencyMs
	}

	// 拓扑里有、但没有任何上报的边：只有延迟，没有流量
	for key, lat := range direct {
		if _, ok := edges[key]; ok {
			continue
		}
		parts := strings.SplitN(key, "~", 2)
		if len(parts) != 2 || !b.online(parts[0]) || !b.online(parts[1]) {
			continue
		}
		edges[key] = &model.Edge{
			Key: key, A: parts[0], B: parts[1],
			Type: "direct", Proto: "unknown",
			Latency: round1(lat), Loss: 0, HasFlow: false,
			Srcs: []string{"topology"},
			Mgmt: b.isMgmt(parts[0]) || b.isMgmt(parts[1]),
		}
	}

	// 有真实连接上报的边：conns 非空说明两端真的连上了 → 直连。
	// 这比拓扑表更可靠（peer-center 可能漏掉本机刚建立的边）。
	connected := map[string]bool{}
	for _, rep := range raw.Reports {
		if len(rep.Conns) == 0 {
			continue
		}
		ka, ok1 := b.byPeer[rep.ReporterID]
		kb, ok2 := b.byPeer[rep.PeerID]
		if !ok1 || !ok2 || ka == kb {
			continue
		}
		key, _, _ := edgeKey(ka, kb)
		connected[key] = true
	}

	// 连接类型：有直连证据 → direct；否则看路由 cost → relay；都没有 → unknown
	for key, e := range edges {
		if _, ok := direct[key]; ok {
			e.Type = "direct"
			if e.Latency == 0 {
				e.Latency = round1(direct[key])
			}
			continue
		}
		if connected[key] {
			e.Type = "direct"
			continue
		}
		a, bk := e.A, e.B
		na, nb := b.nodes[a], b.nodes[bk]
		if na != nil && nb != nil {
			if na.cost > 1 || nb.cost > 1 || b.nextHopIs(na, bk) || b.nextHopIs(nb, a) {
				e.Type = "relay"
				continue
			}
		}
		if e.Type == "unknown" && len(topoSrc) == 0 {
			e.Type = "relay" // 只有自身上报、没有拓扑来源：大概率是经中继
		}
	}
}

// nextHopIs 判断该节点的下一跳是不是 key 对应的节点（不是则说明经过中继）。
func (b *Builder) nextHopIs(ns *nodeState, key string) bool {
	if ns.nextHop == 0 {
		return false
	}
	other, ok := b.nodes[key]
	return ok && other.curPeer == ns.nextHop
}

// syncEdgeStates 把本轮最终的边集合与上一轮对比，产出事件并维护边状态。
func (b *Builder) syncEdgeStates(edges map[string]*model.Edge, nowSec int64, events *[]model.Event) {
	for key, e := range edges {
		if prev, ok := b.edges[key]; ok {
			if prev.typ != e.Type {
				*events = append(*events, model.Event{
					Ts: nowSec, Type: "link_type_changed", EdgeKey: key,
					Message: b.nameOf(e.A) + " ⇄ " + b.nameOf(e.B) + "：" + prev.typ + " → " + e.Type,
				})
				prev.typ = e.Type
			}
			prev.lastSeen = nowSec
			continue
		}
		b.edges[key] = &edgeState{key: key, a: e.A, b: e.B, typ: e.Type, firstSeen: nowSec, lastSeen: nowSec}
		*events = append(*events, model.Event{
			Ts: nowSec, Type: "edge_up", EdgeKey: key,
			Message: b.nameOf(e.A) + " ⇄ " + b.nameOf(e.B) + " 建立连线",
		})
	}
	for key, es := range b.edges {
		if _, ok := edges[key]; ok {
			continue
		}
		*events = append(*events, model.Event{
			Ts: nowSec, Type: "edge_down", EdgeKey: key,
			Message: b.nameOf(es.a) + " ⇄ " + b.nameOf(es.b) + " 连线消失",
		})
		delete(b.edges, key)
	}
}

/* ================================================================
 * 指标与工具
 * ================================================================ */

func computeMetrics(s *model.Snapshot) model.Metrics {
	var m model.Metrics
	for _, n := range s.Nodes {
		if n.Excluded {
			continue
		}
		m.Nodes++
		if n.Online {
			m.Online++
		}
	}
	var latSum float64
	var latN int
	for _, e := range s.Edges {
		if e.A == "" || e.B == "" {
			continue
		}
		m.Edges++
		switch e.Type {
		case "direct":
			m.Direct++
		case "relay":
			m.Relay++
		}
		if e.RateAB != nil {
			m.TotalRate += *e.RateAB
		}
		if e.RateBA != nil {
			m.TotalRate += *e.RateBA
		}
		if e.Latency > 0 {
			latSum += e.Latency
			latN++
		}
		if e.Latency > 200 || e.Loss > 5 {
			m.Alerts++
		}
	}
	if latN > 0 {
		m.AvgLatency = round1(latSum / float64(latN))
	}
	return m
}

func median(v []float64) float64 {
	if len(v) == 0 {
		return 0
	}
	c := append([]float64(nil), v...)
	sort.Float64s(c)
	n := len(c)
	if n%2 == 1 {
		return c[n/2]
	}
	return (c[n/2-1] + c[n/2]) / 2
}

func maxOf(v []float64) float64 {
	m := 0.0
	for _, x := range v {
		if x > m {
			m = x
		}
	}
	return m
}

func round1(v float64) float64 {
	if v == 0 {
		return 0
	}
	return float64(int64(v*10+0.5)) / 10
}

func appendUnique(list []string, v string) []string {
	for _, x := range list {
		if x == v {
			return list
		}
	}
	return append(list, v)
}

func orDefault(v, def string) string {
	if v == "" {
		return def
	}
	return v
}
