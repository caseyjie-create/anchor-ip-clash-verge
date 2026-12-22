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
import { configuredPath } from '@/components/fixed-ip/line-status'
import { ExitLabel, VerifyExits } from '@/components/fixed-ip/live-exit'
import {
  applicationBusiness,
  businessLabel,
  businessMatcher,
} from '@/components/fixed-ip/protection-scope'
import {
  isPuritySnapshotValidForLine,
  useAllCachedPurities,
} from '@/components/fixed-ip/purity-cache'
import { RuleRecorderDialog } from '@/components/fixed-ip/rule-recorder-dialog'
import { useConnectionData } from '@/hooks/use-connection-data'
import {
  type FixedIpConfig,
  type FixedIpRouteProfile,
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
    m.host || m.destinationIP || m.remoteDestination || '未知目标',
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
    ? '中转已阻断'
    : missed
      ? '业务未命中'
      : business?.blocked
        ? '业务已拦截'
        : backups
          ? '使用备用'
          : ''
  const background =
    !business?.total &&
    !app.bindings.length &&
    !fixed &&
    (!key || key === '内核中转' || systemProcess.test(key))
  const badge = warning || (mixed && app.active.length ? '多出口' : '')
  const rank = background
    ? 6
    : blockedEntry || missed || business?.blocked
      ? 0
      : backups || (mixed && fixed && app.active.length)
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
          应用流量 · {samples.length ? `近 ${samples.length} 秒` : '开始采集'}
        </span>
        <b>{amount(samples.reduce((total, x) => total + x, 0))}</b>
      </div>
      <svg
        viewBox="0 0 354 48"
        preserveAspectRatio="none"
        role="img"
        aria-label="应用每秒传输量"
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

type DispatchProps = { initialProcess?: string; demo?: RouteDemo }

export function ApplicationDispatch({ initialProcess, demo }: DispatchProps) {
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
  return <LiveDispatch initialProcess={initialProcess} />
}

function LiveDispatch({
  initialProcess,
}: Pick<DispatchProps, 'initialProcess'>) {
  const {
    response: { data },
  } = useConnectionData({ enabled: true })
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
      <DispatchPanel
        initialProcess={initialProcess}
        data={data}
        lines={lines}
        config={config}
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
  demo,
  data,
  lines,
  config,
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
  const [recorderOpen, setRecorderOpen] = useState(false)
  const [childrenExpanded, setChildrenExpanded] = useState(false)
  const detailsRef = useRef<ConnectionDetailRef>(null)
  const [showAll, setShowAll] = useState(
    () => !!initialProcess && systemProcess.test(keyOf(initialProcess)),
  )
  const [search, setSearch] = useState({ text: '', masked })
  const query = search.masked === masked ? search.text : ''
  const setQuery = (text: string) => setSearch({ text, masked })
  const [selected, setSelected] = useState(() =>
    initialProcess ? keyOf(initialProcess) : undefined,
  )
  const [selection, setSelection] = useState<DispatchFilter>()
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
      ? '（已暂停）'
      : blockedLines?.has(line.id)
        ? '（中转已阻断）'
        : '')
  const appLabel = (item: Application, id: string) =>
    item.name.replace(/\.exe$/i, '') ||
    (masked && id.startsWith('独立端口 ') ? '独立端口' : id || '未识别进程')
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
  const { data: allPurities } = useAllCachedPurities()
  const verifiedSnapForLine = (line?: FixedIpRouteProfile) => {
    if (!line || masked) return undefined
    const snap = allPurities?.[line.id]
    if (!isPuritySnapshotValidForLine(snap, line, { requireConfirmed: false })) {
      return undefined
    }
    return snap
  }
  const verifiedExitForLine = (line?: FixedIpRouteProfile): string | undefined =>
    verifiedSnapForLine(line)?.exitIp
  const lineOf = (r: IConnectionsItem) => residentialLine(r, byLeaf)
  const exitLabel = (r: IConnectionsItem) => {
    const outbound = connectionOutbound(r.chains) || '未知出站'
    if (masked) {
      if (r.metadata.type === 'Inner') return '内部中转'
      if (outbound === 'DIRECT') return '本地直连'
      if (/^REJECT(-DROP)?$/i.test(outbound)) return '已拦截'
      return lineOf(r)?.name ?? '其他出口'
    }
    if (r.metadata.type === 'Inner') return '内部中转 · ' + outbound
    const line = lineOf(r)
    if (!line) return outbound
    const measuredIp = verifiedExitForLine(line)
    return measuredIp ? `${line.name} · 出口 ${measuredIp}` : `${line.name} · 公网待实测`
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
  const foreground = ranked.filter(({ background }) => !background)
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
  const current = visible.find(({ id }) => id === selected) ?? visible[0]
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
  )
  const applyFilter = (history: boolean, outlet?: string, id?: string) => {
    setSelected(key)
    setSelection({ app: key ?? '', closed: history, outlet, id })
  }
  const clearFilters = () => {
    setQuery('')
    setSelected(key)
    setSelection(undefined)
  }
  const business = current?.business
  const backupHits = business?.backup ?? 0
  const context = (record: IConnectionsItem) =>
    !match || closed || record.metadata.type === 'Inner'
      ? ''
      : {
          hits: '业务 · 命中',
          misses: '业务 · 未命中',
          blocked: '业务 · 已拦截',
          backup: '业务 · 指定备用',
          outside: '其他请求',
          unresolved: '业务 · 出口待确认',
          unknown: '待确认',
        }[match(record)]
  const primaryExit = app?.active[0] && connectionOutbound(app.active[0].chains)
  const routeSummary = mixed
    ? '多出口'
    : backupHits
      ? '已切至指定备用'
      : !primaryExit
        ? '路径未知'
        : /^REJECT(-DROP)?$/i.test(primaryExit)
          ? '已拦截'
          : primaryExit.toUpperCase() === 'DIRECT'
            ? '本地直连'
            : '单一出口'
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
        setSelection(undefined)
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
            placeholder={masked ? '应用或专线' : '应用、网站、专线或 IP'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(key)
              setSelection(undefined)
            }}
            slotProps={{
              htmlInput: {
                'aria-label': masked
                  ? '查找应用或专线'
                  : '查找应用、网站、专线或 IP',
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
              aria-label="应用列表范围"
            >
              {[false, true].map((all) => (
                <button
                  key={String(all)}
                  type="button"
                  aria-pressed={showAll === all}
                  title={
                    all
                      ? '包括系统进程与内部中转'
                      : '优先显示绑定应用和专线连接，隐藏无关系统进程'
                  }
                  onClick={() => {
                    setShowAll(all)
                    if (!all && current?.background) {
                      setSelected(undefined)
                      setSelection(undefined)
                    }
                  }}
                >
                  {all ? '全部 ' + ranked.length : '应用 ' + foreground.length}
                </button>
              ))}
            </div>
          )}
          <div className="dispatch-list">
            {visible.map(({ id, item, primary, warning, badge }) => {
              const summary = primary
                ? exitLabel(primary)
                : item.bindings.map(bindingName).join('、')
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === key}
                  onClick={() => {
                    setSelected(id)
                    setSelection(undefined)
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
                                ? '已绑定 · '
                                : ''
                              : item.closed.length
                                ? '近期 · '
                                : '已绑定 · '}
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
                  ? '没有匹配的进程或连接'
                  : ranked.length
                    ? '切到「全部」可查看系统进程'
                    : '暂无连接或应用绑定'}
              </small>
            )}
          </div>
        </aside>
        <div className="dispatch-inspector">
          {app ? (
            <>
              <div className="dispatch-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                  <h2 title={app.name}>{appLabel(app, key)}</h2>
                  {!demo && (() => {
                    const activeLine = bound
                      ? bound
                      : !mixed && row
                        ? lineOf(row)
                        : undefined
                    if (!activeLine) return null
                    if (bound && blockedLines?.has(bound.id)) {
                      return (
                        <span className="v2-badge v2-badge-amber">
                          {bound.name} · 中转已阻断
                        </span>
                      )
                    }
                    if (bound && mixed) {
                      return (
                        <span className="v2-badge v2-badge-amber">
                          {bound.name} · 存在多出口
                        </span>
                      )
                    }
                    const liveIp = verifiedExitForLine(activeLine)
                    return (
                      <span
                        className={
                          liveIp
                            ? 'v2-badge v2-badge-emerald'
                            : 'v2-badge v2-badge-cobalt'
                        }
                        title={
                          masked
                            ? activeLine.name
                            : `代理端点 ${endpointAddress(activeLine.residential)}（实际出口以实测为准）`
                        }
                      >
                        {masked
                          ? activeLine.name
                          : liveIp
                            ? `实测出口 ${liveIp}`
                            : `${activeLine.name} · 公网待实测`}
                      </span>
                    )
                  })()}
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
                        重选中转入口
                      </Button>
                    ) : !demo && availableLines.length === 0 ? (
                      <Button
                        size="small"
                        onClick={() => void navigate?.('/fixed-ip?step=airport')}
                      >
                        设置专线
                      </Button>
                    ) : !demo && availableLines.length === 1 ? (
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() =>
                          edit(bound ? undefined : availableLines[0].id)
                        }
                      >
                        {bound ? '管理应用绑定' : '绑定整个应用'}
                      </Button>
                    ) : (
                      <select
                        aria-label={
                          demo ? '切换演示线路' : '选择专线并确认绑定整个应用'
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
                            ? '切换演示线路'
                            : bound
                              ? '更改应用绑定'
                              : '绑定整个应用'}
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
                            {!demo && !masked && verifiedExitForLine(line)
                              ? ' · ' + verifiedExitForLine(line)
                              : ''}
                            {!line.enabled
                              ? '（已暂停）'
                              : blockedLines?.has(line.id)
                                ? '（中转已阻断）'
                                : line.id === bound?.id
                                  ? '（已绑定）'
                                  : ''}
                          </option>
                        ))}
                        {!demo && <option value={-1}>管理应用绑定…</option>}
                      </select>
                    ))}
                </div>
              </div>
              {!demo && row && (() => {
                const activeLine = lineOf(row) ?? bound
                const snap = verifiedSnapForLine(activeLine)
                const firstHop = recordedEntry(row.chains)
                const targetText = masked
                  ? '已隐藏目标'
                  : destination(row) || '未知目标'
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
                      borderColor: 'divider',
                      bgcolor: 'var(--v2-surface-tint)',
                      fontSize: 12,
                    }}
                  >
                    <span>
                      目标：<strong>{targetText}</strong>
                    </span>
                    {firstHop && !masked && (
                      <span>
                        · 首跳：<strong>{firstHop}</strong>
                      </span>
                    )}
                    {activeLine && (
                      <span>
                        · 线路实测：
                        <strong>
                          {masked
                            ? activeLine.name
                            : snap?.exitIp
                              ? `${snap.exitIp}${snap.checkedAt ? ` (${new Date(snap.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})` : ''}`
                              : '公网待实测'}
                        </strong>
                      </span>
                    )}
                  </Stack>
                )
              })()}
              {demo ? (
                <small>
                  {app.name || '未识别进程'} · {app.active.length} 条模拟连接
                </small>
              ) : app.name ? (
                <>
                  <small>
                    {app.bindings.length
                      ? '已绑定 ' + app.bindings.map(bindingName).join('、')
                      : '按规则分流，未绑定整个应用'}
                  </small>
                  {needsEntry && (
                    <Button
                      size="small"
                      sx={{ alignSelf: 'flex-start' }}
                      onClick={() => edit()}
                    >
                      管理应用绑定
                    </Button>
                  )}
                  {!!app.active.length && (
                    <div
                      className="dispatch-routing"
                      data-mixed={!!current?.warning || !!business?.unknown}
                    >
                      <strong>
                        {routeSummary} · {app.active.length} 条连接
                      </strong>
                      {business && <span>{businessLabel(business)}</span>}
                    </div>
                  )}
                  {business?.misses || backupHits > 0 ? (
                    <small>
                      {backupHits > 0 &&
                        backupHits + ' 条连接正使用指定备用专线，出口已切换。'}
                      {!!business?.misses &&
                        '有业务连接未命中指定专线，请检查策略和已有连接。'}
                    </small>
                  ) : (
                    mixed &&
                    business && (
                      <small>
                        业务范围按当前端口、进程和网站规则判断。其他请求可使用不同出口。
                      </small>
                    )
                  )}
                </>
              ) : key === '内核中转' ? (
                <small>这里列出内核建立的中转连接，不归属于单个应用。</small>
              ) : (
                <small>内核未返回进程名，可通过连接详情设置域名规则。</small>
              )}
              {!demo && app.name && (childRoutes.length > 0 || (enabled && lines.length > 0)) && (
                <div
                  className="dispatch-children"
                  data-drifted={driftedChildren.length > 0}
                >
                  <div className="dispatch-children-head">
                    <strong>
                      {childRoutes.length > 0
                        ? `子进程树巡检（${childRoutes.length} 类派生进程${
                            driftedChildren.length > 0
                              ? ` · ${driftedChildren.length} 类走偏`
                              : ambiguousChildren.length > 0
                                ? ` · ${ambiguousChildren.length} 类同名待确认`
                                : bound
                                  ? ' · 与父应用一致'
                                  : activeChildren.length > 0
                                    ? ` · ${activeChildren.length} 类活动连接`
                                    : ' · 当前无活动子连接'
                          }）`
                        : '次级工具：子进程与域名学习'}
                    </strong>
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      {childRoutes.length > 0 && driftedChildren.length === 0 && (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => setChildrenExpanded((v) => !v)}
                        >
                          {childrenExpanded ? '收起进程树' : '展开进程树'}
                        </Button>
                      )}
                      {refreshProcessTree && (
                        <Button
                          size="small"
                          startIcon={<RefreshRounded fontSize="small" />}
                          onClick={refreshProcessTree}
                        >
                          刷新进程树
                        </Button>
                      )}
                      {enabled && lines.length > 0 && (
                        <Button
                          size="small"
                          variant="text"
                          startIcon={<FiberManualRecordRounded sx={{ fontSize: 13 }} />}
                          onClick={() => {
                            setSelected(key)
                            setRecorderOpen(true)
                          }}
                        >
                          学习域名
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
                            ? `走偏：${child.actualOutbound}`
                            : child.status === 'ambiguous'
                              ? '同名进程，待确认'
                              : child.status === 'matched'
                                ? `一致：${child.actualOutbound}`
                                : child.status === 'active'
                                  ? `活动：${child.actualOutbound}`
                                  : '暂无活动连接'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {driftedChildren.length > 0 && (
                    <div className="dispatch-child-hint">
                      <span>
                        通用解释器（如 node / python）不建议全局绑定；推荐用独立端口终端或{' '}
                        <code>anchor run --line {bound?.id ?? 'main'}</code> 启动。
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
                              showNotice.success('已复制隔离启动命令前缀'),
                            )
                        }}
                      >
                        复制启动命令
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
                    <div role="group" aria-label="连接状态">
                      <button
                        type="button"
                        aria-pressed={!closed}
                        onClick={() => applyFilter(false)}
                      >
                        活动 {activeCount}
                      </button>
                      <button
                        type="button"
                        aria-pressed={closed}
                        onClick={() => applyFilter(true)}
                      >
                        已关闭 {closedCount}
                      </button>
                    </div>
                    {!!activeTargets.size && (
                      <VerifyExits targets={activeTargets} />
                    )}
                  </div>
                  {(!!term || !!scope?.outlet) && (
                    <div className="dispatch-filter">
                      <span>
                        筛选结果 {resultCount} 条
                        {term && ' · “' + query.trim() + '”'}
                        {scope?.outlet &&
                          !exits.has(scope.outlet) &&
                          ' · 该出口暂无连接'}
                      </span>
                      <button type="button" onClick={clearFilters}>
                        清除筛选
                      </button>
                    </div>
                  )}
                  {!demo && exits.size > 0 && (
                    <div
                      className="dispatch-exits"
                      role="group"
                      aria-label="按出口筛选连接"
                    >
                      <button
                        type="button"
                        aria-pressed={!scope?.outlet}
                        onClick={() => applyFilter(closed)}
                      >
                        全部出口 <b>{closed ? closedCount : activeCount}</b>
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
                                ? '本地直连'
                                : exitLabel(first))}{' '}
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
                    <small>访问目标</small>
                    <select
                      className="dispatch-destination"
                      aria-label="选择访问目标"
                      value={row.id}
                      onChange={(e) =>
                        applyFilter(closed, scope?.outlet, e.target.value)
                      }
                    >
                      {shown.map((r, index) => (
                        <option key={r.id} value={r.id}>
                          {[
                            closed ? '已关闭' : '',
                            context(r),
                            masked ? '目标 ' + (index + 1) : destination(r),
                            r.metadata.network.toUpperCase(),
                            demo ? '' : exitLabel(r),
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
                      显示 {resultCount} 条中的 {shown.length} 条，
                      {demo ? '可搜索其他记录。' : '可搜索或前往全部连接。'}
                    </small>
                  )}
                  <div className="dispatch-row">
                    <h3>{closed ? '已关闭连接的路径' : '当前连接路径'}</h3>
                    {demo ? (
                      simulated &&
                      !closed && (
                        <small>
                          独立端口 {simulated.localPort} · 模拟入口延迟{' '}
                          {simulated.entry.delay} ms
                        </small>
                      )
                    ) : masked ? (
                      <small>已隐藏访问目标和连接详情</small>
                    ) : (
                      <Button
                        size="small"
                        onClick={() => detailsRef.current?.open(row, closed)}
                      >
                        连接详情
                      </Button>
                    )}
                  </div>

                  {simulated && (
                    <RouteTrack
                      steps={[
                        ['应用', app.name || '本机'],
                        ['订阅节点', row.chains[1] || simulated.entry.name],
                        ['跳板 VPS', endpointAddress(simulated.vps)],
                        ['模拟出口', simulated.exitIp],
                      ]}
                    />
                  )}
                  {route && (
                    <ConnectionRoute
                      route={route}
                      row={row}
                      closed={closed}
                      source={appLabel(app, key)}
                    />
                  )}
                </>
              ) : (
                <>
                  <p>
                    {term || scope?.outlet
                      ? '没有符合筛选条件的连接。'
                      : closed
                        ? '暂无已关闭的连接。'
                        : '该应用暂无活动连接。'}
                    {!!app.bindings.length && '下方仅显示绑定配置。'}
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
          ) : (
            <div className="dispatch-empty">
              <AltRouteRounded />
              <h3>{term ? '没有找到匹配项' : '为应用选择专线'}</h3>
              <p>
                {term
                  ? '可按进程名、网站或目标 IP 查找。'
                  : '有流量经过内核时，这里会显示实际的连接路径。也可以先按进程名设置分流。'}
              </p>
              {(!demo || term) && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => (term ? clearFilters() : edit())}
                >
                  {term ? '清空搜索' : '添加应用'}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {demo ? (
        <div className="dispatch-row dispatch-footer">
          <small>演示模式 · 切换线路仅影响示例应用</small>
          <small>{data.activeConnections.length} 条模拟连接</small>
        </div>
      ) : (
        <>
          <div className="dispatch-row">
            <Button
              size="small"
              onClick={() => void navigate?.('/fixed-ip?tab=apps')}
            >
              所有应用与场景
            </Button>
            <Button
              size="small"
              onClick={() => void navigate?.('/connections')}
            >
              全部连接（{data.activeConnections.length}）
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
