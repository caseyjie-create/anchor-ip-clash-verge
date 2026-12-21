import type { FixedIpConfig } from '@/services/cmds'
import type { ProxyGroupView, ProxyViewV1 } from '@/types/proxy-view'
import { configuredLines, indexLines } from '@/utils/connection-route'
import {
  autoGroupName,
  isSubscriptionNotice,
  poolGroupName,
} from '@/utils/proxy-region'

const managedName = (name: string) =>
  /^(?:固定住宅IP$|固定IP·|US_VPS_Jump$|Residential_ISP$|AnchorIP_(?:VPS|ISP|Auto)_)/.test(
    name,
  )

export function dailyGroup(group: ProxyGroupView) {
  const members = group.members.filter(
    (item) =>
      !managedName(item.name) &&
      !(item.kind === 'node' && isSubscriptionNotice(item.name)),
  )
  return group.members.length === members.length ? group : { ...group, members }
}

export function dailyView(view: ProxyViewV1) {
  return {
    ...view,
    global: view.global && dailyGroup(view.global),
    groups: view.groups
      .filter((group) => !managedName(group.name))
      .map(dailyGroup),
  }
}

export function switchImpact(
  view: ProxyViewV1,
  group: ProxyGroupView,
  config: FixedIpConfig | undefined,
) {
  const lines = indexLines(
    configuredLines(config?.enabled ? config : undefined),
  )
  const affected = new Set<string>()
  const entries = new Set<string>()
  const groups = new Map(view.groups.map((item) => [item.name, item]))
  for (const [outbound, line] of lines) {
    if (managedName(group.name) && group.members[0]?.name === outbound)
      affected.add(line.id)
    if (!line.useThreeHop && line.failClosed) continue
    const entry = line.firstHopPool?.length
      ? poolGroupName(line.id)
      : line.firstHopRegion
        ? autoGroupName(line.firstHopRegion)
        : line.firstHopTarget
    const candidates = new Set([entry])
    for (const target of candidates) {
      if (target === group.name) {
        entries.add(line.id)
        affected.add(line.id)
        break
      }
      const current = groups.get(target)
      if (!current) continue
      if (current.now) candidates.add(current.now)
      if (['URLTest', 'Fallback', 'LoadBalance'].includes(current.type)) {
        for (const member of current.members)
          if (member.kind === 'group') candidates.add(member.name)
      }
    }
  }
  for (const line of lines.values()) {
    if (line.backupProfileId && entries.has(line.backupProfileId))
      affected.add(line.id)
  }
  if (!affected.size && !managedName(group.name)) return
  return [...lines.values()].filter((line) => affected.has(line.id))
}
