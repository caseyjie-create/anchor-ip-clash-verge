import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import useSWR from 'swr'

import { useProxiesData } from '@/providers/app-data-context'
import type { ExitRoutes, FixedIpConfig } from '@/services/cmds'
import {
  entryForLine,
  getEntryGeneration,
  subscribeEntries,
  updateEntries,
} from '@/store/entry-history'
import type { ProxyGroupView } from '@/types/proxy-view'
import { configuredLines, indexLines } from '@/utils/connection-route'
import { autoGroupName, poolGroupName } from '@/utils/proxy-region'

import {
  entryRegions,
  memberName,
  type RegionChoice,
} from './first-hop-options'
import { linePolicy } from './line-evidence'

export { getEntryGeneration }

export const useEntryGeneration = (outbound?: string) =>
  useSyncExternalStore(subscribeEntries, () => getEntryGeneration(outbound))

const poolKey = (choices: RegionChoice[]) =>
  JSON.stringify(choices.map(({ region, nodes }) => [region, nodes]))

export function EntryHistoryMonitor() {
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const { data: snapshot, error: routeError } = useSWR<ExitRoutes>(
    'getExitRoutes',
    null,
  )
  const routes = routeError ? undefined : snapshot
  const lines = useMemo(
    () => [
      ...indexLines(configuredLines(config?.enabled ? config : undefined)),
    ],
    [config],
  )
  const { proxyView, isProxyViewError } = useProxiesData(lines.length > 0)
  const view = isProxyViewError ? undefined : proxyView
  useLayoutEffect(() => {
    if (!config) return
    const groups = new Map<string, ProxyGroupView>()
    const samples = lines.map(([outbound, line]) => {
      const choices = entryRegions(line)
      const automatic =
        choices.length > 0 && (line.useThreeHop || !line.failClosed)
      const target = line.firstHopPool?.length
        ? poolGroupName(line.id)
        : line.firstHopRegion
          ? autoGroupName(line.firstHopRegion)
          : line.firstHopTarget
      const jump = routes?.dialers[outbound]
      const dialer = line.skipVpsHop ? jump : jump && routes?.dialers[jump]
      const group =
        automatic && (!line.useThreeHop || target === dialer)
          ? view?.groups.find((item) => item.name === target)
          : undefined
      if (group) groups.set(line.id, group)
      const policy = linePolicy(view, outbound, true).now
      const path = JSON.stringify([
        routes?.revision,
        dialer,
        view && dialer && memberName(view, dialer),
        policy,
        policy && memberName(view, policy),
      ])
      return {
        id: line.id,
        outbound,
        path,
        current: group?.now,
        pool: automatic ? poolKey(choices) : undefined,
      }
    })
    updateEntries(samples, view, groups)
  }, [config, lines, routes, view])
  return null
}

export function usePoolHistory(
  choices: RegionChoice[],
  id: string | null = 'main',
) {
  const history = useSyncExternalStore(subscribeEntries, () =>
    id ? entryForLine(id) : undefined,
  )
  return history?.pool && history.pool === poolKey(choices)
    ? history
    : undefined
}
