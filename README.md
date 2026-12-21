<p align="center">
  <img src="./docs/logo-banner.png" alt="AnchorIP" width="240">
</p>

<h1 align="center">AnchorIP V2.3 · 固定住宅 IP 精确锁定、规则模拟、7×24 监控与 CLI / MCP / 浏览器助手</h1>

<p align="center">
  <strong>让每个应用、每个浏览器、每个开发项目拥有可验证、防漂移的固定住宅 IP。免 VPS 1 分钟上手，与原版 Clash Verge 零冲突共存。</strong><br>
  V2.3 新增 <strong>规则模拟器与变更前预检</strong>、<strong>子进程树巡检</strong>、<strong>智能录制域名规则</strong>、<strong>7×24 可用率与到期成本管理</strong>，以及零依赖 <a href="./packages/anchor-ip-cli"><strong>anchor CLI</strong></a>、<a href="./packages/anchor-ip-mcp"><strong>MCP 诊断服务</strong></a> 与 <a href="./packages/browser-extension"><strong>浏览器助手</strong></a>。
</p>

<p align="center">
  <a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest">
    <img src="https://img.shields.io/github/v/release/caseyjie-create/anchor-ip-clash-verge?label=Latest%20Release&color=2563eb" alt="Latest Release">
  </a>
  <a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/releases">
    <img src="https://img.shields.io/github/downloads/caseyjie-create/anchor-ip-clash-verge/total?label=Downloads&color=16a34a" alt="Downloads">
  </a>
  <a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/stargazers">
    <img src="https://img.shields.io/github/stars/caseyjie-create/anchor-ip-clash-verge?style=social" alt="GitHub Stars">
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-blue.svg" alt="GPL-3.0">
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20(V2.3)%20%7C%20macOS%20(V2.1)-0078D6.svg" alt="Windows x64 | macOS">
  <img src="https://img.shields.io/badge/Clash%20Verge-零冲突共存%20:17897-059669.svg" alt="Clash Verge Coexistence">
</p>

<p align="center">
  <strong><a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest">📥 下载 Windows V2.3.1 安装包</a></strong>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/download/">官网直连（含 macOS V2.1.0）</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/check/">免费浏览器 IP / WebRTC 检测</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/no-vps-residential-ip/">免 VPS 1 分钟上手</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/caseyjie-create/social-fixed-ip-guide">配套原理与手写教程</a>
</p>

