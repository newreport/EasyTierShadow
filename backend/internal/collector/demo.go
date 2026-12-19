package collector

import (
	"math"
	"time"
)

// Demo 是内置演示数据源：没有 easytier 二进制时也能把整条链路跑通
// （采集 → 合并 → 速率 → 存储 → API → 前端）。
//
// 数据是确定性的（同样的输入得到同样的拓扑），计数器随时间增长，
// 所以速率、块大小都是真的由差分算出来的，不是写死的数字。
type Demo struct {
	seed    int64
	started time.Time
	nodes   []RawNode
	lat     []float64
	lon     []float64
}

type demoDef struct {
	host string
	ip   string
	ver  string
	nat  string
	pub  string
	lat  float64
	lon  float64
	enh  bool
	city string
}

var demoDefs = []demoDef{
	{"sh-shadow", "10.126.126.1", "2.6.4-70e69a38", "FullCone", "101.89.44.12", 31.23, 121.47, false, "上海"},
	{"sh-node", "10.126.126.2", "2.6.4-70e69a38", "FullCone", "101.89.44.12", 31.23, 121.47, false, "上海"},
	{"bj-gw", "10.126.126.3", "2.6.4-70e69a38", "PortRestricted", "123.118.72.31", 39.90, 116.40, true, "北京"},
	{"gz-node", "10.126.126.4", "2.6.3-1a2b3c4d", "Restricted", "113.108.22.90", 23.13, 113.26, false, "广州"},
	{"cd-node", "10.126.126.5", "2.6.4-70e69a38", "FullCone", "118.112.30.7", 30.57, 104.06, false, "成都"},
	{"hk-edge", "10.126.126.6", "2.6.4-70e69a38", "FullCone", "203.198.44.2", 22.32, 114.17, true, "香港"},
	{"tk-node", "10.126.126.7", "2.6.2-9f8e7d6c", "Symmetric", "45.83.220.11", 35.68, 139.69, false, "东京"},
	{"fra-node", "10.126.126.8", "2.6.4-70e69a38", "PortRestricted", "138.201.92.4", 50.11, 8.68, false, "法兰克福"},
	{"va-node", "10.126.126.9", "2.6.4-70e69a38", "FullCone", "52.90.118.77", 39.04, -77.49, false, "阿什本"},
	{"sg-node", "10.126.126.10", "2.6.4-70e69a38", "FullCone", "139.162.20.8", 1.35, 103.82, false, "新加坡"},
	{"syd-node", "10.126.126.11", "2.6.3-1a2b3c4d", "Restricted", "13.237.88.1", -33.87, 151.21, false, "悉尼"},
}

// NewDemo 构造演示源。seed 用来区分不同网络。
func NewDemo(seed int64) *Demo {
	d := &Demo{seed: seed, started: time.Now()}
	for i, def := range demoDefs {
		d.nodes = append(d.nodes, RawNode{
			PeerID:    uint32(1000 + i),
			Hostname:  def.host,
			IPv4:      def.ip,
			Version:   def.ver,
			InstID:    "",
			PublicIPs: []string{def.pub},
			PortMin:   11010,
			PortMax:   11012,
			NATUDP:    def.nat,
			NATTCP:    "PortRestricted",
			Listeners: []string{"tcp://0.0.0.0:11010", "udp://0.0.0.0:11010"},
			Cost:      1,
		})
		d.lat = append(d.lat, def.lat)
		d.lon = append(d.lon, def.lon)
	}
	return d
}

func (d *Demo) Name() string { return "demo" }

func (d *Demo) Close() error { return nil }

func (d *Demo) Snapshot() (*RawSnapshot, error) {
	now := time.Now()
	elapsed := now.Sub(d.started).Seconds()
	snap := &RawSnapshot{
		Ts:       now.Unix(),
		Topology: "demo",
		Self:     d.nodes[0],
		HasSelf:  true,
		Nodes:    d.nodes,
	}

	n := len(d.nodes)
	for i := 0; i < n; i++ {
		for j := i + 1; j < n; j++ {
			// 拓扑：全连接里按固定规则抽掉一部分，形成「有些直连、有些中继」
			if !d.connected(i, j) {
				continue
			}
			lat := d.latency(i, j)
			snap.Topo = append(snap.Topo, RawTopoEdge{
				A: d.nodes[i].PeerID, B: d.nodes[j].PeerID, LatencyMs: lat,
			})
		}
	}

	// 上报：self（B2）上报自己所有边；开了 RPC 的节点上报自己的边
	for i := 0; i < n; i++ {
		if i != 0 && !demoDefs[i].enh {
			continue
		}
		src := "self"
		if i != 0 {
			src = d.nodes[i].Hostname
		}
		for j := 0; j < n; j++ {
			if i == j || !d.connected(i, j) {
				continue
			}
			snap.Reports = append(snap.Reports, RawReport{
				Source:     src,
				ReporterID: d.nodes[i].PeerID,
				PeerID:     d.nodes[j].PeerID,
				Conns:      []RawConn{d.conn(i, j, elapsed)},
			})
		}
	}
	return snap, nil
}

