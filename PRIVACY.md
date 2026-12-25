# Privacy Policy (AnchorIP)

**Applies to** the AnchorIP desktop client in <https://github.com/caseyjie-create/anchor-ip-clash-verge>.

**Last updated** 2026-12-21

AnchorIP is a free and open-source derivative of
[Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev)
(`GPL-3.0-only`) built for managing the [mihomo](https://github.com/MetaCubeX/mihomo)
proxy core and fixed residential IP chains. The client does not require an
AnchorIP account. Remote services can see the source address of requests
they receive.

## 1. Summary

- Proxy profiles, fixed-IP configuration, and logs are stored locally.
  Exported backups and any configured remote backups are separate copies.
- During **One-Click VPS Deployment**, your SSH root password or private key is
  used solely in memory to configure `gost` on the VPS you specify and is
  **immediately zeroed/discarded after deployment — never written to disk or
  logs**.
- By default the app communicates with the AnchorIP control-plane endpoint
  (`https://api.anchor-ip.cc`, overridable via `ANCHOR_IP_API_BASE`) to fetch
  hot-updatable Resource Center / preset catalogs and send minimal **anonymous
  install/active heartbeats** and **Resource Center click counts** (Section 3)
  so maintainers can measure aggregate install counts, active versions, and
  platform distribution. You can disable telemetry at any time in *Settings →
  Miscellaneous → Anonymous Install & Campaign Statistics*
  (`enable_anonymous_telemetry: false`).
- The installation and click statistics payloads omit proxy credentials,
  subscription links, visited domains, hardware identifiers and DNS queries.

## 2. Data stored on your device

All application data is stored in an isolated AnchorIP directory so it does not
conflict with official Clash Verge Rev installations:

| Platform | Location |
| --- | --- |
| Windows | `%APPDATA%\io.github.caseyjie-create.anchor-ip` |
| macOS | `~/Library/Application Support/io.github.caseyjie-create.anchor-ip` |
| Linux | `$XDG_DATA_HOME/io.github.caseyjie-create.anchor-ip` |

This directory contains your local settings (`verge.yaml`), fixed-IP chain
configuration, local SSH host key pins (`vps_known_hosts.json`), local traffic
ledger aggregates (`traffic_ledger.json`, including top residential domains and
process names for the current day/month), local encryption key material
(`.encryption_key`), random anonymous `install_id`, cached catalog files, proxy
profiles, logs, and mihomo runtime files. Windows upgrades may also leave
snapshots in `%APPDATA%\io.github.caseyjie-create.anchor-ip.upgrade-backups`.
These can contain credentials and remain after uninstall. Protect backups
as carefully as the original configuration.

**Recovery Center.** The local `recovery` directory can contain the last
valid and previous fixed-IP settings, the previous contents of a remote
subscription, and a copy of a damaged source file. These local recovery
points can contain credentials. The separate encrypted migration file
includes fixed-IP settings and remote subscription details. Importing
subscriptions requests their current content from the providers. Local
scripts and general application preferences are excluded from this transfer.

**Application routing.** With an active fixed-IP line, AnchorIP asks the
local Mihomo core to identify the process behind each connection unless
the profile already specifies `find-process-mode`. The client uses process
names, parent-child process tree snapshots (`sysinfo`), and executable paths,
when available, to show which app or child process made a connection, flag
child-process route drift, record app domains locally ("Learning Mode" without
decrypting HTTPS), and apply routing rules. Saved process bindings and scenes
can contain these names or paths. AnchorIP does not include them in catalog
requests, installation statistics or provider click reports.

**Local loopback bridge (`127.0.0.1`).** For optional local integration with
`anchor-ip-cli`, `anchor-ip-mcp`, and the AnchorIP Browser Assistant extension,
the embedded single-instance loopback HTTP server exposes `/api/v1/*` endpoints
bound strictly to `127.0.0.1` and protected by a random instance token stored
only under your OS user data directory (`singleton-instance.json`). Cross-origin
headers are allowed exclusively for browser extension origins (`chrome-extension://`,
`moz-extension://`) and never for arbitrary web pages. These endpoints omit all
upstream proxy passwords, VPS credentials, local port passwords, and private
browsing history.

## 3. Network connections the application makes

- **Proxy traffic & subscriptions**: Routed strictly according to the profiles,
  VPS jump host, and residential ISP proxy you configure.
- **Regional entry selection** uses Mihomo to test eligible subscription nodes
  against `https://www.gstatic.com/generate_204` every minute. A whole region
  can include newly added nodes. Selecting names limits the candidate list
  to the chosen names, including duplicates across providers.
- **Automatic fallback** checks both candidate paths against
  `https://www.gstatic.com/generate_204` at one-minute intervals. This applies
  when a backup line or ordinary proxy fallback is enabled, including existing
  lines configured to allow fallback. Strict protection does not enable these
  fallback checks. Dedicated local ports stay on the original residential proxy.
- **Anonymous install / daily active heartbeat (opt-out)**: When enabled and a
  control-plane URL is configured (local debug builds do not report to the
  production endpoint unless `ANCHOR_IP_API_BASE` is explicitly set), AnchorIP
  sends a lightweight JSON ping at startup, once per 24 hours, and at most once
  per minute after Fixed IP mode changes, containing only:
  - A randomly generated UUID v4 (`installId`) stored locally in `install_id`
    (not derived from hardware or OS account identifiers)
  - App version, OS name, CPU architecture, release channel (`stable`/`dev`)
  - Anonymous Fixed IP adoption summary: whether Fixed IP is enabled, route
    architecture (`off`, `two_hop_no_vps`, `three_hop`, `two_hop_vps`, `direct`),
    ready line count, and whether local dedicated port pool is enabled
  The backend does **not** persist your raw IP address; only an aggregate
  country code header provided by the edge CDN (when present) may be tallied.
  Can be turned off anytime in *Settings → Miscellaneous*.
- **Resource Center click count (opt-out)**: When you click a provider button,
  campaign banner, or copy a coupon in *Resource Center* (and anonymous stats
  are enabled), AnchorIP records the target ID, category ID, event type, OS,
  and app version (no user or install ID is attached).
- **Direct installer download count**: Requests to `dl.anchor-ip.cc` for full
  installer downloads record only the version, filename, coarse source
  (`website`, `updater`, `github`, `direct`), and edge country code — never raw
  IP addresses or user identifiers.
- **Provider and routing catalogs.** The client checks `resources.json` and
  `presets.json` shortly after startup and every 10 minutes in the background.
  Returning to the app can also trigger a check. While the provider list is
  visible, the client checks `resources.json` about every 15 seconds for
  changes to providers, promotions and announcements. These requests use
  HTTP cache validators when available. External links open in your default
  browser.
- **Application update check** uses the configured update endpoints on
  `api.anchor-ip.cc` and GitHub. Automatic checks can be disabled separately
  in settings. Installer downloads use `dl.anchor-ip.cc` or GitHub Releases.
- **Fixed IP protection check** compares connections and DNS and IPv6 settings
  locally. A manual check sends queries through the selected line to services
  such as `api.ipapi.is`, `ipwho.is` or `ipinfo.io`. It compares the returned address
  with a response from `api.ip.sb` or `api.ipify.org`. Each provider can see the
  source address and time of the request. The screenshot control masks
  address fields in the overview and application routing views. It does not
  change what the network or external services can see.
- **IP information card & latency/link tests**: Queries third-party IP echo
  endpoints (such as `api.ip.sb`, `ipapi.co`, `ipwho.is`, `ip.api.skk.moe`,
  `get.geojs.io`) only to display or verify your active exit IP. AI/social
  unlock probes contact the selected target services only when manually
  triggered. Catalog fallback may read `raw.githubusercontent.com` when the
  primary control plane is unreachable. IPv4 and IPv6 checks query api.ipify.org
  and api6.ipify.org through the selected route. An exit check can also obtain
  the approximate city and country from ipinfo.io.
- **Live exit monitoring** defaults to on for configured, enabled lines. It
  preserves previous opt-outs. Disable it per line unless an exit lock requires
  monitoring. Checks contact external IP services through the line on startup,
  on observed transit changes, after reconnect or wake, and every five minutes
  while the WebView runs. An inconclusive check may trigger two quick retries.
  Only cross-checked results update the local comparison address and recent
  30-day exit IP history. Turning off monitoring clears the comparison address.
  The separate daily summary in local WebView storage contains app executable
  names, line IDs, incident types, times and counters. Destination names and
  IPs used to correlate route recovery stay in memory and are excluded from
  the summary. Monitoring cannot observe periods when the WebView is closed.
- **User-confirmed exit address & exit lock protection** are stored in your local
  `fixed_ip.yaml` (with legacy fallback in local WebView storage) alongside the
  chosen lock mode (`alertOnly`, `regionLock`, or `exactIpLock`). When a line is
  paused by exact-IP or region-lock protection, the pause state stays in memory
  and routes that line's policy group and dedicated port to `REJECT` until
  re-verified or confirmed by you. Opening **Verify Browser Exit** launches
  `https://anchor-ip.cc/check/#expected=...` using the URL `#hash` fragment so
  the expected IP is compared locally in your browser and never transmitted to
  AnchorIP servers. The client keeps up to 20 observed entry changes per line in
  memory for the current session.
- **mihomo core update / WebDAV backup**: Only triggered when you explicitly
  initiate or configure them.

## 4. Third-party components

AnchorIP bundles or depends on:

- **Clash Verge Rev** (upstream base, GPL-3.0)
- **mihomo (Clash.Meta)** proxy core (GPL-3.0)
- **Tauri** and your operating system's WebView (Edge WebView2 on Windows,
  WKWebView on macOS, WebKitGTK on Linux)

## 5. Contact

Open an issue at <https://github.com/caseyjie-create/anchor-ip-clash-verge/issues>. Please
never attach logs or config files containing proxy passwords, subscription
tokens, or credentials to public issues.
