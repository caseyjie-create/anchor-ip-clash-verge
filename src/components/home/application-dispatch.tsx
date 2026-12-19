import {
  AltRouteRounded,
  AutoAwesomeRounded,
  CodeRounded,
  DnsRounded,
  FlareRounded,
  GitHub,
  Instagram,
  LanguageRounded,
  LaptopRounded,
  OutlinedFlagRounded,
  SearchRounded,
  Telegram,
  TerminalRounded,
  YouTube,
} from '@mui/icons-material'
import { Button, InputAdornment, TextField } from '@mui/material'
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import {
  ConnectionDetail,
  type ConnectionDetailRef,
} from '@/components/connection/connection-detail'
import { ConnectionRoute } from '@/components/connection/connection-route'
import { configuredPath } from '@/components/fixed-ip/line-status'
import { useConnectionData } from '@/hooks/use-connection-data'
import { type FixedIpRouteProfile, getFixedIpConfig } from '@/services/cmds'
import {
  configuredLines,
  connectionPort,
  endpointAddress,
  indexLines,
  residentialLine,
  routeForConnection,
} from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'
import { regionLabel } from '@/utils/proxy-region'

import type { RouteDemo } from './route-demo'
import { RouteTrack } from './route-track'

import './application-dispatch.scss'

const basename = (value: string) =>
  value.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()?.trim() ?? ''
const keyOf = (name: string) => basename(name).toLowerCase()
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
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const navigate = useNavigate()
  const lines = useMemo(() => configuredLines(config), [config])
  return (
    <DispatchPanel
      initialProcess={initialProcess}
      data={data}
      lines={lines}
      enabled={!!config?.enabled}
      navigate={navigate}
    />
  )
}

