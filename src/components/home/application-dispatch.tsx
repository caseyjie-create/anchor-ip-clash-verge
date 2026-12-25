import {
  AltRouteRounded,
  AutoAwesomeRounded,
  CodeRounded,
  ContentCopyRounded,
  FiberManualRecordRounded,
  FlareRounded,
  GitHub,
  Instagram,
  LanguageRounded,
  RefreshRounded,
  SearchRounded,
  Telegram,
  TerminalRounded,
  YouTube,
} from '@mui/icons-material'
import { Button, InputAdornment, Stack, TextField } from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import {
  ConnectionDetail,
  type ConnectionDetailRef,
} from '@/components/connection/connection-detail'
import { ConnectionRoute } from '@/components/connection/connection-route'
import {
  dispatchRecords,
  type DispatchFilter,
} from '@/components/connection/dispatch-records'
import {
  evaluateAppExitTruth,
  evaluateConnectionExitTruth,
  evaluateLineProbeReading,
  formatProbeClock,
  probeFreshnessLabel,
  type ExitTruthContext,
} from '@/components/fixed-ip/exit-truth'
import { useGuard } from '@/components/fixed-ip/guard-context'
import {
  configuredPath,
  sampleEntry,
  useExitRoutes,
} from '@/components/fixed-ip/line-status'
import { ExitLabel, VerifyExits } from '@/components/fixed-ip/live-exit'
import {
  applicationBusiness,
  businessLabel,
  businessMatcher,
} from '@/components/fixed-ip/protection-scope'
import { RuleRecorderDialog } from '@/components/fixed-ip/rule-recorder-dialog'
import {
  useLockEnforcementFailures,
  useLockPauses,
} from '@/components/fixed-ip/use-lock-pauses'
import { useConnectionData, useConnectionFeedFresh } from '@/hooks/use-connection-data'
import { useProxiesData } from '@/providers/app-data-context'
import { bi, useBi } from '@/services/anchor-i18n'
import {
  type FixedIpConfig,
  type FixedIpRouteProfile,
  type PresetCatalogResponse,
  type ProcessTreeEntry,
  getFixedIpConfig,
  getFixedIpPresetCatalog,
  getProcessTreeSnapshot,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import {
  configuredLines,
  connectionOutbound,
  recordedEntry,
  connectionPort,
  endpointAddress,
  indexLines,
  isExitCheck,
  residentialLine,
  routeForConnection,
} from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'
import { processBasename } from '@/utils/process-bindings'

import { inspectChildProcessRoutes } from './process-tree'
import type { RouteDemo } from './route-demo'
import { RouteTrack } from './route-track'
import { useProcessBinding } from './use-process-binding'
import { useRoutePrivacy } from './use-route-privacy'

import './application-dispatch.scss'

const keyOf = (name: string) => processBasename(name).toLowerCase()
const EMPTY_PROCESS_TREE: ProcessTreeEntry[] = []
const destination = ({ metadata: m }: IConnectionsItem) =>
  [
    m.host || m.destinationIP || m.remoteDestination || bi('未知目标', 'Unknown target'),
    m.destinationPort,
  ]
    .filter(Boolean)
    .join(':')
const bytes = (row: IConnectionsItem) => row.upload + row.download
const amount = (n: number) => parseTraffic(n).join(' ')
const processIcons = [
  [/^(chrome|msedge|firefox|safari|brave|opera)$/, LanguageRounded, '#2867ae'],
  [/^(code|cursor|webstorm|idea)$/, CodeRounded, '#534695'],
  [/^(bash|pwsh|cmd|powershell|terminal)$/, TerminalRounded, '#334157'],
  [/^telegram$/, Telegram, '#137eae'],
  [/^(github|githubdesktop|github desktop)$/, GitHub, '#2b3443'],
  [/^instagram$/, Instagram, '#b53878'],
  [/^youtube$/, YouTube, '#bf3132'],
  [/^claude$/, FlareRounded, '#c26340'],
  [/^(chatgpt|openai|gemini)$/, AutoAwesomeRounded, '#17695b'],
] as const

export function DispatchIcon({ name }: { name: string }) {
  const key = keyOf(name).replace(/\.exe$/, '')
  const match = processIcons.find(([pattern]) => pattern.test(key))
  const Icon = match?.[1]
  const background =
    match?.[2] ??
    ['#216e68', '#955935', '#4e628f', '#924573'][(key.codePointAt(0) ?? 0) % 4]
  return (
    <span className="dispatch-icon" aria-hidden="true" style={{ background }}>
      {Icon ? <Icon /> : Array.from(key)[0]?.toUpperCase() || '?'}
    </span>
  )
}

interface Application {
  name: string
  active: IConnectionsItem[]
  closed: IConnectionsItem[]
  bindings: FixedIpRouteProfile[]
}

const systemProcess =
  /^(?:system|idle|registry|smss|csrss|lsass|svchost|services|taskhostw|wininit|winlogon|msmpeng|nissrv|runtimebroker|backgroundtaskhost|searchhost|searchindexer|sihost|dllhost|conhost|dashost|wudfhost|sppsvc|spoolsv|securityhealthservice|wuauclt|usoclient|mousocoreworker)(?:\.exe)?$/i

function rankApplication(
  key: string,
  app: Application,
  lines: ReadonlyMap<string, FixedIpRouteProfile>,
  blocked: Set<string> | undefined,
  enabled: boolean,
  match?: ReturnType<typeof businessMatcher>,
) {
  const bound = enabled ? app.bindings.find((line) => line.enabled) : undefined
  const rows = app.active.length ? app.active : app.closed
  const fixed = rows.find((row) => residentialLine(row, lines))
  const primary = fixed ?? rows[0]
  const exit = primary && connectionOutbound(primary.chains)
  const mixed = rows.some((row) => connectionOutbound(row.chains) !== exit)
  const blockedEntry = !!bound && blocked?.has(bound.id)
  const business =
    match && key !== '内核中转'
      ? applicationBusiness(app.active, match)
      : undefined
  const missed = !!business?.misses
  const backups = business?.backup ?? 0
  const warning = blockedEntry
    ? bi('中转已阻断', 'Transit blocked')
    : missed
      ? bi('业务未命中', 'Traffic missed')
      : business?.blocked
        ? bi('业务已拦截', 'Traffic blocked')
        : backups
          ? bi('使用备用', 'Using backup')
          : ''
  const background =
    !business?.total &&
    !app.bindings.length &&
    !fixed &&
    (!key || key === '内核中转' || systemProcess.test(key))
  const badge = warning || (mixed && app.active.length ? bi('多出口', 'Multi-exit') : '')
  const rank = background
    ? 6
    : blockedEntry || missed || business?.blocked
      ? 0
      : backups
        ? 1
        : bound || (fixed && app.active.length)
          ? 2
          : app.active.length
            ? 3
            : app.bindings.length
              ? 4
              : 5
  return {
    id: key,
    item: app,
    background,
    primary,
    warning,
    badge,
    business,
    rank,
  }
}

function AppTraffic({ app }: { app: Application }) {
  const biLocal = useBi()
  const [samples, setSamples] = useState<number[]>([])
  const read = useEffectEvent(
    () =>
      new Map(
        [...app.closed, ...app.active].map((row) => [row.id, bytes(row)]),
      ),
  )
  useEffect(() => {
    let previous = read()
    let last = Date.now()
    const timer = window.setInterval(() => {
      const now = Date.now()
      const next = read()
      let change = 0
      for (const [id, total] of next)
        change += Math.max(0, total - (previous.get(id) ?? 0))
      const gap = now - last > 2500
      previous = next
      last = now
      setSamples((values) => (gap ? [] : [...values.slice(-59), change]))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])
  const peak = Math.max(1, ...samples)
  const points = samples
    .map(
      (v, index) =>
        `${(index * 354) / Math.max(1, samples.length - 1)},${45 - (v / peak) * 41}`,
    )
    .join(' ')
  return (
    <div className="dispatch-traffic">
      <div className="dispatch-row">
        <span>
          {biLocal('应用流量', 'App Traffic')} ·{' '}
          {samples.length
            ? biLocal(`近 ${samples.length} 秒`, `Last ${samples.length}s`)
            : biLocal('开始采集', 'Sampling')}
        </span>
        <b>{amount(samples.reduce((total, x) => total + x, 0))}</b>
      </div>
      <svg
        viewBox="0 0 354 48"
        preserveAspectRatio="none"
        role="img"
        aria-label={biLocal('应用每秒传输量', 'Per-second app throughput')}
      >
        {samples.length > 1 && (
          <>
            <polygon
              fill="currentColor"
              opacity=".09"
              points={`0,48 ${points} 354,48`}
            />
            <polyline
              points={points}
              stroke="currentColor"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              fill="none"
            />
          </>
        )}
      </svg>
    </div>
  )
}

type DispatchProps = {
  initialProcess?: string
  initialConnectionId?: string
  initialLineId?: string
  demo?: RouteDemo
}

export function ApplicationDispatch({
  initialProcess,
  initialConnectionId,
  initialLineId,
  demo,
}: DispatchProps) {
  if (demo)
    return (
      <DispatchPanel
        initialProcess={initialProcess}
        demo={demo}
        data={demo}
        lines={demo.lines}
        enabled
      />
    )
  return (
    <LiveDispatch
      initialProcess={initialProcess}
      initialConnectionId={initialConnectionId}
      initialLineId={initialLineId}
    />
  )
}

function LiveDispatch({
  initialProcess,
  initialConnectionId,
  initialLineId,
}: Pick<
  DispatchProps,
  'initialProcess' | 'initialConnectionId' | 'initialLineId'
>) {
  const {
    response: { data },
  } = useConnectionData({ enabled: true })
  const fresh = useConnectionFeedFresh()
  const biLocal = useBi()
  const { data: config, mutate: mutateFixedIp } = useSWR(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const { data: processTree = [], mutate: refreshProcessTree } = useSWR(
    'getProcessTreeSnapshot',
    getProcessTreeSnapshot,
    { revalidateOnFocus: false },
  )
  const { data: catalog } = useSWR(
    config?.enabled ? ['getFixedIpPresetCatalog'] : null,
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const navigate = useNavigate()
  const { masked } = useRoutePrivacy()
  const lines = useMemo(() => configuredLines(config), [config])
  const match = useMemo(
    () =>
      config?.enabled
        ? businessMatcher(indexLines(lines), catalog, config.excludedDomains)
        : undefined,
    [lines, catalog, config],
  )
  const { blockedLines, requestBinding, dialog } = useProcessBinding(
    lines,
    masked,
  )
  return (
    <>
      {!fresh && (
        <div role="status" className="line-note">
          {biLocal('等待实时连接数据，暂时无法判断应用路径', 'Waiting for live connections to verify app routes')}
        </div>
      )}
      <DispatchPanel
        initialProcess={initialProcess}
        initialConnectionId={initialConnectionId}
        initialLineId={initialLineId}
        data={fresh ? data : { ...data, activeConnections: [] }}
        lines={lines}
        config={config}
        catalog={catalog}
        processTree={processTree}
        refreshProcessTree={() => void refreshProcessTree()}
        onRulesSaved={() => void mutateFixedIp()}
        blockedLines={blockedLines}
        enabled={!!config?.enabled}
        navigate={navigate}
        masked={masked}
        requestBinding={requestBinding}
        match={match}
      />
      {dialog}
    </>
  )
}

function DispatchPanel({
  initialProcess,
  initialConnectionId,
  initialLineId,
  demo,
  data,
  lines,
  config,
  catalog,
  processTree = EMPTY_PROCESS_TREE,
  refreshProcessTree,
  onRulesSaved,
  enabled,
  navigate,
  requestBinding,
  blockedLines,
  masked = false,
  match,
}: DispatchProps & {
  data: Pick<RouteDemo, 'activeConnections' | 'closedConnections'>
  lines: FixedIpRouteProfile[]
  config?: FixedIpConfig
  catalog?: PresetCatalogResponse
  processTree?: ProcessTreeEntry[]
  refreshProcessTree?: () => void
  onRulesSaved?: () => void
  enabled: boolean
  navigate?: ReturnType<typeof useNavigate>
  blockedLines?: Set<string>
  masked?: boolean
  match?: ReturnType<typeof businessMatcher>
  requestBinding?: (name: string, line: FixedIpRouteProfile) => void
}) {
  const biLocal = useBi()
  const [recorderOpen, setRecorderOpen] = useState(false)
  const [childrenExpanded, setChildrenExpanded] = useState(false)
  const detailsRef = useRef<ConnectionDetailRef>(null)
  const [showAll, setShowAll] = useState(
    () => !!initialProcess && systemProcess.test(keyOf(initialProcess)),
  )
  const [search, setSearch] = useState({ text: '', masked })
  const query = search.masked === masked ? search.text : ''
  const setQuery = (text: string) => setSearch({ text, masked })
  const targetToken = `${initialProcess ?? ''}|${initialConnectionId ?? ''}|${initialLineId ?? ''}`
  const derivedTarget = useMemo(() => {
    if (!initialProcess && !initialConnectionId) {
      return {
        selected: undefined as string | undefined,
        selection: undefined as DispatchFilter | undefined,
        closedNotice: false,
      }
    }
    const nextKey = initialProcess ? keyOf(initialProcess) : undefined
    if (initialConnectionId) {
      const activeMatch = data.activeConnections.find(
        (c) => c.id === initialConnectionId,
      )
      const closedMatch = data.closedConnections.find(
        (c) => c.id === initialConnectionId,
      )
      const meta = (activeMatch ?? closedMatch)?.metadata
      const port = meta && connectionPort(meta)
      const resolvedKey = meta
        ? keyOf(meta.process || meta.processPath || (port ? '独立端口 ' + port : ''))
        : nextKey ?? ''
      if (activeMatch) {
        return {
          selected: resolvedKey,
          selection: {
            app: resolvedKey,
            closed: false,
            id: initialConnectionId,
          },
          closedNotice: false,
        }
      }
      if (closedMatch) {
        return {
          selected: resolvedKey,
          selection: {
            app: resolvedKey,
            closed: true,
            id: initialConnectionId,
          },
          closedNotice: true,
        }
      }
      return {
        selected: resolvedKey || undefined,
        selection: { app: resolvedKey, closed: true },
        closedNotice: true,
      }
    }
    return {
      selected: nextKey,
      selection: undefined,
      closedNotice: false,
    }
  }, [
    initialProcess,
    initialConnectionId,
    data.activeConnections,
    data.closedConnections,
  ])
  const [override, setOverride] = useState<{
    token: string
    selected?: string
    selection?: DispatchFilter
    closedNotice: boolean
  } | null>(null)
  const activeOverride = override?.token === targetToken ? override : null
  const selected = activeOverride
    ? activeOverride.selected
    : derivedTarget.selected
  const selection = activeOverride
    ? activeOverride.selection
    : derivedTarget.selection
  const closedNotice = activeOverride
    ? activeOverride.closedNotice
    : derivedTarget.closedNotice
  const setUserSelection = (
    nextSelected: string | undefined,
    nextSelection: DispatchFilter | undefined,
    nextClosedNotice = false,
  ) =>
    setOverride({
      token: targetToken,
      selected: nextSelected,
      selection: nextSelection,
      closedNotice: nextClosedNotice,
    })
  const groups = useMemo(() => {
    const all = new Map<string, Application>()
    function add(name: string, key = keyOf(name)) {
      let app = all.get(key)
      if (!app) {
        app = {
          name: processBasename(name),
          active: [],
          closed: [],
          bindings: [],
        }
        all.set(key, app)
      }
      return app
    }
    const forRow = ({ metadata }: IConnectionsItem) => {
      if (metadata.type === 'Inner') return add('', '内核中转')
      const process = metadata.process || metadata.processPath
      const port = connectionPort(metadata)
      return process
        ? add(process)
        : port
          ? add('', '独立端口 ' + port)
          : add('')
    }
    for (const row of data.activeConnections)
      if (!isExitCheck(row.metadata)) forRow(row).active.push(row)
    for (const row of data.closedConnections.slice().reverse())
      if (!isExitCheck(row.metadata)) forRow(row).closed.push(row)
    for (const line of lines)
      for (const name of line.processNames) {
        if (!keyOf(name)) continue
        add(name).bindings.push(line)
      }
    return all
  }, [data.activeConnections, data.closedConnections, lines])
  const byLeaf = useMemo(
    () => indexLines(enabled && !demo ? lines : []),
    [enabled, demo, lines],
  )
  const bindingName = (line: FixedIpRouteProfile) =>
    line.name +
    (!enabled || !line.enabled
      ? biLocal('（已暂停）', ' (Paused)')
      : blockedLines?.has(line.id)
        ? biLocal('（中转已阻断）', ' (Transit blocked)')
        : '')
  const appLabel = (item: Application, id: string) =>
    item.name.replace(/\.exe$/i, '') ||
    (id === '内核中转'
      ? biLocal('内核中转', 'Core Transit')
      : id.startsWith('独立端口 ')
        ? masked
          ? biLocal('独立端口', 'Dedicated Port')
          : biLocal(id, id.replace(/^独立端口 /, 'Dedicated Port '))
        : id || biLocal('未识别进程', 'Unidentified Process'))
  const term = query.trim().toLowerCase()
  const matchingLines = new Set(
    term
      ? lines.filter((line) =>
          (masked
            ? [line.name]
            : [line.name, ...configuredPath(line).flat()]
          ).some((value) => value.toLowerCase().includes(term)),
        )
      : [],
  )
  const { ctx: liveGuard } = useGuard()
  const allPurities = demo ? undefined : liveGuard.purities
  const { data: lockPauses } = useLockPauses(!demo)
  const enforcementFailures = useLockEnforcementFailures()
  const { data: exitRoutes } = useExitRoutes()
  const { proxyView } = useProxiesData()
  const currentEntryByLine = useMemo(() => {
    const entries = new Map<string, string | undefined>()
    for (const [leafName, line] of byLeaf) {
      entries.set(line.id, sampleEntry(leafName, exitRoutes, proxyView))
    }
    return entries
  }, [byLeaf, exitRoutes, proxyView])
  const truthCtx = useMemo<ExitTruthContext>(
    () => ({
      byLeaf,
      catalog,
      excludedDomains: config?.excludedDomains,
      purities: allPurities,
      rules: demo ? undefined : liveGuard.rules,
      lockPauses,
      enforcementFailures,
      blockedLines,
      currentEntryByLine,
      proxyView,
      masked,
    }),
    [
      byLeaf,
      catalog,
      config?.excludedDomains,
      allPurities,
      demo,
      liveGuard.rules,
      lockPauses,
      enforcementFailures,
      blockedLines,
      currentEntryByLine,
      proxyView,
      masked,
    ],
  )
  const freshVerifiedExitForLine = (
    line?: FixedIpRouteProfile,
  ): string | undefined => {
    if (!line || masked) return undefined
    const reading = evaluateLineProbeReading(line, allPurities?.[line.id], {
      currentEntry: currentEntryByLine.get(line.id),
      proxyView,
      masked,
    })
    return reading.freshConfirmed && reading.baselineStatus === 'aligned'
      ? reading.exitIp
      : undefined
  }
  const lineOf = (r: IConnectionsItem) => residentialLine(r, byLeaf)
  const exitLabel = (r: IConnectionsItem, isClosedRow = false) => {
    const outbound = connectionOutbound(r.chains) || biLocal('未知出站', 'Unknown outbound')
    if (masked) {
      if (r.metadata.type === 'Inner') return biLocal('内部中转', 'Internal transit')
      if (outbound === 'DIRECT') return biLocal('本地直连', 'Direct')
      if (/^REJECT(-DROP)?$/i.test(outbound)) return biLocal('已拦截', 'Blocked')
      return lineOf(r)?.name ?? biLocal('其他出口', 'Other exit')
    }
    if (r.metadata.type === 'Inner')
      return biLocal('内部中转 · ', 'Internal transit · ') + outbound
    if (/^REJECT(-DROP)?$/i.test(outbound))
      return biLocal('已拦截 · 无外网出口', 'Blocked · No external exit')
    if (outbound === 'DIRECT') return biLocal('DIRECT 本地直连', 'DIRECT (Local)')
    const line = lineOf(r)
    if (!line) return outbound
    if (isClosedRow) return `${line.name} · ${biLocal('已关闭历史', 'Closed history')}`
    const reading = evaluateLineProbeReading(line, allPurities?.[line.id], {
      recordedEntryName: recordedEntry(r.chains),
      currentEntry: currentEntryByLine.get(line.id),
      proxyView,
      masked,
    })
    if (reading.freshConfirmed && reading.displayIp) {
      if (reading.baselineStatus === 'drifted') {
        return `${line.name} · ${biLocal('出口异常', 'Exit Anomaly')} ${reading.displayIp}`
      }
      if (reading.baselineStatus === 'unconfirmed') {
        return `${line.name} · ${biLocal('出口待确认', 'Exit Unconfirmed')} ${reading.displayIp}`
      }
      return `${line.name} · ${biLocal('已核验', 'Verified')} ${reading.displayIp}`
    }
    if (reading.historicalOnly && reading.displayIp) {
      return `${line.name} · ${biLocal('历史', 'Historical')} ${reading.displayIp}`
    }
    return `${line.name} · ${biLocal('公网待实测', 'Unprobed')}`
  }
  const matches = (row: IConnectionsItem) => {
    const line = lineOf(row)
    if (masked) return !!line && matchingLines.has(line)
    return (
      [
        destination(row),
        row.metadata.destinationIP,
        row.metadata.remoteDestination,
        connectionPort(row.metadata),
        ...row.chains,
        row.rulePayload,
        row.rule,
      ].some((v) => v?.toLowerCase().includes(term)) ||
      !!(line && matchingLines.has(line))
    )
  }
  const ranked = Array.from(groups, ([id, item]) =>
    rankApplication(id, item, byLeaf, blockedLines, enabled && !demo, match),
  )
  if (!demo)
    ranked.sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.rank === 3 ? b.item.active.length - a.item.active.length : 0) ||
        a.id.localeCompare(b.id),
    )
  const foreground = ranked.filter(({ id, background }) => !background || id === selected)
  const visible = term
    ? ranked.filter(
        ({ id, item }) =>
          id.includes(term) ||
          item.active.some(matches) ||
          item.closed.some(matches) ||
          item.bindings.some((line) => matchingLines.has(line)),
      )
    : showAll || demo
      ? ranked
      : foreground
  const requestedMissing = Boolean(
    initialProcess &&
      selected === keyOf(initialProcess) &&
      !visible.some(({ id }) => id === selected),
  )
  const current = requestedMissing
    ? undefined
    : (visible.find(({ id }) => id === selected) ?? visible[0])
  const key = current?.id
  const app = current?.item

  const scope =
    key !== undefined && selection?.app === key ? selection : undefined
  const bound = enabled ? app?.bindings.find((line) => line.enabled) : undefined
  const childRoutes = useMemo(() => {
    if (demo || !app?.name || !processTree.length) return []
    return inspectChildProcessRoutes(
      app.name,
      bound,
      processTree,
      data.activeConnections,
      byLeaf,
    )
  }, [demo, app?.name, bound, processTree, data.activeConnections, byLeaf])
  const driftedChildren = childRoutes.filter((c) => c.status === 'drifted')
  const ambiguousChildren = childRoutes.filter((c) => c.status === 'ambiguous')
  const activeChildren = childRoutes.filter((c) => c.status === 'active')
  const {
    mixed,
    activeCount,
    closedCount,
    closed,
    exits,
    resultCount,
    shown,
    row,
  } = dispatchRecords(
    app ?? { active: [], closed: [] },
    lineOf,
    bound?.id,
    term && !key?.includes(term) ? matches : undefined,
    scope,
    match
      ? (r) => {
          const outcome = match(r)
          if (outcome === 'misses') return 0
          if (outcome === 'blocked') return 1
          if (outcome === 'unresolved') return 2
          if (outcome === 'backup') return 3
          if (outcome === 'hits') return 4
          return 5
        }
      : undefined,
  )
  const appTruth = useMemo(
    () =>
      !demo && app
        ? evaluateAppExitTruth(app.active, bound, truthCtx)
        : undefined,
    [demo, app, bound, truthCtx],
  )
  const rowTruth = useMemo(
    () =>
      !demo && row
        ? evaluateConnectionExitTruth(row, truthCtx, {
            closed,
            fallbackBoundLine: bound,
          })
        : undefined,
    [demo, row, truthCtx, closed, bound],
  )
  const applyFilter = (history: boolean, outlet?: string, id?: string) => {
    setUserSelection(key, { app: key ?? '', closed: history, outlet, id }, false)
  }
  const clearFilters = () => {
    setQuery('')
    setUserSelection(key, undefined, false)
  }
  const business = current?.business
  const backupHits = business?.backup ?? 0
  const context = (record: IConnectionsItem) =>
    !match || closed || record.metadata.type === 'Inner'
      ? ''
      : {
          hits: biLocal('业务 · 命中', 'Protected · Matched'),
          misses: biLocal('业务 · 未命中', 'Protected · Missed'),
          blocked: biLocal('业务 · 已拦截', 'Protected · Blocked'),
          backup: biLocal('业务 · 指定备用', 'Protected · Backup'),
          outside: biLocal('其他请求', 'Other traffic'),
          unresolved: biLocal('业务 · 出口待确认', 'Protected · Exit pending'),
          unknown: biLocal('待确认', 'Pending'),
        }[match(record)]
  const primaryExit = app?.active[0] && connectionOutbound(app.active[0].chains)
  const routeSummary = mixed
    ? biLocal('多出口', 'Multiple Exits')
    : backupHits
      ? biLocal('已切至指定备用', 'Switched to Backup')
      : !primaryExit
        ? biLocal('路径未知', 'Unknown Path')
        : /^REJECT(-DROP)?$/i.test(primaryExit)
          ? biLocal('已拦截', 'Blocked')
          : primaryExit.toUpperCase() === 'DIRECT'
            ? biLocal('本地直连', 'Direct')
            : biLocal('单一出口', 'Single Exit')
  const availableLines = [...byLeaf.values()].filter(
    (line) => !blockedLines?.has(line.id),
  )
  const needsEntry =
    bound && blockedLines?.has(bound.id)
      ? bound
      : !availableLines.length &&
        [...byLeaf.values()].find((line) => blockedLines?.has(line.id))
  const activeTargets = new Map<string, FixedIpRouteProfile | undefined>()
  if (!closed && !demo)
    for (const [label, { first }] of exits) {
      if (
        first.metadata.type !== 'Inner' &&
        first.chains.length &&
        (!scope?.outlet || scope.outlet === label)
      )
        activeTargets.set(label, lineOf(first))
    }
  const leaf = row && connectionOutbound(row.chains)
  const simulated = demo?.lines.find((line) => line.name === leaf)
  const assigned = demo?.lines.find((line) =>
    line.processNames.some((name) => keyOf(name) === key),
  )
  const route =
    !demo && row ? routeForConnection(row, byLeaf, closed) : undefined
  const edit = (targetId?: string) => {
    if (demo) {
      if (app?.name && targetId) {
        demo.assign(app.name, targetId)
        setUserSelection(selected, undefined, false)
      }
      return
    }
    const line = targetId && availableLines.find((l) => l.id === targetId)
    if (
      enabled &&
      line &&
      requestBinding &&
      app?.name &&
      !/[,，\r\n]|^#/.test(app.name)
    ) {
      requestBinding(app.name, line)
      return
    }
    void navigate?.('/fixed-ip?tab=apps', {
      state: { processName: app?.name, targetId },
    })
  }
  return (
    <section className="dispatch">
      <div className="dispatch-pane">
        <aside>
          <TextField
            type="search"
            size="small"
            fullWidth
            placeholder={
              masked
                ? biLocal('应用或专线', 'App or line')
                : biLocal('应用、网站、专线或 IP', 'App, host, line, or IP')
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setUserSelection(key, undefined, false)
            }}
            slotProps={{
              htmlInput: {
                'aria-label': masked
                  ? biLocal('查找应用或专线', 'Filter apps or lines')
                  : biLocal(
                      '查找应用、网站、专线或 IP',
                      'Filter apps, hosts, lines, or IPs',
                    ),
              },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          {!demo && !term && (
            <div
              className="dispatch-visibility"
              role="group"
              aria-label={biLocal('应用列表范围', 'App list scope')}
            >
              {[false, true].map((all) => (
                <button
                  key={String(all)}
                  type="button"
                  aria-pressed={showAll === all}
                  title={
                    all
                      ? biLocal(
                          '包括系统进程与内部中转',
                          'Include system processes and internal transit',
                        )
                      : biLocal(
                          '优先显示绑定应用和专线连接，隐藏无关系统进程',
                          'Focus on bound apps and fixed-line traffic; hide background system processes',
                        )
                  }
                  onClick={() => {
                    setShowAll(all)
                    if (!all && current?.background) {
                      setUserSelection(undefined, undefined, false)
                    }
                  }}
                >
                  {all
                    ? biLocal(`全部 ${ranked.length}`, `All ${ranked.length}`)
                    : biLocal(`应用 ${foreground.length}`, `Apps ${foreground.length}`)}
                </button>
              ))}
            </div>
          )}
          <div className="dispatch-list">
            {visible.map(({ id, item, primary, warning, badge }) => {
              const isPrimaryClosed = !item.active.length && !!item.closed.length
              const summary = primary
                ? exitLabel(primary, isPrimaryClosed)
                : item.bindings.map(bindingName).join(biLocal('、', ', '))
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === key}
                  onClick={() => {
                    setUserSelection(id, undefined, false)
                  }}
                >
                  <DispatchIcon name={item.name} />
                  <span>
                    <strong title={item.name}>{appLabel(item, id)}</strong>
                    <small title={summary} data-warning={!!warning}>
                      {demo && item.active[0]?.chains[0] ? (
                        item.active[0].chains[0]
                      ) : (
                        <>
                          {badge
                            ? badge + ' · '
                            : item.active.length
                              ? item.bindings.length
                                ? biLocal('已绑定 · ', 'Bound · ')
                                : ''
                              : item.closed.length
                                ? biLocal('近期 · ', 'Recent · ')
                                : biLocal('已绑定 · ', 'Bound · ')}
                          {primary && lineOf(primary)
                            ? lineOf(primary)?.name
                            : summary}
                        </>
                      )}
                    </small>
                  </span>
                </button>
              )
            })}
            {!visible.length && (
              <small>
                {term
                  ? biLocal('没有匹配的进程或连接', 'No matching processes or connections')
                  : ranked.length
                    ? biLocal(
                        '切到「全部」可查看系统进程',
                        'Switch to "All" to view system processes',
                      )
                    : biLocal('暂无连接或应用绑定', 'No connections or app bindings')}
              </small>
            )}
          </div>
        </aside>
        <div className="dispatch-inspector">
          {app ? (
            <>
              <div className="dispatch-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                  <h2 title={app.name}>{appLabel(app, key ?? '')}</h2>
                  {!demo && appTruth && (
                    <span
                      className={
                        appTruth.tone === 'bad'
                          ? 'v2-badge v2-badge-rose'
                          : appTruth.state === 'unconfirmed'
                            ? 'v2-badge v2-badge-orange'
                            : appTruth.tone === 'warn'
                              ? 'v2-badge v2-badge-amber'
                              : appTruth.tone === 'ok'
                                ? 'v2-badge v2-badge-emerald'
                                : 'v2-badge v2-badge-cobalt'
                      }
                      title={appTruth.detail}
                    >
                      {appTruth.badgeLabel}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {app.name &&
                    (!demo && needsEntry ? (
                      <Button
                        size="small"
                        color="warning"
                        variant="outlined"
                        onClick={() =>
                          void navigate?.(
                            needsEntry.id === 'main'
                              ? '/fixed-ip?step=airport'
                              : '/fixed-ip?tab=multi',
                          )
                        }
                      >
                        {biLocal('重选中转入口', 'Reselect Transit')}
                      </Button>
                    ) : !demo && availableLines.length === 0 ? (
                      <Button
                        size="small"
                        onClick={() => void navigate?.('/fixed-ip?step=airport')}
                      >
                        {biLocal('设置专线', 'Set Up Line')}
                      </Button>
                    ) : !demo && availableLines.length === 1 ? (
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() =>
                          edit(bound ? undefined : availableLines[0].id)
                        }
                      >
                        {bound
                          ? biLocal('管理应用绑定', 'Manage Binding')
                          : biLocal('绑定整个应用', 'Bind Whole App')}
                      </Button>
                    ) : (
                      <select
                        aria-label={
                          demo
                            ? biLocal('切换演示线路', 'Switch demo line')
                            : biLocal(
                                '选择专线并确认绑定整个应用',
                                'Select a fixed IP line to bind this app',
                              )
                        }
                        value={
                          demo
                            ? lines.findIndex(
                                (line) =>
                                  line.id === (assigned?.id ?? simulated?.id),
                              )
                            : ''
                        }
                        onChange={(e) => edit(lines[Number(e.target.value)]?.id)}
                      >
                        <option value="" disabled>
                          {demo
                            ? biLocal('切换演示线路', 'Switch Demo Line')
                            : bound
                              ? biLocal('更改应用绑定', 'Change Binding')
                              : biLocal('绑定整个应用', 'Bind Whole App')}
                        </option>
                        {lines.map((line, index) => (
                          <option
                            key={line.id}
                            value={index}
                            disabled={
                              (!demo &&
                                (!availableLines.includes(line) ||
                                  line.id === bound?.id)) ||
                              !line.enabled
                            }
                          >
                            {line.name}
                            {!demo && !masked && freshVerifiedExitForLine(line)
                              ? ' · ' + freshVerifiedExitForLine(line)
                              : ''}
                            {!line.enabled
                              ? biLocal('（已暂停）', ' (Paused)')
                              : blockedLines?.has(line.id)
                                ? biLocal('（中转已阻断）', ' (Transit blocked)')
                                : line.id === bound?.id
                                  ? biLocal('（已绑定）', ' (Bound)')
                                  : ''}
                          </option>
                        ))}
                        {!demo && (
                          <option value={-1}>
                            {biLocal('管理应用绑定…', 'Manage App Bindings…')}
                          </option>
                        )}
                      </select>
                    ))}
                </div>
              </div>
              {closedNotice && (
                <small style={{ color: 'var(--warning-main, #b45309)' }}>
                  {biLocal(
                    '原活动连接已关闭，已为你切换到历史连接记录查看当时的内核出站。',
                    'The active connection has closed; switched to closed connection history to inspect its recorded core outbound.',
                  )}
                </small>
              )}
              {!demo && row && rowTruth && (() => {
                const targetText = masked
                  ? biLocal('已隐藏目标', 'Target masked')
                  : destination(row) || biLocal('未知目标', 'Unknown target')
                const outboundDisplay = rowTruth.actualLine
                  ? rowTruth.actualLine.name
                  : /^REJECT(-DROP)?$/i.test(rowTruth.actualOutbound)
                    ? biLocal('REJECT 已拦截', 'REJECT Blocked')
                    : rowTruth.actualOutbound.toUpperCase() === 'DIRECT'
                      ? biLocal('DIRECT 本地直连', 'DIRECT (Local)')
                      : masked
                        ? biLocal('其他出口', 'Other exit')
                        : rowTruth.actualOutbound || biLocal('未知出站', 'Unknown outbound')
                const probeClock = formatProbeClock(rowTruth.probe?.checkedAt)
                const probeText = closed
                  ? biLocal(
                      '已关闭连接（不套用后续检测）',
                      'Closed connection (later probes not applied)',
                    )
                  : rowTruth.state === 'blocked'
                    ? biLocal('已拦截 · 无外网出口', 'Blocked · No external exit')
                    : !rowTruth.actualLine
                      ? rowTruth.state === 'missed'
                        ? biLocal('未命中 · 出口未知', 'Missed · Exit unknown')
                        : rowTruth.state === 'outside'
                          ? biLocal('常规分流（非固定专线）', 'General routing (non-fixed)')
                          : biLocal('出口未知', 'Exit unknown')
                      : rowTruth.probe?.freshConfirmed
                        ? `${masked ? '••••••' : rowTruth.probe.displayIp}${probeClock ? biLocal(`（${probeClock} 双源${rowTruth.state === 'unconfirmed' ? ' · 待确认基准' : ''}）`, ` (${probeClock} dual-source${rowTruth.state === 'unconfirmed' ? ' · unconfirmed' : ''})`) : biLocal(rowTruth.state === 'unconfirmed' ? '（双源 · 待确认基准）' : '（双源）', rowTruth.state === 'unconfirmed' ? ' (dual-source · unconfirmed)' : ' (dual-source)')}`
                        : rowTruth.probe?.historicalOnly
                          ? `${biLocal('历史参考', 'Historical')} ${masked ? '••••••' : rowTruth.probe.displayIp}${probeClock ? biLocal(`（${probeClock}`, ` (${probeClock}`) : biLocal('（', ' (')}${` · ${probeFreshnessLabel(rowTruth.probe.freshness)}${biLocal('）', ')')}`}`
                          : biLocal('公网待实测', 'Unprobed')
                return (
                  <Stack
                    direction="row"
                    spacing={0.75}
                    useFlexGap
                    sx={{
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      px: 1.15,
                      py: 0.7,
                      borderRadius: 1.5,
                      border: '1px solid',
                      borderColor:
                        rowTruth.tone === 'bad'
                          ? 'error.main'
                          : rowTruth.tone === 'warn'
                            ? 'warning.main'
                            : 'divider',
                      bgcolor: 'var(--v2-surface-tint)',
                      fontSize: 12,
                    }}
                  >
                    <span>
                      {biLocal('目标：', 'Target: ')}
                      <strong>{targetText}</strong>
                    </span>
                    <span>
                      · {biLocal('预期：', 'Expected: ')}
                      <strong>
                        {rowTruth.expectedLine
                          ? rowTruth.expectedLine.name
                          : biLocal('按规则分流', 'Rule-based')}
                      </strong>
                    </span>
                    <span>
                      · {biLocal('实际出站：', 'Actual outbound: ')}
                      <strong>{outboundDisplay}</strong>
                    </span>
                    {rowTruth.firstHop && !masked && (
                      <span>
                        · {biLocal('首跳：', 'First hop: ')}
                        <strong>{rowTruth.firstHop}</strong>
                      </span>
                    )}
                    <span>
                      · {biLocal('专线检测：', 'Line probe: ')}
                      <strong>{probeText}</strong>
                    </span>
                  </Stack>
                )
              })()}
              {demo ? (
                <small>
                  {app.name || biLocal('未识别进程', 'Unidentified Process')} ·{' '}
                  {biLocal(
                    `${app.active.length} 条模拟连接`,
                    `${app.active.length} simulated connection(s)`,
                  )}
                </small>
              ) : app.name ? (
                <>
                  <small>
                    {app.bindings.length
                      ? biLocal('已绑定 ', 'Bound to ') +
                        app.bindings.map(bindingName).join(biLocal('、', ', '))
                      : biLocal(
                          '按规则分流，未绑定整个应用',
                          'Rule-routed; whole app not bound to a line',
                        )}
                  </small>
                  {needsEntry && (
                    <Button
                      size="small"
                      sx={{ alignSelf: 'flex-start' }}
                      onClick={() => edit()}
                    >
                      {biLocal('管理应用绑定', 'Manage Binding')}
                    </Button>
                  )}
                  {!!app.active.length && (
                    <div
                      className="dispatch-routing"
                      data-mixed={!!current?.warning || !!business?.unknown}
                    >
                      <strong>
                        {routeSummary} ·{' '}
                        {biLocal(
                          `${app.active.length} 条连接`,
                          `${app.active.length} connection(s)`,
                        )}
                      </strong>
                      {business && <span>{businessLabel(business)}</span>}
                    </div>
                  )}
                  {business?.misses || backupHits > 0 ? (
                    <small>
                      {backupHits > 0 &&
                        biLocal(
                          `${backupHits} 条连接正使用指定备用专线，出口已切换。`,
                          `${backupHits} connection(s) using the configured backup line; exit has switched.`,
                        )}
                      {!!business?.misses &&
                        biLocal(
                          '有业务连接未命中指定专线，请检查策略和已有连接。',
                          'Some protected traffic missed the assigned fixed line; check rules and existing sockets.',
                        )}
                    </small>
                  ) : (
                    mixed &&
                    business && (
                      <small>
                        {biLocal(
                          '业务范围按当前端口、进程和网站规则判断。其他请求可使用不同出口。',
                          'Protected scope is determined by port, process, and domain rules; unrelated requests may use other exits.',
                        )}
                      </small>
                    )
                  )}
                </>
              ) : key === '内核中转' ? (
                <small>
                  {biLocal(
                    '这里列出内核建立的中转连接，不归属于单个应用。',
                    'Lists internal transit connections created by the core, not owned by a single app.',
                  )}
                </small>
              ) : (
                <small>
                  {biLocal(
                    '内核未返回进程名，可通过连接详情设置域名规则。',
                    'Process name unavailable from core; configure domain rules from connection details.',
                  )}
                </small>
              )}
              {!demo && app.name && (childRoutes.length > 0 || (enabled && lines.length > 0)) && (
                <div
                  className="dispatch-children"
                  data-drifted={driftedChildren.length > 0}
                >
                  <div className="dispatch-children-head">
                    <strong>
                      {childRoutes.length > 0
                        ? biLocal(
                            `子进程树巡检（${childRoutes.length} 类派生进程${
                              driftedChildren.length > 0
                                ? ` · ${driftedChildren.length} 类走偏`
                                : ambiguousChildren.length > 0
                                  ? ` · ${ambiguousChildren.length} 类同名待确认`
                                  : bound
                                    ? ' · 与父应用一致'
                                    : activeChildren.length > 0
                                      ? ` · ${activeChildren.length} 类活动连接`
                                      : ' · 当前无活动子连接'
                            }）`,
                            `Child Process Audit (${childRoutes.length} child group(s)${
                              driftedChildren.length > 0
                                ? ` · ${driftedChildren.length} drifted`
                                : ambiguousChildren.length > 0
                                  ? ` · ${ambiguousChildren.length} ambiguous`
                                  : bound
                                    ? ' · aligned with parent'
                                    : activeChildren.length > 0
                                      ? ` · ${activeChildren.length} active`
                                      : ' · idle'
                            })`,
                          )
                        : biLocal(
                            '次级工具：子进程与域名学习',
                            'Tools: Child Processes & Domain Recorder',
                          )}
                    </strong>
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      {childRoutes.length > 0 && driftedChildren.length === 0 && (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => setChildrenExpanded((v) => !v)}
                        >
                          {childrenExpanded
                            ? biLocal('收起进程树', 'Hide Tree')
                            : biLocal('展开进程树', 'Show Tree')}
                        </Button>
                      )}
                      {refreshProcessTree && (
                        <Button
                          size="small"
                          startIcon={<RefreshRounded fontSize="small" />}
                          onClick={refreshProcessTree}
                        >
                          {biLocal('刷新进程树', 'Refresh Tree')}
                        </Button>
                      )}
                      {enabled && lines.length > 0 && (
                        <Button
                          size="small"
                          variant="text"
                          startIcon={<FiberManualRecordRounded sx={{ fontSize: 13 }} />}
                          onClick={() => {
                            setUserSelection(key, selection, closedNotice)
                            setRecorderOpen(true)
                          }}
                        >
                          {biLocal('学习域名', 'Learn Domains')}
                        </Button>
                      )}
                    </Stack>
                  </div>
                  {childRoutes.length > 0 && (driftedChildren.length > 0 || childrenExpanded) && (
                  <>
                  <div className="dispatch-children-tree">
                    {childRoutes.slice(0, 6).map((child) => (
                      <div key={child.name} className="dispatch-child-row">
                        <span className="dispatch-child-name">
                          <span
                            className="dispatch-child-dot"
                            data-status={child.status}
                          />
                          <strong>{child.name}</strong>
                          <small style={{ opacity: 0.72 }}>
                            ← {child.parentName} ×{child.pids.length}
                          </small>
                        </span>
                        <span
                          className={
                            child.status === 'drifted'
                              ? 'v2-badge v2-badge-amber'
                              : child.status === 'ambiguous'
                                ? 'v2-badge v2-badge-cyan'
                                : child.status === 'matched'
                                  ? 'v2-badge v2-badge-emerald'
                                  : 'v2-badge v2-badge-cobalt'
                          }
                        >
                          {child.status === 'drifted'
                            ? biLocal(
                                `走偏：${child.actualOutbound}`,
                                `Drifted: ${child.actualOutbound}`,
                              )
                            : child.status === 'ambiguous'
                              ? biLocal('同名进程，待确认', 'Shared name, verify')
                              : child.status === 'matched'
                                ? biLocal(
                                    `一致：${child.actualOutbound}`,
                                    `Aligned: ${child.actualOutbound}`,
                                  )
                                : child.status === 'active'
                                  ? biLocal(
                                      `活动：${child.actualOutbound}`,
                                      `Active: ${child.actualOutbound}`,
                                    )
                                  : biLocal('暂无活动连接', 'No active sockets')}
                        </span>
                      </div>
                    ))}
                  </div>
                  {driftedChildren.length > 0 && (
                    <div className="dispatch-child-hint">
                      <span>
                        {biLocal(
                          '通用解释器（如 node / python）不建议全局绑定；推荐用独立端口终端或 ',
                          'Avoid globally binding shared runtimes (node / python); launch via dedicated-port shell or ',
                        )}
                        <code>anchor run --line {bound?.id ?? 'main'}</code>
                        {biLocal(' 启动。', '.')}
                      </span>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ContentCopyRounded sx={{ fontSize: 13 }} />}
                        onClick={() => {
                          const cmd = `anchor run --line ${bound?.id ?? 'main'} --verify -- `
                          void writeText(cmd)
                            .catch(() => navigator.clipboard.writeText(cmd))
                            .then(() =>
                              showNotice.success(
                                biLocal(
                                  '已复制隔离启动命令前缀',
                                  'Copied isolated launch command prefix',
                                ),
                              ),
                            )
                        }}
                      >
                        {biLocal('复制启动命令', 'Copy Command')}
                      </Button>
                    </div>
                  )}
                  </>
                  )}
                </div>
              )}
              {(!!app.active.length ||
                !!app.closed.length ||
                !!term ||
                !!scope) && (
                <>
                  <div className="dispatch-scope">
                    <div role="group" aria-label={biLocal('连接状态', 'Connection state')}>
                      <button
                        type="button"
                        aria-pressed={!closed}
                        onClick={() => applyFilter(false)}
                      >
                        {biLocal(`活动 ${activeCount}`, `Active ${activeCount}`)}
                      </button>
                      <button
                        type="button"
                        aria-pressed={closed}
                        onClick={() => applyFilter(true)}
                      >
                        {biLocal(`已关闭 ${closedCount}`, `Closed ${closedCount}`)}
                      </button>
                    </div>
                    {!!activeTargets.size && (
                      <VerifyExits targets={activeTargets} />
                    )}
                  </div>
                  {(!!term || !!scope?.outlet) && (
                    <div className="dispatch-filter">
                      <span>
                        {biLocal(
                          `筛选结果 ${resultCount} 条`,
                          `${resultCount} filtered result(s)`,
                        )}
                        {term && ` · "${query.trim()}"`}
                        {scope?.outlet &&
                          !exits.has(scope.outlet) &&
                          biLocal(' · 该出口暂无连接', ' · No connections on this exit')}
                      </span>
                      <button type="button" onClick={clearFilters}>
                        {biLocal('清除筛选', 'Clear Filter')}
                      </button>
                    </div>
                  )}
                  {!demo && exits.size > 0 && (
                    <div
                      className="dispatch-exits"
                      role="group"
                      aria-label={biLocal('按出口筛选连接', 'Filter connections by exit')}
                    >
                      <button
                        type="button"
                        aria-pressed={!scope?.outlet}
                        onClick={() => applyFilter(closed)}
                      >
                        {biLocal('全部出口', 'All Exits')}{' '}
                        <b>{closed ? closedCount : activeCount}</b>
                      </button>
                      {[...exits]
                        .sort(
                          (a, b) =>
                            Number(!!lineOf(b[1].first)) -
                            Number(!!lineOf(a[1].first)),
                        )
                        .map(([label, { first, count }]) => (
                          <button
                            key={label}
                            type="button"
                            title={masked ? undefined : label}
                            aria-pressed={scope?.outlet === label}
                            onClick={() =>
                              applyFilter(
                                closed,
                                scope?.outlet === label ? undefined : label,
                              )
                            }
                          >
                            {lineOf(first)?.name ??
                              (label === 'DIRECT' &&
                              first.metadata.type !== 'Inner'
                                ? biLocal('本地直连', 'Direct')
                                : exitLabel(first, closed))}{' '}
                            <b>{count}</b>
                            {!closed && first.metadata.type !== 'Inner' && (
                              <>
                                <br />
                                <ExitLabel
                                  line={lineOf(first)}
                                  outbound={connectionOutbound(first.chains)}
                                  recorded={recordedEntry(first.chains)}
                                />
                              </>
                            )}
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
              {row ? (
                <>
                  <label className="dispatch-target">
                    <small>{biLocal('访问目标', 'Destination')}</small>
                    <select
                      className="dispatch-destination"
                      aria-label={biLocal('选择访问目标', 'Select destination')}
                      value={row.id}
                      onChange={(e) =>
                        applyFilter(closed, scope?.outlet, e.target.value)
                      }
                    >
                      {shown.map((r, index) => (
                        <option key={r.id} value={r.id}>
                          {[
                            closed ? biLocal('已关闭', 'Closed') : '',
                            context(r),
                            masked
                              ? biLocal(`目标 ${index + 1}`, `Target ${index + 1}`)
                              : destination(r),
                            r.metadata.network.toUpperCase(),
                            demo ? '' : exitLabel(r, closed),
                            amount(bytes(r)),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                  {shown.length < resultCount && (
                    <small>
                      {biLocal(
                        `显示 ${resultCount} 条中的 ${shown.length} 条，${demo ? '可搜索其他记录。' : '可搜索或前往全部连接。'}`,
                        `Showing ${shown.length} of ${resultCount}; ${demo ? 'search for other records.' : 'search or open All Connections.'}`,
                      )}
                    </small>
                  )}
                  <div className="dispatch-row">
                    <h3>
                      {closed
                        ? biLocal('已关闭连接的路径', 'Closed Connection Path')
                        : biLocal('当前连接路径', 'Active Connection Path')}
                    </h3>
                    {demo ? (
                      simulated &&
                      !closed && (
                        <small>
                          {biLocal(
                            `独立端口 ${simulated.localPort} · 模拟入口延迟 ${simulated.entry.delay} ms`,
                            `Port ${simulated.localPort} · Simulated entry ${simulated.entry.delay} ms`,
                          )}
                        </small>
                      )
                    ) : masked ? (
                      <small>
                        {biLocal(
                          '已隐藏访问目标和连接详情',
                          'Destinations and details masked',
                        )}
                      </small>
                    ) : (
                      <Button
                        size="small"
                        onClick={() => detailsRef.current?.open(row, closed)}
                      >
                        {biLocal('连接详情', 'Details')}
                      </Button>
                    )}
                  </div>

                  {simulated && (
                    <RouteTrack
                      steps={[
                        [biLocal('应用', 'App'), app.name || biLocal('本机', 'Local')],
                        [biLocal('订阅节点', 'Transit'), row.chains[1] || simulated.entry.name],
                        [biLocal('跳板 VPS', 'Jump VPS'), endpointAddress(simulated.vps)],
                        [biLocal('模拟出口', 'Simulated Exit'), simulated.exitIp],
                      ]}
                    />
                  )}
                  {route && (
                    <ConnectionRoute
                      route={route}
                      row={row}
                      closed={closed}
                      source={appLabel(app, key ?? '')}
                    />
                  )}
                </>
              ) : (
                <>
                  <p>
                    {term || scope?.outlet
                      ? biLocal(
                          '没有符合筛选条件的连接。',
                          'No connections match the current filter.',
                        )
                      : closed
                        ? biLocal('暂无已关闭的连接。', 'No closed connections yet.')
                        : biLocal(
                            '该应用暂无活动连接。',
                            'No active connections for this app.',
                          )}
                    {!!app.bindings.length &&
                      biLocal(
                        '下方仅显示绑定配置。',
                        ' Configured binding path shown below.',
                      )}
                  </p>
                  {app.bindings.map((line) => (
                    <RouteTrack
                      key={line.id}
                      steps={configuredPath(line)}
                      blocked={blockedLines?.has(line.id)}
                    />
                  ))}
                </>
              )}
              {app.active.length > 0 && (
                <AppTraffic
                  key={demo ? key + ':' + assigned?.id : key}
                  app={app}
                />
              )}
            </>
          ) : requestedMissing ? (
            <div className="dispatch-empty">
              <AltRouteRounded />
              <h3>
                {initialProcess
                  ? biLocal(
                      `未找到「${initialProcess.replace(/\.exe$/i, '')}」的活动连接`,
                      `No active connection found for "${initialProcess.replace(/\.exe$/i, '')}"`,
                    )
                  : biLocal('该连接已关闭', 'Connection Closed')}
              </h3>
              <p>
                {biLocal(
                  '目标连接可能已关闭或被内核清理，已保留原定位而不跳转到无关应用。请让该应用发起新请求，或查看全部连接历史。',
                  'The target connection may have closed or been purged by the core. Stayed on your selection instead of jumping to an unrelated app.',
                )}
              </p>
              <Stack direction="row" spacing={1}>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => {
                    setShowAll(true)
                    setUserSelection(visible[0]?.id, undefined, false)
                  }}
                >
                  {biLocal('查看全部应用', 'View All Apps')}
                </Button>
                <Button
                  size="small"
                  onClick={() => void navigate?.('/connections')}
                >
                  {biLocal('查看全部连接历史', 'All Connection History')}
                </Button>
              </Stack>
            </div>
          ) : (
            <div className="dispatch-empty">
              <AltRouteRounded />
              <h3>
                {term
                  ? biLocal('没有找到匹配项', 'No matches found')
                  : biLocal('为应用选择专线', 'Assign a Fixed Line to Apps')}
              </h3>
              <p>
                {term
                  ? biLocal(
                      '可按进程名、网站或目标 IP 查找。',
                      'Search by process name, domain, or target IP.',
                    )
                  : biLocal(
                      '有流量经过内核时，这里会显示实际的连接路径。也可以先按进程名设置分流。',
                      'Live connection paths appear here once traffic passes through the core, or you can bind processes ahead of time.',
                    )}
              </p>
              {(!demo || term) && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => (term ? clearFilters() : edit())}
                >
                  {term
                    ? biLocal('清空搜索', 'Clear Search')
                    : biLocal('添加应用', 'Add App')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {demo ? (
        <div className="dispatch-row dispatch-footer">
          <small>
            {biLocal(
              '演示模式 · 切换线路仅影响示例应用',
              'Demo Mode · Switching lines affects sample apps only',
            )}
          </small>
          <small>
            {biLocal(
              `${data.activeConnections.length} 条模拟连接`,
              `${data.activeConnections.length} simulated connection(s)`,
            )}
          </small>
        </div>
      ) : (
        <>
          <div className="dispatch-row">
            <Button
              size="small"
              onClick={() => void navigate?.('/fixed-ip?tab=apps')}
            >
              {biLocal('所有应用与场景', 'All Apps & Scenes')}
            </Button>
            <Button
              size="small"
              onClick={() => void navigate?.('/connections')}
            >
              {biLocal(
                `全部连接（${data.activeConnections.length}）`,
                `All Connections (${data.activeConnections.length})`,
              )}
            </Button>
          </div>
          {!masked && <ConnectionDetail ref={detailsRef} />}
        </>
      )}
      {!demo && app?.name && recorderOpen && (
        <RuleRecorderDialog
          key={app.name}
          open={recorderOpen}
          appName={app.name}
          activeConnections={data.activeConnections}
          config={config}
          lines={lines}
          onClose={() => setRecorderOpen(false)}
          onSaved={onRulesSaved}
        />
      )}
    </section>
  )
}
