// Package config 加载 Shadow 的运行配置。
//
// 优先级：命令行参数 > 环境变量 > 数据目录里的 config.json > 默认值。
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Network 一个要监控的 EasyTier 网络。
type Network struct {
	Name      string   `json:"name"`
	Secret    string   `json:"secret"`
	Peers     []string `json:"peers"`     // 引导对端，如 tcp://1.2.3.4:11010
	Instance  string   `json:"instance"`  // --instance-name，多网络时用于区分
	VirtualIP string   `json:"virtualIp"` // 可选，固定 -i
}

// Config 全量配置。
type Config struct {
	Listen  string `json:"listen"`  // HTTP 监听地址
	DataDir string `json:"dataDir"` // SQLite / GeoIP 库 / 初始密码文件
	WebRoot string `json:"webRoot"` // 静态前端目录

	// 内嵌 easytier-core / easytier-cli
	CoreBin    string `json:"coreBin"`
	CLIBin     string `json:"cliBin"`
	RPCPort    int    `json:"rpcPort"` // 全局单例 RPC 门户端口（仅本机）
	NoListener bool   `json:"noListener"`
	ManageCore bool   `json:"manageCore"` // false 时只采集外部已运行的 core

	// 中继策略：
	//   "off"（默认）Shadow 不替别人转发任何流量——转发白名单设成不可能匹配的
	//               网络名，并关闭 KCP/QUIC 转发与跨网络 RPC 转发；
	//   "local"     只转发本网络（不加白名单限制），仍关闭 KCP/QUIC 转发；
	//   "full"      完全交给 EasyTier 默认行为（会替全网转发，占带宽）。
	// 不管哪种策略，Shadow 都不建 TUN、不监听端口、不做子网代理/端口转发/出口节点。
	RelayPolicy string `json:"relayPolicy"`

	// 增强模式：其他节点暴露的 RPC（host:port），可选
	EnhancedRPCs []string `json:"enhancedRpcs"`

	PollMs        int `json:"pollMs"`     // 边采样周期
	SlowPollMs    int `json:"slowPollMs"` // 节点/拓扑周期
	OfflineRounds int `json:"offlineRounds"`

	// 数据保留
	RetainDays   int `json:"retainDays"`
	RetainSizeMB int `json:"retainSizeMB"`

	// 首次登录是否强制修改初始密码。默认 false：初始密码长期有效，
	// 需要更严时用 SHADOW_FORCE_PASSWORD_CHANGE=1 打开。
	ForcePasswordChange bool `json:"forcePasswordChange"`

	// 演示模式：没有 easytier 二进制时用内置演示数据跑通全链路
	Demo bool `json:"demo"`

	Networks []Network `json:"networks"`
}

// Default 返回默认配置。
func Default() *Config {
	return &Config{
		Listen:        "127.0.0.1:8787",
		DataDir:       "./shadow-data",
		WebRoot:       "./web",
		CoreBin:       "easytier-core",
		CLIBin:        "easytier-cli",
		RPCPort:       15888,
		NoListener:    true,
		ManageCore:    true,
		PollMs:        1000,
		SlowPollMs:    5000,
		OfflineRounds: 3,
		RetainDays:    7,
		RetainSizeMB:  512,
		RelayPolicy:   "off",
	}
}

// Load 读取配置。path 为空时只读环境变量与默认值。
func Load(path string) (*Config, error) {
	c := Default()
	if path != "" {
		raw, err := os.ReadFile(path)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("read config: %w", err)
		}
		if err == nil {
			if err := json.Unmarshal(raw, c); err != nil {
				return nil, fmt.Errorf("parse config %s: %w", path, err)
			}
		}
	}
	c.applyEnv()
	c.normalize()
	return c, nil
}

func envStr(k string, dst *string) {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		*dst = v
	}
}

func envInt(k string, dst *int) {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			*dst = n
		}
	}
}

func envBool(k string, dst *bool) {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if b, err := strconv.ParseBool(v); err == nil {
			*dst = b
		}
	}
}