> **English Summary**: Open-source desktop client built on [Clash Verge Rev v2.6.0](https://github.com/clash-verge-rev/clash-verge-rev) and [Mihomo](https://github.com/MetaCubeX/mihomo) for **verifiable fixed residential IP (static ISP) proxy chaining**, **fingerprint browser port pooling**, and **Claude Code / ChatGPT anti-ban protection**. **V2.3.1 (Windows x64)** builds on V2.2's **Exact IP Lock & Port-Pool Batch Audit** with a **Rule Simulator & Pre-Apply Protection Guard**, **cross-platform Child-Process Tree Drift Inspection**, **Smart Local Rule Recorder**, **7×24 Line Uptime & Fault Timeline**, **Fixed IP / VPS / Subscription Expiry & Monthly Cost Tracker**, **Plain-Language Diagnosis & Sanitized GitHub Issue Export**, plus a loopback-authenticated local bridge powering three zero-dependency companions: [`packages/anchor-ip-cli`](./packages/anchor-ip-cli) (`.anchor-ip.yaml` + `anchor run`), [`packages/anchor-ip-mcp`](./packages/anchor-ip-mcp) (read-only MCP server for Claude Code / Cursor / Codex), and [`packages/browser-extension`](./packages/browser-extension) (Chrome / Edge / Firefox MV3 assistant). macOS Apple Silicon & Intel builds remain available at [V2.1.0](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0).

> [!NOTE]
> **Windows / macOS 已装原版 Clash Verge Rev？** AnchorIP 在 Windows 与 macOS 上均使用独立侧车内核、独立数据目录和默认端口 `17897`，安装与运行**不会覆盖原版配置，也不会导致原版 Clash 停摆**。
>
> **macOS 安装说明**：Apple Silicon（M1–M4）与 Intel Mac 可下载 [V2.1.0 发行版](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0) 或从 [官网直连下载](https://anchor-ip.cc/download/)。拖入「应用程序」后如提示“无法验证开发者”，在终端执行 `xattr -cr /Applications/AnchorIP.app` 即可启动（详见 [macOS 安装与放行指南](https://anchor-ip.cc/macos-fixed-ip/)）。

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/anchorip-cockpit-dark-v200.png">
    <source media="(prefers-color-scheme: light)" srcset="./docs/anchorip-cockpit-v200.png">
    <img src="./docs/anchorip-cockpit-v200.png" alt="AnchorIP V2.0.0 总览驾驶舱：全球固定 IP 航线地图、A+ 98 分双 ISP 纯净度、四重防泄漏护盾与安全共存状态">
  </picture>
</p>

<p align="center">
  <em>AnchorIP V2.0.0 真实客户端界面（根据你的 GitHub 浅色 / 深色主题自动切换实图，使用 RFC 5737 脱敏示例数据）。点击图片可查看高清原图。</em>
</p>

---

## V2.0.0 为什么值得升级？（与原版 Clash Verge Rev 全面对比）

两者均基于 Mihomo 内核。原版适合通用代理，但搭建固定住宅 IP、给多款指纹浏览器分端口、排查串 IP 与防止 Claude / AI 账号风控时，手写 YAML / JS 脚本繁琐且极易出错。AnchorIP V2.0 将 [social-fixed-ip-guide](https://github.com/caseyjie-create/social-fixed-ip-guide) 的整套固定住宅 IP 架构升级为开箱即用的桌面工作台：

| 核心痛点 | 原版 Clash Verge Rev 手动配置 | AnchorIP V2.0 锚点专线 |
| --- | --- | --- |
| **免 VPS 接入固定住宅 IP** | 手写 `dialer-proxy` 与 JS 覆写，订阅刷新易失效 | **默认「免 VPS 极简两跳」**（小白推荐 · 零成本），粘贴账密住宅代理 1 分钟可用；高阶支持三跳白名单与一键 SSH 部署 `gost` 跳板 |
| **住宅 IP 纯净度与防风控** | 手动打开多个查 IP 网页逐项比对 | **内置五项住宅纯净度体检**（双 ISP ASN、Proxy/VPN、Tor/滥用库、双源交叉一致、时区匹配），输出 `A+`–`F` 评分并一键导出脱敏 PNG 体检图 |
| **指纹浏览器多账号端口池** | 手写几十条 `listeners` 规则，缺少导出工具 | **内置 ProxyCat 级独立端口矩阵**，批量粘贴住宅 IP 自动分配 `:18101+` 端口，一键导出 **AdsPower / 比特浏览器**清单与 iPhone 小火箭扫码 |
| **Claude Code / AI 防封** | 手动配置终端环境变量，无前置防串拦截 | **一键隔离代理终端 + Pre-flight 防串 Hook**（`SessionStart` / `UserPromptSubmit`）+ **30 天 IP 漂移记录**，内置 QUIC 阻断与 Anthropic IPv6 防 502 |
| **机场波动与多地区优选** | 手动编写测速组与正则 | 自由勾选多地区或指定候选节点自动切换，**切换入口绝不改变固定住宅出口 IP** |
| **防串 IP 与流量账本** | 仅显示总流量，难以区分住宅消耗与走偏连接 | **三通道流量账本**（固定住宅 / 机场 / 直连与拦截）+ 月度预算预警 + 敏感域名实时防串审计 + 严格防串（Fail-Closed） |
| **与原版 Clash Verge 共存** | 共享端口 `7897` 与系统服务，同开容易互抢停摆 | **独立侧车内核 + 独立端口 `:17897` + 独立数据目录**，一键只读导入原版订阅，两套软件零冲突并行 |
| **配置容灾与跨机迁移** | 订阅出错直接覆写配置 | 预检失败自动回滚 + 配置恢复中心 + 订阅回滚 + AES 加密配置迁移包 |

---

## V2.0.0 真实界面与核心能力一览

### 1. 固定专线工作台：三种架构一键切换 + 五项住宅纯净度体检卡

- **免 VPS 极简两跳（绿色 · 小白推荐）**：`本机 → 订阅节点 → 账密静态住宅 IP`，零 VPS 成本，粘贴 `IP:端口:用户:密码` 智能解析。
- **三跳白名单架构（蓝色 · 高阶稳固）**：`本机 → 订阅节点 → 跳板 VPS → 固定 IP`，支持 IP 白名单免密住宅与一键 SSH 部署 `gost`。
- **直连跳板两跳（紫色 · 海外直连）**：海外网络跳过机场订阅，直连跳板 VPS 出口。
- 点击「体检所选专线」自动执行三段耗时诊断 + **五项住宅纯净度体检**（`A+ 98 分`、双 ISP 识别、0 风险标签、支持复制/保存脱敏 PNG 分享图）。

![AnchorIP V2.0.0 固定专线工作台：三种语义色架构卡与五项住宅纯净度体检卡](docs/anchorip-workbench-v200.png)

### 2. 端口池 · 指纹浏览器矩阵（AdsPower / 比特浏览器 / 小火箭同出口）

跨境电商、TikTok 与多账号运营不再需要单独搭建 ProxyCat：
- 点击「+ 批量粘贴住宅 IP」，一次粘贴多条代理自动生成 `:18101`、`:18102`、`:18103`、`:18104` 独立端口与鉴权账密；
- 每行独立展示架构徽章、实测 `A+` 纯净度与 **30 天零漂移**状态；
- 右侧面板一键复制 AdsPower / 比特浏览器批量格式、导出 `.CSV`，或打开局域网共享后用 **iPhone Shadowrocket（小火箭）扫码**让手机与电脑窗口共享同一个纯净住宅出口。

![AnchorIP V2.0.0 端口池矩阵：4 路独立端口、A+ 纯净度、小火箭局域网扫码与 AdsPower 批量导出](docs/anchorip-portpool-v200.png)

### 3. Claude Code / CLI 防封套件与四重防泄漏护盾

- **一键隔离终端**：Windows 直接拉起已注入独立端口代理变量的 PowerShell，macOS 一键打开已注入代理变量的系统终端（Terminal.app），不影响本机其他窗口；
- **Claude Code Pre-flight 防封 Hook（双平台）**：内置 Windows PowerShell（`~/.claude/anchor-ip-guard.ps1`）与 macOS/Linux Bash/Zsh（`~/.claude/anchor-ip-guard.sh`，零额外依赖）两套脚本与 `~/.claude/settings.json` Hooks，在每次 `SessionStart` 和 `UserPromptSubmit` 前自动核查公网 IP、地区（自动拦截 CN/HK/RU 等受限区）与机房标记，发现串 IP 立即硬阻断；
- **四重防泄漏护盾**：严格防串 IP（Fail-Closed）+ 阻断 HTTP/3 QUIC（UDP/443）+ 阻断 Anthropic IPv6 防 502 + 关闭内核 IPv6。

![AnchorIP V2.0.0 Claude Code 防封套件：Pre-flight 防串 IP Hook 脚本与 settings.json 配置](docs/anchorip-cliguard-v200.png)

### 4. 三通道流量账本与实时防串审计

- 自动拆账统计 **固定住宅 IP 流量 / 机场代理流量 / 本地直连与规则拦截次数**，不再糊里糊涂烧掉昂贵的住宅流量；
- 支持设置月度住宅流量预算预警，对静态资源域名一键加入省流排除；
- 底部实时审计 `api.anthropic.com`、`claude.ai`、`chatgpt.com` 等敏感业务连接，确认 100% 命中对应固定专线、零偏离。

![AnchorIP V2.0.0 三通道流量账本与敏感业务实时防串审计](docs/anchorip-traffic-v200.png)

---

## 1 分钟快速上手（免 VPS 固定 Claude Code / ChatGPT 出口）

软件免费开源，不内置订阅或住宅 IP（需自备，也可在客户端「服务商推荐」或[官网服务商目录](https://anchor-ip.cc/providers/)按需选购）：

1. **安装并导入订阅**：下载安装 [V2.1.0 安装包（Windows x64 / macOS M1–M4 & Intel）](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest)（或通过[官网高速直连](https://anchor-ip.cc/download/)下载）。macOS 拖入「应用程序」后执行 `xattr -cr /Applications/AnchorIP.app` 即可首次打开。已在用原版 Clash Verge？进入「日常代理与订阅」点击「从本机导入」只读同步远程订阅，两套客户端端口隔离互不干扰。
2. **粘贴静态住宅代理（免 VPS）**：进入「固定专线」，保持绿色「免 VPS 极简两跳」，粘贴服务商提供的 `IP:端口:账号:密码` 或 `socks5://` 链接并保存应用。
3. **勾选预设或启动隔离终端**：勾选 `Claude Code` / `OpenAI` / `Cursor` / `TikTok` 等云端预设，或点击「终端 / Claude 防封」一键打开隔离终端并启用 Pre-flight Hook。
4. **五项体检确认**：点击「体检所选专线」，核对拿到双 ISP 住宅评分并在「流量与监测」确认新连接已命中固定专线。

| 常见场景 | 推荐做法 / 教程直达 |
| --- | --- |
| Mac（M1–M4 / Intel）下载安装、解除 Gatekeeper 与共存 | [macOS 固定住宅 IP 安装、xattr 放行与共存指南](https://anchor-ip.cc/macos-fixed-ip/) |
| 没买 VPS，只想用最省钱的方式固定住宅 IP | [免 VPS 配置固定住宅 IP：极简两跳 1 分钟上手](https://anchor-ip.cc/no-vps-residential-ip/) |
| AdsPower / 比特浏览器多账号与手机小火箭同出口 | [指纹浏览器多账号独立端口池配置（ProxyCat 替代）](https://anchor-ip.cc/fingerprint-browser-port-pool/) |
| 怎么辨别真双 ISP 家宽还是机房假住宅？ | [住宅 IP 纯净度怎么测？五项防风控指标详解](https://anchor-ip.cc/residential-ip-purity-check/) |
| 电脑已经装了原版 Clash Verge Rev，怕冲突 | [AnchorIP 与原版 Clash Verge Rev 零冲突共存指南](https://anchor-ip.cc/clash-verge-coexistence/) |
| 只让 Claude Code 走美国住宅 IP，浏览器照旧 | [Claude Code 固定 IP 与防封 Hook 配置教程](https://anchor-ip.cc/claude-code-fixed-ip/) |
| 给 Chrome、Edge、ChatGPT、Codex 分配不同出口 | [Clash Verge 按应用分流与链式代理教程](https://anchor-ip.cc/clash-verge-per-app-proxy/) |

---

## 安装、共存与升级说明（V2.1.0）

- **全平台安装包**：
  - **Windows x64**：`AnchorIP_2.1.0_x64-setup.exe`（NSIS 安装程序，覆盖升级前自动备份订阅与固定 IP 配置）
  - **macOS Apple Silicon（M1/M2/M3/M4）**：`AnchorIP_2.1.0_aarch64.dmg`
  - **macOS Intel（x86_64）**：`AnchorIP_2.1.0_x64.dmg`
- **macOS 首次打开（开源免费版未公证）**：本项目免费开源、未上架 App Store，macOS 安装包使用 Ad-hoc 签名。将 `AnchorIP.app` 拖入「应用程序」后，打开「终端」运行一次以下系统内置命令即可正常打开（不会影响任何其他应用，也支持在「系统设置 → 隐私与安全性」点击「仍要打开」）：
  ```bash
  xattr -cr /Applications/AnchorIP.app
  ```
- **与原版 Clash Verge 零冲突（Windows & macOS）**：默认端口为 `17897`（控制端口 `19097`），独立侧车内核与数据目录，不会修改原版文件或清空原版系统代理。双端同时开启时请仅让一个客户端接管系统代理 / TUN（推荐原版管日常系统代理，AnchorIP 管 `:18101+` 独立端口池；或完整迁移后单开 AnchorIP）。
- **关闭到托盘**：点击关闭按钮隐藏到系统托盘/菜单栏，专线与端口池持续运行；右键托盘选择「退出 AnchorIP」才会停止内核并退出。
- **平滑升级与验签**：V1.x / V2.0 用户可直接在软件内「系统设置 → 检查更新」升级，或下载最新安装包覆盖安装——支持主备双更新源并全程校验官方 Tauri 发布公钥签名。
- **版本校验**：[下载最新 V2.1.0 并核对 SHA-256](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest) · [V2.1.0 完整更新说明](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0) · [官网直连下载页](https://anchor-ip.cc/download/) · [隐私说明](PRIVACY.md)

---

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
cargo test --locked -p clash-verge-config-render --lib
```

编译本地桌面程序可在预构建后执行 `pnpm exec tauri build --no-bundle -- --locked`。自行分发时请使用自己的应用标识、更新源和签名密钥（仓库仅含官方更新公钥）。

---

## 数据、推广披露与反馈

- **云端目录与热更新**：客户端可从 `api.anchor-ip.cc` 自动拉取[服务商目录](docs/resources.sample.json)、[云端预设规则库](docs/presets.sample.json)与公告。匿名统计可在设置中关闭；启动前设置环境变量 `ANCHOR_IP_API_BASE=none` 可停用后台连接，应用更新检查另有独立开关。
- **推广链接披露**：文档及客户端内[静态住宅 IP](https://anchor-ip.cc/providers/?category=residential)、[跳板 VPS](https://anchor-ip.cc/providers/?category=vps) 与[订阅服务商](https://anchor-ip.cc/providers/?category=airport)包含推广链接，项目可能获得返佣用于持续免费维护。客户端不绑定任何特定服务商，你可以自由使用任意第三方服务。
- **问题反馈**：提交 [Issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues) 前请移除订阅地址、代理凭据、SSH 密钥和个人 IP，勿上传未脱敏日志。如果 AnchorIP V2.0 帮你省下了 VPS 费用或解决了账号串 IP 难题，欢迎点右上角 **⭐ Star** 支持！

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 深度定制，**并非 Clash Verge Rev 官方版本**。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 及全体上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（`GPL-3.0-only`）开源发布。第三方组件与地图数据保留各自版权和许可，地图来源见 [src/assets/geo/README.md](src/assets/geo/README.md)。
