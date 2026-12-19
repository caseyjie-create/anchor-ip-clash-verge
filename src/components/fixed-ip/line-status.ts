import useSWR from 'swr'

import { verifyFixedIpExit, type FixedIpConfig } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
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
  ['跳板 VPS', route.vps.server || '待配置'],
  ['住宅代理', route.residential.server || '待配置'],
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
export const sampleExit = async (port?: number) => ({
  ...(await verifyFixedIpExit(port)),
  checkedAt: Date.now(),
})
export const useExitSample = ({ port, profileId }: Line) =>
  useSWR(['fixedIpExit', profileId, port], () => sampleExit(port), {
    revalidateOnMount: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  })
