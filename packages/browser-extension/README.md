# AnchorIP 浏览器助手（Chrome / Edge / Firefox MV3）

在浏览器右上角直接查看当前网站命中的 AnchorIP 固定住宅 IP 专线、一键绑定网站到指定专线，并打开免费浏览器真实出口检测页（IP / WebRTC / 时区）。

## 本地加载体验（无需编译）

1. **Chrome / Edge**：打开 `chrome://extensions`（或 `edge://extensions`）→ 开启「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择 `packages/browser-extension` 目录。
2. **Firefox**：打开 `about:debugging#/runtime/this-firefox` → 点击「临时载入附加组件」→ 选择 `packages/browser-extension/manifest.json`。
3. 打开 **AnchorIP V2.3+** 客户端 → 固定专线 →「CLI / MCP / 浏览器助手」→ 复制配对码并粘贴至扩展弹窗。

## 隐私与安全边界

- 仅向本机回环 `http://127.0.0.1:<port>` 通信，并通过 256 位随机令牌认证；
- 客户端局部 API 严格屏蔽普通网页来源，仅允许浏览器扩展源；
- 代理账密与订阅链接始终保留在桌面端，不进入浏览器扩展存储。
