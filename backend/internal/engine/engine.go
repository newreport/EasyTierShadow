// Package engine 把采集、拓扑、存储、广播串成一条流水线。
//
// 每个网络一个 runtime：
//
//	快轮（PollMs，默认 1s）  只取边 → 速率 / 块大小 → 快照 → WebSocket
//	慢轮（SlowPollMs，5s）   取节点清单 + 拓扑 + 边 → 身份归一 / 离线判定 / 事件
//	历史写入（HistoryMs，10s）落一条采样到 SQLite（避免 1s × 边数 把库撑爆）
package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"easytier-shadow/internal/collector"
	"easytier-shadow/internal/config"
	"easytier-shadow/internal/coreproc"
	"easytier-shadow/internal/geo"
	"easytier-shadow/internal/hub"
	"easytier-shadow/internal/model"
	"easytier-shadow/internal/store"
	"easytier-shadow/internal/topo"
)

// HistoryMs 历史采样落库间隔（毫秒）。
const HistoryMs = 10000

// settingEnhanced 界面上登记的增强节点列表（JSON 数组）存在 settings 表的哪个键。
const settingEnhanced = "enhancedRpcs"

// MaxEnhancedRPCs 最多允许登记多少个增强节点。
const MaxEnhancedRPCs = 64

type runtime struct {
	id    string
	name  string
	src   collector.Source
	topo  *topo.Builder
	core  *coreproc.Manager
	last  *model.Snapshot
	lastW time.Time
	err   string

	cliVersion  string
	coreVersion string
}

// Engine 流水线。
type Engine struct {
	cfg   *config.Config
	st    *store.Store
	hub   *hub.Hub
	geo   *geo.Resolver
	mu    sync.RWMutex
	nets  map[string]*runtime
	order []string

	// baseEnhanced 启动配置里的增强节点（环境变量 / config.json），
	// 界面上「恢复为启动配置」时回到这一份。
	baseEnhanced   []string
	enhancedFromUI bool
}

// New 构造引擎。
func New(cfg *config.Config, st *store.Store, h *hub.Hub, g *geo.Resolver) *Engine {
	base := make([]string, len(cfg.EnhancedRPCs))
	copy(base, cfg.EnhancedRPCs)
	return &Engine{cfg: cfg, st: st, hub: h, geo: g, nets: map[string]*runtime{}, baseEnhanced: base}
}

// Start 启动所有网络的采集循环。
func (e *Engine) Start(ctx context.Context) error {
	if len(e.cfg.Networks) == 0 && !e.cfg.Demo {
		return fmt.Errorf("没有配置任何网络（SHADOW_NETWORK_NAME 或 config.json 的 networks）")
	}

	// 界面上登记过增强节点就以界面为准；没登记过才用启动配置里的初始列表。
	if list, ok := e.storedEnhanced(); ok {
		e.mu.Lock()
		e.cfg.EnhancedRPCs = list
		e.enhancedFromUI = true
		e.mu.Unlock()
	}

	nets := e.cfg.Networks
	if e.cfg.Demo {
		// 演示模式：两个内置网络，对应原型里的 demo-net / full-rpc-net
		nets = []config.Network{
			{Name: "demo-net", Instance: "demo-net"},
			{Name: "full-rpc-net", Instance: "full-rpc-net"},
		}
	}

	for _, n := range nets {
		rt, err := e.newRuntime(n)
		if err != nil {
			return err
		}
		e.mu.Lock()
		e.nets[rt.id] = rt
		e.order = append(e.order, rt.id)
		e.mu.Unlock()

		if e.cfg.ManageCore && !e.cfg.Demo {
			if err := rt.core.Start(ctx); err != nil {
				log.Printf("[core] %s 启动失败：%v", rt.id, err)
			}
		}
		go e.loop(ctx, rt)
	}

	go e.pruneLoop(ctx)
	return nil
}

func (e *Engine) newRuntime(n config.Network) (*runtime, error) {
	var src collector.Source
	var core *coreproc.Manager

	if e.cfg.Demo {
		seed := int64(1)
		if n.Name == "full-rpc-net" {
			seed = 2
		}
		dm := collector.NewDemo(seed)
		src = dm
		// 演示模式没有 GeoIP 库，直接用演示数据自带的坐标
		if e.geo != nil {
			for ip, pt := range dm.GeoTable() {
				e.geo.SetOverride(ip, pt.Lat, pt.Lon, pt.City, "")
			}
		}
	} else {
		cli := &collector.CLI{
			Bin:      e.cfg.CLIBin,
			RPCAddr:  e.cfg.RPCAddr(),
			Instance: n.Instance,
			Timeout:  4 * time.Second,
		}
		cli.SetEnhanced(e.cfg.EnhancedRPCs)
		src = cli
		core = coreproc.New(e.cfg, n)
	}

	rt := &runtime{
		id:   n.Instance,
		name: n.Name,
		src:  src,
		topo: topo.New(n.Instance, e.cfg.OfflineRounds, e.st, e.geo),
		core: core,
	}
	if cli, ok := src.(*collector.CLI); ok {
		rt.cliVersion = cli.Version()
	}
	return rt, nil
}

