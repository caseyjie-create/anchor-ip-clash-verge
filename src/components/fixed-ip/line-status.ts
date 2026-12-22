import { useEffect, useState } from 'react'
import useSWR from 'swr'
import useSWRMutation from 'swr/mutation'

import { useConnectionData } from '@/hooks/use-connection-data'
import { useProxiesData } from '@/providers/app-data-context'
import { bi, useBi } from '@/services/anchor-i18n'
import {
  getExitRoutes,
  verifyFixedIpExit,
  type ExitRoutes,
  type FixedIpConfig,
  type FixedIpRouteProfile,
} from '@/services/cmds'
import { nodeHealth } from '@/store/entry-history'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  configuredLines,
  endpointAddress,
  indexLines,
} from '@/utils/connection-route'
import {
  autoGroupName,
  poolGroupName,
  poolLabel,
  regionLabel,
} from '@/utils/proxy-region'

import { getEntryGeneration, useEntryGeneration } from './first-hop-history'
import { entryHealthLabel, memberName, poolMatches } from './first-hop-options'
import { lineEvidence, linePolicy } from './line-evidence'

export function useLineVerdict(
  line: FixedIpRouteProfile,
  outbound: string | undefined,
  view: ProxyViewV1 | undefined,
  ruleMode: boolean,
) {
  const biLocal = useBi()
  const {
    response: { data },
  } = useConnectionData({ enabled: line.enabled })
  const policy = linePolicy(view, outbound, ruleMode)
  const { state, now } = policy
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const byLeaf = indexLines(configuredLines(config))
  const evidence = lineEvidence(
    line,
    outbound,
    data.activeConnections,
    byLeaf,
    config?.excludedDomains,
  )
  const selected =
    now &&
    (state === 'backup'
      ? (byLeaf.get(now)?.name ?? biLocal('备用专线', 'Backup line'))
      : memberName(view, now))
  const policyText = {
    primary: biLocal('本线住宅代理', 'Primary residential exit'),
    backup: biLocal('已切至备用专线', 'Switched to backup line'),
    ordinary: biLocal('已切至普通代理', 'Switched to general proxy'),
    direct: biLocal('正在直连', 'Direct connection'),
    blocked: biLocal('策略组拒绝连接', 'Policy group rejecting'),
    inactive: biLocal('未使用规则分流', 'Not in Rule mode'),
    pending: biLocal('等候内核确认', 'Waiting for core status'),
  }[state]
  const issue = state === 'blocked' || state === 'direct'
  const fallback = state === 'backup' || state === 'ordinary'
  const warning = issue
    ? biLocal(
        `策略组当前选择 ${now}。新连接不会使用本线住宅代理，已有连接可能保持原路径。`,
        `Policy group currently selects ${now}. New connections will not use this residential exit; existing connections may stay on their previous path.`,
      )
    : state === 'inactive'
      ? biLocal(
          '当前不是规则模式，专线绑定规则不会生效。',
          'Not in Rule mode; fixed line routing rules are inactive.',
        )
      : fallback
        ? biLocal(
            `当前出站为 ${selected}。本线的住宅检测结果不代表回退后的应用出口。`,
            `Active outbound is ${selected}. Residential probes for this line do not represent fallback traffic exits.`,
          )
        : state === 'pending'
          ? biLocal(
              '尚未取得专线策略组的当前出站，暂时无法确认规则路径。',
              'Active policy group outbound is not loaded yet; cannot verify rule path.',
            )
          : evidence.misses
            ? biLocal(
                '有绑定应用的活动连接未命中本线，请检查排除规则或重新联网。',
                'Active connections from bound apps missed this line. Check exclusions or reconnect.',
              )
            : ''
  return {
    policy,
    policyText,
    evidence,
    issue,
    fallback,
    warning,
    outbound,
    bound: line.processNames.some(
      (name) => name.trim() && !name.trim().startsWith('#'),
    ),
  }
}

export { memberName }

type Route = Pick<
  FixedIpConfig,
  | 'vps'
  | 'residential'
  | 'useThreeHop'
  | 'skipVpsHop'
  | 'firstHopTarget'
  | 'firstHopRegion'
  | 'firstHopPool'
  | 'localPort'
