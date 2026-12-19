import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'

export function configuredLines(config?: FixedIpConfig): FixedIpRouteProfile[] {
  return config
    ? [{ ...config, id: 'main', name: '主专线' }, ...config.extraProfiles]
    : []
}

export function indexLines(lines: FixedIpRouteProfile[]) {
  const index = new Map<string, FixedIpRouteProfile>()
  for (const line of lines) {
    if (
      !line.enabled ||
      !line.vps.server.trim() ||
      !line.vps.port ||
      !line.residential.server.trim() ||
      !line.residential.port
    )
      continue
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

export function routeForConnection(
  { chains, metadata }: Pick<IConnectionsItem, 'chains' | 'metadata'>,
  lines: ReadonlyMap<string, FixedIpRouteProfile>,
  closed: boolean,
) {
  const leaf = chains[0] ?? ''
  if (closed) return { note: '已关闭连接仅显示当时的内核记录。' }
  if (chains.some((c) => /^REJECT(-DROP)?$/i.test(c)))
    return { note: '连接已拦截，没有出口。' }
  // Mihomo tracks dialer-proxy sockets separately, without a parent connection ID.
  if (metadata.type === 'Inner') {
    const hosts = [
      metadata.host,
      metadata.destinationIP,
      metadata.remoteDestination,
    ].filter(Boolean)
    const candidates = Array.from(lines).filter(([name, line]) => {
      const jump =
        name === 'Residential_ISP'
          ? 'US_VPS_Jump'
          : name.replace('AnchorIP_ISP_', 'AnchorIP_VPS_')
      const endpoint =
        leaf === jump
          ? line.residential
          : line.useThreeHop
            ? line.vps
            : undefined
      return (
        endpoint &&
        hosts.includes(endpoint.server) &&
        Number(metadata.destinationPort) === endpoint.port
      )
    })
    return {
      configured: candidates.length === 1 ? candidates[0][1] : undefined,
      note: '这是内核的中转连接。请查看应用访问网站的连接，确认是否命中住宅代理。',
    }
  }
  const matched = lines.get(leaf)
  if (matched) return { matched }
  if (isResidentialProxy(leaf)) {
    return { note: '内核记录了住宅代理，无法唯一对应当前专线。' }
  }
  const base = (s: string) =>
    s.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()?.toLowerCase()
  const process = base(metadata.process || metadata.processPath || '')
  const bound = process
    ? Array.from(lines.values()).filter((l) =>
        l.processNames.some((name) => base(name) === process),
      )
    : []
  if (
    bound.length ||
    chains.some((name) => name === '固定住宅IP' || name.startsWith('固定IP·'))
  ) {
    return {
      configured: bound.length === 1 ? bound[0] : undefined,
      note: !leaf
        ? '内核没有返回出站，无法确认固定出口。'
        : leaf.toUpperCase() === 'DIRECT'
          ? '这条连接走了直连，未使用固定出口。'
          : '这条连接未命中住宅代理，请检查分流规则和策略组选择。',
    }
  }
  return {}
}