func (e *Engine) loop(ctx context.Context, rt *runtime) {
	fast := time.Duration(e.cfg.PollMs) * time.Millisecond
	slow := time.Duration(e.cfg.SlowPollMs) * time.Millisecond
	hist := time.Duration(HistoryMs) * time.Millisecond

	tFast := time.NewTicker(fast)
	tSlow := time.NewTicker(slow)
	defer tFast.Stop()
	defer tSlow.Stop()

	full := true // 首轮必须完整
	for {
		select {
		case <-ctx.Done():
			return
		case <-tSlow.C:
			full = true
		case <-tFast.C:
		}

		var raw *collector.RawSnapshot
		var err error
		if full {
			raw, err = rt.src.Snapshot()
			if raw != nil {
				raw.Full = true
			}
		} else if fs, ok := rt.src.(collector.FastSource); ok {
			var reps []collector.RawReport
			reps, err = fs.Edges()
			raw = &collector.RawSnapshot{Ts: time.Now().Unix(), Reports: reps}
		} else {
			raw, err = rt.src.Snapshot()
			if raw != nil {
				raw.Full = true
			}
		}
		if err != nil && raw == nil {
			e.setErr(rt, err.Error())
			continue
		}
		if raw == nil {
			continue
		}
		full = false

		snap, events := rt.topo.Apply(raw)
		if raw.HasSelf && raw.Self.Version != "" {
			e.mu.Lock()
			rt.coreVersion = raw.Self.Version
			e.mu.Unlock()
		}
		e.finish(rt, snap, events, hist)
	}
}

func (e *Engine) finish(rt *runtime, snap *model.Snapshot, events []model.Event, hist time.Duration) {
	// 补上 core 进程状态
	if rt.core != nil {
		st := rt.core.Snapshot()
		snap.Source.CoreRunning = st.Running
		snap.Source.LastError = st.LastExit
	}

	e.mu.Lock()
	snap.Source.CLIVersion = rt.cliVersion
	if rt.coreVersion != "" {
		snap.Source.CoreVersion = rt.coreVersion
	}
	rt.last = snap
	rt.err = ""
	e.mu.Unlock()

	e.hub.Publish(snap)

	if len(events) > 0 {
		if err := e.st.WriteEvents(rt.id, events); err != nil {
			log.Printf("[store] 写事件失败：%v", err)
		}
	}

	// 历史采样按固定间隔落库，避免 1s × 边数 把 SQLite 撑爆
	e.mu.Lock()
	due := time.Since(rt.lastW) >= hist || rt.lastW.IsZero()
	if due {
		rt.lastW = time.Now()
	}
	e.mu.Unlock()
	if due {
		if err := e.st.UpsertNodes(rt.id, snap.Nodes); err != nil {
			log.Printf("[store] 写节点失败：%v", err)
		}
		if err := e.st.UpsertEdges(rt.id, snap.Edges, snap.Ts); err != nil {
			log.Printf("[store] 写边表失败：%v", err)
		}
		if err := e.st.WriteSamples(snap); err != nil {
			log.Printf("[store] 写采样失败：%v", err)
		}
	}
}

func (e *Engine) setErr(rt *runtime, msg string) {
	e.mu.Lock()
	rt.err = msg
	e.mu.Unlock()
	log.Printf("[collect] %s: %s", rt.id, msg)
}

func (e *Engine) pruneLoop(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			n, err := e.st.Prune(e.cfg.DBPath(), e.cfg.RetainDays, e.cfg.RetainSizeMB)
			if err != nil {
				log.Printf("[store] 清理失败：%v", err)
			} else if n > 0 {
				log.Printf("[store] 清理了 %d 行历史", n)
			}
		}
	}
}

/* ================================================================
 * 查询接口（给 api 层用）
 * ================================================================ */

// Snapshot 取某个网络最近一帧。network 为空时取第一个。
func (e *Engine) Snapshot(network string) (*model.Snapshot, bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()
	rt := e.pick(network)
	if rt == nil || rt.last == nil {
		return nil, false
	}
	return rt.last, true
}

func (e *Engine) pick(network string) *runtime {
	if network != "" {
		if rt, ok := e.nets[network]; ok {
			return rt
		}
	}
	if len(e.order) > 0 {
		return e.nets[e.order[0]]
	}
	return nil
}

