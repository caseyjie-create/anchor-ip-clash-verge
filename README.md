<p align="center">
  <img src="./docs/logo-banner.png" alt="AnchorIP" width="240">
</p>

<h1 align="center">AnchorIP V2.3.1 · 固定住宅 IP 精确锁定、端口池验收、规则模拟与 CLI / MCP / 浏览器助手</h1>

<p align="center">
  <strong>让每个应用、每个浏览器窗口、每个开发项目拥有可验证、防漂移的固定住宅 IP。免 VPS 1 分钟上手，与原版 Clash Verge 零冲突共存。</strong><br>
  V2.3.1 全面加固 <strong>精确 IP 锁定与异常自动暂停</strong>、<strong>端口池批量验重与验收单导出</strong>、<strong>规则模拟器与变更前预检</strong>、<strong>子进程树巡检</strong>、<strong>智能录制域名规则</strong>、<strong>7×24 健康与到期成本账本</strong>，并配套零依赖 <a href="./packages/anchor-ip-cli"><strong>anchor CLI</strong></a>、<a href="./packages/anchor-ip-mcp"><strong>MCP 诊断服务</strong></a> 与 <a href="./packages/browser-extension"><strong>浏览器助手</strong></a>。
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
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20(V2.3.1)%20%7C%20macOS%20(V2.1.0)-0078D6.svg" alt="Windows x64 | macOS">
  <img src="https://img.shields.io/badge/Clash%20Verge-零冲突共存%20:17897-059669.svg" alt="Clash Verge Coexistence">
</p>

<p align="center">
  <strong><a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest">📥 下载 Windows V2.3.1 安装包</a></strong>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/download/">官网高速直连（含 macOS V2.1.0）</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/check/">免费浏览器 IP / WebRTC 检测</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/no-vps-residential-ip/">免 VPS 1 分钟上手</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/caseyjie-create/social-fixed-ip-guide">配套原理与手写教程</a>
</p>

