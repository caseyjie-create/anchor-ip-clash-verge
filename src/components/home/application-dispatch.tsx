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
import { useConnectionData } from '@/hooks/use-connection-data'
import { type FixedIpRouteProfile, getFixedIpConfig } from '@/services/cmds'
import {
  configuredLines,
  indexLines,
  routeForConnection,
} from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'
import { regionLabel } from '@/utils/proxy-region'

import type { RouteDemo } from './route-demo'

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
  bindings: string[]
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
    function add(name: string, inner = false) {
      const key = inner ? '内核中转' : keyOf(name)
      let app = all.get(key)
      if (!app) {
        app = { name: basename(name), active: [], closed: [], bindings: [] }
        all.set(key, app)
      }
      return app
    }
    const forRow = (row: IConnectionsItem) =>
      row.metadata.type === 'Inner'
        ? add('', true)
        : add(row.metadata.process || row.metadata.processPath || '')
    for (const row of data.activeConnections) forRow(row).active.push(row)
    for (const row of data.closedConnections.slice().reverse())
      forRow(row).closed.push(row)
    for (const line of lines)
      for (const name of line.processNames) {
        if (!keyOf(name)) continue
        const paused = !enabled || !line.enabled
        add(name).bindings.push(line.name + (paused ? '（已暂停）' : ''))
      }
    const inner = all.get('内核中转')
    if (inner) {
      all.delete('内核中转')
      all.set('内核中转', inner)
    }
    return all
  }, [data.activeConnections, data.closedConnections, lines, enabled])
  const term = query.trim().toLowerCase()
  const matches = (row: IConnectionsItem) =>
    [
      destination(row),
      row.metadata.destinationIP,
      row.metadata.remoteDestination,
    ].some((v) => v?.toLowerCase().includes(term))
  const visible = Array.from(groups).filter(
    ([key, app]) =>
      !term ||
      key.includes(term) ||
      app.active.some(matches) ||
      app.closed.some(matches),
  )
  const [key, app] = visible.find(([id]) => id === selected) ?? visible[0] ?? []
  const filter = (records: IConnectionsItem[]) =>
    term && !key?.includes(term) ? records.filter(matches) : records
  const active = filter(app?.active ?? [])
  const recent = filter(app?.closed ?? [])
  const shownActive = active.slice(0, 80)
  const filtered = [...shownActive, ...recent.slice(0, 40)]
  const row = filtered.find((r) => r.id === connection) ?? filtered[0]
  const closed = !!row && app.closed.includes(row)
  const leaf = row?.chains[0]
  const simulated = demo?.lines.find((line) => line.name === leaf)
  const assigned = demo?.lines.find((line) =>
    line.processNames.some((name) => keyOf(name) === key),
  )
  const byLeaf = useMemo(
    () => indexLines(enabled && !demo ? lines : []),
    [enabled, demo, lines],
  )
  const route =
    !demo && row ? routeForConnection(row, byLeaf, closed) : undefined
  const exitLabel = (r: IConnectionsItem, historical: boolean) => {
    const outbound = r.chains[0] || '未知出站'
    if (r.metadata.type === 'Inner') return '内部中转 · ' + outbound
    const line = !historical && byLeaf.get(outbound)
    return line ? line.name + ' · 住宅代理' : outbound
  }
  const hits =
    !demo && app ? app.active.filter((r) => byLeaf.has(r.chains[0])).length : 0
  const multipleExits =
    !demo && app && new Set(app.active.map((r) => r.chains[0])).size > 1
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
            placeholder="进程、域名或 IP"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(undefined)
              setConnection('')
            }}
            slotProps={{
              htmlInput: { 'aria-label': '查找进程、网站或目标 IP' },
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
            {visible.map(([id, item]) => (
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
                          ? `${item.active.length} 条活动连接`
                          : item.closed.length
                            ? '近期连接'
                            : '已配置'}
                        {item.bindings.length
                          ? ' · ' + item.bindings.join('、')
                          : ''}
                      </>
                    )}
                  </small>
                </span>
              </button>
            ))}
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
                    ? '绑定专线 · ' + app.bindings.join('、')
                    : '尚未绑定进程'}
                  。选择出口后，请在分流页确认并保存。
                </small>
              ) : key === '内核中转' ? (
                <small>这里列出内核建立的中转连接，不归属于单个应用。</small>
              ) : (
                <small>内核未返回进程名，可通过连接详情设置域名规则。</small>
              )}
              {app.name && multipleExits && (
                <small>
                  {hits
                    ? `${app.active.length} 条活动连接中，${hits} 条命中住宅代理。`
                    : '该应用同时使用多个出口。'}
                  下方显示所选目标的路径。
                </small>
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
                            demo ? '' : exitLabel(r, i >= shownActive.length),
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
                  {!route?.matched && (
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
                    <ConnectionRoute route={route} source={row.metadata.type} />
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
                <p>该应用暂无连接。联网后可查看实际命中的规则与出口。</p>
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