function DispatchPanel({
  initialProcess,
  demo,
  data,
  lines,
  enabled,
  navigate,
}: DispatchProps & {
  data: Pick<RouteDemo, 'activeConnections' | 'closedConnections'>
  lines: FixedIpRouteProfile[]
  enabled: boolean
  navigate?: ReturnType<typeof useNavigate>
}) {
  const detailsRef = useRef<ConnectionDetailRef>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() =>
    initialProcess ? keyOf(initialProcess) : undefined,
  )
  const [connection, setConnection] = useState('')
  const groups = useMemo(() => {
    const all = new Map<string, Application>()
    function add(name: string, key = keyOf(name)) {
      let app = all.get(key)
      if (!app) {
        app = { name: basename(name), active: [], closed: [], bindings: [] }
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
    for (const row of data.activeConnections) forRow(row).active.push(row)
    for (const row of data.closedConnections.slice().reverse())
      forRow(row).closed.push(row)
    for (const line of lines)
      for (const name of line.processNames) {
        if (!keyOf(name)) continue
        add(name).bindings.push(line)
      }
    const inner = all.get('内核中转')
    if (inner) {
      all.delete('内核中转')
      all.set('内核中转', inner)
    }
    return all
  }, [data.activeConnections, data.closedConnections, lines])
  const byLeaf = useMemo(
    () => indexLines(enabled && !demo ? lines : []),
    [enabled, demo, lines],
  )
  const bindingName = (line: FixedIpRouteProfile) =>
    line.name + (!enabled || !line.enabled ? '（已暂停）' : '')
  const term = query.trim().toLowerCase()
  const matchingLines = new Set(
    term
      ? lines.filter((line) =>
          [line.name, ...configuredPath(line).flat()].some((value) =>
            value.toLowerCase().includes(term),
          ),
        )
      : [],
  )
  const lineOf = (r: IConnectionsItem) => residentialLine(r, byLeaf)
  const exitLabel = (r: IConnectionsItem) => {
    const outbound = r.chains[0] || '未知出站'
    if (r.metadata.type === 'Inner') return '内部中转 · ' + outbound
    const line = lineOf(r)
    return line
      ? line.name + ' · ' + endpointAddress(line.residential)
      : outbound
  }
  const matches = (row: IConnectionsItem) => {
    const line = lineOf(row)
    return (
      [
        destination(row),
        row.metadata.destinationIP,
        row.metadata.remoteDestination,
        connectionPort(row.metadata),
        ...row.chains,
      ].some((v) => v?.toLowerCase().includes(term)) ||
      !!(line && matchingLines.has(line))
    )
  }
  const visible = Array.from(groups).filter(
    ([key, app]) =>
      !term ||
      key.includes(term) ||
      app.active.some(matches) ||
      app.closed.some(matches) ||
      app.bindings.some((line) => matchingLines.has(line)),
  )
  const [key, app] = visible.find(([id]) => id === selected) ?? visible[0] ?? []
  const filter = (records: IConnectionsItem[]) =>
    term && !key?.includes(term) ? records.filter(matches) : records
  const active = filter(app?.active ?? [])
  const recent = filter(app?.closed ?? [])
  const records = active.length ? active : recent
  const exits = new Map<string, { first: IConnectionsItem; count: number }>()
  if (!demo)
    for (const record of records) {
      const label = exitLabel(record)
      const entry = exits.get(label)
      if (entry) entry.count++
      else exits.set(label, { first: record, count: 1 })
    }
  const prioritize = (rows: IConnectionsItem[], limit: number) => {
    const ordered = [...rows].sort(
      (a, b) => Number(!!lineOf(b)) - Number(!!lineOf(a)),
    )
    const selectedIndex = ordered.findIndex((r) => r.id === connection)
    if (selectedIndex >= limit) ordered[limit - 1] = ordered[selectedIndex]
    return ordered.slice(0, limit)
  }
  const shownActive = prioritize(active, 80)
  const filtered = [...shownActive, ...prioritize(recent, 40)]
  const row = filtered.find((r) => r.id === connection) ?? filtered[0]
  const closed = !!row && app.closed.includes(row)
  const leaf = row?.chains[0]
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
        setConnection('')
      }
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
            placeholder="应用、网站、专线或 IP"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(undefined)
              setConnection('')
            }}
            slotProps={{
              htmlInput: { 'aria-label': '查找应用、网站、专线或 IP' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          <div className="dispatch-list">
            {visible.map(([id, item]) => {
              const rows = item.active.length ? item.active : item.closed
              const primary = rows.find(lineOf) ?? rows[0]
              const summary = primary
                ? exitLabel(primary)
                : item.bindings.map(bindingName).join('、')
              const extra =
                primary && rows.some((r) => exitLabel(r) !== summary)
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === key}
                  onClick={() => {
                    setSelected(id)
                    setConnection('')
                  }}
                >
                  <DispatchIcon name={item.name} />
                  <span>
                    <strong title={item.name}>
                      {item.name.replace(/\.exe$/i, '') || id || '未识别进程'}
                    </strong>
                    <small>
                      {demo && item.active[0]?.chains[0] ? (
                        item.active[0].chains[0]
                      ) : (
                        <>
                          {item.active.length
                            ? extra
                              ? '多出口 · '
                              : ''
                            : item.closed.length
                              ? '近期 · '
                              : '已绑定 · '}
                          {primary && lineOf(primary)
                            ? lineOf(primary)?.residential.server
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
                {term ? '没有匹配的进程或连接' : '暂无连接或应用绑定'}
              </small>
            )}
          </div>
        </aside>
        <div className="dispatch-inspector">
          {app ? (
            <>
              <div className="dispatch-row">
                <h2 title={app.name}>
                  {app.name.replace(/\.exe$/i, '') || key || '未识别进程'}
                </h2>
                {app.name && (
                  <select
                    aria-label={
                      demo ? '切换演示线路' : '选择专线并前往分流设置'
                    }
                    value={demo ? (assigned?.id ?? simulated?.id ?? '') : ''}
                    onChange={(e) => edit(e.target.value)}
                  >
                    <option value="" disabled>
                      {demo ? '切换演示线路' : '设置应用出口'}
                    </option>
                    {lines.map((line) => (
                      <option
                        key={line.id}
                        value={line.id}
                        disabled={!line.enabled}
                      >
                        {line.name}
                        {!demo && line.residential.server
                          ? ' · ' + endpointAddress(line.residential)
                          : ''}
                        {!line.enabled ? '（已暂停）' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {demo ? (
                <small>
                  {app.name || '未识别进程'} · {app.active.length} 条模拟连接
                </small>
              ) : app.name ? (
                <small>
                  {app.bindings.length
                    ? '绑定专线 · ' + app.bindings.map(bindingName).join('、')
                    : '尚未绑定进程'}
                  。选择出口后，请在分流页确认并保存。
                </small>
              ) : key === '内核中转' ? (
                <small>这里列出内核建立的中转连接，不归属于单个应用。</small>
              ) : (
                <small>内核未返回进程名，可通过连接详情设置域名规则。</small>
              )}
              {exits.size > 0 && (
                <div className="dispatch-exits" aria-label="按出口查看连接">
                  <small>
                    {active.length ? '活动出口' : '近期记录'} · {records.length}{' '}
                    条
                  </small>
                  {[...exits]
                    .sort(
                      (a, b) =>
                        Number(!!lineOf(b[1].first)) -
                        Number(!!lineOf(a[1].first)),
                    )
                    .map(([label, { first, count }]) => (
                      <button
                        type="button"
                        key={label}
                        aria-pressed={
                          row &&
                          (!closed || !active.length) &&
                          exitLabel(row) === label
                        }
                        onClick={() => setConnection(first.id)}
                      >
                        {label} <b>× {count}</b>
                      </button>
                    ))}
                </div>
              )}
              {row ? (
                <>
                  <label className="dispatch-target">
                    <small>访问目标</small>
                    <select
                      className="dispatch-destination"
                      aria-label="选择访问目标"
                      value={row.id}
                      onChange={(e) => setConnection(e.target.value)}
                    >
                      {filtered.map((r, i) => (
                        <option key={r.id} value={r.id}>
                          {[
                            i >= shownActive.length ? '已关闭' : '',
                            destination(r),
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
                  {filtered.length < active.length + recent.length && (
                    <small>
                      最多显示 80 条活动连接和 40 条近期记录，
                      {demo ? '可搜索其他记录。' : '可搜索或前往全部连接。'}
                    </small>
                  )}
                  <div className="dispatch-row">
                    <h3>{closed ? '已关闭连接的路径' : '当前连接路径'}</h3>
                    {demo ? (
                      simulated &&
                      !closed && (
                        <small>模拟入口延迟 · {simulated.entry.delay} ms</small>
                      )
                    ) : (
                      <Button
                        size="small"
                        onClick={() => detailsRef.current?.open(row, closed)}
                      >
                        连接详情
                      </Button>
                    )}
                  </div>
                  {!route?.matched && !route?.historical && (
                    <ol className="dispatch-path">
                      <li>
                        <span>
                          <LaptopRounded />
                        </span>
                        本机
                        <small>
                          {[
                            row.metadata.sourceIP,
                            simulated?.localPort
                              ? '端口 ' + simulated.localPort
                              : row.metadata.type,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </li>
                      {row.chains
                        .slice()
                        .reverse()
                        .map((hop, index) => {
                          const last = index === row.chains.length - 1
                          return (
                            <Fragment key={hop}>
                              {last && simulated?.vps.server && (
                                <li>
                                  <span>
                                    <DnsRounded />
                                  </span>
                                  跳板 VPS
                                  <small>{simulated.vps.server}</small>
                                </li>
                              )}
                              <li>
                                <span>
                                  {last ? (
                                    <OutlinedFlagRounded />
                                  ) : (
                                    <AltRouteRounded />
                                  )}
                                </span>
                                {hop.replace(
                                  /^AnchorIP_Auto_([A-Z]{2})$/,
                                  (_, code: string) =>
                                    regionLabel(code) + '自动优选',
                                )}
                                <small>
                                  {last ? (
                                    simulated ? (
                                      <>
                                        模拟出口 <b>{simulated.exitIp}</b>
                                      </>
                                    ) : row.metadata.type === 'Inner' ? (
                                      '中转节点'
                                    ) : (
                                      '出站'
                                    )
                                  ) : simulated ? (
                                    !closed && simulated.firstHopRegion ? (
                                      regionLabel(simulated.firstHopRegion) +
                                      '自动优选'
                                    ) : (
                                      '订阅节点'
                                    )
                                  ) : (
                                    '策略'
                                  )}
                                </small>
                              </li>
                            </Fragment>
                          )
                        })}
                    </ol>
                  )}
                  {!row.chains.length && <small>内核未提供出站路径</small>}
                  {route && (
                    <ConnectionRoute
                      route={route}
                      source={app.name || key || row.metadata.type}
                    />
                  )}
                  <small className="dispatch-match">
                    {row.rule
                      ? '命中规则 · ' +
                        row.rule +
                        (row.rulePayload ? ' (' + row.rulePayload + ')' : '')
                      : '内核未返回匹配规则'}
                  </small>
                </>
              ) : (
                <>
                  <p>
                    {term ? '没有匹配的连接。' : '该应用暂无连接。'}
                    下方仅显示绑定配置，联网后可查看实际路径。
                  </p>
                  {app.bindings.map((line) => (
                    <RouteTrack key={line.id} steps={configuredPath(line)} />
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
                  onClick={() => (term ? setQuery('') : edit())}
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
            <Button size="small" onClick={() => edit()}>
              应用与场景
            </Button>
            <Button
              size="small"
              onClick={() => void navigate?.('/connections')}
            >
              全部连接（{data.activeConnections.length}）
            </Button>
          </div>
          <ConnectionDetail ref={detailsRef} />
        </>
      )}
    </section>
  )
}