// GeoPoint 演示用的坐标。
type GeoPoint struct {
	Lat, Lon float64
	City     string
}

// GeoTable 演示节点的公网 IP → 坐标。演示模式下没有 GeoIP 库，靠这张表定位。
func (d *Demo) GeoTable() map[string]GeoPoint {
	out := map[string]GeoPoint{}
	for _, def := range demoDefs {
		if def.pub == "" {
			continue
		}
		out[def.pub] = GeoPoint{Lat: def.lat, Lon: def.lon, City: def.city}
	}
	return out
}

// Edges 只产出上报（不重复算拓扑）。
func (d *Demo) Edges() ([]RawReport, error) {
	snap, err := d.Snapshot()
	if err != nil {
		return nil, err
	}
	return snap.Reports, nil
}

func (d *Demo) connected(i, j int) bool {
	if i == 0 || j == 0 {
		return true // B2 与所有节点都有边
	}
	if i == 1 || j == 1 {
		return false // 同主机的 B1 不参与（演示里它只和 B2 同主机）
	}
	h := hash(d.seed, i, j)
	return h%100 < 62
}

func (d *Demo) latency(i, j int) float64 {
	km := haversineKm(d.lat[i], d.lon[i], d.lat[j], d.lon[j])
	h := hash(d.seed+7, i, j)
	base := km/85.0 + 5 + float64(h%120)/10.0
	if d.relay(i, j) {
		base *= 1.7
	}
	return math.Round(base*10) / 10
}

func (d *Demo) relay(i, j int) bool {
	km := haversineKm(d.lat[i], d.lon[i], d.lat[j], d.lon[j])
	return hash(d.seed+13, i, j)%100 < 15 || km > 9500
}

func (d *Demo) conn(i, j int, elapsed float64) RawConn {
	h := hash(d.seed+3, i, j)
	h2 := hash(d.seed+5, i, j)
	proto := []string{"udp", "udp", "udp", "tcp", "wg", "ws", "wss", "quic", "faketcp"}[h%9]
	if d.relay(i, j) {
		proto = "tcp"
	}
	// 速率随时间轻微起伏，模拟真实流量
	wave := 0.75 + 0.25*math.Sin(elapsed/7.0+float64(h%100)/16.0)
	rateTx := 2.5e5 * math.Pow(420, float64(h2%1000)/1000.0) * wave
	rateRx := 2.5e5 * math.Pow(420, float64(h%1000)/1000.0) * (1.5 - wave)
	blkTx := 400 + float64(h%1200)
	blkRx := 400 + float64(h2%1200)
	if h%100 > 70 {
		blkTx += 600
	}
	if h2%100 > 70 {
		blkRx += 600
	}
	return RawConn{
		TunnelType: proto,
		LocalAddr:  "10.126.126.1:11010",
		RemoteAddr: d.nodes[j].IPv4 + ":11010",
		Resolved:   d.nodes[j].IPv4 + ":11010",
		TxBytes:    uint64(rateTx / 8 * elapsed),
		RxBytes:    uint64(rateRx / 8 * elapsed),
		TxPackets:  uint64(rateTx / 8 / blkTx * elapsed),
		RxPackets:  uint64(rateRx / 8 / blkRx * elapsed),
		LatencyUs:  int64(d.latency(i, j) * 1000),
		LossRate:   float64(h%7) / 10,
	}
}

func hash(seed int64, i, j int) uint64 {
	x := uint64(seed)*0x9E3779B97F4A7C15 + uint64(i)*0xC2B2AE3D27D4EB4F + uint64(j)*0x165667B19E3779F9
	x ^= x >> 33
	x *= 0xff51afd7ed558ccd
	x ^= x >> 33
	x *= 0xc4ceb9fe1a85ec53
	x ^= x >> 33
	return x
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371.0
	p := math.Pi / 180
	dLat := (lat2 - lat1) * p
	dLon := (lon2 - lon1) * p
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*p)*math.Cos(lat2*p)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * R * math.Asin(math.Sqrt(a))
}