> & { id?: string }
export const configuredPath = (route: Route) => [
  [
    bi('本机入口', 'Local entry'),
    route.localPort ? String(route.localPort) : bi('规则分流', 'Rule routing'),
  ],
  ...(route.useThreeHop
    ? [
        [
          bi('订阅节点', 'Transit'),
          route.firstHopPool?.length
            ? bi(
                `${poolLabel(route.firstHopPool)}自动优选`,
                `${poolLabel(route.firstHopPool)} Auto`,
              )
            : route.firstHopRegion
              ? bi(
                  `${regionLabel(route.firstHopRegion)}自动优选`,
                  `${regionLabel(route.firstHopRegion)} Auto`,
                )
              : route.firstHopTarget || bi('自动选择', 'Auto'),
        ],
      ]
    : []),
  ...(route.skipVpsHop ? [] : [[bi('跳板 VPS', 'Jump VPS'), endpointAddress(route.vps)]]),
  [bi('住宅代理', 'Residential'), endpointAddress(route.residential)],
]

export function autoEntry(
  view: ProxyViewV1 | undefined,
  code?: string,
  pool?: FixedIpConfig['firstHopPool'],
  id = 'main',
  upstream?: string,
) {
  const label =
    (pool?.length ? poolLabel(pool) : regionLabel(code ?? '')) +
    bi('优选 · ', ' Auto · ')
  const target = pool?.length ? poolGroupName(id) : autoGroupName(code ?? '')
  if (upstream !== target)
    return { status: label + bi('等待内核确认', 'Waiting for core') }
  const group = view?.groups.find(({ name }) => name === target)
  if (!group) return { status: label + bi('等待内核更新', 'Waiting for reload') }
  const node = group.now
  if (!node || /^(REJECT|REJECT-DROP|DIRECT|COMPATIBLE|PASS)$/i.test(node))
    return { status: label + bi('暂无可用节点', 'No available node') }
  const choices = pool?.length ? pool : [{ region: code ?? '', nodes: [] }]
  if (!poolMatches(choices, node))
    return { status: label + bi('节点不在已选范围', 'Node outside selected pool') }
  const members = group.members.filter((m) => m.name === node)
  if (members.length > 1)
    return {
      status: label + node + bi(' · 同名节点待确认', ' · Duplicate node name'),
    }
  const member = members[0]
  const record = member?.kind === 'node' && view?.records[member.recordId]
  if (!record) return { status: label + bi('节点待确认', 'Node pending') }
  const sample = record.history.at(-1)
  const health = nodeHealth(sample, Date.now())
  const detail =
    health === 'measured' ? sample?.delay + ' ms' : entryHealthLabel[health]
  return { status: label + node + ' · ' + detail }
}
export type Line = { port?: number; profileId?: string; outbound?: string }

export function useExitRoutes(poll = false) {
  return useSWR('getExitRoutes', getExitRoutes, {
    dedupingInterval: 3000,
    refreshInterval: poll ? 15000 : 0,
    refreshWhenHidden: true,
  })
}

const blockedMember = (name: string) =>
  /^(DIRECT|REJECT(-DROP)?|PASS|COMPATIBLE)$/i.test(name)

const isAnchorVpsName = (name?: string) =>
  name === 'US_VPS_Jump' || !!name?.startsWith('AnchorIP_VPS_')

export function entryDialerTarget(outbound?: string, routes?: ExitRoutes) {
  const first = outbound && routes?.dialers[outbound]
  if (!first) return undefined
  return isAnchorVpsName(first) ? routes?.dialers[first] : first
}

export function entryMatchesTarget(
  recorded: string | undefined,
  currentTarget: string | undefined,
  view: ProxyViewV1 | undefined,
) {
  if (!recorded || !currentTarget) return true
  if (recorded === currentTarget) return true
  const group = view?.groups.find((g) => g.name === currentTarget)
  if (group?.type === 'LoadBalance') {
    return group.members.some((m) => m.name === recorded)
  }
  return false
}

export function blockedRoute(
  routes?: ExitRoutes,
  outbound?: string,
  view?: ProxyViewV1,
) {
  const entry = entryDialerTarget(outbound, routes)
  return !!entry && blockedMember(memberName(view, entry))
}