// Networks 网络列表（下拉用）。
func (e *Engine) Networks() []model.NetworkInfo {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]model.NetworkInfo, 0, len(e.order))
	for _, id := range e.order {
		rt := e.nets[id]
		info := model.NetworkInfo{ID: id, Name: rt.name}
		if rt.last != nil {
			info.Nodes = rt.last.Metrics.Nodes
			info.Online = rt.last.Metrics.Online
			if len(rt.last.Nodes) > 0 {
				info.Virtual = rt.last.Nodes[0].IPv4
			}
		}
		out = append(out, info)
	}
	return out
}

// Health 采集器健康状态。
type Health struct {
	Network     string           `json:"network"`
	Source      string           `json:"source"`
	LastError   string           `json:"lastError"`
	Core        *coreproc.Status `json:"core,omitempty"`
	Geo         map[string]bool  `json:"geo"`
	Subscribers int              `json:"subscribers"`
	Store       store.Stats      `json:"store"`
	Retain      map[string]int   `json:"retain"`
	Warnings    []string         `json:"warnings"`
	// RelayPolicy 中继策略：off / local / full
	RelayPolicy string `json:"relayPolicy"`
	// Enhanced 已配置的增强节点 RPC 地址
	Enhanced []string `json:"enhanced"`
	// EnhancedSource 列表来源："ui"（界面登记）或 "startup"（环境变量 / 配置文件）
	EnhancedSource string `json:"enhancedSource"`
}

// Status 汇总状态。
func (e *Engine) Status() []Health {
	e.mu.RLock()
	defer e.mu.RUnlock()
	var out []Health
	qq, mm, pl := false, false, false
	if e.geo != nil {
		qq, mm, pl = e.geo.Available()
	}
	src := "startup"
	if e.enhancedFromUI {
		src = "ui"
	}
	for _, id := range e.order {
		rt := e.nets[id]
		h := Health{
			Network:        id,
			Source:         rt.src.Name(),
			LastError:      rt.err,
			Geo:            map[string]bool{"qqwry": qq, "mmdb": mm, "places": pl},
			Subscribers:    e.hub.Count(),
			Store:          e.st.Stats(e.cfg.DBPath()),
			Retain:         map[string]int{"days": e.cfg.RetainDays, "sizeMB": e.cfg.RetainSizeMB},
			RelayPolicy:    e.cfg.RelayPolicy,
			Enhanced:       append([]string(nil), e.cfg.EnhancedRPCs...),
			EnhancedSource: src,
		}
		if rt.core != nil {
			st := rt.core.Snapshot()
			h.Core = &st
		}
		if rt.last != nil {
			h.Warnings = rt.last.Source.Warnings
		}
		out = append(out, h)
	}
	return out
}

// Stop 停止所有子进程。
func (e *Engine) Stop() {
	e.mu.RLock()
	defer e.mu.RUnlock()
	for _, rt := range e.nets {
		if rt.core != nil {
			rt.core.Stop()
		}
		if rt.src != nil {
			_ = rt.src.Close()
		}
	}
}

// NormalizeNetwork 把网络名 / 实例名都归一到实例名。
func (e *Engine) NormalizeNetwork(s string) string {
	s = strings.TrimSpace(s)
	e.mu.RLock()
	defer e.mu.RUnlock()
	if _, ok := e.nets[s]; ok {
		return s
	}
	for id, rt := range e.nets {
		if rt.name == s {
			return id
		}
	}
	return s
}

// ResolveNetwork 写操作用：名字归一；为空时回落到默认（第一个）网络。
// 直接用 NormalizeNetwork 时，空 network 会原样返回 ""，写库会静默命中 0 行
// （前端还没拿到网络列表时清除手工位置就会「成功但没生效」）。
// 非空且未知时原样返回，由调用方按「未命中」处理，不猜网络。
func (e *Engine) ResolveNetwork(s string) string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	id := strings.TrimSpace(s)
	if id == "" {
		if len(e.order) == 0 {
			return ""
		}
		return e.order[0]
	}
	if _, ok := e.nets[id]; ok {
		return id
	}
	for k, rt := range e.nets {
		if rt.name == id {
			return k
		}
	}
	return id
}

/* ================================================================
 * 增强节点（客户机开放 RPC）——界面上登记，立即生效
 * ================================================================ */

