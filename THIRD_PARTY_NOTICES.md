# Third-Party Notices

EasyTier Shadow 自身的代码以 [MIT 许可](LICENSE) 发布。本文件列出项目所使用、
再分发或依赖的第三方组件及其许可。

## 1. 不随本仓库分发、但项目运行时依赖的组件

### EasyTier（easytier-core / easytier-cli）

- 许可：**LGPL-3.0**（见 `third_party/easytier/LICENSE`）
- 用途：Shadow 内嵌一个 `easytier-core` 作为只读管理节点（B2），并调用 `easytier-cli`
  读取拓扑、连接与流量数据
- 处理方式：
  - 本仓库**不包含** EasyTier 的源码或二进制，`third_party/easytier/` 仅保留其 LICENSE 与占位文件
  - 用户自行从 <https://github.com/EasyTier/EasyTier> 下载官方发布包，**未修改**、不改名、不冒充
  - 本项目**只通过其自带的 CLI / RPC 接口读取数据**（互操作），不复制、不链接 EasyTier 源码，
    不使用其仓库中预生成的 `easytier-go` / `pb.go` 产物
  - 若在分发包中附带 EasyTier 二进制，必须同时保留其 LGPL-3.0 许可声明与官方源码链接

### GeoIP 数据库（不再分发）

| 库 | 许可 | 用途 | 处理 |
|---|---|---|---|
| GeoLite2 City (`GeoLite2-City.mmdb`) | MaxMind 专有许可 | 海外 IP 定位 | **不打进镜像、不入库**，用户自行下载后放入 `dataDir` |
| 纯真 IP 库 (`qqwry.dat`) | 视来源而定 | 国内 IP 定位 | **不入库**，用户自行提供 |

## 2. 随本仓库分发的第三方内容

| 组件 | 许可 | 位置 | 用途 |
|---|---|---|---|
| three.js | MIT（`Copyright 2010-2023 Three.js Authors`） | `prototype/vendor/three.min.js` | 3D 地球渲染；文件头保留原始许可声明 |
| Natural Earth | Public Domain | `data/raw/ne_*.geojson` | 海外国界、一级行政区、城市点位底数据 |
| DataV.GeoAtlas（高德行政区划） | 高德开放数据 | `data/raw/cn_*.json`、`data/raw/cn_cities/` | 中国国界、省级边界、南海诸岛与九段线 |

> 地图数据的合规处理与复核方式见 [`docs/04-地图合规说明.md`](docs/04-地图合规说明.md)。
> 中国区域边界以合规行政区划数据为唯一权威来源；海外数据按中国标准修正涉华争议地区。

## 3. 构建与运行期依赖（Go 模块）

| 模块 | 许可 | 用途 |
|---|---|---|
| `github.com/gorilla/websocket` | BSD-2-Clause | WebSocket 实时推送 |
| `modernc.org/sqlite` | MIT | 纯 Go SQLite 存储（无 CGO） |
| `github.com/oschwald/maxminddb-golang` | ISC | GeoLite2 读取 |
| `golang.org/x/crypto` | BSD-3-Clause | Argon2id 密码哈希 |
| `golang.org/x/text` | BSD-3-Clause | 文本处理 |

完整依赖树见 `backend/go.mod` / `backend/go.sum`。

## 4. 开发期工具（不进入产物）

| 工具 | 许可 | 用途 |
|---|---|---|
| Playwright (`playwright-core`) | Apache-2.0 | `tools/` 下的截图与端到端回归脚本 |
