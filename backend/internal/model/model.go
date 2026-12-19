// Package model 定义前后端共用的快照结构。
//
// JSON 字段名与原型（prototype/src/app.js）消费的字段保持一致，
// 这样前端把演示数据换成 /api/snapshot 的结果时不需要改渲染层。
package model

// Geo 节点位置。Source: custom（手工）/ ip（离线库）/ unknown（未定位）。
type Geo struct {
	Source  string   `json:"source"`
	Lat     *float64 `json:"lat"`
	Lon     *float64 `json:"lon"`
	City    string   `json:"city"`
	Country string   `json:"country"`
}

// Node 一个节点（以 node_key 为主键，peer_id 只是当前代次的运行时标识）。
type Node struct {
	Key       string   `json:"key"`
	Hostname  string   `json:"hostname"`
	IPv4      string   `json:"ipv4"`
	Version   string   `json:"version"`
	NAT       string   `json:"nat"`
	NATTCP    string   `json:"natTcp"`
	PublicIPs []string `json:"publicIps"`
	Ports     []int    `json:"ports"`
	Listeners []string `json:"listeners"`

	Online   bool   `json:"online"`
	Enhanced bool   `json:"enhanced"` // 是否开了 RPC（增强模式）
	Self     bool   `json:"self"`     // 是否 Shadow 自带 core（B2）
	Role     string `json:"role"`     // mgmt | normal
	Host     string `json:"host"`     // 同主机的另一个节点 key

	Geo Geo `json:"geo"`

	PeerID      uint32   `json:"peerId"`
	InstID      string   `json:"instId"`
	Cost        int      `json:"cost"`
	PathLatency *float64 `json:"pathLatency"`

	FirstSeen int64 `json:"firstSeen"`
	LastSeen  int64 `json:"lastSeen"`

	Alias    string  `json:"alias"`
	Hidden   bool    `json:"hidden"`
	Excluded bool    `json:"excluded"`
	Imp      float64 `json:"imp"`
}

// Edge 一条无向边（a/b 已按字典序归一）。
type Edge struct {
	Key   string `json:"key"`
	A     string `json:"a"`
	B     string `json:"b"`
	Type  string `json:"type"`  // direct | relay | unknown
	Proto string `json:"proto"` // udp | tcp | wg | ws | wss | quic | faketcp | unknown

	Latency float64 `json:"latency"` // ms
	Loss    float64 `json:"loss"`    // 0..100

	HasFlow   bool     `json:"hasFlow"`
	RateAB    *float64 `json:"rateAB"` // bps，a→b
	RateBA    *float64 `json:"rateBA"` // bps，b→a
	PktsAB    *float64 `json:"pktsAB"` // 包/秒
	PktsBA    *float64 `json:"pktsBA"`
	BlockAB   *float64 `json:"blockAB"` // 平均块大小（字节），实测
	BlockBA   *float64 `json:"blockBA"`
	Estimated bool     `json:"estimated"` // 块大小是否按速率估算

	Srcs     []string `json:"srcs"`
	Mismatch bool     `json:"mismatch"`
	Mgmt     bool     `json:"mgmt"`
}

// Metrics 顶部指标条。
type Metrics struct {
	Nodes      int     `json:"nodes"`
	Online     int     `json:"online"`
	Edges      int     `json:"edges"`
	Direct     int     `json:"direct"`
	Relay      int     `json:"relay"`
	TotalRate  float64 `json:"totalRate"` // bps
	AvgLatency float64 `json:"avgLatency"`
	Alerts     int     `json:"alerts"`
}

// SourceInfo 数据来源与健康状态。
type SourceInfo struct {
	Topology      string   `json:"topology"` // peer-center | dump-route | star | demo
	EnhancedNodes int      `json:"enhancedNodes"`
	CoreRunning   bool     `json:"coreRunning"`
	CoreVersion   string   `json:"coreVersion"`
	CLIVersion    string   `json:"cliVersion"`
	Warnings      []string `json:"warnings"`
	LastError     string   `json:"lastError"`
}

// Snapshot 一帧全网快照。
type Snapshot struct {
	Ts      int64      `json:"ts"`
	Network string     `json:"network"`
	Source  SourceInfo `json:"source"`
	Metrics Metrics    `json:"metrics"`
	Nodes   []Node     `json:"nodes"`
	Edges   []Edge     `json:"edges"`
}

// Event 事件（上下线、连接类型变化、位置变化、疑似同一节点）。
type Event struct {
	Ts      int64  `json:"ts"`
	Type    string `json:"type"`
	NodeKey string `json:"nodeKey,omitempty"`
	EdgeKey string `json:"edgeKey,omitempty"`
	Message string `json:"message"`
}

// NetworkInfo 多网络下拉。
type NetworkInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Online  int    `json:"online"`
	Nodes   int    `json:"nodes"`
	Virtual string `json:"virtual"`
}
