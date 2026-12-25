> [!IMPORTANT]
> **🚀 本项目已 100% 净室重构升级为新一代轻量工作台 👉 [AnchorIP Studio (v1.0.0)](https://github.com/caseyjie-create/anchorip-studio)**
> - 安装包从 80MB+ 瘦身至 **仅 ~4 MiB 纯 Rust**，零加密隧道内核、**绝不修改系统代理**，与你现有的 Clash Verge / Mihomo / v2rayN 零冲突只读共存；
> - 新增 **Fail-Closed 毫秒级防漂移断网**、**双源五项纯净度验货 + 售后退货举证 PNG**、**38 站热更分流（含 Claude 官方 IPv4 网段）**、**24h 防串号冷却锁** 与 **AdsPower / 比特浏览器一键推送**；
> - 🌐 新官网：[anchor-ip.cc](https://anchor-ip.cc) · ⬇️ 国内高速下载：[anchor-ip.cc/download/](https://anchor-ip.cc/download/) · 🔍 免费在线验 IP：[anchor-ip.cc/check/](https://anchor-ip.cc/check/)

---
# AnchorIP · Clash Verge 固定IP客户端

**简体中文** · [English](README_EN.md)

**给每个应用分配独立的固定 IP，查看完整链路，核验最终出口。**

让 Claude Code 走美国住宅代理，浏览器使用日本出口，其他应用沿用原来的网络。AnchorIP 基于 Clash Verge Rev 和 Mihomo，保留订阅、节点、策略组、规则、连接与日志，并提供固定专线、按应用分流和出口监测。

**[下载 Windows x64 V2.4.2 安装包](https://dl.anchor-ip.cc/releases/2.4.2/AnchorIP_2.4.2_x64-setup.exe)**　·　[macOS V2.4.1](https://anchor-ip.cc/download/)　·　[官网](https://anchor-ip.cc/)　·　[快速上手](https://anchor-ip.cc/guide/)　·　[版本记录](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases)

> 客户端免费开源，需要自备订阅或代理资源。已有账号可以直接使用。[看看还缺什么](https://anchor-ip.cc/#prepare)

![AnchorIP 固定 IP 驾驶舱，从东京入口到洛杉矶住宅出口](docs/anchorip-cockpit-v232.png)

本文截图来自 Windows V2.3.2，使用模拟配置和示例地址。下载链接指向正式版，macOS 独立发版。

## 下载与安装

| 系统 | 官网直连 | 版本与校验 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [V2.4.2 安装程序](https://dl.anchor-ip.cc/releases/2.4.2/AnchorIP_2.4.2_x64-setup.exe) | [GitHub 发行页](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.4.2) |
| macOS Apple Silicon | [V2.4.1 DMG](https://dl.anchor-ip.cc/releases/2.4.1/AnchorIP_2.4.1_aarch64.dmg) | [Mac 安装指南](https://anchor-ip.cc/macos-fixed-ip/) |
| macOS Intel | [V2.4.1 DMG](https://dl.anchor-ip.cc/releases/2.4.1/AnchorIP_2.4.1_x64.dmg) | [SHA-256 校验](https://anchor-ip.cc/download/#checks) |

升级前建议备份配置。Windows 覆盖安装会先备份当前账户的配置。Mac 直装版暂未公证，请核对来源和校验值。两款客户端使用独立数据目录和端口，系统代理与 TUN 建议交给同一个客户端管理。

## 三步配置第一条专线

1. **导入订阅。** 打开「日常代理与订阅」，添加自己的订阅或[只读导入本机 Clash Verge 订阅](https://anchor-ip.cc/clash-verge-coexistence/)。先测试入口节点。
2. **接入固定出口。** 在「固定专线」选择[免 VPS 账密两跳](https://anchor-ip.cc/no-vps-residential-ip/)，填写住宅代理、选择入口，启用并保存。若服务商要求固定来源白名单，参考[跳板方案](https://anchor-ip.cc/clash-chain-proxy/)。
3. **绑定并验证。** 在「分流与防封」选择目标进程或网站并应用。用该应用发起新请求，在应用调度里确认命中，再重新检测对应专线的出口。

[如何确认应用走哪条线](https://anchor-ip.cc/verify-app-route/) · [入口在日本，出口为什么在美国](https://anchor-ip.cc/transit-vs-exit/) · [检测浏览器 IP](https://anchor-ip.cc/check/)

## 和原版 Clash Verge Rev 有什么区别？

| 场景 | Clash Verge Rev 常用方式 | AnchorIP 在 Windows 上的操作 |
| --- | --- | --- |
| 住宅 IP 接入 | 编写链式代理配置 | 向导配置账密两跳、VPS 白名单三跳或直连跳板 |
| 多应用分流 | 自行维护进程和域名规则 | 为应用或网站选专线，检查实际连接和子进程 |
| 中转故障 | 管理策略组 | 选择地区和候选节点，限定自动切换范围 |
| 出口保持 | 手动查 IP | 设定 IP 或地区基准，监测变化并查看保护状态 |
| 多浏览器 | 手动配置监听端口 | 批量分配、体检和检查重复出口 |
| 规则排查 | 查看规则和日志 | 保存前检查影响，模拟域名或进程的匹配路径 |

[查看 12 项操作对比](https://anchor-ip.cc/compare/)

## 用途与实图

### 按应用查看实际链路

同一应用可以同时访问不同域名。选中一条活动连接，对照命中规则、订阅入口和对应专线的实测出口。专线检测只能证明检测请求的路径。

![应用调度，逐条查看 Chrome 连接与命中线路](docs/anchorip-dispatch-v232.png)

| 想做什么 | 详细步骤 |
| --- | --- |
| 给 AI 工具固定出口 | [Claude Code](https://anchor-ip.cc/claude-code-fixed-ip/) · [ChatGPT](https://anchor-ip.cc/chatgpt-fixed-ip/) · [Codex](https://anchor-ip.cc/codex-fixed-ip/) · [OpenAI API](https://anchor-ip.cc/openai-api-fixed-ip/) |
| 多个地区同时办公 | [一台电脑多个 IP](https://anchor-ip.cc/multi-ip-desktop/) · [指定国家内自动切换](https://anchor-ip.cc/region-failover/) |
| 多浏览器独立代理 | [端口池使用指南](https://anchor-ip.cc/fingerprint-browser-port-pool/) |
| 检测结果和预期不同 | [固定 IP 变化排查](https://anchor-ip.cc/fixed-ip-changed/) · [住宅 IP 体检](https://anchor-ip.cc/residential-ip-purity-check/) |

<details>
<summary>专线体检 · 核对当前出口与网络归属，确认基准后再设置锁定。</summary>

![AnchorIP 专线体检](docs/anchorip-workbench-v232.png)

</details>

<details>
<summary>端口池 · 不同端口可能共用公网 IP，批量检测后检查是否重复。</summary>

![AnchorIP 端口池](docs/anchorip-portpool-v232.png)

</details>

<details>
<summary>规则模拟 · 输入域名或进程预览分流结果，再核对新连接。</summary>

![AnchorIP 规则模拟](docs/anchorip-rules-v232.png)

</details>

<details>
<summary>流量账本 · 分别查看固定 IP、其他代理和本地直连用量。</summary>

![AnchorIP 流量账本](docs/anchorip-traffic-v232.png)

</details>

<details>
<summary>深色驾驶舱 · 查看多条专线的入口和出口。</summary>

![AnchorIP 深色驾驶舱](docs/anchorip-cockpit-dark-v232.png)

</details>

## 开发者工具

- [Anchor CLI](packages/anchor-ip-cli) 让项目命令通过指定专线运行。先设置可信出口基准并启用兼容的独立端口，使用 `anchor run --line main --verify --exact-ip -- claude` 在启动前核对预期地址。
- [MCP 服务](packages/anchor-ip-mcp) 为开发工具提供线路查询和诊断。
- [浏览器助手](packages/browser-extension) 配合桌面端使用。安装方式和可用命令详见各自目录。

## 常见问题

**固定 IP 需要额外购买 VPS 吗？** 订阅节点可访问账密住宅代理时可以省去 VPS。代理的费用、地区和租期由服务商决定。

**浏览器测出来的就是所有应用的出口吗？** 检测页只能观察当前浏览器请求。其他应用应逐条确认新连接和目标专线。

**检测到出口变化，是否已经阻断？** 先核对暂停是否执行成功。状态未知、暂停失败时先停止相关操作，排查后重新检测。固定 IP 无法保证第三方服务的可用性或账号状态。

[English setup, downloads and routing examples](README_EN.md)

## 从源码运行

环境要求：[Node.js](https://nodejs.org/) `26.15.0`、`pnpm` `12.29.0`、[Rust](rust-toolchain.toml) `1.100.1`，并先完成 [Tauri 系统环境配置](https://v2.tauri.app/start/prerequisites/)（Windows x64 需 Visual Studio C++ 桌面开发工具与 WebView2）。

```sh
git clone https://github.com/caseyjie-create/anchor-ip-clash-verge.git
cd anchor-ip-clash-verge
pnpm install --frozen-lockfile
pnpm run prebuild
pnpm dev
```

预构建脚本会联网获取内核、服务组件和地理数据；运行开发版会启动本地代理内核，请留意当前系统代理和 TUN 设置。

```sh
pnpm typecheck
pnpm test
node --test packages/anchor-ip-mcp/test/cli-and-mcp.test.mjs
cargo test --locked -p clash-verge-config-render --lib
```

编译本地桌面程序可在预构建后执行 `pnpm exec tauri build --no-bundle -- --locked`。自行分发时请使用自己的应用标识、更新源和签名密钥（仓库仅含官方更新公钥）。

---

## 数据、推广披露与反馈

- **云端目录与热更新**：客户端可从 `api.anchor-ip.cc` 自动拉取 [服务商目录](docs/resources.sample.json)、[云端预设规则库](docs/presets.sample.json) 与公告。匿名统计可在设置中关闭；启动前设置环境变量 `ANCHOR_IP_API_BASE=none` 可停用后台连接，应用更新检查另有独立开关。
- **推广链接披露**：文档及客户端内 [静态住宅 IP](https://anchor-ip.cc/providers/?category=residential)、[指纹浏览器](https://anchor-ip.cc/providers/?category=fingerprint) 与 [跳板 VPS](https://anchor-ip.cc/providers/?category=vps) 包含推广链接，项目可能获得返佣用于持续免费维护。客户端不绑定任何特定服务商，你可以自由使用任意第三方服务。
- **问题反馈**：可在客户端「固定专线」点击「复制脱敏 Issue 报告」，提交 [Issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues) 前再次检查并删除个人信息、地址及凭据。

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 深度定制，**并非 Clash Verge Rev 官方版本**。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 及全体上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（`GPL-3.0-only`）开源发布。第三方组件与地图数据保留各自版权和许可，地图来源见 [src/assets/geo/README.md](src/assets/geo/README.md)。