> **English Summary**: Open-source desktop client built on [Clash Verge Rev v2.6.0](https://github.com/clash-verge-rev/clash-verge-rev) and [Mihomo](https://github.com/MetaCubeX/mihomo) for **verifiable fixed residential IP (static ISP) proxy chaining**, **fingerprint browser port pooling**, and **Claude Code / ChatGPT / Cursor anti-ban protection**. **V2.3.1 (Windows x64)** hardens **Exact IP Lock & Region Lock auto-pause**, **Port-Pool Batch Audit & Duplicate IP Detection**, **Rule Simulator & Pre-Apply Protection Guard**, **cross-platform Child-Process Tree Drift Inspection**, **Smart Local Rule Recorder**, **7×24 Line Uptime & Fault Timeline**, **Fixed IP / VPS / Subscription Expiry & Monthly Cost Tracker**, **Plain-Language Diagnosis & Sanitized GitHub Issue Export**, plus a loopback-authenticated local bridge powering three zero-dependency companions: [`packages/anchor-ip-cli`](./packages/anchor-ip-cli) (`.anchor-ip.yaml` + `anchor run`), [`packages/anchor-ip-mcp`](./packages/anchor-ip-mcp) (read-only MCP server for Claude Code / Cursor / Codex), and [`packages/browser-extension`](./packages/browser-extension) (Chrome / Edge / Firefox MV3 assistant). macOS Apple Silicon & Intel builds remain available at [V2.1.0](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0).

> [!NOTE]
> **Windows / macOS 已装原版 Clash Verge Rev？** AnchorIP 在 Windows 与 macOS 上均使用独立侧车内核、独立数据目录和默认端口 `17897`，安装与运行**不会覆盖原版配置，也不会导致原版 Clash 停摆**。
>
> **macOS 安装说明**：Apple Silicon（M1–M4）与 Intel Mac 可下载 [V2.1.0 发行版](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0) 或从 [官网直连下载](https://anchor-ip.cc/download/)。拖入「应用程序」后如提示“无法验证开发者”，在终端执行 `xattr -cr /Applications/AnchorIP.app` 即可启动（详见 [macOS 安装与放行指南](https://anchor-ip.cc/macos-fixed-ip/)）。

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/anchorip-cockpit-dark-v231.png">
    <source media="(prefers-color-scheme: light)" srcset="./docs/anchorip-cockpit-v231.png">
    <img src="./docs/anchorip-cockpit-v231.png" alt="AnchorIP V2.3.1 总览驾驶舱：顶部精确 IP 锁定摘要条、全球固定 IP 航线地图、A+ 98 分双 ISP 纯净度、五重防泄漏护盾与安全共存状态">
  </picture>
</p>

<p align="center">
  <em>AnchorIP V2.3.1 真实客户端界面（根据你的 GitHub 浅色 / 深色主题自动切换实图，使用 RFC 5737 脱敏示例数据）。点击图片可查看高清原图。</em>
</p>

---

## 为什么选择 AnchorIP V2.3.1？（与原版 Clash Verge Rev 12 项全面对比）

两者均基于 Mihomo 内核。原版适合通用代理，但搭建固定住宅 IP、防止供应商悄悄换 IP、给多款指纹浏览器分端口验重、排查子进程走偏与防止 Claude / AI 账号风控时，手写 YAML / JS 脚本繁琐且难以验证。AnchorIP 将 [social-fixed-ip-guide](https://github.com/caseyjie-create/social-fixed-ip-guide) 的固定住宅 IP 体系升级为可锁定、可验证、可运维的桌面工作台：

| 核心痛点 | 原版 Clash Verge Rev 手动配置 | AnchorIP V2.3.1 锚点专线 |
| --- | --- | --- |
| **固定 IP 漂移锁定** | 仅看节点通断，服务商暗中更换公网 IP 无法自动阻断 | **三档出口锁定（普通提醒 / 地区锁定 / 精确 IP 锁定）**，双源实测偏离基准自动切 `REJECT` 并断开存量连接，休眠唤醒与切网自动复检，锁定期间保活后台巡检 |
| **免 VPS 接入固定住宅 IP** | 手写 `dialer-proxy` 与 JS 覆写，订阅刷新易失效 | **默认「免 VPS 极简两跳」**（小白推荐 · 零成本），粘贴账密住宅代理 1 分钟可用；高阶支持三跳白名单与一键 SSH 部署 `gost` 跳板 |
| **住宅 IP 纯净度与浏览器核验** | 手动打开多个查 IP 网页逐项比对 | **内置五项住宅纯净度体检**（双 ISP ASN、Proxy/VPN、Tor/滥用库、双源交叉一致、时区匹配），输出 `A+`–`F` 评分与脱敏 PNG，一键联动免费 [anchor-ip.cc/check/](https://anchor-ip.cc/check/) 核验浏览器真实出口 |
| **指纹浏览器多账号端口池** | 手写几十条 `listeners` 规则，缺少验重与导出工具 | **内置 ProxyCat 级独立端口矩阵**（`:18101+`），**一键批量体检全部端口并自动标红重复公网出口**，支持「仅导出独立已验」AdsPower / 比特清单、脱敏验收单 PNG 与小火箭局域网扫码 |
| **规则模拟与变更前预检** | 改完规则或更新订阅只能人工猜，走偏后才发现 | **「查询怎么走」规则模拟器**即时推演域名/进程命中规则、冲突与完整跳转链路；保存配置前自动审计受保护应用/域名与独立端口退化风险 |
| **子进程巡检与智能录制** | 只绑主进程难以发现子进程走偏；新应用域名靠手抓 | **跨平台子进程树巡检**识别 Cursor / Claude Code 派生的 `node` / `python` / `git` 走偏；**「学习域名」本地智能录制**按应用归类核心服务与 CDN，一键写入规则 |
| **7×24 监控与资产到期账本** | 缺少长期可用率、到期提醒与脱敏排错报告 | **36 格心跳条 + 24h/7d/30d 在线率矩阵与故障时间轴**（自动剔除休眠期）；统一追踪住宅 IP / VPS / 订阅到期与月度成本，支持**一键复制脱敏 Issue 诊断报告** |
| **Claude Code / AI 防封** | 手动配置终端环境变量，无前置防串拦截 | **一键隔离代理终端 + Windows / macOS 双平台 Pre-flight 防串 Hook**（`SessionStart` / `UserPromptSubmit`）+ **30 天漂移史** + QUIC 阻断 + Anthropic IPv6 防 502 |
| **开发者 CLI / MCP / 扩展** | 缺少目录级项目网络隔离、AI 诊断工具与浏览器快捷绑定 | 零依赖配套 **`anchor CLI`**（`.anchor-ip.yaml` + `anchor run`）、只读 **`MCP` 诊断服务**（Claude Code / Cursor / Codex）与 **Chrome / Edge / Firefox 浏览器助手** |
| **机场波动与多地区优选** | 手动编写测速组与正则 | 自由勾选多地区或指定候选节点自动切换，**切换入口绝不改变固定住宅出口 IP** |
| **三通道流量账本与防串审计** | 仅显示总流量，难以区分住宅消耗与走偏连接 | **三通道流量账本**（固定住宅 / 机场 / 直连与拦截）+ 月度预算预警 + 敏感域名实时防串审计 |
| **与原版共存与配置容灾** | 共享端口 `7897`，订阅出错直接覆写配置 | **独立侧车内核 + 独立端口 `:17897` + 独立数据目录**零冲突并行；预检失败自动回滚 + 配置恢复中心 + AES 加密迁移包 |

---

## V2.3.1 真实界面与核心能力一览

### 1. 精确 IP 锁定、免 VPS 极简两跳与五项纯净度体检

- **三档固定出口保护**：`普通提醒`、`地区锁定`（国家/地区变化自动暂停）与 `精确 IP 锁定`（公网 IP 偏离用户确认基准自动暂停）。触发暂停时由 Rust 后端将该专线策略组与独立监听端口切为 `REJECT` 并主动断开存量连接，仅保留私密探测通道，待双源新样本复检恢复一致后才自动解除。
- **睡眠唤醒与切网复检**：笔记本休眠唤醒、Wi-Fi 切热点或网络抖动恢复后自动复核全部受保护专线；开启出口锁定时自动阻止轻量模式销毁后台巡检。
- **三种架构一键切换**：默认绿色「免 VPS 极简两跳」（零 VPS 成本，粘贴 `IP:端口:用户:密码` 智能解析），保留「三跳白名单架构（一键 SSH 装 `gost`）」与「海外直连跳板」。
- **五项体检 + 通俗诊断与脱敏 Issue 报告**：输出 `A+ 98 分` 双 ISP 体检卡（支持保存脱敏 PNG）与通俗排错结论，一键复制自动擦除订阅链接、代理账密、SSH 密钥与完整 IP 的脱敏诊断报告。

![AnchorIP V2.3.1 固定专线工作台：免 VPS 极简两跳、CLI/MCP/助手入口、一键诊断脱敏报告与五项双 ISP 体检卡](docs/anchorip-workbench-v231.png)

### 2. 端口池 · 指纹浏览器批量验收矩阵（AdsPower / 比特浏览器 / 小火箭同出口）

跨境电商、TikTok 与多账号矩阵不再需要单独搭建 ProxyCat 或逐条手查是否买到重复出口：
- 点击「+ 批量粘贴住宅 IP」，一次导入自动生成 `:18101`、`:18102`、`:18103`、`:18104` 独立端口与鉴权账密；
- 点击「一键体检全部端口」，并发双源核验全部端口并**自动标红重复公网 IP**，5 态稳定度精确区分「尚未检测 / 观察中 / 稳定 / 漂移 / 锁定暂停」；
- 一键导出**脱敏购买验收单 PNG**（过滤过期与失败样本）、勾选**「仅独立已验」**复制 AdsPower / 比特浏览器清单或导出 `.CSV`，以及 **iPhone Shadowrocket（小火箭）局域网扫码同出口**。

![AnchorIP V2.3.1 端口池批量验收矩阵：4 路独立端口、一键验重、A+ 纯净度、仅导出独立已验清单与小火箭扫码](docs/anchorip-portpool-v231.png)

### 3. 规则模拟器「查询怎么走」与保存前影响预检

- 在「分流与防封 → 内核规则」顶部输入域名（如 `chatgpt.com`、`api.anthropic.com`）或选择进程（如 `Cursor.exe`），即时按真实内核顺序推演**命中规则、规则冲突、模式预警与完整跳转链路**；
- 在「固定专线」修改规则、停用独立端口或更新配置前，自动运行**变更影响预检**，若发现受保护应用、域名或独立端口将退化为 `DIRECT` / 普通代理或停用，立即弹窗拦截提示。

![AnchorIP V2.3.1 规则模拟器「查询怎么走」：实时推演 chatgpt.com 命中规则与完整跳转链路](docs/anchorip-rules-v231.png)

### 4. 应用调度、子进程树巡检与智能录制域名

- **子进程树巡检**：基于跨平台进程树采样与活动连接对照，自动识别绑定 `Cursor` / `Claude Code` 后其派生的 `python.exe`、`node.exe`、`git.exe` 是否走偏到普通代理或直连，区分外部同名进程，并提供一键复制 `anchor run --line ...` 隔离启动命令；
- **智能录制域名（「学习域名」）**：本地按应用观察几分钟实际访问域名，自动归类「核心服务 / 静态资源 CDN / 第三方统计」（拦截公共云托管后缀避免误扩大），勾选确认后一键写入目标专线并复核命中。

![AnchorIP V2.3.1 应用调度与子进程树巡检：Cursor 实测出口、学习域名按钮与派生子进程走偏提醒](docs/anchorip-dispatch-v231.png)

### 5. 7×24 专线健康监控、三通道流量账本与资产到期管理

- **7×24 可用率与故障时间轴**：两层滚动记录覆盖完整 30 天（原始采样 + 720 小时汇总），提供 **36 格心跳条**、24h / 7d / 30d 在线率、平均延迟、连续故障次数、漂移次数与竖向状态时间轴，关机/休眠空窗标为「未观测」不误计故障；
- **三通道流量账本与防串审计**：分通道统计 **固定住宅 IP / 机场中转 / 本地直连与规则拦截**，支持月度住宅预算预警、省流排除与敏感业务实时防走偏审计；
- **已购资源到期与月度成本账本**：自动同步订阅到期时间戳，手动登记静态住宅 IP、跳板 VPS 与指纹浏览器到期日和月费，提供 7 / 3 / 1 天临期置顶提醒并关联受影响专线与应用。

![AnchorIP V2.3.1 7×24 专线可用率与故障时间轴：36 格心跳条、24h/7d/30d 统计矩阵与竖向状态时间轴](docs/anchorip-health-v231.png)

![AnchorIP V2.3.1 三通道流量账本与敏感业务实时防串审计](docs/anchorip-traffic-v231.png)

### 6. Claude Code 防封套件与零依赖生态（CLI / MCP / 浏览器助手）

除了内置的 **Claude Code 一键隔离终端与 Windows / macOS 双平台 Pre-flight 防封 Hook**（`SessionStart` / `UserPromptSubmit` 前置核验公网 IP 与地区），V2.3+ 通过本机回环随机令牌 API（`127.0.0.1`，绝不暴露代理账密或订阅链接）配套了三个零依赖开源套件：

| 配套工具 | 源码目录 | 核心能力 |
| --- | --- | --- |
| **AnchorIP CLI (`anchor`)** | [`packages/anchor-ip-cli`](./packages/anchor-ip-cli) | 支持项目根目录 `.anchor-ip.yaml`（类似 `direnv`），用 `anchor run --line us-dev --verify -- claude` / `anchor check` / `anchor explain` 在不同代码库自动切换并前置验签固定 IP |
| **AnchorIP MCP Server** | [`packages/anchor-ip-mcp`](./packages/anchor-ip-mcp) | 独立可运行的只读 MCP 服务（5 个工具：`list_lines` / `get_network_status` / `get_exit_ip` / `explain_route` / `diagnose_connection`），让 Claude Code / Cursor / Codex 直接查询当前开发网络与排错 |
| **浏览器助手 (MV3)** | [`packages/browser-extension`](./packages/browser-extension) | Chrome / Edge / Firefox 扩展，在浏览器右上角查看当前网页命中的固定专线、一键绑定网站到指定专线并直达 [anchor-ip.cc/check/](https://anchor-ip.cc/check/) 核验浏览器真实出口 |

![AnchorIP Claude Code 防封套件：Pre-flight 防串 IP Hook 脚本与 settings.json 配置](docs/anchorip-cliguard-v200.png)

---

## 1 分钟快速上手（免 VPS 固定 Claude Code / ChatGPT / 浏览器出口）

软件免费开源，不内置订阅或住宅 IP（需自备，也可在客户端「服务商推荐」或 [官网服务商目录](https://anchor-ip.cc/providers/) 按需选购）：

1. **安装并导入订阅**：下载安装 [Windows x64 V2.3.1 安装包](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest) 或 macOS [V2.1.0 安装包](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0)（亦可通过 [官网高速直连](https://anchor-ip.cc/download/) 下载）。macOS 拖入「应用程序」后执行 `xattr -cr /Applications/AnchorIP.app` 即可首次打开。已在用原版 Clash Verge？进入「日常代理与订阅」点击「从本机导入」只读同步远程订阅，两套客户端端口隔离互不干扰。
2. **粘贴静态住宅代理（免 VPS）**：进入「固定专线」，保持默认的「免 VPS 极简两跳」，粘贴服务商提供的 `IP:端口:账号:密码` 或 `socks5://` 链接并保存应用。
3. **体检并开启精确 IP 锁定**：点击「体检所选专线」确认拿到双 ISP 纯净住宅评分，确认基准 IP 后开启「精确 IP 锁定」或「地区锁定」，出口偏离自动暂停保护。
4. **验证规则与真实出口**：用「分流与防封 → 内核规则」的「查询怎么走」核对目标域名命中路径，或点击首页「浏览器验证出口」打开 [anchor-ip.cc/check/](https://anchor-ip.cc/check/) 核对浏览器真实公网 IPv4 / IPv6 与 WebRTC。

| 常见场景 | 推荐做法 / 教程直达 |
| --- | --- |
| 无需安装先测当前浏览器 IP 纯净度 / WebRTC / IPv6 | [AnchorIP 免费浏览器出口检测中心（anchor-ip.cc/check）](https://anchor-ip.cc/check/) |
| 没买 VPS，只想用最省钱的方式固定住宅 IP | [免 VPS 配置固定住宅 IP：极简两跳 1 分钟上手](https://anchor-ip.cc/no-vps-residential-ip/) |
| AdsPower / 比特浏览器多账号批量验重与手机小火箭同出口 | [指纹浏览器多账号独立端口池配置（ProxyCat 替代）](https://anchor-ip.cc/fingerprint-browser-port-pool/) |
| 怎么辨别真双 ISP 家宽还是机房假住宅？ | [住宅 IP 纯净度怎么测？五项防风控指标详解](https://anchor-ip.cc/residential-ip-purity-check/) |
| 电脑已经装了原版 Clash Verge Rev，怕冲突 | [AnchorIP 与原版 Clash Verge Rev 零冲突共存指南](https://anchor-ip.cc/clash-verge-coexistence/) |
| 只让 Claude Code 走美国住宅 IP，浏览器照旧 | [Claude Code 固定 IP 与防封 Hook 配置教程](https://anchor-ip.cc/claude-code-fixed-ip/) |
| Mac（M1–M4 / Intel）下载安装、解除 Gatekeeper 与共存 | [macOS 固定住宅 IP 安装、xattr 放行与共存指南](https://anchor-ip.cc/macos-fixed-ip/) |
| 给 Chrome、Edge、ChatGPT、Codex 分配不同出口 | [Clash Verge 按应用分流与链式代理教程](https://anchor-ip.cc/clash-verge-per-app-proxy/) |

---

## 安装、共存与升级说明（Windows V2.3.1 / macOS V2.1.0）

- **正式安装包**：
  - **Windows x64（最新 `V2.3.1`）**：`AnchorIP_2.3.1_x64-setup.exe`（NSIS 安装程序，覆盖升级前自动备份订阅与固定 IP 配置；暂未签署 Windows Authenticode 代码签名证书，SmartScreen 弹窗点击「更多信息 → 仍要运行」即可）
  - **macOS Apple Silicon（M1/M2/M3/M4 · `V2.1.0`）**：`AnchorIP_2.1.0_aarch64.dmg`
  - **macOS Intel（x86_64 · `V2.1.0`）**：`AnchorIP_2.1.0_x64.dmg`
- **macOS 首次打开（开源免费版未公证）**：将 `AnchorIP.app` 拖入「应用程序」后，在「终端」运行一次以下命令解除浏览器隔离标记（不会影响任何其他应用，也支持在「系统设置 → 隐私与安全性」点击「仍要打开」）：
  ```bash
  xattr -cr /Applications/AnchorIP.app
  ```
- **与原版 Clash Verge 零冲突（Windows & macOS）**：默认端口为 `17897`（控制端口 `19097`），独立侧车内核与数据目录，不会修改原版文件或清空原版系统代理。双端同时开启时请仅让一个客户端接管系统代理 / TUN（推荐原版管日常系统代理，AnchorIP 管 `:18101+` 独立端口池；或完整迁移后单开 AnchorIP）。
- **关闭到托盘**：点击关闭按钮隐藏到系统托盘/菜单栏，专线、出口锁定巡检与端口池持续运行；右键托盘选择「退出 AnchorIP」才会停止内核并退出。
- **平滑升级与验签**：V1.x / V2.x 用户可直接在软件内「系统设置 → 检查更新」升级，或下载最新安装包覆盖安装——支持官网直连与 GitHub 双更新源并全程校验官方 Tauri Minisign 公钥签名与版本号绑定。
- **版本校验**：[下载最新 Windows V2.3.1 并核对 SHA-256](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest) · [macOS V2.1.0 下载与说明](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.1.0) · [官网直连下载页](https://anchor-ip.cc/download/) · [隐私说明](PRIVACY.md)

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
node --test packages/anchor-ip-mcp/test/cli-and-mcp.test.mjs
cargo test --locked -p clash-verge-config-render --lib
```

编译本地桌面程序可在预构建后执行 `pnpm exec tauri build --no-bundle -- --locked`。自行分发时请使用自己的应用标识、更新源和签名密钥（仓库仅含官方更新公钥）。

---

## 数据、推广披露与反馈

- **云端目录与热更新**：客户端可从 `api.anchor-ip.cc` 自动拉取 [服务商目录](docs/resources.sample.json)、[云端预设规则库](docs/presets.sample.json) 与公告。匿名统计可在设置中关闭；启动前设置环境变量 `ANCHOR_IP_API_BASE=none` 可停用后台连接，应用更新检查另有独立开关。
- **推广链接披露**：文档及客户端内 [静态住宅 IP](https://anchor-ip.cc/providers/?category=residential)、[指纹浏览器](https://anchor-ip.cc/providers/?category=fingerprint)、[跳板 VPS](https://anchor-ip.cc/providers/?category=vps) 与 [订阅服务商](https://anchor-ip.cc/providers/?category=airport) 包含推广链接，项目可能获得返佣用于持续免费维护。客户端不绑定任何特定服务商，你可以自由使用任意第三方服务。
- **问题反馈**：可在客户端「固定专线」点击「复制脱敏 Issue 报告」自动剔除订阅地址、代理凭据、SSH 密钥、配对码与完整 IP 后再提交 [Issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues)，切勿上传未脱敏日志。如果 AnchorIP 帮你省下了 VPS 费用或守住了固定 IP 不漂移，欢迎点右上角 **⭐ Star** 支持！

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 深度定制，**并非 Clash Verge Rev 官方版本**。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 及全体上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（`GPL-3.0-only`）开源发布。第三方组件与地图数据保留各自版权和许可，地图来源见 [src/assets/geo/README.md](src/assets/geo/README.md)。