// NormalizeEnhancedAddr 校验并归一一个增强节点地址（host:port）。
// 允许带 tcp:// 之类的前缀，端口必须是 1~65535。
func NormalizeEnhancedAddr(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", errors.New("地址为空")
	}
	if i := strings.Index(s, "://"); i >= 0 {
		s = s[i+3:]
	}
	if strings.ContainsAny(s, " \t\r\n,") {
		return "", fmt.Errorf("地址里不能有空格或逗号：%s", s)
	}
	host, port, err := net.SplitHostPort(s)
	if err != nil {
		return "", fmt.Errorf("格式应为 IP:端口，例如 203.0.113.10:15888（%s）", s)
	}
	host = strings.TrimSpace(strings.Trim(host, "[]"))
	if host == "" {
		return "", fmt.Errorf("缺少 IP 或主机名：%s", s)
	}
	p, err := strconv.Atoi(port)
	if err != nil || p < 1 || p > 65535 {
		return "", fmt.Errorf("端口不合法：%s", port)
	}
	return net.JoinHostPort(host, strconv.Itoa(p)), nil
}

// NormalizeEnhancedRPCs 归一整个列表：去重、校验数量上限。
func NormalizeEnhancedRPCs(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, raw := range in {
		a, err := NormalizeEnhancedAddr(raw)
		if err != nil {
			return nil, err
		}
		if seen[a] {
			continue
		}
		seen[a] = true
		out = append(out, a)
	}
	if len(out) > MaxEnhancedRPCs {
		return nil, fmt.Errorf("最多登记 %d 个节点", MaxEnhancedRPCs)
	}
	return out, nil
}

// storedEnhanced 读界面上登记过的列表；第二个返回值表示「有没有登记过」。
func (e *Engine) storedEnhanced() ([]string, bool) {
	v := strings.TrimSpace(e.st.GetSetting(settingEnhanced, ""))
	if v == "" {
		return nil, false
	}
	var list []string
	if err := json.Unmarshal([]byte(v), &list); err != nil {
		log.Printf("[enhanced] 解析已保存的列表失败，按未登记处理：%v", err)
		return nil, false
	}
	if list == nil {
		list = []string{}
	}
	return list, true
}

// EnhancedRPCs 当前生效的增强节点列表（副本，永不为 nil，JSON 里是 []）。
func (e *Engine) EnhancedRPCs() []string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]string, len(e.cfg.EnhancedRPCs))
	copy(out, e.cfg.EnhancedRPCs)
	return out
}

// EnhancedSource 列表来源："ui" 或 "startup"。
func (e *Engine) EnhancedSource() string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	if e.enhancedFromUI {
		return "ui"
	}
	return "startup"
}

// SetEnhancedRPCs 界面上保存：落库 + 立刻对所有采集器生效（不用重启）。
func (e *Engine) SetEnhancedRPCs(list []string) error {
	raw, err := json.Marshal(list)
	if err != nil {
		return err
	}
	if err := e.st.SetSetting(settingEnhanced, string(raw)); err != nil {
		return err
	}
	e.applyEnhanced(list, true)
	return nil
}

// ResetEnhancedRPCs 删掉界面登记，回到启动配置（环境变量 / config.json）。
func (e *Engine) ResetEnhancedRPCs() error {
	if err := e.st.DeleteSetting(settingEnhanced); err != nil {
		return err
	}
	e.applyEnhanced(append([]string(nil), e.baseEnhanced...), false)
	return nil
}

func (e *Engine) applyEnhanced(list []string, fromUI bool) {
	e.mu.Lock()
	e.cfg.EnhancedRPCs = append([]string(nil), list...)
	e.enhancedFromUI = fromUI
	clis := make([]*collector.CLI, 0, len(e.nets))
	for _, rt := range e.nets {
		if cli, ok := rt.src.(*collector.CLI); ok {
			clis = append(clis, cli)
		}
	}
	e.mu.Unlock()
	for _, cli := range clis {
		cli.SetEnhanced(list)
	}
}

// ProbeEnhanced 立刻试连一个地址（不必先登记）。第二个返回值表示有没有可用的采集器。
func (e *Engine) ProbeEnhanced(addr string) (collector.ProbeResult, bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()
	for _, rt := range e.nets {
		if cli, ok := rt.src.(*collector.CLI); ok {
			return cli.Probe(addr), true
		}
	}
	return collector.ProbeResult{}, false
}

// EnhancedErrors 最近一轮采集里各增强节点的报错（地址 → 错误文本）。
// 采集成功时没有记录，界面据此显示「可读 / 连不上」。
func (e *Engine) EnhancedErrors() map[string]string {
	out := map[string]string{}
	e.mu.RLock()
	defer e.mu.RUnlock()
	const prefix = "enhanced "
	for _, rt := range e.nets {
		if rt.last == nil {
			continue
		}
		for _, w := range rt.last.Source.Warnings {
			if !strings.HasPrefix(w, prefix) {
				continue
			}
			rest := w[len(prefix):]
			if i := strings.Index(rest, ": "); i > 0 {
				out[rest[:i]] = rest[i+2:]
			}
		}
	}
	return out
}
