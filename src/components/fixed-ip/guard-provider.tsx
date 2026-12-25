import { useEffect, useMemo, useState, type ReactNode } from 'react'
import useSWR, { unstable_serialize } from 'swr'

import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import {
  useConnectionData,
  useConnectionFeedFresh,
} from '@/hooks/use-connection-data'
import { useClashConfigData, useProxiesData } from '@/providers/app-data-context'
import { getFixedIpPresetCatalog, type FixedIpConfig } from '@/services/cmds'
import { recordGuardFrame } from '@/store/guard-history'
import { useGuardProbes, useGuardBaselines } from '@/store/guard-probes'
import { configuredLines, indexLines, rememberConnectionLine } from '@/utils/connection-route'

import { buildRuleLookup, type ExitTruthContext } from './exit-truth'
import { GuardContext } from './guard-context'
import { guardReport } from './guard-report'
import {
  blockedRoute,
  exitSampleKey,
  probeFor,
  sampleEntry,
  useExitRoutes,
} from './line-status'
import { lineEndpointFingerprint, type ExitProbeSnapshot } from './purity-cache'
import {
  useFixedIpLockPauses,
  useLockEnforcementFailures,
} from './use-lock-pauses'

export function GuardProvider({ children }: { children: ReactNode }) {
  const { data: config, error: configError } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    null,
  )
  const byLeaf = useMemo(
    () => indexLines(config?.enabled ? configuredLines(config) : []),
    [config],
  )
  const enabled = byLeaf.size > 0
  const {
    response: { data },
  } = useConnectionData({ enabled })
  const fresh = useConnectionFeedFresh()
  const { data: catalog } = useSWR(
    enabled ? ['getFixedIpPresetCatalog'] : null,
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const { proxyView, isProxyViewError } = useProxiesData(enabled)
  const { currentMode } = useClashModeController()
  const { isClashConfigPending } = useClashConfigData()
  const mode = isClashConfigPending ? undefined : currentMode
  const { data: routes, error: routeError } = useExitRoutes()
  const view = isProxyViewError ? undefined : proxyView
  const { data: pauses, error: pauseError } = useFixedIpLockPauses()
  const enforcementFailures = useLockEnforcementFailures()
  const probes = useGuardProbes()
  const baselines = useGuardBaselines()
  const [tick, setTick] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => setTick(Date.now()), 5000)
    return () => window.clearInterval(timer)
  }, [enabled])
  const rules = useMemo(
    () =>
      buildRuleLookup({
        byLeaf,
        catalog,
        excludedDomains: config?.excludedDomains,
      }),
    [byLeaf, catalog, config?.excludedDomains],
  )

  const value = useMemo(() => {
    const currentEntryByLine = new Map<string, string | undefined>()
    const blockedLines = new Set<string>()
    const purities: Record<string, ExitProbeSnapshot> = {}
    for (const [leaf, line] of byLeaf) {
      const entry = sampleEntry(leaf, routes, view)
      currentEntryByLine.set(line.id, entry)
      if (line.useThreeHop && blockedRoute(routes, leaf, view))
        blockedLines.add(line.id)
      const probe = probes.get(line.id)
      const sample = probe?.result
      if (
        !sample ||
        'error' in sample ||
        !routes ||
        routeError ||
        !view ||
        (line.useThreeHop && !entry) ||
        (sample.sampledEntry ?? undefined) !== entry ||
        sample.expectedIp !== line.residential.server.trim()
      )
        continue
      const key = exitSampleKey(
        config,
        probeFor(line, leaf),
        routes.revision,
        entry,
      )
      if (!key || probe.key !== unstable_serialize(key)) continue
      purities[line.id] = {
        exitIp: sample.exitIp,
        observedBaseline: probe.active ? baselines.get(line.id) : undefined,
        confirmed: sample.confirmed,
        location: sample.location ?? '',
        checkedAt: sample.checkedAt,
        sampledEntry: entry,
        endpointKey: lineEndpointFingerprint(line),
        intel: {
          expectedIp: sample.expectedIp,
          ipMatched: sample.matched,
          sampledEntry: entry,
        },
      }
    }
    const ctx = {
      byLeaf,
      rules,
      currentEntryByLine,
      blockedLines,
      purities,
      nowMs: Math.max(tick, Date.now()),
      proxyView: view,
      lockPauses: Object.fromEntries(
        (pauses ?? []).map((p) => [p.profileId, p]),
      ),
      enforcementFailures,
    } satisfies ExitTruthContext
    const report = guardReport({
      ctx,
      probes,
      fresh: enabled && fresh && !configError,
      connections: data.activeConnections,
      ready: !!(
        pauses &&
        !pauseError &&
        view &&
        routes &&
        !routeError &&
        !configError &&
        rules.complete
      ),
      mode,
    })
    return { ctx, report }
  }, [
    baselines,
    byLeaf,
    mode,
    config,
    configError,
    data.activeConnections,
    enabled,
    enforcementFailures,
    fresh,
    pauseError,
    pauses,
    probes,
    routeError,
    routes,
    rules,
    tick,
    view,
  ])

  useEffect(() => {
    if (value.report.rulesComplete) {
      for (const { conn, expected, outcome } of value.report.routes) {
        if (outcome !== 'unknown') rememberConnectionLine(conn, expected?.id)
      }
    }
    recordGuardFrame({ ...value.report, now: Date.now() })
  }, [value])
  return <GuardContext value={value}>{children}</GuardContext>
}