export function useBlockedLines(lines: FixedIpRouteProfile[]) {
  const { data: routes } = useExitRoutes()
  const { proxyView } = useProxiesData()
  const blocked = new Set<string>()
  for (const [leaf, line] of indexLines(lines)) {
    if (line.useThreeHop && blockedRoute(routes, leaf, proxyView))
      blocked.add(line.id)
  }
  return blocked
}

export function resolveEntry(
  line: Route,
  outbound: string | undefined,
  routes: ExitRoutes | undefined,
  view: ProxyViewV1 | undefined,
) {
  if (!line.useThreeHop) return undefined
  const jump = outbound && routes?.dialers[outbound]
  const actual = entryDialerTarget(outbound, routes)
  const target =
    actual ||
    (line.firstHopPool?.length
      ? poolGroupName(line.id ?? 'main')
      : line.firstHopRegion
        ? autoGroupName(line.firstHopRegion)
        : line.firstHopTarget)
  const node = memberName(view, target)
  const group = view?.groups.find((g) => g.name === node)
  if (jump && !actual) return bi('未接入订阅', 'Subscription not linked')
  if (!target) return bi('请选择订阅入口', 'Select transit node')
  if (blockedMember(node)) return bi('已阻止直连', 'Direct blocked')
  if (group?.type === 'LoadBalance')
    return node + bi(' · 负载均衡', ' · Load balance')
  if (group && !group.now) return node + bi(' · 等待选择', ' · Pending selection')
  if (
    !actual &&
    node === target &&
    !Object.values(view?.records ?? {}).some((n) => n.name === target)
  )
    return target + bi(' · 配置策略', ' · Policy')
  return node
}

let probeCounter = 0

export const nextProbeId = (prefix = 'probe') =>
  `${prefix}:${Date.now()}:${++probeCounter}`

export function reportExitLatencyMs(report: {
  exitIntel?: { latencyMs?: number | null } | null
  stages?: Array<{ id?: string; latencyMs?: number | null }>
}): number | undefined {
  if (
    typeof report.exitIntel?.latencyMs === 'number' &&
    report.exitIntel.latencyMs > 0
  ) {
    return report.exitIntel.latencyMs
  }
  const exitStage = report.stages?.find(
    (s) =>
      s.id === 'exit_purity' &&
      typeof s.latencyMs === 'number' &&
      s.latencyMs > 0,
  )
  return exitStage?.latencyMs ?? undefined
}

export const sampleExit = async (
  port?: number,
  outbound?: string,
  runtime?: string,
  family?: 4 | 6,
  entry?: string,
) => {
  const startedAt = Date.now()
  const probeId = nextProbeId('exit')
  try {
    const result = await verifyFixedIpExit(port, outbound, runtime, family)
    if ((result.sampledEntry ?? undefined) !== entry)
      return {
        error: bi(
          '当前入口与检测路径不同，请刷新后重新实测',
          'Active transit differs from probe path; refresh and probe again',
        ),
        startedAt,
        checkedAt: Date.now(),
        probeId,
      }
    return {
      ...result,
      startedAt,
      checkedAt: Date.now(),
      probeId,
    }
  } catch (error) {
    const reason =
      typeof error === 'object' && error !== null && 'detail' in error
        ? String(error.detail)
        : String(error)
    return {
      error: reason.includes('不同的公网 IP')
        ? bi(
            '两个来源返回不同的公网 IP，请核对出口或分别实测 IPv4、IPv6',
            'Dual sources returned different public IPs; check the exit or probe IPv4 and IPv6 separately',
          )
        : reason.includes('变更')
          ? bi(
              '检测期间线路已变更，请重新实测',
              'Route changed during probe; probe again',
            )
          : bi(
              '未取得有效公网 IP，请检查线路后重试',
              'Failed to obtain a valid public IP; check the line and retry',
            ),
      startedAt,
      checkedAt: Date.now(),
      probeId,
    }
  }
}
// Scope in-flight requests and cached IPs to the saved config without serializing credentials.
const revisions = new WeakMap<FixedIpConfig, number>()
let revision = 0
export function exitSampleKey(
  config: FixedIpConfig | undefined,
  { port, profileId, outbound }: Line,
  runtime?: string,
  entry?: string,
) {
  if ((!outbound || port) && !config?.enabled) return null
  if (!port && (!outbound || !runtime)) return null
  if (!config) return null
  if (!revisions.has(config)) revisions.set(config, ++revision)
  return [
    'fixedIpExit',
    profileId,
    port,
    revisions.get(config),
    outbound,
    runtime,
    entry,
    getEntryGeneration(outbound),
  ] as const
}