func envList(k string) []string {
	v := strings.TrimSpace(os.Getenv(k))
	if v == "" {
		return nil
	}
	parts := strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' })
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func (c *Config) applyEnv() {
	envStr("SHADOW_LISTEN", &c.Listen)
	envStr("SHADOW_DATA_DIR", &c.DataDir)
	envStr("SHADOW_WEB_ROOT", &c.WebRoot)
	envStr("SHADOW_CORE_BIN", &c.CoreBin)
	envStr("SHADOW_CLI_BIN", &c.CLIBin)
	envInt("SHADOW_RPC_PORT", &c.RPCPort)
	envBool("SHADOW_NO_LISTENER", &c.NoListener)
	envBool("SHADOW_MANAGE_CORE", &c.ManageCore)
	envBool("SHADOW_DEMO", &c.Demo)
	envBool("SHADOW_FORCE_PASSWORD_CHANGE", &c.ForcePasswordChange)
	envInt("SHADOW_POLL_MS", &c.PollMs)
	envInt("SHADOW_SLOW_POLL_MS", &c.SlowPollMs)
	envInt("SHADOW_OFFLINE_ROUNDS", &c.OfflineRounds)
	envInt("SHADOW_RETAIN_DAYS", &c.RetainDays)
	envInt("SHADOW_RETAIN_SIZE_MB", &c.RetainSizeMB)
	envStr("SHADOW_RELAY_POLICY", &c.RelayPolicy)
	if v := envList("SHADOW_ENHANCED_RPCS"); v != nil {
		c.EnhancedRPCs = v
	}

	// 网络：SHADOW_NETWORK_NAME / SECRET / PEERS（单个网络的简写形式）
	name := strings.TrimSpace(os.Getenv("SHADOW_NETWORK_NAME"))
	secret := os.Getenv("SHADOW_NETWORK_SECRET")
	peers := envList("SHADOW_PEERS")
	if name != "" {
		c.Networks = []Network{{
			Name:     name,
			Secret:   secret,
			Peers:    peers,
			Instance: "easytier-shadow",
		}}
	} else if peers != nil {
		for i := range c.Networks {
			c.Networks[i].Peers = peers
		}
	}
}

func (c *Config) normalize() {
	if c.PollMs < 500 {
		c.PollMs = 500
	}
	if c.SlowPollMs < c.PollMs {
		c.SlowPollMs = c.PollMs
	}
	if c.OfflineRounds < 1 {
		c.OfflineRounds = 1
	}
	if c.RPCPort == 0 {
		c.RPCPort = 15888
	}
	if c.Listen == "" {
		c.Listen = "127.0.0.1:8787"
	}
	if c.DataDir == "" {
		c.DataDir = "./shadow-data"
	}
	// 网络实例名缺省时按序号生成，保证多网络可用一个 RPC 端口区分
	for i := range c.Networks {
		if c.Networks[i].Instance == "" {
			if len(c.Networks) == 1 {
				c.Networks[i].Instance = "easytier-shadow"
			} else {
				c.Networks[i].Instance = fmt.Sprintf("easytier-shadow-%d", i+1)
			}
		}
	}
	// 中继策略：默认不替别人转发
	switch strings.ToLower(strings.TrimSpace(c.RelayPolicy)) {
	case "", "off", "none", "no":
		c.RelayPolicy = "off"
	case "local":
		c.RelayPolicy = "local"
	case "full", "on":
		c.RelayPolicy = "full"
	default:
		c.RelayPolicy = "off"
	}
}

// DBPath SQLite 文件路径。
func (c *Config) DBPath() string { return filepath.Join(c.DataDir, "shadow.db") }

// EnsureDataDir 创建数据目录。
func (c *Config) EnsureDataDir() error { return os.MkdirAll(c.DataDir, 0o700) }

// RPCAddr 本机 RPC 门户地址。
func (c *Config) RPCAddr() string { return fmt.Sprintf("127.0.0.1:%d", c.RPCPort) }
