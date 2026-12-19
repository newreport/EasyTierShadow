// Package collector 负责把 easytier-cli 的输出变成与版本无关的原始结构。
//
// 这里只做「取数 + 解析」，不做身份归一、合并与速率计算（那些在 topo / flow 里）。
// 解析刻意写得宽松：EasyTier 各版本字段可能有增减，缺字段不应让整帧失败。
package collector

// RawNode 一个节点的原始信息（来自 route list / node / peer-center）。
type RawNode struct {
	PeerID   uint32
	Hostname string
	IPv4     string
	Version  string
	InstID   string

	PublicIPs []string
	PortMin   int
	PortMax   int
	NATUDP    string
	NATTCP    string
	Listeners []string

	Cost        int
	NextHopPeer uint32
	PathLatency *float64
}

// RawConn 一条连接（隧道）上的累计计数与质量。
type RawConn struct {
	TunnelType string
	LocalAddr  string
	RemoteAddr string
	Resolved   string

	RxBytes   uint64
	TxBytes   uint64
	RxPackets uint64
	TxPackets uint64

	LatencyUs int64
	LossRate  float64 // 0..100
}

// RawReport 一方上报的「我与某个对端」的连接明细。
// Tx/Rx 是从 Reporter 视角说的，合并时再归一到统一方向。
type RawReport struct {
	Source     string // "self" 或增强节点标识
	ReporterID uint32
	PeerID     uint32
	Conns      []RawConn
}

// RawTopoEdge 拓扑来源给出的一条直连边（无向）。
type RawTopoEdge struct {
	A         uint32
	B         uint32
	LatencyMs float64
}

// RawSnapshot 一轮采集的原始结果。
type RawSnapshot struct {
	Ts int64

	Self    RawNode
	HasSelf bool

	Nodes    []RawNode
	Reports  []RawReport
	Topo     []RawTopoEdge
	Topology string // peer-center | dump-route | star | demo

	Warnings []string

	// Full 为 false 表示这是一轮「只取边」的快采样（不刷新节点清单与拓扑），
	// 上层应沿用上一轮的 peer_id → node_key 映射，也不做离线判定。
	Full bool
}

// FastSource 可选：只取边（peer）的快采样接口，用于 1s 级的速率刷新。
type FastSource interface {
	Edges() ([]RawReport, error)
}

// Source 采集源接口。
type Source interface {
	// Name 用于日志与状态展示。
	Name() string
	// Snapshot 取一轮原始数据。
	Snapshot() (*RawSnapshot, error)
	// Close 释放资源（停止子进程等）。
	Close() error
}
