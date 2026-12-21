<p align="center">
  <img src="./docs/logo-banner.png" alt="AnchorIP" width="240">
</p>

<h1 align="center">AnchorIP · 固定住宅 IP 与按应用分流客户端（基于 Clash Verge Rev）</h1>

<p align="center">
  <strong>一台 Windows 电脑，多个固定住宅 IP。告别手写 Clash 覆写脚本与账号串 IP 风险。</strong><br>
  让 <strong>Claude Code / ChatGPT / OpenAI Codex / Cursor</strong> 走美国固定住宅专线，跨境电商与海外社媒各自独立出口，日常浏览沿用原机场订阅。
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
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6.svg" alt="Windows x64">
</p>

<p align="center">
  <strong><a href="https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest">📥 下载 Windows x64 安装包（GitHub Releases）</a></strong>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/download/">官网直连下载</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/#home">在线界面演示</a>
  &nbsp;·&nbsp;
  <a href="https://anchor-ip.cc/guide/">5 分钟上手指南</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/caseyjie-create/social-fixed-ip-guide">配套原理与手写教程</a>
</p>

> **English Summary**: Open-source Windows desktop client built on [Clash Verge Rev v2.6.0](https://github.com/clash-verge-rev/clash-verge-rev) and [Mihomo](https://github.com/MetaCubeX/mihomo) for **fixed residential IP (static ISP) proxy chaining** and **per-app / per-port split routing**. Pin **Claude Code, ChatGPT, Codex, Cursor, TikTok, X/Twitter, or cross-border store dashboards** to dedicated residential exit IPs via a jump VPS (with built-in one-click `gost` SSH setup), multi-region entry failover, strict fail-closed leak protection, and dual-source exit IP verification.

> [!NOTE]
> **macOS / Linux / 移动端用户？** 当前正式安装包支持 **Windows x64**，macOS 版本已在规划中，欢迎点右上角 **⭐ Star / Watch** 接收发布通知。macOS / iOS / Android / OpenWrt 手动配置可先使用同作者配套教程：[social-fixed-ip-guide](https://github.com/caseyjie-create/social-fixed-ip-guide)。

---

![AnchorIP V1.1.2 专线概览，ChatGPT 走美国主专线，VS Code 走新加坡专线](docs/anchorip-overview-112.png)

*以上为 V1.1.2 客户端实机界面（使用示例线路与连接数据）。点击图片可查看原图。*

---

## 为什么做 AnchorIP？（与原版 Clash Verge Rev 对比）

两者都基于 Mihomo 内核。原版可以通过手写 JS 覆写、策略组和进程规则实现链式代理，但配置繁琐、更新订阅易出错，也难以随时核对是否串 IP。AnchorIP 将 [social-fixed-ip-guide](https://github.com/caseyjie-create/social-fixed-ip-guide) 的三层链式固定住宅 IP 方案原生做成图形界面：

| 常见痛点 | 原版 Clash Verge Rev 手动配置 | AnchorIP 锚点专线 |
| --- | --- | --- |
| **接入静态住宅 IP** | 手写 `dialer-proxy` 与 JS Script 覆写，订阅更新易冲突 | 图形化向导配置两跳/三跳，内置 SSH 一键在自有 VPS 部署 `gost v3` |
| **多个应用各用不同 IP** | 手动维护进程规则与多个策略组 | 「应用调度」可视化绑定进程/专线，每条专线可开独立本机端口（如 `127.0.0.1:18101`） |
| **机场节点波动/断线** | 手动维护测速组和筛选正则 | 「多地区优选」自由勾选地区或指定节点自动切换，**更换入口不改变住宅出口 IP** |
| **确认有没有串 IP** | 在连接页逐条肉眼排查，再去网页查公网 IP | **双源实测出口 + 基准 IP 核对 + 固定 IP 保护检查**，支持每 5 分钟自动巡检 |
| **防止断线回落泄露** | 手动编写兜底拦截规则 | 开启「严格保护」（Fail-Closed），专线不可用时直接阻断受保护流量 |
| **迁移已有订阅** | 手动逐条复制导入 | 一键只读导入本机 Clash Verge 订阅（不改写原版文件），独立端口可与原版共存 |

---

## 核心界面与实测能力一览

### 1. 应用调度：同一浏览器或不同软件按需分流

下面这条 Chrome 连接访问 OpenAI API，先经东京中转节点，再经跳板 VPS 到达洛杉矶住宅代理。Chrome 的 17 条连接中，11 条业务连接全部命中主专线，其余 6 条照常按原规则分流，无需一刀切。

![Chrome 应用调度，11 条业务连接命中主专线，另 6 条请求按其他规则分流](docs/anchorip-routing-112.png)

### 2. 固定 IP 保护检查：双源核验出口、防基准偏移

1. 打开「概览」选中专线，点击「实测出口」——两家独立查询服务返回一致公网 IP 时显示「双源一致」。
2. 代理服务器地址可能只是接入网关，向服务商核对分配的公网 IP 后点击「确认出口基准」，并可勾选「每 5 分钟自动检测」。
3. 在「固定 IP 保护检查」逐项核对住宅出口、规则出站、DNS/IPv6、断线保护与业务连接；若发现偏差会及时提醒（检测本身不断网；如需失效即阻断请开启「严格保护」）。

![固定 IP 保护检查，逐项核对住宅出口、规则出站、断线保护和业务连接](docs/anchorip-protection-112.png)

### 3. 多地区中转优选：入口自动切换，出口始终固定

在「代理与专线 → 代理节点 → 专线中转 → 多地区优选」可混选整片地区或指定节点（例如美/日/韩挑指定节点 + 台湾全选）。内核每分钟探测并自动切换入口，**不会修改跳板 VPS 和住宅代理出口**。

![四个地区共六个候选节点，美国只选 01 和 03，台湾全选](docs/anchorip-regions-112.png)

---

## 只让 Claude Code / ChatGPT / Codex 走固定 IP

以 Claude Code 和 ChatGPT 共用一个美国住宅出口为例（软件不附送订阅、VPS 或住宅 IP，需自备或按需选购）：

1. **导入订阅（两跳可跳过）**：进入「订阅」页，只读导入本机 Clash Verge 订阅或新增订阅。
2. **向导配置专线**：在固定 IP 向导中填写跳板 VPS 与静态住宅代理；本机无法直连跳板时开启「通过订阅节点中转」构成三跳链路（`订阅节点 → 跳板 VPS → 住宅代理`）。
3. **勾选预设或绑定独立端口**：在「分流规则」按需搜索下表预设，或为终端/应用分配独立本机端口。
4. **核对新连接**：重新发起请求，在「应用调度」与「固定 IP 保护检查」确认命中规则和最终公网 IP。

| 使用场景 | 搜索这些预设 | 配置时留意 |
| --- | --- | --- |
| Claude 网页、桌面版及 Claude Code | `Claude`、`Claude Code` | 两组预设均覆盖 Anthropic 域名，通常共用同一出口 |
| ChatGPT、OpenAI API 与 Codex | `OpenAI`、`Codex` | 两组预设共用部分域名，仅按域名无法区分工具 |
| Gemini 或 Cursor | `Gemini`、`Cursor` | 按需勾选对应预设，无需绑定整个浏览器 |

> **两个工具需要不同 IP 时**：查看实际联网进程分别绑定专线；若进程名相同且工具支持代理参数，可分别指向不同专线的独立端口（如 `127.0.0.1:18101` 与 `127.0.0.1:18102`）。查看 [预设规则和域名示例](docs/presets.sample.json)。

---

## 已经在用 Clash Verge？按场景直达

| 想解决的问题 | 实战教程（含原版手动 + AnchorIP 图形操作） |
| --- | --- |
| 订阅节点没换，网站看到的 IP 却变了 | [用一个网站测试固定出口](https://anchor-ip.cc/clash-verge-fixed-ip/) |
| 店铺用 Chrome，社媒用 Edge，希望各走一个 IP | [给不同软件分配不同 IP](https://anchor-ip.cc/clash-verge-per-app-proxy/) |
| 有静态住宅 IP，想通过现有节点连接 | [配置 SOCKS5 链式代理与跳板](https://anchor-ip.cc/clash-verge-residential-proxy/) |
| 只想让 Claude Code 走美国 IP，网页保持原线路 | [给一个 PowerShell 窗口指定独立端口](https://anchor-ip.cc/clash-verge-claude-code-us-ip/) |

---

## 安装、托盘与升级说明（V1.1.3）

- **关闭到托盘**：从 V1.1.3 起，点击右上角「×」或按 `Alt+F4` 会隐藏至系统托盘，代理和专线保持运行；左键单击托盘图标恢复窗口，右键托盘选择「退出 AnchorIP」才会停止代理并退出。
- **平滑升级与验签**：V1.0.0 起支持软件内检查更新并校验签名；直接覆盖安装时，安装程序会先自动备份订阅、固定 IP 与其他配置（备份失败将中止升级）。0.1.x 测试版请使用同一 Windows 账户手动覆盖安装。
- **多客户端共存**：默认端口与原版 Clash Verge 隔离，可共存运行；同时开启时请仅让一个客户端接管系统代理。
- **版本校验**：[下载最新正式版并核对 SHA-256](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest) · [V1.1.3 更新说明](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v1.1.3) · [隐私说明](PRIVACY.md)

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

- **云端目录与统计**：客户端可从 `api.anchor-ip.cc` 获取[服务商目录](docs/resources.sample.json)、[规则预设](docs/presets.sample.json)与公告。匿名统计可在设置中关闭；启动前设置环境变量 `ANCHOR_IP_API_BASE=none` 可停用后台连接，应用更新检查另有独立开关。
- **推广链接披露**：文档及客户端内[静态住宅 IP](https://anchor-ip.cc/providers/?category=residential)、[跳板 VPS](https://anchor-ip.cc/providers/?category=vps) 与[订阅服务商](https://anchor-ip.cc/providers/?category=airport)包含推广链接，项目可能获得返佣用于持续免费维护。客户端不绑定任何特定服务商，你可以自由使用任意第三方服务。
- **问题反馈**：提交 [Issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues) 前请移除订阅地址、代理凭据、SSH 密钥和个人 IP，勿上传未脱敏日志。如果这个项目帮你省去了手写脚本和排查串 IP 的麻烦，欢迎点个 **⭐ Star** 支持！

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 修改，**并非 Clash Verge Rev 官方版本**。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 及全体上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（`GPL-3.0-only`）开源发布。第三方组件与地图数据保留各自版权和许可，地图来源见 [src/assets/geo/README.md](src/assets/geo/README.md)。
