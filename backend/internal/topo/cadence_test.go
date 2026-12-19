package topo

import (
	"testing"
	"time"

	"easytier-shadow/internal/collector"
)

// 复刻 engine 的节奏：完整轮 → 4 个快轮 → 完整轮 …
func TestEngineCadence(t *testing.T) {
	src := collector.NewDemo(1)
	b := New("demo-net", 3, nil, nil)
	for round := 0; round < 12; round++ {
		var snap interface{}
		_ = snap
		if round%5 == 0 {
			raw, _ := src.Snapshot()
			raw.Full = true
			s, ev := b.Apply(raw)
			t.Logf("round %d FULL  edges=%d events=%d topo=%q", round, len(s.Edges), len(ev), s.Source.Topology)
			for _, e := range ev {
				t.Logf("    event %s %s", e.Type, e.Message)
			}
		} else {
			reps, _ := src.Edges()
			s, ev := b.Apply(&collector.RawSnapshot{Ts: time.Now().Unix(), Reports: reps})
			t.Logf("round %d FAST  edges=%d events=%d", round, len(s.Edges), len(ev))
			for _, e := range ev {
				t.Logf("    event %s %s", e.Type, e.Message)
			}
		}
	}
}
