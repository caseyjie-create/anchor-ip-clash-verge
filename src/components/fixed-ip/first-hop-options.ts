import { bi } from '@/services/anchor-i18n'
import type { FixedIpConfig } from '@/services/cmds'
import type {
  ProxyGroupView,
  ProxyNodeView,
  ProxyViewV1,
} from '@/types/proxy-view'
import {
  automaticRegion,
  isSubscriptionNotice,
  regionCode,
} from '@/utils/proxy-region'

const eligible = (name: string) =>
  !!name &&
  name.trim() === name &&
  !/\p{Cc}/u.test(name) &&
  !/^(?:固定住宅IP$|固定IP·|US_VPS_Jump$|Residential_ISP$|AnchorIP_(?:VPS|ISP|Auto)_|(?:GLOBAL|DIRECT|REJECT(?:-?DROP)?|PASS(?:-?RULE)?|COMPATIBLE|DNS|REMATCH)$)/i.test(
    name,
  )

export const firstHopGroup = (group: ProxyGroupView) =>
  !group.hidden && eligible(group.name)
export const autoHopNode = (node: ProxyNodeView) =>
  eligible(node.name) && eligible(node.type) && !isSubscriptionNotice(node.name)

export const entryHealthLabel = {
  get testing() {
    return bi('测速中', 'Testing')
  },
  get error() {
    return bi('探测失败', 'Probe Failed')
  },
  get timeout() {
    return bi('探测超时', 'Timeout')
  },
  get untested() {
    return bi('未测', 'Untested')
  },
  get stale() {
    return bi('待复测', 'Stale')
  },
}

export function memberName(view: ProxyViewV1 | undefined, name: string) {
  const seen = new Set<string>()
  while (view && name && !seen.has(name)) {
    seen.add(name)
    const group =
      view.global?.name === name
        ? view.global
        : view.groups.find((g) => g.name === name)
    if (!group?.now || group.type === 'LoadBalance') break
    name = group.now
  }
  return name
}

export function duplicateEntryNames(view?: ProxyViewV1) {
  const counts = new Map<string, number>()
  for (const node of Object.values(view?.records ?? {})) {
    if (autoHopNode(node))
      counts.set(node.name, (counts.get(node.name) ?? 0) + 1)
  }
  return new Map([...counts].filter(([, n]) => n > 1))
}

// Provider nodes can join an automatic group but cannot be referenced by a dialer directly.
export const firstHopNode = (node: ProxyNodeView) =>
  node.source.kind === 'core' && !node.hidden && autoHopNode(node)

export type EntrySelection = Pick<
  FixedIpConfig,
  'firstHopTarget' | 'firstHopRegion' | 'firstHopPool'
>

export type RegionChoice = NonNullable<EntrySelection['firstHopPool']>[number]

export function entryRegions({ firstHopPool, firstHopRegion }: EntrySelection) {
  return (
    firstHopPool ??
    (firstHopRegion ? [{ region: firstHopRegion, nodes: [] }] : [])
  )
}

export function entryFromRegions(choices: RegionChoice[]): EntrySelection {
  const single = choices.length === 1 && !choices[0].nodes.length
  return {
    firstHopTarget: '',
    firstHopRegion: single ? choices[0].region : undefined,
    firstHopPool: single || !choices.length ? undefined : choices,
  }
}

export function poolMatches(pool: RegionChoice[], name: string) {
  const label = automaticRegion(name)
  const choice = label && pool.find((item) => item.region === regionCode(label))
  return !!choice && (!choice.nodes.length || choice.nodes.includes(name))
}

export function firstHopGroupIssue(
  group: ProxyGroupView,
  safeGroups: readonly string[] | undefined,
) {
  const name = group.name
  if (!group.members.length)
    return bi(
      `「${name}」没有可用成员，请选择其他入口。`,
      `"${name}" has no available members; choose another transit entry.`,
    )
  if (group.now === 'DIRECT')
    return bi(
      `「${name}」当前选择 DIRECT，已禁止用它直连 VPS。请改选地区或具体节点。`,
      `"${name}" currently resolves to DIRECT and is blocked. Choose a region or specific node.`,
    )
  if (!safeGroups)
    return bi(
      '暂时无法验证策略组，请选择地区或具体节点。',
      'Unable to verify policy group safety right now; choose a region or specific node.',
    )
  if (!safeGroups.includes(name))
    return bi(
      `「${name}」包含直连或无法确认的成员，请改选地区或具体节点。`,
      `"${name}" includes DIRECT or unverified members; choose a region or specific node.`,
    )
}

export function firstHopIssue(
  line: EntrySelection & { useThreeHop: boolean },
  view: ProxyViewV1 | undefined,
  safeGroups: readonly string[] | undefined,
) {
  if (!line.useThreeHop) return
  if (!view)
    return bi(
      '正在读取订阅节点，暂时无法确认入口。',
      'Loading subscription nodes; transit cannot be verified yet.',
    )
  const { firstHopTarget: name } = line
  const regions = entryRegions(line)
  if (regions.length) {
    if (
      !Object.values(view.records).some(
        (node) => autoHopNode(node) && poolMatches(regions, node.name),
      )
    )
      return bi(
        '订阅中未找到任何已选节点，请更新订阅或重新选择。',
        'No selected nodes found in subscription; refresh subscription or reselect.',
      )
    return
  }
  if (name === 'DIRECT')
    return bi(
      'DIRECT 会绕过订阅节点，无法用于三跳中转。',
      'DIRECT bypasses subscription transit and cannot be used here.',
    )
  if (
    Object.values(view.records).some((n) => n.name === name && firstHopNode(n))
  )
    return
  const group = view.groups.find((g) => g.name === name && firstHopGroup(g))
  if (!group)
    return !name || name === 'PROXY'
      ? bi(
          '请选择地区或节点，也可以改用安全策略组。',
          'Select a region, specific node, or safe policy group.',
        )
      : bi(
          `订阅中找不到「${name}」，请重新选择入口。`,
          `"${name}" not found in subscription; choose another transit entry.`,
        )
  return firstHopGroupIssue(group, safeGroups)
}
