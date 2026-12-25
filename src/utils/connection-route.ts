import { bi } from '@/services/anchor-i18n'
import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'

import { processKey, resolveProcessBindings } from './process-bindings'

export function configuredLines(config?: FixedIpConfig): FixedIpRouteProfile[] {
  if (!config) return []
  const resolved = resolveProcessBindings(config)
  return [
    { ...resolved, id: 'main', name: bi('主专线', 'Primary Line') },
    ...resolved.extraProfiles,
  ]
}

export function isLineConfigured(
  line: Pick<FixedIpRouteProfile, 'skipVpsHop' | 'vps' | 'residential'>,
) {
  return (
    !!line.residential.server.trim() &&
    !!line.residential.port &&
    (!!line.skipVpsHop || (!!line.vps.server.trim() && !!line.vps.port))
  )
}

export function indexLines(lines: FixedIpRouteProfile[]) {
  const index = new Map<string, FixedIpRouteProfile>()
  for (const line of lines) {
    if (!line.enabled || !isLineConfigured(line)) continue
    const slug = line.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'extra'
    const base = line.id === 'main' ? 'Residential_ISP' : 'AnchorIP_ISP_' + slug
    let name = base
    // Match claim_unique_name in the renderer when two IDs have the same ASCII slug.
    for (let n = 2; index.has(name); n++) name = base + ' #' + n
    index.set(name, line)
  }
  return index
}

export function isResidentialProxy(name?: string) {
  return name === 'Residential_ISP' || !!name?.startsWith('AnchorIP_ISP_')
}

// The connection feed reuses metadata across byte updates and when a socket closes.
// Rule edits only apply to new sockets, even if the same app keeps sending traffic.
const originalLines = new WeakMap<IConnectionsItem['metadata'], string | undefined>()

export function rememberConnectionLine(row: IConnectionsItem, lineId?: string) {
  if (!originalLines.has(row.metadata)) originalLines.set(row.metadata, lineId)
}

export function predatesBinding(row: IConnectionsItem, lineId: string) {
  return originalLines.has(row.metadata) && originalLines.get(row.metadata) !== lineId
}

export function connectionPort({ inboundName }: IConnectionsItem['metadata']) {
  return /^AnchorIP_In_(\d+)$/.exec(inboundName ?? '')?.[1]
}

export function isExitCheck(metadata: IConnectionsItem['metadata']) {
  if (metadata.inboundName?.startsWith('AnchorIP_Check_')) return true
  if (!connectionPort(metadata)) return false
  return (
    /^(anchorip|clash-verge)(\.exe)?$/i.test(
      processKey(metadata.process || metadata.processPath || ''),
    ) &&
    /^(api\.ipapi\.is|ipwho\.is|ipinfo\.io|api\.ip\.sb|api6?\.ipify\.org)\.?$/i.test(
      metadata.host,
    )
  )
}

export function endpointAddress({ server, port }: FixedIpRouteProfile['vps']) {
  const host = server.trim()
  if (!host) return bi('待配置', 'Not configured')
  if (!port) return host
  return (
    (host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host) +
    ':' +
    port
  )
}

type Connection = Pick<IConnectionsItem, 'chains' | 'metadata'>
type Lines = ReadonlyMap<string, FixedIpRouteProfile>

// Some cores include the dialer before the residential outbound in a single chain.
export function connectionOutbound(chains: readonly string[]) {
  return (
    chains.find((name) => /^REJECT(-DROP)?$/i.test(name)) ??
    chains.find((name) => name.toUpperCase() === 'DIRECT') ??
    chains.find(isResidentialProxy) ??
    chains[0]
  )
}

// Only an explicit dialer chain links a node to this connection. Other
// Mihomo builds report the jump on a separate, uncorrelated Inner socket.
export function recordedEntry(chains: readonly string[]) {
  const outbound = connectionOutbound(chains)
  if (!isResidentialProxy(outbound)) return
  const jump =
    outbound === 'Residential_ISP'
      ? 'US_VPS_Jump'
      : outbound.replace('AnchorIP_ISP_', 'AnchorIP_VPS_')
  const position = chains.indexOf(outbound)
  const node = chains[0]
  if (
    !node ||
    /^(?:AnchorIP_|US_VPS_Jump|住宅代理|固定住宅IP|固定IP·|GLOBAL$|PASS$|COMPATIBLE$)/i.test(
      node,
    )
  )
    return
  const prev = position >= 1 ? chains[position - 1] : undefined
  if (position >= 2 && prev === jump) return node
  if (
    position >= 1 &&
    prev &&
    !/^(?:US_VPS_Jump|AnchorIP_VPS_)/.test(prev) &&
    node !== outbound
  )
    return node
}

