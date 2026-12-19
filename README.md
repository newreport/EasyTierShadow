# EasyTier Shadow

> **只读的 EasyTier 网络监控大屏** —— 以普通节点身份加入一个已存在的 EasyTier 网络，
> 不改动网络里的任何其他节点，采集全网拓扑与节点信息，在可拖动的暗色 3D 地球上
> 把「谁和谁连着、连得好不好、有没有流量」画出来。

[![License: MIT](https://img.shields.io/badge/License-MIT-00E5FF.svg)](LICENSE)
![Go](https://img.shields.io/badge/Go-1.26%2B-00ADD8.svg)
![EasyTier](https://img.shields.io/badge/EasyTier-v2.6.4%20实测-00E5FF.svg)

![全球视图](docs/screenshots/globe.png)

| 心跳带与传输律动 | 历史统计 |
|---|---|
| ![心跳](docs/screenshots/heartbeat.png) | ![历史](docs/screenshots/history.png) |

> 以上截图来自内置演示数据（`-demo`），不含任何真实网络信息。

## 它是什么

- **零侵入**：部署主机之外，其他节点不加参数、不装 agent。Shadow 自己以
  `--no-tun --no-listener` 加入网络，只读不转发。
- **全网拓扑**：任意两节点之间是否有直连、每条直连的延迟，全网都能画出来。
- **节点画像**：虚拟 IP、主机名、版本、NAT 类型、公网 IP、监听端口、地理定位。
- **流量可视化**：有流量数据的边上按「实测速率 × 距离」跑传输点，点的速度走物理模型
  （单向时延 = max(距离 ÷ 光纤光速, 实测延迟 ÷ 2)），点的大小按实测块大小加权。
- **地球下方的心跳带**：每对节点一条很淡的折线波动，与传输线一一对应，
  选中 / 悬停节点时只显示相关条目。
- **可回溯**：SQLite 落盘，历史面板提供流量趋势、延迟趋势、连接类型分布、在线时长与事件。
- **多网络**：一个进程可同时监控多个 EasyTier 网络，顶部下拉切换。
- **9 种语言**：简体中文 / English / 日本語 / Français / 한국어 / Deutsch / Español / Italiano / فارسی（RTL）。

**不做**的事：不建 TUN、不做子网代理 / 端口转发 / 出口节点、不下发配置、不管理节点、不采集 MAC 地址。

## 快速开始

### 0. 准备

- Go 1.26+（仅从源码构建时需要）
- Python 3（仅构建前端时需要）
- [EasyTier](https://github.com/EasyTier/EasyTier) v2.6.x 的 `easytier-core` / `easytier-cli`
  （接入真实网络时需要；仓库不附带二进制，见 [第三方组件](#第三方组件)）

```bash
git clone https://github.com/newreport/EasyTierShadow.git
cd EasyTierShadow

# 构建前端（生成单文件 prototype/index.html）
python prototype/build.py

# 构建后端
cd backend && go build -o shadow-serve ./cmd/shadow-serve && cd ..
```

### 1. 演示模式（不需要 EasyTier）

```bash
./backend/shadow-serve -demo -web-root ./prototype
# 打开 http://127.0.0.1:8787
```

内置确定性演示数据会把「采集 → 合并 → 速率 → 存储 → API → 前端」整条链路跑通，
速率与块大小由计数器差分真实算出，不是写死的数字。

### 2. 接入真实网络

把 `easytier-core` / `easytier-cli` 放到 `third_party/easytier/`（或用 `SHADOW_CORE_BIN` /
`SHADOW_CLI_BIN` 指定路径），然后用环境变量或配置文件给出网络信息：

```bash
export SHADOW_NETWORK_NAME=my-network
export SHADOW_NETWORK_SECRET=my-secret
export SHADOW_PEERS=tcp://1.2.3.4:11010        # 引导对端，逗号分隔
export SHADOW_CORE_BIN=./third_party/easytier/easytier-core
export SHADOW_CLI_BIN=./third_party/easytier/easytier-cli

./backend/shadow-serve -web-root ./prototype
```

或使用配置文件（多网络时必须用配置文件）：

```bash
cp packaging/shadow.example.json shadow.json   # 按需修改 networks[]
./backend/shadow-serve -config shadow.json -web-root ./prototype
```

**首次启动**会创建管理员账号 `admin`，初始密码打印在日志里，同时写入
`<dataDir>/shadow-initial-password.txt`。默认**不强制改密**（长期有效）；
需要更严格时设置 `SHADOW_FORCE_PASSWORD_CHANGE=1`。

### 3. Docker

```bash
docker build -f packaging/Dockerfile -t easytier-shadow:latest .
docker compose -f packaging/docker-compose.yml up -d
```

镜像以非 root 用户（uid 10001）运行，不需要 `NET_ADMIN`、不建 TUN；数据目录挂载到 `/data`。
GeoIP 库（`qqwry.dat` / `GeoLite2-City.mmdb`）因许可限制不打进镜像，自行挂载即可被自动识别。

## 配置

优先级：**命令行参数 > `SHADOW_*` 环境变量 > `config.json` > 默认值**。

| 配置项 | 环境变量 | 默认 | 说明 |
|---|---|---|---|
| `listen` | `SHADOW_LISTEN` | `127.0.0.1:8787` | Web（页面 + API + WebSocket）监听地址 |
| `dataDir` | `SHADOW_DATA_DIR` | `./shadow-data` | SQLite、GeoIP 库、初始密码文件 |
| `webRoot` | `SHADOW_WEB_ROOT` | `./web` | 静态前端目录（内含 `index.html`） |
| `coreBin` / `cliBin` | `SHADOW_CORE_BIN` / `SHADOW_CLI_BIN` | `easytier-core` / `easytier-cli` | EasyTier 二进制路径 |
| `rpcPort` | `SHADOW_RPC_PORT` | `15888` | 本机 RPC 门户端口（仅本机可访问） |
| `noListener` | `SHADOW_NO_LISTENER` | `true` | 不监听对外端口 |
| `manageCore` | `SHADOW_MANAGE_CORE` | `true` | `false` 时只采集已在运行的 core |
| `relayPolicy` | `SHADOW_RELAY_POLICY` | `off` | `off` 不替别人转发 / `local` 只转发本网络 / `full` 交给 EasyTier 默认 |
| `enhancedRpcs` | `SHADOW_ENHANCED_RPCS` | 空 | 增强节点初始值（界面登记后以界面为准） |
| `pollMs` / `slowPollMs` | `SHADOW_POLL_MS` / `SHADOW_SLOW_POLL_MS` | `1000` / `5000` | 边采样周期 / 全量拓扑周期 |
| `offlineRounds` | `SHADOW_OFFLINE_ROUNDS` | `3` | 连续多少轮快照缺失判离线 |
| `retainDays` / `retainSizeMB` | `SHADOW_RETAIN_DAYS` / `SHADOW_RETAIN_SIZE_MB` | `7` / `512` | 数据保留上限，两者取最小 |
| `forcePasswordChange` | `SHADOW_FORCE_PASSWORD_CHANGE` | `false` | 首次登录强制改密 |
| `demo` | `SHADOW_DEMO` | `false` | 演示模式 |
| `networks[]` | `SHADOW_NETWORK_NAME` / `_SECRET` / `_PEERS` | — | 单网络简写；多网络请用 `config.json` |

命令行参数：`-config` `-listen` `-data-dir` `-web-root` `-demo` `-no-core`。

采集节奏：快轮 1s 只取边 → 慢轮 5s 全量拓扑 + 离线判定 → 历史落库 10s。

## 增强模式（可选）

不加任何参数时，Shadow 也能看到全网拓扑、每条直连的延迟、每个节点的 NAT 类型。
但 **EasyTier 不会在节点之间同步流量统计**，所以默认只有 Shadow 自己参与的那些边有流量数据。

想让某台节点把**它自己所有边**的流量 / 丢包 / 隧道协议交给 Shadow（并上报自己的公网 IP），
在那台**客户机**的 `easytier-core` 上加两个参数：

```bash
# 1) 开放 RPC 门户
easytier-core ... -r 0.0.0.0:15888

# 2) 必须同时加白名单，否则外部访问一律超时
easytier-core ... -r 0.0.0.0:15888 --rpc-portal-whitelist <Shadow 出口 IP>/32
```

- 两个参数**都在客户机上**；白名单里填的**值**是 Shadow 的出口 IP。
- 命令行参数与环境变量（`ET_RPC_PORTAL` / `ET_RPC_PORTAL_WHITELIST`）二选一；
  Windows GUI 没有白名单输入框，只能用环境变量。
- Shadow 是 `--no-tun` 节点、**没有虚拟 IP**，所以登记的地址必须是真实可达 IP。
- RPC 门户能读到该节点的全部连接信息，**不要裸露在公网**：务必配白名单。

Shadow 侧在 **设置 → 增强模式（RPC）** 里直接填 `IP:端口` 添加，立即生效并落库，
不需要改配置文件、不需要重启；同页有「测试」按钮即时探测连通性，
并按 Linux / 命令行、Windows GUI、Windows 命令行分栏给出客户机配置步骤。

## 目录结构

```
EasyTierShadow/
├── backend/                 Go 后端（单进程：采集 + 存储 + HTTP/WS + 静态前端）
│   ├── cmd/shadow-serve/    headless 入口
│   └── internal/            config / coreproc / collector / topo / flow /
│                            geo / store / hub / engine / model / api / auth
├── prototype/               前端（原生 JS + three.js）
│   ├── src/                 app.js / live.js / i18n.js / style.css / markup.html
│   ├── vendor/              three.min.js（MIT）
│   └── build.py             打包成单文件 index.html
├── data/                    地图数据与构建脚本（Natural Earth / DataV.GeoAtlas）
├── docs/                    设计文档（见下）
├── packaging/               Dockerfile / docker-compose.yml / shadow.example.json
├── tools/                   Playwright 截图与端到端回归脚本
└── third_party/easytier/    放置 easytier 二进制与 LICENSE 的位置（内容不入库）
```

## 文档

| 文档 | 内容 |
|---|---|
| [`docs/01-需求规格.md`](docs/01-需求规格.md) | 目标、非目标、部署形态、验收标准、已知限制 |
| [`docs/02-架构与数据采集.md`](docs/02-架构与数据采集.md) | 架构、采集命令与字段映射、数据可得性、拓扑去重、存储、API、实测结论 |
| [`docs/03-UI设计规范.md`](docs/03-UI设计规范.md) | 视觉方向、色彩令牌、线型两层编码、传输律动、缩放 LOD、交互与动效 |
| [`docs/04-地图合规说明.md`](docs/04-地图合规说明.md) | 地图数据来源、国界合规红线与复核脚本 |

## 开发与验证

```bash
cd backend && go test ./...          # 后端单元测试
python prototype/build.py            # 重建前端单文件
python data/verify_boundaries.py     # 地图边界合规复核

cd tools && npm install              # 端到端回归（需要本机 Chrome）
SHADOW_PASS='<密码>' node copycheck.js   # 实时刷新下「选中 / 复制」不被冲掉
```

## 已知限制

| 限制 | 说明 | 缓解 |
|---|---|---|
| 非 Shadow 边的流量拿不到 | EasyTier 只同步连接关系，不同步流量统计 | 增强模式可覆盖；否则这些边只做心跳 |
| 不直连的节点拿不到公网 IP | 路由同步不带公网 IPv4（协议层限制） | 手工设置经纬度；增强模式下节点可自报 |
| 节点标识不稳定 | `peer_id` 每次进程启动随机生成 | 优先用 `inst_id`；否则按指纹关联最近离线的节点 |
| 「离线」是推断的 | EasyTier 没有离线状态，对端断开只是从列表消失 | 连续 N 轮快照缺失才判离线，保留最后已知信息 |
| GeoIP 库需自备 | 纯真（国内）与 GeoLite2（海外）因许可不再分发 | 放入 `dataDir` 即自动识别；缺失时进「待定位」 |
| 桌面壳未实现 | `cmd/shadow-desktop`（WebView2 / mygo）尚未落地 | `shadow-serve` 已是单进程，桌面壳只需开窗口指向本地端口 |
| 增强模式多来源去重未在生产实测 | 生产网络里无节点开 RPC | 已有单元测试覆盖合并与去重 |

## 第三方组件

| 组件 | 许可 | 用途 | 处理 |
|---|---|---|---|
| easytier-core / easytier-cli | LGPL-3.0 | 随包分发的**独立二进制**（未修改） | 不入本仓库；自行下载后放入 `third_party/easytier/`，保留其 LICENSE |
| three.js | MIT | 地球渲染 | `prototype/vendor/three.min.js`，保留许可头 |
| modernc.org/sqlite | MIT | 纯 Go SQLite | 正常依赖声明 |
| Natural Earth | Public Domain | 海外边界与城市点位底数据 | `data/raw/` |
| DataV.GeoAtlas | 高德行政区划数据 | 中国国界 / 省界 / 南海诸岛与九段线 | `data/raw/` |
| GeoLite2 | MaxMind 专有许可 | 海外 IP 定位 | **不再分发原始库**，用户自行下载 |
| 纯真 IP 库 | 视来源 | 国内 IP 定位 | **不再分发原始库**，用户自行提供 |

本项目**只通过 EasyTier 自带的 CLI / RPC 接口读取数据**（互操作），
不复制、不链接其源码，不使用其仓库中预生成的 `easytier-go` / pb.go 产物。
详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

## 许可

本项目代码以 [MIT 许可](LICENSE) 发布。随包分发的 EasyTier 二进制保留其 LGPL-3.0 许可声明。
