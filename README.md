<p align="center">
  <img src="./docs/logo-banner.png" alt="AnchorIP" width="240">
</p>

# AnchorIP · 固定IP 与应用分流（基于 Clash Verge Rev）

**一台 Windows 电脑，多个固定 IP。** 让 Claude Code 走美国专线，浏览器沿用原来的规则。做跨境电商或海外社媒时，也可以把店铺后台和内容发布工具分配到不同的住宅出口。

AnchorIP 锚点专线是基于 [Clash Verge Rev v2.6.0](https://github.com/clash-verge-rev/clash-verge-rev) 和 [Mihomo](https://github.com/MetaCubeX/mihomo) 的开源 Windows 客户端。可以用自备的跳板 VPS 和静态住宅代理配置 SOCKS5 链式代理，按需在跳板前增加订阅节点。

**[下载 Windows x64](https://anchor-ip.cc/download/)**　·　[GitHub Releases](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest)　·　[在线演示](https://anchor-ip.cc/#home)　·　[首次配置](https://anchor-ip.cc/guide/)　·　[手动搭建教程](https://github.com/caseyjie-create/social-fixed-ip-guide)

Open-source Windows client for per-app fixed IP routing. Connect your VPS to a residential proxy for Claude Code, ChatGPT or Codex, optionally add an entry node by region and verify the exit IP.

![AnchorIP V1.1.2 专线概览，ChatGPT 走美国主专线，VS Code 走新加坡专线](docs/anchorip-overview-112.png)

*本页截图来自 V1.1.2 客户端，使用示例线路和连接数据。点击图片可查看原图。*

## 怎样确认应用走的是固定 IP？

1. 打开「概览」，选中专线，点击「实测出口」。两家查询服务返回相同的公网 IP 时，页面显示「双源一致」。只有一个结果会标为未核实，两者冲突时不确认地址。
2. 代理服务器可能只是接入网关。向服务商核对实际分配的公网 IP 后，点击「确认出口基准」。可勾选「每 5 分钟自动检测」。
3. 在「固定 IP 保护检查」查看业务连接是否命中。切换入口后，旧连接可能仍走原路径，请让目标应用重新连接再核对。

实时保护状态结合内核连接记录、当前策略和最近的出口实测。查询服务看到的 IP 不能证明每条连接在目标网站上显示的地址。基准偏移会提醒，检测本身不会断网。需要在专线失效时阻断受保护流量，请选择「严格保护」。

<details>
<summary>查看固定 IP 保护检查实图</summary>

![固定 IP 保护检查，逐项核对住宅出口、规则出站、断线保护和业务连接](docs/anchorip-protection-112.png)

</details>

## 中转节点断了，如何保留固定 IP？

在「代理与专线 → 代理节点 → 专线中转 → 多地区优选」勾选地区，点地区名称可单独挑节点。例如日本和韩国各选一个节点，美国选两个，台湾全选。点「预览中转修改」，确认后应用并验证。

- **自动切换入口**。内核每分钟探测一次，只在所选范围内优选。全选地区会跟随订阅新增节点。手选按完整名称匹配，同名一起入选，改名后需要重选。
- **保留住宅出口**。更换入口不会修改 VPS 和住宅代理。若不允许改用其他出口，请选「严格保护」，专线不可用时阻断受保护的流量。
- **核对应用走向**。在概览打开「固定 IP 保护检查」，分别看住宅出口实测和应用已有连接。若一个应用使用多个出口，可在首页确认整应用绑定，再重新连接。

<details>
<summary>查看多地区优选实图</summary>

![四个地区共六个候选节点，美国只选 01 和 03，台湾全选](docs/anchorip-regions-112.png)

</details>

## Windows 版怎样关闭窗口和退出？

从 V1.1.3 起，点击主窗口右上角的「×」或按 Alt+F4 会把窗口收至系统托盘，代理和专线继续运行。默认左键单击托盘图标可重新打开主窗口。需要停止代理并退出时，右键单击托盘图标，选择「退出 AnchorIP」。

升级时直接覆盖安装即可。安装程序会先备份订阅、固定 IP 和其他配置，备份失败会停止升级。如果旧版已无响应，请先在任务管理器结束 AnchorIP 主程序，再运行安装包。

[查看 V1.1.3 更新说明与校验文件](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v1.1.3)

## 已经在用 Clash Verge？从你的场景开始

| 想解决的问题 | 配置方法 |
| --- | --- |
| 订阅节点没换，网站看到的 IP 却变了 | [用一个网站测试固定出口](https://anchor-ip.cc/clash-verge-fixed-ip/) |
| 店铺用 Chrome，社媒用 Edge，希望各走一个 IP | [给不同软件分配不同 IP](https://anchor-ip.cc/clash-verge-per-app-proxy/) |
| 有静态住宅 IP，想通过现有节点连接 | [配置 SOCKS5 链式代理与跳板](https://anchor-ip.cc/clash-verge-residential-proxy/) |
| 只想让 Claude Code 走美国 IP，网页保持原线路 | [给一个 PowerShell 窗口指定独立端口](https://anchor-ip.cc/clash-verge-claude-code-us-ip/) |

每篇都有原版手动配置和 AnchorIP 操作。已有线路可以直接使用。需要购买服务时，先看[静态住宅 IP 怎么选](https://anchor-ip.cc/residential-ip/)。[服务商目录](https://anchor-ip.cc/providers/?category=residential)含推广链接，项目可能获得返佣。

## 为什么入口显示日本，出口却在美国？

下面这条 Chrome 连接访问 OpenAI API，先经过东京节点，再经跳板 VPS 到达住宅代理。这条专线实测的公网出口在洛杉矶。入口节点变化后，可以重新实测，核对固定出口是否仍与基准一致。

![Chrome 应用调度，11 条业务连接命中主专线，另 6 条请求按其他规则分流](docs/anchorip-routing-112.png)

**同一应用可以使用多个出口。** Chrome 的 17 条连接中，11 条业务连接全部命中主专线，另 6 条请求不在这条专线的保护范围内。在「应用调度」选择具体访问目标，可核对命中规则、建立连接时的入口和当前专线实测结果。

## 只让 Claude、ChatGPT 或 Codex 走固定 IP，其他应用保持原线路

以 Claude Code 和 ChatGPT 共用一个出口为例。你需要一台可用的跳板 VPS 和一条静态住宅代理。

1. **设置专线。** 在固定 IP 向导中填写跳板 VPS 和住宅代理信息。本机能直连跳板时，关闭「通过订阅节点中转」。需要先经过订阅节点时，开启此选项并选择入口节点或地区。安装客户端本身不会分配公网 IP。
2. **按需选择规则。** 在「分流规则」中取消不需要的默认项，搜索下表中的工具，勾选后启用专线并保存。如果只想让部分网站走固定 IP，就不要把整个浏览器进程绑定到专线。
3. **核对新连接。** 重新发起请求，在「应用调度」查看命中的规则与最后一跳。可直接实测专线出口，无需先分配独立端口。

| 使用场景 | 搜索这些预设 | 配置时留意 |
| --- | --- | --- |
| Claude 网页、桌面版及 Claude Code | `Claude`、`Claude Code` | 两组预设都覆盖 Anthropic 域名，通常放在同一出口 |
| ChatGPT、OpenAI API 与 Codex | `OpenAI`、`Codex` | 两组预设共用部分域名，只按域名无法区分工具 |
| Gemini 或 Cursor | `Gemini`、`Cursor` | 各自勾选需要的预设，无需绑定整个浏览器 |

**两个工具需要不同 IP 时**，先看实际联网进程。如果进程名也相同，且工具支持单独设置代理，可以让它们分别连接不同的本机端口，例如 `127.0.0.1:18101` 和 `127.0.0.1:18102`。请使用自己设置的端口。查看[预设规则和域名示例](docs/presets.sample.json)，客户端同步后的内容以当前规则库为准。

## 与原版 Clash Verge Rev 有什么区别？

两者都使用 Mihomo。原版可以通过规则、策略组和配置扩展完成复杂分流。AnchorIP 把固定出口的配置、分配和核对放进同一套界面。

| 要做的事 | Clash Verge Rev 常见做法 | AnchorIP 的操作 |
| --- | --- | --- |
| 接上静态住宅代理 | 编辑代理节点和链式代理配置 | 跟随固定 IP 向导配置两跳或三跳，可通过 SSH 在自有 VPS 部署 gost |
| 多个应用各用独立 IP | 编写进程规则并关联策略组 | 在应用调度中选进程和专线，每条专线还可使用独立代理端口 |
| 限定入口节点 | 自行维护筛选条件、测速组和切换策略 | 可混选多个地区及指定节点，自动测速和切换 |
| 确认最终出口 | 查看连接链路，再单独查询公网 IP | 查看命中规则、完整路径和出口采样，监控固定 IP 变化 |
| 避免线路故障时走错出口 | 配置回退策略和拦截规则 | 为专线启用严格模式，失效时阻断受保护流量 |
| 迁移和维护多个订阅 | 添加订阅并检查配置 | 只读导入本机 Clash Verge 远程订阅，逐条显示结果，更新可预检和回滚 |

日常仍可管理系统代理、TUN、策略组、节点、规则、连接与日志。还可评估节点质量、运行网络诊断、保存常用场景，或在规则库搜索 AI 服务、社交网站和桌面应用。

## 从已有订阅开始

1. 需要订阅入口时，进入订阅页，从本机 Clash Verge 导入或添加自己的订阅。导入不会改写原版文件。两跳专线可以跳过这一步。
2. 在固定 IP 向导中选择线路。**两跳**走「跳板 VPS → 住宅代理」，**三跳**走「订阅节点 → 跳板 VPS → 住宅代理」。软件不附送订阅、VPS 或固定 IP。
3. 给应用或网站分配专线。先检查实际出口，再启用需要的分流规则。多个客户端同时运行时，请只让一个接管系统代理。

**从 V1.0.0 起可以在软件内检查更新并校验签名。** 0.1.x 测试版需要用同一 Windows 账户手动覆盖安装。安装器会先备份并校验配置。手动下载最新版时，请核对[最新正式版的 SHA-256](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/latest)。[隐私说明](PRIVACY.md)

## 从源码运行

建议使用 [Node.js](https://nodejs.org/) 26.15.0、pnpm 12.29.0 和 [Rust](rust-toolchain.toml) 1.100.1。先完成 [Tauri 系统环境配置](https://v2.tauri.app/start/prerequisites/)。Windows x64 需要 Visual Studio C++ 桌面开发工具和 WebView2。

```sh
git clone https://github.com/caseyjie-create/anchor-ip-clash-verge.git
cd anchor-ip-clash-verge
pnpm install --frozen-lockfile
pnpm run prebuild
pnpm dev
```

预构建脚本会联网获取内核、服务组件和地理数据。运行开发版会启动本地代理内核。首次运行前请留意已有代理、系统代理和 TUN 设置。

```sh
pnpm typecheck
pnpm test
cargo test --locked -p clash-verge-config-render --lib
```

要编译本地桌面程序，可以在预构建后执行 `pnpm exec tauri build --no-bundle -- --locked`。生成自己的分发包时请使用自己的应用标识、更新源和签名密钥。仓库只包含官方更新公钥。

## 数据和推广说明

客户端可从 `api.anchor-ip.cc` 获取[服务商目录](docs/resources.sample.json)、[规则预设](docs/presets.sample.json)和公告。可在设置中关闭匿名统计。运行前设置环境变量 `ANCHOR_IP_API_BASE=none` 可停用运营后台连接，应用更新检查另有独立开关。

可按需要查看[静态住宅 IP](https://anchor-ip.cc/providers/?category=residential)、[跳板 VPS](https://anchor-ip.cc/providers/?category=vps) 和[订阅服务商](https://anchor-ip.cc/providers/?category=airport)。部分链接为推广链接，项目可能获得返佣。你可以选择其他服务商。价格、支付方式和服务条款以供应商页面为准。

提交 [Issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues) 前请移除订阅地址、代理凭据、SSH 密钥和个人 IP，不要上传完整配置或未脱敏日志。

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 修改。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 和所有上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（GPL-3.0-only）发布。第三方组件和数据保留各自的版权和许可，地图数据见[来源说明](src/assets/geo/README.md)。
