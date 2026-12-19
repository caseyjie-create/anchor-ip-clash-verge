import type { ProxyGroupView, ProxyNodeView } from '@/types/proxy-view'

const eligible = (name: string) =>
  !!name.trim() &&
  !/^(?:固定住宅IP$|固定IP·|US_VPS_Jump$|Residential_ISP$|AnchorIP_(?:VPS|ISP|Auto)_|(?:GLOBAL|DIRECT|REJECT|REJECT-DROP|PASS|COMPATIBLE|DNS|REMATCH)$)/.test(
    name,
  )

export const firstHopGroup = (group: ProxyGroupView) =>
  !group.hidden && eligible(group.name)
export const autoHopNode = (node: ProxyNodeView) =>
  eligible(node.name) &&
  !/^(direct|reject|reject-?drop|pass|compatible|dns|rematch)$/i.test(node.type)

// Provider nodes can join an automatic group but cannot be referenced by a dialer directly.
export const firstHopNode = (node: ProxyNodeView) =>
  node.source.kind === 'core' && !node.hidden && autoHopNode(node)
