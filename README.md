<p align="center">
  <img src="./docs/logo-banner.png" alt="AnchorIP" width="390">
</p>

# AnchorIP 锚点专线

**一台电脑，多个固定 IP。** AnchorIP 是基于 [Clash Verge Rev v2.6.0](https://github.com/clash-verge-rev/clash-verge-rev) 的独立开源桌面客户端。你可以为不同应用指定专线，查看入口、中转和最终出口，并在入口变化时检查出口是否仍符合预期。

[官网](https://anchor-ip.cc) · [专线演示](https://anchor-ip.cc/#home) · [功能对比](https://anchor-ip.cc/#compare) · [上手指南](https://anchor-ip.cc/#guide) · [隐私说明](PRIVACY.md)

当前版本为 **V1.0.0**。本仓库提供客户端源码和构建脚本。官方安装包与在线升级暂未开放。

## 它能做什么

假设 Chrome 用于美国店铺，VS Code 用于日本开发环境。两者可以同时运行，分别使用各自的固定出口。

| 应用 | 入口地区优选 | 中转 VPS | 固定出口示例 |
| --- | --- | --- | --- |
| Chrome | 日本，东京或大阪 | 西雅图 | 洛杉矶 · `203.0.113.18` |
| VS Code | 新加坡 | 东京 | 大阪 · `198.51.100.67` |

入口节点不可用时，地区优选可在同地区寻找其他可用节点。固定出口单独配置。地区根据节点名称识别，出口检测是独立请求的采样结果，无法证明每一条历史连接的实际出口。

- **多专线与应用调度**　按应用进程、网站或独立代理端口选择专线，保存常用场景。严格模式可在专线失效时阻断受保护流量。
- **固定 IP 向导**　配置两跳或三跳链路，可通过 SSH 在自己的 VPS 上部署 gost，检查出口变化并排查网络故障。
- **订阅管理**　从本机 Clash Verge 只读导入远程订阅，逐条查看结果，支持更新预检和回滚。
- **节点与规则**　跨策略组搜索节点，查看延迟和质量评估。规则库按分类折叠，搜索时自动展开匹配项。
- **常用 Clash 功能**　管理系统代理、TUN、策略组、连接、规则和日志。

固定 IP、VPS 和订阅需要自行准备。仅管理订阅时可以跳过专线配置。

## 从源码运行

建议使用 [Node.js](https://nodejs.org/) 26.15.0、pnpm 12.29.0 和 [Rust](rust-toolchain.toml) 1.100.1。先完成 [Tauri 系统环境配置](https://v2.tauri.app/start/prerequisites/)。Windows x64 需要 Visual Studio C++ 桌面开发工具和 WebView2。

```sh
git clone https://github.com/caseyjie-create/anchor-ip.git
cd anchor-ip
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

部分[服务商推荐](https://anchor-ip.cc/#providers)包含推广链接，项目可能获得返佣。你可以选择其他服务商。价格、支付方式和服务条款以供应商页面为准。

提交 [Issue](https://github.com/caseyjie-create/anchor-ip/issues) 前请移除订阅地址、代理凭据、SSH 密钥和个人 IP，不要上传完整配置或未脱敏日志。

## 上游与许可

AnchorIP 是独立衍生项目，基于 Clash Verge Rev v2.6.0 修改。感谢 zzzgydi、Tunglies、wonfen、MystiPanda 和所有上游贡献者，以及 [mihomo](https://github.com/MetaCubeX/mihomo)、[Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc)、[gost](https://github.com/go-gost/gost) 和 [Tauri](https://github.com/tauri-apps/tauri) 项目。

客户端源码按 [GNU General Public License v3.0](LICENSE)（GPL-3.0-only）发布。第三方组件和数据保留各自的版权和许可，地图数据见[来源说明](src/assets/geo/README.md)。
