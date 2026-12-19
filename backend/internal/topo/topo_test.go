package topo

import (
	"testing"
	"time"

	"easytier-shadow/internal/collector"
	"easytier-shadow/internal/model"
)

// 完整轮 + 快采样轮交替，边的集合必须稳定（不能每轮报一堆 edge_down）。
func TestEdgesStableAcrossFastRounds(t *testing.T) {
	src := collector.NewDemo(1)
	b := New("demo-net", 3, nil, nil)

	raw, err := src.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	raw.Full = true
	snap1, ev1 := b.Apply(raw)
	if len(snap1.Edges) == 0 {
		t.Fatal("完整轮没有产出边")
	}
	t.Logf("完整轮：%d 条边，%d 个事件", len(snap1.Edges), len(ev1))

	for i := 0; i < 6; i++ {
		var snap *model.Snapshot
		var ev []model.Event
		if i%2 == 0 {
			// 完整轮
			full, err := src.Snapshot()
			if err != nil {
				t.Fatal(err)
			}
			full.Full = true
			snap, ev = b.Apply(full)
		} else {
			reps, err := src.Edges()
			if err != nil {
				t.Fatal(err)
			}
			fast := &collector.RawSnapshot{Ts: time.Now().Unix(), Reports: reps}
			snap, ev = b.Apply(fast)
		}
		if len(snap.Edges) != len(snap1.Edges) {
			t.Fatalf("第 %d 个快采样轮边数变了：%d → %d", i, len(snap1.Edges), len(snap.Edges))
		}
		for _, e := range ev {
			if e.Type == "edge_down" || e.Type == "edge_up" {
				t.Fatalf("第 %d 个快采样轮出现抖动事件：%s %s", i, e.Type, e.Message)
			}
		}
		if snap.Source.Topology != "demo" {
			t.Fatalf("快采样轮丢了拓扑来源：%q", snap.Source.Topology)
		}
	}
}

// 速率与块大小必须由差分得到；首次采样没有速率。
func TestRatesAndBlocks(t *testing.T) {
	src := collector.NewDemo(1)
	b := New("demo-net", 3, nil, nil)

	raw, _ := src.Snapshot()
	raw.Full = true
	snap, _ := b.Apply(raw)
	for _, e := range snap.Edges {
		if e.RateAB != nil || e.RateBA != nil {
			t.Fatalf("首次采样不该有速率：%s", e.Key)
		}
	}

	// 推进演示源的时间，第二次采样才有差分
	time.Sleep(1200 * time.Millisecond)
	raw2, _ := src.Snapshot()
	raw2.Full = true
	snap2, _ := b.Apply(raw2)

	var withRate, withBlock int
	for _, e := range snap2.Edges {
		if e.RateAB != nil {
			withRate++
		}
		if e.BlockAB != nil && *e.BlockAB > 0 {
			withBlock++
		}
	}
	if withRate == 0 {
		t.Fatal("第二轮没有任何边拿到速率")
	}
	if withBlock == 0 {
		t.Fatal("第二轮没有任何边拿到块大小")
	}
	t.Logf("有速率的边 %d，有块大小的边 %d", withRate, withBlock)
}

// 节点从快照里消失连续 N 轮才判离线；离线节点不产生边。
func TestOfflineDetection(t *testing.T) {
	src := collector.NewDemo(1)
	b := New("demo-net", 3, nil, nil)

	raw, _ := src.Snapshot()
	raw.Full = true
	b.Apply(raw)

	// 手动把某个节点从清单里拿掉
	drop := raw.Nodes[5].PeerID
	for round := 1; round <= 3; round++ {
		next, _ := src.Snapshot()
		next.Full = true
		var kept []collector.RawNode
		for _, n := range next.Nodes {
			if n.PeerID == drop {
				continue
			}
			kept = append(kept, n)
		}
		next.Nodes = kept
		snap, _ := b.Apply(next)
		offline := false
		for _, n := range snap.Nodes {
			if n.PeerID == drop && !n.Online {
				offline = true
			}
		}
		if round < 3 && offline {
			t.Fatalf("第 %d 轮就判离线了（应连续 3 轮）", round)
		}
		if round == 3 && !offline {
			t.Fatal("连续 3 轮缺失后仍未判离线")
		}
		// 离线节点不产生边
		for _, e := range snap.Edges {
			for _, n := range snap.Nodes {
				if n.PeerID == drop && (e.A == n.Key || e.B == n.Key) {
					t.Fatalf("离线节点仍在产生边：%s", e.Key)
				}
			}
		}
	}
}

