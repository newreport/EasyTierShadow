package flow

import (
	"testing"
	"time"
)

func TestFirstSampleHasNoRate(t *testing.T) {
	m := NewMeter()
	r := m.Update("k", 1000, 10, time.Unix(100, 0))
	if r.RateBps != nil || r.BlockBytes != nil {
		t.Fatal("首次采样不应有速率与块大小")
	}
}

func TestRateAndBlock(t *testing.T) {
	m := NewMeter()
	m.Window = 1
	t0 := time.Unix(100, 0)
	m.Update("k", 0, 0, t0)

	// 1 秒后：1000 字节 / 10 包 → 8000 bps，块大小 100 B
	r := m.Update("k", 1000, 10, t0.Add(time.Second))
	if r.RateBps == nil || *r.RateBps != 8000 {
		t.Fatalf("速率不对：%v", r.RateBps)
	}
	if r.BlockBytes == nil || *r.BlockBytes != 100 {
		t.Fatalf("块大小不对：%v", r.BlockBytes)
	}
}

func TestCounterReset(t *testing.T) {
	m := NewMeter()
	m.Window = 1
	t0 := time.Unix(100, 0)
	m.Update("k", 5000, 50, t0)
	r := m.Update("k", 100, 1, t0.Add(time.Second)) // 计数器回绕
	if !r.Reset || r.RateBps != nil {
		t.Fatal("计数器回绕应丢弃本轮样本")
	}
	// 回绕后的下一次应重新开始计算
	r2 := m.Update("k", 200, 2, t0.Add(2*time.Second))
	if r2.RateBps == nil {
		t.Fatal("回绕后应重新建立基线")
	}
}

func TestZeroPacketsNoBlock(t *testing.T) {
	m := NewMeter()
	m.Window = 1
	t0 := time.Unix(100, 0)
	m.Update("k", 0, 0, t0)
	r := m.Update("k", 1000, 0, t0.Add(time.Second))
	if r.RateBps == nil {
		t.Fatal("应有权率")
	}
	if r.BlockBytes != nil {
		t.Fatal("包数为 0 时不应给块大小")
	}
}

func TestSlidingAverage(t *testing.T) {
	m := NewMeter() // Window = 3
	t0 := time.Unix(100, 0)
	m.Update("k", 0, 0, t0)
	// 三轮速率分别是 8000 / 16000 / 24000 bps，滑动平均后应为 16000
	m.Update("k", 1000, 10, t0.Add(time.Second))
	m.Update("k", 3000, 30, t0.Add(2*time.Second))
	r := m.Update("k", 6000, 60, t0.Add(3*time.Second))
	if r.RateBps == nil || *r.RateBps != 16000 {
		t.Fatalf("滑动平均不对：%v", r.RateBps)
	}
}

func TestPrune(t *testing.T) {
	m := NewMeter()
	m.Update("a", 1, 1, time.Unix(1, 0))
	m.Update("b", 1, 1, time.Unix(1, 0))
	if m.Len() != 2 {
		t.Fatalf("应有 2 条流：%d", m.Len())
	}
	m.Prune(map[string]bool{"a": true})
	if m.Len() != 1 {
		t.Fatalf("清理后应剩 1 条：%d", m.Len())
	}
}