export function residentialLine(
  { chains, metadata }: Connection,
  lines: Lines,
) {
  if (
    metadata.type === 'Inner' ||
    !lines.size ||
    chains.some((c) => /^(DIRECT|REJECT(-DROP)?)$/i.test(c))
  )
    return
  const proxy = chains.find(isResidentialProxy)
  return proxy ? lines.get(proxy) : undefined
}

export function routeForConnection(
  { chains, metadata }: Pick<IConnectionsItem, 'chains' | 'metadata'>,
  lines: Lines,
  closed: boolean,
) {
  const leaf = chains[0] ?? ''
  if (chains.some((c) => /^REJECT(-DROP)?$/i.test(c)))
    return { note: bi('连接已拦截，没有出口。', 'Connection blocked; no exit.') }
  // Mihomo tracks dialer-proxy sockets separately, without a parent connection ID.
  if (metadata.type === 'Inner') {
    const hosts = [
      metadata.host,
      metadata.destinationIP,
      metadata.remoteDestination,
    ].map((s) => (s || '').toLowerCase().replace(/^\[|\]$/g, ''))
    const candidates = Array.from(lines).filter(([name, line]) => {
      const jump =
        name === 'Residential_ISP'
          ? 'US_VPS_Jump'
          : name.replace('AnchorIP_ISP_', 'AnchorIP_VPS_')
      const endpoint = line.skipVpsHop
        ? line.useThreeHop
          ? line.residential
          : undefined
        : leaf === jump
          ? line.residential
          : line.useThreeHop
            ? line.vps
            : undefined
      return (
        endpoint &&
        hosts.includes(
          endpoint.server
            .trim()
            .toLowerCase()
            .replace(/^\[|\]$/g, ''),
        ) &&
        Number(metadata.destinationPort) === endpoint.port
      )
    })
    return {
      configured: candidates.length === 1 ? candidates[0][1] : undefined,
      note:
        candidates.length > 1
          ? bi(
              '多条专线共用此跳板，无法由中转记录确定应用出口。',
              'Multiple lines share this jump host; cannot determine app exit from transit socket.',
            )
          : bi(
              '内核中转记录。请查看应用访问网站的连接，确认是否命中住宅代理。',
              'Core transit socket. Inspect the app’s actual destination connections to confirm residential routing.',
            ),
    }
  }
  const matched = residentialLine({ chains, metadata }, lines)
  if (matched) return closed ? { historical: matched } : { matched }
  if (closed)
    return {
      note: bi(
        '已关闭连接仅显示当时的内核记录。',
        'Closed connections only show the core record captured while active.',
      ),
    }
  if (isResidentialProxy(connectionOutbound(chains))) {
    return {
      note: bi(
        '内核记录了住宅代理，无法唯一对应当前专线。',
        'Core recorded a residential outbound, but it could not be uniquely mapped to a current line.',
      ),
    }
  }
  const process = processKey(metadata.process || metadata.processPath || '')
  const bound = process
    ? Array.from(lines.values()).filter((l) =>
        l.processNames.some((name) => processKey(name) === process),
      )
    : []
  const group = chains.find(
    (name) => name === '固定住宅IP' || name.startsWith('固定IP·'),
  )
  const grouped = group
    ? Array.from(lines.values()).filter(
        (line) =>
          group ===
          (line.id === 'main' ? '固定住宅IP' : '固定IP·' + line.name.trim()),
      )
    : []
  if (bound.length || group) {
    return {
      configured: group
        ? grouped.length === 1
          ? grouped[0]
          : undefined
        : bound.length === 1
          ? bound[0]
          : undefined,
      note: !leaf
        ? bi(
            '内核没有返回出站，无法确认固定出口。',
            'Core returned no outbound; cannot confirm fixed exit.',
          )
        : leaf.toUpperCase() === 'DIRECT'
          ? bi(
              '这条连接走了直连，未使用固定出口。',
              'This connection went DIRECT and bypassed the fixed exit.',
            )
          : bi(
              '未命中住宅代理。请检查规则模式、排除域名和策略组选择，再重新连接。',
              'Missed residential outbound. Check Rule mode, excluded domains, and proxy group selection, then reconnect.',
            ),
    }
  }
  return {}
}
