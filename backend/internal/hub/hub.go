// Package hub 快照广播中心：把最新一帧推给所有 WebSocket 客户端。
package hub

import (
	"encoding/json"
	"sync"
	"time"
)

// Client 一个订阅者。
type Client struct {
	Send chan []byte
	// Dropped 统计因为客户端消费太慢而丢掉的帧数。
	Dropped int64
}

// Hub 广播中心。
type Hub struct {
	mu      sync.RWMutex
	clients map[*Client]struct{}
	last    []byte
}

func New() *Hub { return &Hub{clients: map[*Client]struct{}{}} }

// Subscribe 注册一个客户端，并立刻拿到最近一帧（如果有）。
func (h *Hub) Subscribe() (*Client, []byte) {
	c := &Client{Send: make(chan []byte, 8)}
	h.mu.Lock()
	h.clients[c] = struct{}{}
	last := h.last
	h.mu.Unlock()
	return c, last
}

func (h *Hub) Unsubscribe(c *Client) {
	h.mu.Lock()
	if _, ok := h.clients[c]; ok {
		delete(h.clients, c)
		close(c.Send)
	}
	h.mu.Unlock()
}

// Publish 广播一帧。客户端消费太慢时丢帧而不是阻塞采集。
func (h *Hub) Publish(v any) {
	raw, err := json.Marshal(v)
	if err != nil {
		return
	}
	h.mu.Lock()
	h.last = raw
	clients := make([]*Client, 0, len(h.clients))
	for c := range h.clients {
		clients = append(clients, c)
	}
	h.mu.Unlock()

	for _, c := range clients {
		select {
		case c.Send <- raw:
		default:
			c.Dropped++
		}
	}
}

// Count 当前订阅者数量。
func (h *Hub) Count() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

// Ping 周期心跳文本（让中间代理不要掐断空闲连接）。
func Ping() []byte {
	b, _ := json.Marshal(map[string]any{"type": "ping", "ts": time.Now().Unix()})
	return b
}