// 重启关联：peer_id 变了但指纹一致时，必须复用原节点而不是新建。
func TestRestartCorrelation(t *testing.T) {
	b := New("demo-net", 1, nil, nil)
	base := collector.RawNode{
		PeerID: 100, Hostname: "bj-gw", IPv4: "10.126.126.3", Version: "2.6.4",
		PublicIPs: []string{"123.118.72.31"}, PortMin: 11010, PortMax: 11012, NATUDP: "FullCone",
	}
	raw := &collector.RawSnapshot{Full: true, Nodes: []collector.RawNode{base}}
	snap, _ := b.Apply(raw)
	key := snap.Nodes[0].Key

	// 消失一轮 → 离线
	b.Apply(&collector.RawSnapshot{Full: true})
	// 换个 peer_id 回来，hostname / IP / 公网 IP 都一样
	again := base
	again.PeerID = 999
	snap2, _ := b.Apply(&collector.RawSnapshot{Full: true, Nodes: []collector.RawNode{again}})

	if len(snap2.Nodes) != 1 {
		t.Fatalf("重启后多出了节点：%d 个", len(snap2.Nodes))
	}
	if snap2.Nodes[0].Key != key {
		t.Fatalf("重启后没有复用原节点：%s → %s", key, snap2.Nodes[0].Key)
	}
	if snap2.Nodes[0].PeerID != 999 {
		t.Fatalf("当前 peer_id 没更新：%d", snap2.Nodes[0].PeerID)
	}
}

// 同主机：与 B2 公网 IP 相同的普通节点要标记 host。
func TestCoLocated(t *testing.T) {
	src := collector.NewDemo(1)
	b := New("demo-net", 3, nil, nil)
	raw, _ := src.Snapshot()
	raw.Full = true
	snap, _ := b.Apply(raw)

	var selfKey string
	for _, n := range snap.Nodes {
		if n.Self {
			selfKey = n.Key
		}
	}
	if selfKey == "" {
		t.Fatal("没有识别出 B2")
	}
	var coloc int
	for _, n := range snap.Nodes {
		if n.Host == selfKey {
			coloc++
		}
	}
	if coloc != 1 {
		t.Fatalf("同主机节点数不对：%d", coloc)
	}
}

// 手工位置被清除后必须回落到自动定位 / 未定位，不能残留旧的 custom 值。
// （nodeState 跨轮复用，早期实现只在 Source 为空时才回落 unknown，导致「清除自定义」失效。）
type fakeMeta struct {
	m map[string]Meta
}

func (f *fakeMeta) NodeMeta(network, key string) (Meta, bool) {
	m, ok := f.m[key]
	return m, ok
}

func TestClearCustomLocation(t *testing.T) {
	src := collector.NewDemo(1)
	meta := &fakeMeta{m: map[string]Meta{}}

	raw, err := src.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	raw.Full = true

	b := New("demo-net", 3, meta, nil)
	snap, _ := b.Apply(raw)
	if len(snap.Nodes) == 0 {
		t.Fatal("没有节点")
	}
	key := snap.Nodes[0].Key
	base := snap.Nodes[0].Geo.Source // 未设手工位置时的来源

	// 1) 设上手工位置
	lat, lon := 31.23042, 121.47370
	meta.m[key] = Meta{CustomLat: &lat, CustomLon: &lon, CustomCity: "上海"}
	snap, _ = b.Apply(raw)
	got := nodeGeo(t, snap, key)
	if got.Source != "custom" || got.City != "上海" {
		t.Fatalf("手工位置没生效：%+v", got)
	}

	// 2) 清除手工位置 → 必须回到自动定位结果，而不是继续显示 custom
	delete(meta.m, key)
	snap, _ = b.Apply(raw)
	got = nodeGeo(t, snap, key)
	if got.Source == "custom" {
		t.Fatalf("清除手工位置后仍残留 custom：%+v", got)
	}
	if got.Source != base {
		t.Fatalf("清除后来源应回到 %q，实际 %q", base, got.Source)
	}
}

func nodeGeo(t *testing.T, snap *model.Snapshot, key string) model.Geo {
	t.Helper()
	for _, n := range snap.Nodes {
		if n.Key == key {
			return n.Geo
		}
	}
	t.Fatalf("快照里找不到节点 %s", key)
	return model.Geo{}
}
