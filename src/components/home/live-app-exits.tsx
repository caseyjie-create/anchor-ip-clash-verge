import {
  CheckCircleOutlineRounded,
  ChevronRightRounded,
  ErrorOutlineRounded,
  ExpandMoreRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import { Button } from '@mui/material'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'

import type { ExitTruthState } from '@/components/fixed-ip/exit-truth'
import { useBi } from '@/services/anchor-i18n'
import parseTraffic from '@/utils/parse-traffic'
import { processKey } from '@/utils/process-bindings'

import type { AppJumpTarget } from './cockpit'

import './live-app-exits.scss'

export interface LiveExitRow {
  rowKey: string
  state: ExitTruthState
  badgeLabel: string
  appName: string
  processName: string
  connectionId?: string
  lineId?: string
  lineName?: string
  expectedLineId?: string
  expectedLineName?: string
  isBackup?: boolean
  outside?: boolean
  scopeUnknown?: boolean
  previousEntry?: boolean
  oldRule?: boolean
  routeMatched?: boolean
  targetHost: string
  transitText: string
  vpsText: string
  gatewayText: string
  probeIpText: string
  probeMetaText: string
  detail: string
  bytes: number
}

type Filter = 'all' | 'current' | 'alerts' | 'attention'
type OpenApp = (target?: AppJumpTarget) => void

function routeStatus(row: LiveExitRow) {
  if (row.state === 'missed' || row.state === 'anomaly') return row.state
  if (row.state === 'waiting' || row.state === 'blocked') return row.state
  if (row.outside || row.state === 'outside') return 'outside'
  if (row.oldRule) return 'oldRule'
  if (row.previousEntry) return 'previous'
  if (row.scopeUnknown) return 'unknown'
  if (row.isBackup) return 'backup'
  if (!row.routeMatched) return 'unresolved'
  return row.state === 'verified' ? 'verified' : 'matched'
}

const toneFor = {
  missed: 'bad',
  anomaly: 'bad',
  oldRule: 'warn',
  previous: 'warn',
  unknown: 'neutral',
  unresolved: 'warn',
  backup: 'warn',
  blocked: 'neutral',
  waiting: 'neutral',
  outside: 'neutral',
  matched: 'neutral',
  verified: 'ok',
} as const

const priority = { bad: 0, warn: 1, ok: 2, neutral: 3 }

function groupApps(rows: LiveExitRow[], lineId: string) {
  const groups = new Map<string, LiveExitRow[]>()
  for (const row of rows) {
    const key = processKey(row.processName)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  const rank = (row: LiveExitRow) => {
    const status = routeStatus(row)
    return status === 'matched' ? priority.ok : priority[toneFor[status]]
  }
  return Array.from(groups, ([key, items]) => {
    items.sort((a, b) => rank(a) - rank(b))
    const counts = new Map<ReturnType<typeof routeStatus>, number>()
    const routes = new Set<string>()
    let current = false
    let attention = false
    for (const item of items) {
      const status = routeStatus(item)
      counts.set(status, (counts.get(status) ?? 0) + 1)
      routes.add(item.lineName || item.transitText)
      current ||= item.lineId === lineId || item.expectedLineId === lineId
      attention ||= toneFor[status] === 'warn' || status === 'unknown'
    }
    const alerts = rank(items[0]) === priority.bad
    return { key, items, counts, routes, current, attention, alerts }
  }).sort(
    (a, b) => rank(a.items[0]) - rank(b.items[0]) || a.key.localeCompare(b.key),
  )
}

export function LiveAppExits({
  rows,
  lineId,
  masked,
  fresh,
  openApp,
}: {
  rows: LiveExitRow[]
  lineId: string
  masked: boolean
  fresh: boolean
  openApp: OpenApp
}) {
  const bi = useBi()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<string>()
  const [showAll, setShowAll] = useState(false)
  const apps = useMemo(
    () => groupApps(fresh ? rows : [], lineId),
    [rows, lineId, fresh],
  )
  const filters = {
    all: bi('全部', 'All'),
    current: bi('本专线', 'This line'),
    alerts: bi('异常', 'Alerts'),
    attention: bi('需留意', 'Attention'),
  }
  const labels = {
    missed: bi('未走指定专线', 'Wrong route'),
    anomaly: bi('出口异常', 'Exit alert'),
    oldRule: bi('规则变更前的连接', 'Previous rules'),
    previous: bi('仍走旧入口', 'Previous transit'),
    unknown: bi('保护范围未知', 'Scope unknown'),
    unresolved: bi('路径未确认', 'Route unknown'),
    backup: bi('已用备用专线', 'On backup'),
    blocked: bi('已拦截', 'Blocked'),
    waiting: bi('等待连接', 'Waiting for traffic'),
    outside: bi('按规则分流', 'Regular routing'),
    matched: bi('已走指定专线', 'Routed as configured'),
    verified: bi('已核验', 'Verified'),
  }
  const filtered = filter === 'all' ? apps : apps.filter((app) => app[filter])
  const limit = Math.max(6, filtered.filter((app) => app.alerts).length)
  const visible = showAll ? filtered : filtered.slice(0, limit)
  const statusText = (row: LiveExitRow) =>
    row.state === 'missed' && row.expectedLineName
      ? bi(`未走${row.expectedLineName}`, `Missed ${row.expectedLineName}`)
      : labels[routeStatus(row)]
  return (
    <section
      className="v2-live-exit-panel app-exits"
      aria-label={bi('实时应用出口列表', 'Live app exits')}
    >
      <div className="v2-live-exit-header">
        <strong>{bi('实时应用出口', 'Live app exits')}</strong>
        <div className="app-exit-filters">
          {(Object.keys(filters) as Filter[]).map((key) => {
            const count =
              key === 'all'
                ? apps.length
                : apps.filter((app) => app[key]).length
            return (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                data-tone={count && key === 'alerts' ? 'bad' : undefined}
                onClick={() => {
                  setFilter(key)
                  setShowAll(false)
                  setExpanded(undefined)
                }}
              >
                {filters[key]} {fresh ? count : '—'}
              </button>
            )
          })}
        </div>
        <Button size="small" onClick={() => openApp()}>
          {bi('打开应用调度', 'Open app dispatch')}
        </Button>
      </div>
      {!visible.length && (
        <div className="app-exit-empty">
          {!fresh
            ? bi(
                '等待连接数据，暂时无法判断应用路径',
                'Waiting for live connections to check app routes',
              )
            : filter === 'all'
              ? bi(
                  '暂无活动连接，打开应用后可查看实际路径',
                  'Open an app to see its active routes',
                )
              : bi('当前筛选下没有应用', 'No apps match this filter')}
          {fresh &&
            (filter === 'all' ? (
              <Button
                size="small"
                onClick={() => void navigate('/fixed-ip?tab=apps')}
              >
                {bi('绑定应用', 'Bind apps')}
              </Button>
            ) : (
              <Button size="small" onClick={() => setFilter('all')}>
                {bi('查看全部', 'Show all')}
              </Button>
            ))}
        </div>
      )}
      <div className="v2-live-exit-list">
        {visible.map(({ key, items, counts, routes }) => {
          const first = items[0]
          const tone = toneFor[routeStatus(first)]
          const open = expanded === key
          const routeNames = Array.from(routes)
          return (
            <div key={key} className="app-exit-group">
              <button
                type="button"
                className="app-exit-summary"
                data-tone={tone}
                aria-expanded={open}
                onClick={() => setExpanded(open ? undefined : key)}
              >
                <span className="app-exit-name">
                  <strong>{first.appName}</strong>
                  {first.state !== 'waiting' && (
                    <small>
                      {bi(
                        `${items.length} 条连接`,
                        `${items.length} connection${items.length > 1 ? 's' : ''}`,
                      )}
                    </small>
                  )}
                </span>
                <span className="app-exit-route" title={routeNames.join(' / ')}>
                  <span>{routeNames.slice(0, 2).join(' / ')}</span>
                  {routes.size > 2 && <small>+{routes.size - 2}</small>}
                </span>
                <span className="app-exit-outcomes">
                  {Array.from(counts, ([status, n]) => (
                    <span
                      className="app-exit-status"
                      data-tone={toneFor[status]}
                      key={status}
                    >
                      {toneFor[status] === 'bad' && <ErrorOutlineRounded />}
                      {toneFor[status] === 'warn' && <WarningAmberRounded />}
                      {toneFor[status] === 'ok' && (
                        <CheckCircleOutlineRounded />
                      )}
                      {items.length === 1
                        ? statusText(first)
                        : bi(
                            `${n} 条${labels[status]}`,
                            `${n} ${labels[status].toLowerCase()}`,
                          )}
                    </span>
                  ))}
                </span>
                <ExpandMoreRounded className="app-exit-expand" />
              </button>
              {open && (
                <div className="app-exit-details">
                  {items.map((row) => (
                    <button
                      type="button"
                      className="app-exit-detail"
                      key={row.rowKey}
                      title={masked ? undefined : row.detail}
                      data-tone={toneFor[routeStatus(row)]}
                      onClick={() =>
                        openApp({
                          processName: row.processName,
                          connectionId: row.connectionId,
                          lineId: row.lineId,
                        })
                      }
                    >
                      <span>
                        <strong>{row.targetHost}</strong>
                        <small
                          className="app-exit-status"
                          data-tone={toneFor[routeStatus(row)]}
                        >
                          {row.state === 'anomaly'
                            ? row.badgeLabel
                            : statusText(row)}
                        </small>
                      </span>
                      <span>
                        {row.transitText}
                        {row.vpsText !== '—' && ` · ${row.vpsText}`}
                        <small>{row.gatewayText}</small>
                      </span>
                      <span>
                        {row.probeIpText}
                        <small>{row.probeMetaText}</small>
                      </span>
                      <small>
                        {row.connectionId && (
                          <span>{parseTraffic(row.bytes).join(' ')}</span>
                        )}
                        <span>{bi('查看详情', 'Details')}</span>
                      </small>
                      <ChevronRightRounded />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {filtered.length > limit && (
        <Button fullWidth size="small" onClick={() => setShowAll(!showAll)}>
          {showAll
            ? bi('收起列表', 'Show fewer')
            : bi(
                `展开全部 ${filtered.length} 个应用`,
                `Show all ${filtered.length} apps`,
              )}
        </Button>
      )}
    </section>
  )
}