export function sampleEntry(
  outbound?: string,
  routes?: ExitRoutes,
  view?: ProxyViewV1,
) {
  const target = entryDialerTarget(outbound, routes)
  return target ? memberName(view, target) : undefined
}

export function useSampleExpired(time?: number) {
  const [expired, setExpired] = useState<number | undefined>(() =>
    time && Date.now() - time >= 300_000 ? time : undefined,
  )
  useEffect(() => {
    if (!time) return
    const check = () => {
      if (Date.now() - time >= 300_000) setExpired(time)
    }
    const now = Date.now()
    const delay = time > now ? 0 : Math.max(0, time + 300_000 - now)
    const timer = window.setTimeout(check, delay)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [time])
  return !!time && expired === time
}
export function lineTarget(
  config: FixedIpConfig | undefined,
  profileId?: string,
) {
  if (!config?.enabled) return
  return [...indexLines(configuredLines(config))].find(
    ([, line]) => line.id === (profileId ?? 'main'),
  )?.[0]
}
export function useExitTarget(line: Line) {
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const { data: routes, error: routeError } = useExitRoutes()
  const outbound = line.outbound ?? lineTarget(config, line.profileId)
  useEntryGeneration(outbound)
  const { proxyView, isProxyViewError } = useProxiesData()
  const supported =
    !routeError &&
    !isProxyViewError &&
    !!outbound &&
    !!routes &&
    (!!line.port || routes.targets.includes(outbound))
  const blocked = blockedRoute(routes, outbound, proxyView)
  const key =
    supported && !blocked
      ? exitSampleKey(
          config,
          { ...line, outbound },
          routes?.revision,
          sampleEntry(outbound, routes, proxyView),
        )
      : null
  return { key, outbound, routes, blocked }
}
export const probeFor = (
  line: FixedIpRouteProfile | undefined,
  outbound?: string,
): Line =>
  line
    ? {
        port: line.localPort,
        profileId: line.id === 'main' ? undefined : line.id,
        ...(outbound ? { outbound } : {}),
      }
    : { outbound }

export function useLinePath(line: FixedIpRouteProfile) {
  const biLocal = useBi()
  const { proxyView, isProxyViewError } = useProxiesData()
  const result = useExitSample(probeFor(line))
  const entry = resolveEntry(
    line,
    result.outbound,
    result.routes,
    isProxyViewError ? undefined : proxyView,
  )
  const steps = configuredPath(line).map((step, index) =>
    index === 1 && entry ? [biLocal('当前入口', 'Current transit'), entry] : step,
  )
  const sample =
    result.data?.expectedIp === line.residential.server.trim()
      ? result.data
      : undefined
  const blocked =
    result.blocked ||
    entry === biLocal('已阻止直连', 'Direct blocked') ||
    entry === biLocal('未接入订阅', 'Subscription not linked')
  return {
    ...result,
    steps,
    entry,
    blocked,
    sample: blocked ? undefined : sample,
    available: !blocked && result.available,
  }
}

export function useExitSample(line: Line) {
  const { key, outbound, routes, blocked } = useExitTarget(line)
  // Changing lines must never start an external IP lookup without a click or enabled monitor.
  const { data } = useSWR<Awaited<ReturnType<typeof sampleExit>>>(key, null)
  const { trigger, isMutating } = useSWRMutation(
    key,
    () =>
      sampleExit(line.port, outbound, routes?.revision, undefined, key?.[6]),
    {
      populateCache: true,
      revalidate: false,
    },
  )
  const failed = data && 'error' in data
  return {
    sampleKey: key,
    outbound,
    routes,
    blocked,
    available: !!key,
    sampledTarget: key?.[6],
    data:
      failed || (data?.sampledEntry ?? undefined) !== key?.[6]
        ? undefined
        : data,
    error: failed ? data.error : undefined,
    mutate: trigger,
    isValidating: isMutating,
  }
}
