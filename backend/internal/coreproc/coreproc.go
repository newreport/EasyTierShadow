// Package coreproc 管理随包分发的 easytier-core 子进程。
//
// Shadow 的监控实例约束（docs/01 §4）：
//
//	--no-tun        不建虚拟网卡，不接管任何流量
//	--no-listener   不监听端口，只主动连对端
//	-r 127.0.0.1:PORT  管理接口仅本机可访问
//	中继策略默认 off：不替其他节点转发任何流量（见 Args）
//	不配置子网代理 / 端口转发 / 出口节点 / VPN Portal
//
// 崩溃自动重启（指数退避），状态上报给前端。
package coreproc

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"easytier-shadow/internal/config"
)

// Status 进程状态。
type Status struct {
	Running   bool      `json:"running"`
	PID       int       `json:"pid"`
	Restarts  int       `json:"restarts"`
	LastStart time.Time `json:"lastStart"`
	LastExit  string    `json:"lastExit"`
	Args      []string  `json:"args"`
	Logs      []string  `json:"logs"`
}

// Manager 一个网络的 core 进程。
type Manager struct {
	cfg     *config.Config
	net     config.Network
	logRing []string

	mu        sync.Mutex
	cmd       *exec.Cmd
	running   bool
	restarts  int
	lastExit  string
	lastStart time.Time
	cancel    context.CancelFunc
}

func New(cfg *config.Config, net config.Network) *Manager {
	return &Manager{cfg: cfg, net: net}
}

// Args 构造启动参数。
func (m *Manager) Args() []string {
	args := []string{
		"--instance-name", m.net.Instance,
		"--network-name", m.net.Name,
		"--network-secret", m.net.Secret,
		"--hostname", "shadow-" + shortID(m.net.Instance),
		"--no-tun",
		"-r", m.cfg.RPCAddr(),
	}
	if m.cfg.NoListener {
		args = append(args, "--no-listener")
	}
	if m.net.VirtualIP != "" {
		args = append(args, "-i", m.net.VirtualIP)
	}
	for _, p := range m.net.Peers {
		args = append(args, "-p", p)
	}

	// 中继限制（docs/01 §4「零侵入」）：Shadow 只做监控，不替别人转发流量。
	//
	//   off   转发白名单给空 → EasyTier 直接禁用转发（feature_flag.avoid_relay_data=true）
	//   local 不设白名单（本网络可转发），但仍关闭 KCP/QUIC 代理转发
	//   full  完全交给 EasyTier 默认行为
	//
	// 注意：--relay-network-whitelist 是「可选多值」参数，空值会吞掉后面的参数，
	// 所以必须放在整条参数列表的最后。
	switch m.cfg.RelayPolicy {
	case "full":
		// 不加任何限制
	case "local":
		args = append(args,
			"--disable-relay-kcp", "true",
			"--disable-relay-quic", "true",
		)
	default: // off
		args = append(args,
			"--disable-relay-kcp", "true",
			"--disable-relay-quic", "true",
			"--relay-all-peer-rpc", "false",
			"--relay-network-whitelist",
		)
	}
	return args
}

func shortID(s string) string {
	if len(s) > 6 {
		return s[len(s)-6:]
	}
	return s
}

// Start 启动并守护进程，直到 ctx 取消。
func (m *Manager) Start(ctx context.Context) error {
	if m.cfg.CoreBin == "" {
		return errors.New("未配置 easytier-core 路径")
	}
	if _, err := exec.LookPath(m.cfg.CoreBin); err != nil {
		return fmt.Errorf("找不到 easytier-core：%w", err)
	}
	ctx, cancel := context.WithCancel(ctx)
	m.mu.Lock()
	m.cancel = cancel
	m.mu.Unlock()

	go m.supervise(ctx)
	return nil
}

func (m *Manager) supervise(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		err := m.runOnce(ctx)
		m.mu.Lock()
		m.running = false
		if err != nil {
			m.lastExit = err.Error()
		}
		m.restarts++
		m.mu.Unlock()

		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 30*time.Second {
			backoff *= 2
		}
	}
}

func (m *Manager) runOnce(ctx context.Context) error {
	args := m.Args()
	cmd := exec.CommandContext(ctx, m.cfg.CoreBin, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	m.mu.Lock()
	m.cmd = cmd
	m.running = true
	m.lastStart = time.Now()
	m.mu.Unlock()

	go m.drain(stdout)
	go m.drain(stderr)

	err = cmd.Wait()
	if ctx.Err() != nil {
		return nil // 正常停止
	}
	return err
}

func (m *Manager) drain(r io.Reader) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := sc.Text()
		m.mu.Lock()
		m.logRing = append(m.logRing, line)
		if len(m.logRing) > 200 {
			m.logRing = m.logRing[len(m.logRing)-200:]
		}
		m.mu.Unlock()
	}
}

// Stop 停止进程。
func (m *Manager) Stop() {
	m.mu.Lock()
	cancel := m.cancel
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	m.mu.Lock()
	m.running = false
	m.mu.Unlock()
}

// Snapshot 当前状态。命令行与日志里的网络密钥会被脱敏，
// 因为这份状态会经 /api/status 交给前端。
func (m *Manager) Snapshot() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := Status{
		Running:   m.running,
		Restarts:  m.restarts,
		LastStart: m.lastStart,
		LastExit:  m.redact(m.lastExit),
		Args:      m.redactArgs(m.Args()),
	}
	if m.cmd != nil && m.cmd.Process != nil {
		st.PID = m.cmd.Process.Pid
	}
	if len(m.logRing) > 40 {
		st.Logs = append([]string(nil), m.logRing[len(m.logRing)-40:]...)
	} else {
		st.Logs = append([]string(nil), m.logRing...)
	}
	for i := range st.Logs {
		st.Logs[i] = m.redact(st.Logs[i])
	}
	return st
}

// redact 把网络密钥从任意文本里抹掉。
func (m *Manager) redact(s string) string {
	if m.net.Secret == "" || s == "" {
		return s
	}
	return strings.ReplaceAll(s, m.net.Secret, "***")
}

// redactArgs 脱敏参数列表：--network-secret 的值直接换成 ***。
func (m *Manager) redactArgs(args []string) []string {
	out := make([]string, len(args))
	for i, a := range args {
		if i > 0 && args[i-1] == "--network-secret" {
			out[i] = "***"
			continue
		}
		out[i] = m.redact(a)
	}
	return out
}

// Available 二进制是否存在。
func Available(bin string) bool {
	if bin == "" {
		return false
	}
	if _, err := os.Stat(bin); err == nil {
		return true
	}
	_, err := exec.LookPath(bin)
	return err == nil
}
