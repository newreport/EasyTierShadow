// Package flow 把累计计数器差分成速率与平均块大小。
//
//	rate_bps    = Δbytes × 8 / Δt
//	block_bytes = Δbytes / Δpackets
//
// 规则（docs/02 §4.4 / §4.5）：
//   - 首次采样无前值 → 不给速率（不是 0），界面不画粒子
//   - 计数器回绕或进程重启（bytes 变小）→ 丢弃本次样本，标记 counter_reset
//   - 速率做 3 点滑动平均，抑制抖动
//   - 窗口内包数为 0 → 本轮不给块大小（返回 nil，前端按速率估算并标注）
package flow

import (
	"sync"
	"time"
)

type sample struct {
	bytes   uint64
	packets uint64
	ts      time.Time
}

// Result 一个方向的差分结果。
type Result struct {
	RateBps    *float64 // nil = 本轮无有效速率
	PktsPerSec *float64
	BlockBytes *float64 // nil = 拿不到包数
	BytesTotal uint64
	Packets    uint64
	Reset      bool // 计数器回绕/重启，本轮样本作废
}

// Meter 维护每个有向流的上一轮样本。
type Meter struct {
	mu    sync.Mutex
	prev  map[string]sample
	rates map[string][]float64
	// Window 滑动平均点数，0 表示不做平均。
	Window int
	// MinDt 小于该间隔的样本视为同一轮，忽略（避免 fork 抖动造成速率尖峰）。
	MinDt time.Duration
}

func NewMeter() *Meter {
	return &Meter{
		prev:   map[string]sample{},
		rates:  map[string][]float64{},
		Window: 3,
		MinDt:  200 * time.Millisecond,
	}
}

// Update 送入一轮新的累计计数，返回差分结果。
func (m *Meter) Update(key string, bytes, packets uint64, ts time.Time) Result {
	m.mu.Lock()
	defer m.mu.Unlock()

	res := Result{BytesTotal: bytes, Packets: packets}
	p, ok := m.prev[key]
	if !ok {
		m.prev[key] = sample{bytes: bytes, packets: packets, ts: ts}
		return res // 首次：无速率
	}
	if bytes < p.bytes || packets < p.packets {
		// 计数器回绕或对端进程重启：丢弃本轮，重置基线
		m.prev[key] = sample{bytes: bytes, packets: packets, ts: ts}
		delete(m.rates, key)
		res.Reset = true
		return res
	}
	dt := ts.Sub(p.ts)
	if dt < m.MinDt {
		return res // 间隔太短，忽略本轮（不更新基线）
	}

	dBytes := bytes - p.bytes
	dPkts := packets - p.packets
	m.prev[key] = sample{bytes: bytes, packets: packets, ts: ts}

	rate := float64(dBytes) * 8 / dt.Seconds()
	pkts := float64(dPkts) / dt.Seconds()

	if m.Window > 1 {
		h := append(m.rates[key], rate)
		if len(h) > m.Window {
			h = h[len(h)-m.Window:]
		}
		m.rates[key] = h
		var sum float64
		for _, v := range h {
			sum += v
		}
		rate = sum / float64(len(h))
	} else {
		m.rates[key] = []float64{rate}
	}

	res.RateBps = &rate
	res.PktsPerSec = &pkts
	if dPkts > 0 {
		b := float64(dBytes) / float64(dPkts)
		res.BlockBytes = &b
	}
	return res
}

// Forget 丢掉某个流的基线（节点离线 / 边消失时调用，避免长时间空窗后第一轮算出假速率）。
func (m *Meter) Forget(key string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.prev, key)
	delete(m.rates, key)
}

// Prune 只保留 alive 里的 key，回收已消失的流。
func (m *Meter) Prune(alive map[string]bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k := range m.prev {
		if !alive[k] {
			delete(m.prev, k)
			delete(m.rates, k)
		}
	}
}

// Len 当前跟踪的流数量（测试 / 状态展示用）。
func (m *Meter) Len() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.prev)
}
