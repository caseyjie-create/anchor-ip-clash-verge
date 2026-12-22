# AnchorIP — Static IP and per-app proxy routing for Clash Verge

[简体中文](README.md) · **English**

**Give each app its own exit IP. Check the path a request took and find out when an address changes.**

AnchorIP is an open-source desktop client based on Clash Verge Rev and Mihomo. Send Claude Code through a US residential proxy, use a Japanese exit for a browser profile, and keep the rest of your traffic on its existing rules.

**[Download for Windows x64 v2.3.2](https://dl.anchor-ip.cc/releases/2.3.2/AnchorIP_2.3.2_x64-setup.exe)** · [macOS v2.1.0](https://anchor-ip.cc/en/download/) · [Website](https://anchor-ip.cc/en/) · [Quick start](https://anchor-ip.cc/en/guide/) · [Releases](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases)

> Bring your own proxies or subscriptions. The app is free and does not include residential IPs. [Find out what you need](https://anchor-ip.cc/en/#prepare).

![AnchorIP dashboard with a Tokyo relay and a Los Angeles residential exit](docs/anchorip-en-cockpit-v232.png)

The screenshots show Windows v2.3.2 with simulated routes and example addresses. **Desktop translation is partial.** The steps below pair English descriptions with the Chinese labels you may see in the app. Mac builds follow a separate release schedule.

## Downloads

| Platform | Direct download | Details |
| --- | --- | --- |
| Windows 10 / 11 x64 | [Installer v2.3.2](https://dl.anchor-ip.cc/releases/2.3.2/AnchorIP_2.3.2_x64-setup.exe) | [GitHub release](https://github.com/caseyjie-create/anchor-ip-clash-verge/releases/tag/v2.3.2) |
| macOS Apple Silicon | [DMG v2.1.0](https://dl.anchor-ip.cc/releases/2.1.0/AnchorIP_2.1.0_aarch64.dmg) | [Mac setup](https://anchor-ip.cc/en/macos-fixed-ip/) |
| macOS Intel | [DMG v2.1.0](https://dl.anchor-ip.cc/releases/2.1.0/AnchorIP_2.1.0_x64.dmg) | [SHA-256 checksums](https://anchor-ip.cc/en/download/#checks) |

Back up your settings before upgrading. The Windows installer backs up the current account configuration. The Mac build is not notarized. Verify the source and checksum before installing.

## Set up your first static IP route

1. **Connect a relay.** In Subscriptions (日常代理与订阅), add a subscription or [import one from Clash Verge](https://anchor-ip.cc/en/clash-verge-coexistence/). The import leaves the original profiles in place. Test a node.
2. **Add the exit.** Open Fixed Routes (固定专线). For a [two-hop route without a VPS](https://anchor-ip.cc/en/no-vps-residential-ip/), choose the relay and enter a residential gateway, port and credentials. Enable, save and apply. For an IP allowlist, review [VPS relay options](https://anchor-ip.cc/en/clash-chain-proxy/).
3. **Assign and verify an app.** In Routing (分流与防封), choose a process or website and save. Send a fresh request and find its destination in App Routing (应用调度). Run an exit test on the route that actually matched.

Only one client should control the system proxy and TUN. To try AnchorIP alongside another client, use a dedicated local port with a single app.

[Check a live route](https://anchor-ip.cc/en/verify-app-route/) · [Relay vs. exit](https://anchor-ip.cc/en/transit-vs-exit/) · [Check this browser](https://anchor-ip.cc/en/check/)

## AnchorIP vs. Clash Verge Rev

| Task | Typical Clash Verge Rev workflow | AnchorIP on Windows |
| --- | --- | --- |
| Residential proxy | Configure proxy chaining | Choose password authentication or an allowlisted relay |
| Per-app routing | Maintain process and domain rules | Assign routes and inspect child processes |
| Failover | Maintain group filters | Restrict fallback to selected countries and nodes |
| IP changes | Compare results manually | Set an address or region baseline and review pause status |
| Browser profiles | Configure multiple listeners | Assign ports, test them and check for duplicate exits |
| Troubleshooting | Read logs and rule order | Simulate a match and review changes before applying them |

[Compare 12 common workflows](https://anchor-ip.cc/en/compare/)

## Routing examples

One app can reach several destinations through different routes. Inspect each live connection and compare it with a fresh test of its matched route.

![Chrome connections in the app routing view](docs/anchorip-en-dispatch-v232.png)

| Goal | Guides |
| --- | --- |
| Route AI clients | [Claude Code](https://anchor-ip.cc/en/claude-code-fixed-ip/) · [ChatGPT](https://anchor-ip.cc/en/chatgpt-fixed-ip/) · [Codex](https://anchor-ip.cc/en/codex-fixed-ip/) · [OpenAI API](https://anchor-ip.cc/en/openai-api-fixed-ip/) |
| Manage several exits | [Multiple IPs on one PC](https://anchor-ip.cc/en/multi-ip-desktop/) · [Regional failover](https://anchor-ip.cc/en/region-failover/) |
| Separate browser profiles | [Using a port pool](https://anchor-ip.cc/en/fingerprint-browser-port-pool/) |
| Investigate a change | [Unexpected IP changes](https://anchor-ip.cc/en/fixed-ip-changed/) · [Network reputation](https://anchor-ip.cc/en/residential-ip-purity-check/) |

<details>
<summary>Verify an exit before locking it</summary>

![Verify an exit before locking it](docs/anchorip-en-workbench-v232.png)

</details>

<details>
<summary>Review four ports and check for duplicate exits</summary>

![Review four ports and check for duplicate exits](docs/anchorip-en-portpool-v232.png)

</details>

<details>
<summary>Simulate the rule for an API host</summary>

![Simulate the rule for an API host](docs/anchorip-en-rules-v232.png)

</details>

<details>
<summary>Compare direct, subscription and static proxy traffic</summary>

![Compare direct, subscription and static proxy traffic](docs/anchorip-en-traffic-v232.png)

</details>

<details>
<summary>See the dashboard in dark mode</summary>

![See the dashboard in dark mode](docs/anchorip-en-cockpit-dark-v232.png)

</details>

## Developer tools

- [Anchor CLI](packages/anchor-ip-cli) runs a command through a selected route. With a trusted baseline and a compatible listener, try `anchor run --line main --verify --exact-ip -- claude`. Replace `main` with your route.
- [MCP server](packages/anchor-ip-mcp) exposes route queries and diagnostics to development tools.
- [Browser extension](packages/browser-extension) works with the desktop client.

## Common questions

**Do I need to rent a VPS?** A reachable password-based proxy usually works without one. Some providers require a stable source IP on an allowlist.

**Does the browser test cover every app?** It measures the browser requests sent to the test services. Verify other applications separately.

**Does a mismatch mean traffic was blocked?** Check whether the route was successfully paused. If the result is unknown or enforcement failed, stop the affected app and retest. No proxy can guarantee access to a third-party service.

## Build from source

Use [Node.js](https://nodejs.org/) 26.15.0, pnpm 12.29.0 and the [pinned Rust toolchain](rust-toolchain.toml). Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/caseyjie-create/anchor-ip-clash-verge.git
cd anchor-ip-clash-verge
pnpm install --frozen-lockfile
pnpm run prebuild
pnpm dev
```

Prebuild downloads the core, service components and geographic data. Running the development app starts a local proxy core. Check the current system proxy and TUN settings first.

```sh
pnpm typecheck
pnpm test
node --test packages/anchor-ip-mcp/test/cli-and-mcp.test.mjs
cargo test --locked -p clash-verge-config-render --lib
```

For a local build run `pnpm exec tauri build --no-bundle -- --locked` after prebuild. Use your own application ID, update sources and signing keys when redistributing.

## Data, referrals and feedback

The client retrieves the [provider catalog](docs/resources.sample.json), [rule presets](docs/presets.sample.json) and announcements from `api.anchor-ip.cc`. Anonymous statistics can be disabled in settings. Set `ANCHOR_IP_API_BASE=none` before launch to disable the backend connection. Application updates have a separate control.

Some [provider links](https://anchor-ip.cc/en/providers/) pay a commission to support maintenance. No specific provider is required. Compare plan terms and confirm the current price directly with the provider.

Before [filing an issue](https://github.com/caseyjie-create/anchor-ip-clash-verge/issues), review the diagnostic report and remove credentials, IP addresses, SSH keys, subscription URLs and other personal data.

## Credits and license

AnchorIP is an independent fork of [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev) v2.6.0. Thanks to zzzgydi, Tunglies, wonfen, MystiPanda, the upstream contributors and the teams behind [Mihomo](https://github.com/MetaCubeX/mihomo), [Clash Verge Service](https://github.com/clash-verge-rev/clash-verge-service-ipc), [gost](https://github.com/go-gost/gost) and [Tauri](https://tauri.app/).

The client is released under [GPL-3.0-only](LICENSE). Third-party components retain their respective licenses. See [map data credits](src/assets/geo/README.md).
