import useSWR from 'swr'
import useSWRMutation from 'swr/mutation'

import { verifyFixedIpExit, type FixedIpConfig } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { endpointAddress } from '@/utils/connection-route'
import { autoGroupName, regionLabel } from '@/utils/proxy-region'

type Route = Pick<
  FixedIpConfig,
  | 'vps'
  | 'residential'
  | 'useThreeHop'
  | 'firstHopTarget'
  | 'firstHopRegion'
  | 'localPort'
>
export const configuredPath = (route: Route) => [
  ['本机入口', route.localPort ? String(route.localPort) : '规则分流'],
  ...(route.useThreeHop
    ? [
        [
          '订阅节点',
          route.firstHopRegion
            ? regionLabel(route.firstHopRegion) + '自动优选'
            : route.firstHopTarget || '自动选择',
        ],
      ]
    : []),
  ['跳板 VPS', endpointAddress(route.vps)],
  ['住宅代理', endpointAddress(route.residential)],
]

export function autoEntry(view: ProxyViewV1 | undefined, code: string) {
  const label = regionLabel(code) + '优选 · '
  const group = view?.groups.find(({ name }) => name === autoGroupName(code))
  if (!group) return { status: label + '等待内核更新' }
  const node = group.now
  if (!node || /^(REJECT|REJECT-DROP|DIRECT|COMPATIBLE|PASS)$/i.test(node))
    return { status: label + '暂无可用节点' }
  const member = group.members.find((m) => m.name === node)
  const record = member?.kind === 'node' && view?.records[member.recordId]
  if (!record) return { status: label + '节点待确认' }
  const delay = record.history.at(-1)?.delay
  if (delay === undefined) return { node, status: label + node + ' · 等待测速' }
  if (delay <= 0 || delay >= 10000) return { status: label + '入口测速失败' }
  return { node, status: label + node + ' · ' + delay + ' ms', available: true }
}
type Line = { port?: number; profileId?: string }
export const sampleExit = async (port?: number) => {
  try {
    return { ...(await verifyFixedIpExit(port)), checkedAt: Date.now() }
  } catch (error) {
    return { error: error || '检测失败', checkedAt: Date.now() }
  }
}
// Scope in-flight requests and cached IPs to the saved config without serializing credentials.
const revisions = new WeakMap<FixedIpConfig, number>()
let revision = 0
export function useSampleKey({ port, profileId }: Line) {
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  if (!config?.enabled) return null
  if (!revisions.has(config)) revisions.set(config, ++revision)
  return ['fixedIpExit', profileId, port, revisions.get(config)] as const
}
export function useExitSample({ port, profileId }: Line) {
  const key = useSampleKey({ port, profileId })
  // Changing lines must never start an external IP lookup without a click or enabled monitor.
  const { data } = useSWR<Awaited<ReturnType<typeof sampleExit>>>(key, null)
  const { trigger, isMutating } = useSWRMutation(key, () => sampleExit(port), {
    populateCache: true,
    revalidate: false,
  })
  const failed = data && 'error' in data
  return {
    data: failed ? undefined : data,
    error: failed ? data.error : undefined,
    mutate: trigger,
    isValidating: isMutating,
  }
}
