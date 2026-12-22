import {
  AddRounded,
  AltRouteRounded,
  AutoFixHighRounded,
  CheckCircleOutlineRounded,
  ChevronRightRounded,
  CloseRounded,
  DevicesRounded,
  ExpandMoreRounded,
  FileDownloadOutlined,
  HubOutlined,
  ImportExportRounded,
  LanOutlined,
  LanguageRounded,
  LinkRounded,
  LockOutlined,
  OpenInNewRounded,
  PlaylistAddRounded,
  ShieldOutlined,
  TerminalRounded,
  VerifiedUserRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR, { useSWRConfig } from 'swr'

import { ChainDiagnosticPanel } from '@/components/fixed-ip/chain-diagnostic-panel'
import { CliGuardModal } from '@/components/fixed-ip/cli-guard-modal'
import { hasIpQualityRisk } from '@/components/fixed-ip/diagnostic-report'
import {
  evaluateLineStability,
  recordExitIpObservation,
  useExitDriftSummary,
} from '@/components/fixed-ip/exit-drift-history'
import { ExitFamilyCheck } from '@/components/fixed-ip/exit-family-check'
import {
  buildBrowserCheckUrl,
  canAutoResumeLock,
  evaluateExitLock,
  lockModeShortLabel,
  regionDisplayName,
} from '@/components/fixed-ip/exit-lock'
import { ReferenceControl } from '@/components/fixed-ip/exit-reference'
import { ExitSwapResumeDialog } from '@/components/fixed-ip/exit-swap-resume-dialog'
import {
  evaluateConnectionExitTruth,
  evaluateLineProbeReading,
  formatProbeClock,
  maskIpsInText,
  probeFreshnessLabel,
  resolveLinePinnedIp,
  type ExitTruthContext,
  type ExitTruthState,
} from '@/components/fixed-ip/exit-truth'
import { protectionLabel } from '@/components/fixed-ip/line-evidence'
import { recordLineHealthSample } from '@/components/fixed-ip/line-health-history'
import {
  autoEntry,
  entryDialerTarget,
  entryMatchesTarget,
  memberName,
  nextProbeId,
  reportExitLatencyMs,
  sampleEntry,
  useBlockedLines,
  useExitRoutes,
  useLineVerdict,
  useSampleExpired,
  useLinePath,
} from '@/components/fixed-ip/line-status'
import { LineVerdict } from '@/components/fixed-ip/line-verdict'
import {
  ExitLabel,
  LivePath,
  VerifyExits,
} from '@/components/fixed-ip/live-exit'
import { MonitorToggle } from '@/components/fixed-ip/local-ports'
import { MultiDeviceExportModal } from '@/components/fixed-ip/multi-device-export-modal'
import { ProtectionCheck } from '@/components/fixed-ip/protection-check'
import {
  applicationBusiness,
  businessLabel,
  businessMatcher,
  protectedApps,
  websiteCount,
} from '@/components/fixed-ip/protection-scope'
import { protectionStatus } from '@/components/fixed-ip/protection-status'
import {
  invalidateCachedPurity,
  isPuritySnapshotValidForLine,
  lineEndpointFingerprint,
  PURITY_BASELINE_MAX_AGE_MS,
  saveCachedPurity,
  useAllCachedPurities,
  useCachedPurity,
} from '@/components/fixed-ip/purity-cache'
import {
  evaluateResourceAssets,
  useResourceAssets,
} from '@/components/fixed-ip/resource-assets'
import { useExitReference } from '@/components/fixed-ip/use-exit-reference'
import {
  reportLockEnforcementFailure,
  updateFixedIpLockPause,
  useFixedIpLockPauses,
  useLockEnforcementFailures,
} from '@/components/fixed-ip/use-lock-pauses'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import {
  useConnectionData,
  useConnectionFeedFresh,
} from '@/hooks/use-connection-data'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData, useRulesData } from '@/providers/app-data-context'
import { bi, useBi } from '@/services/anchor-i18n'
import {
  diagnoseFixedIpChain,
  fixFixedIpLeakSettings,
  getFixedIpConfig,
  getFixedIpDiagnostics,
  getFixedIpPresetCatalog,
  patchClashMode,
  type FixedIpChainReport,
  type FixedIpConfig,
  type PresetCatalogResponse,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import { setCacheData } from '@/services/query-client'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  configuredLines,
  connectionOutbound,
  connectionPort,
  endpointAddress,
  indexLines,
  isExitCheck,
  isLineConfigured,
  residentialLine,
  recordedEntry,
} from '@/utils/connection-route'
import { openExternalUrl } from '@/utils/open-external-url'
import parseTraffic from '@/utils/parse-traffic'
import { processKey } from '@/utils/process-bindings'
import {
  classifyConnectionChains,
  isAuthorizedBackup,
} from '@/utils/traffic-classifier'
import { version as appVersion } from '@root/package.json'

import { DispatchIcon } from './application-dispatch'
import { LinePower } from './fixed-ip-status-card'
import { GlobalRouteMap, type MapArcItem } from './global-route-map'
import type { RouteDemo } from './route-demo'
import {
  inferPlace,
  readSavedRoutePlaces,
  routePlaces,
  type Place,
} from './route-geo'
import { RouteLocationEditor } from './route-locations'
import { RouteMap } from './route-map'
import { RouteTrack } from './route-track'
import { useProcessBinding } from './use-process-binding'
import { useRoutePrivacy } from './use-route-privacy'

type Line = FixedIpConfig['extraProfiles'][number]
export type AppJumpTarget =
  | string
  | { processName?: string; connectionId?: string; lineId?: string }

const COCKPIT_VIEW_KEY = 'anchor_ip_cockpit_view_v1'
type CockpitViewMode = 'overview' | 'monitor'

const readCockpitViewMode = (): CockpitViewMode => {
  try {
    return localStorage.getItem(COCKPIT_VIEW_KEY) === 'monitor'
      ? 'monitor'
      : 'overview'
  } catch {
    return 'overview'
  }
}

const EXIT_TRUTH_SORT_RANK: Record<ExitTruthState, number> = {
  missed: 0,
  anomaly: 1,
  blocked: 2,
  unconfirmed: 3,
  unverified: 4,
  waiting: 5,
  verified: 6,
  outside: 7,
}

const EXIT_BADGE_CLASS: Record<ExitTruthState, string> = {
  missed: 'v2-badge v2-badge-rose',
  anomaly: 'v2-badge v2-badge-rose',
  blocked: 'v2-badge v2-badge-rose',
  unconfirmed: 'v2-badge v2-badge-orange',
  unverified: 'v2-badge v2-badge-amber',
  waiting: 'v2-badge v2-badge-cobalt',
  verified: 'v2-badge v2-badge-emerald',
  outside: 'v2-badge v2-badge-cobalt',
}

interface LiveExitRow {
  rowKey: string
  state: ExitTruthState
  tone: 'bad' | 'warn' | 'ok' | 'neutral'
  badgeLabel: string
  appName: string
  processName: string
  connectionId?: string
  lineId?: string
  targetHost: string
  transitText: string
  vpsText: string
  gatewayText: string
  probeIpText: string
  probeMetaText: string
  detail: string
  bytes: number
}
export function RouteTabs({
  lines,
  selected,
  select,
}: {
  lines: Line[]
  selected?: string
  select: (id: string) => void
}) {
  const { masked } = useRoutePrivacy()
  const biLocal = useBi()
  return (
    <nav className="flight-lanes" aria-label={biLocal('查看不同出口', 'Switch fixed IP lines')}>
      {lines.map((l) => (
        <button
          type="button"
          aria-pressed={selected === l.id}
          key={l.id}
          onClick={() => select(l.id)}
          title={
            l.name +
            (l.localPort && !masked
              ? biLocal(` · 端口 ${l.localPort}`, ` · Port ${l.localPort}`)
              : '')
          }
        >
          <span>{l.name.replace(/住宅专线$/, '') || l.name}</span>
          <small>
            {!l.enabled
              ? biLocal('暂停', 'Paused')
              : masked && l.localPort
                ? biLocal('端口', 'Port')
                : l.localPort || biLocal('规则', 'Rule')}
          </small>
        </button>
      ))}
    </nav>
  )
}

function ProcessList({
  lines,
  open,
  selected,
}: {
  lines: Line[]
  open: (process?: string) => void
  selected?: Line
}) {
  const {
    response: { data },
  } = useConnectionData({ enabled: true })
  const { masked } = useRoutePrivacy()
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const { data: catalog } = useSWR<PresetCatalogResponse>(
    ['getFixedIpPresetCatalog'],
    null,
  )
  const fresh = useConnectionFeedFresh()
  const { blockedLines, requestBinding, dialog } = useProcessBinding(
    lines,
    masked,
  )
  const indexed = useMemo(() => indexLines(lines), [lines])
  const matcher = useMemo(
    () =>
      config?.enabled
        ? businessMatcher(indexed, catalog, config.excludedDomains ?? [])
        : undefined,
    [config?.enabled, config?.excludedDomains, indexed, catalog],
  )
  return (
    <>
      <ProcessRows
        bindTo={
          selected?.enabled &&
          !blockedLines.has(selected.id) &&
          [...indexed.values()].some((l) => l.id === selected.id)
            ? selected
            : undefined
        }
        onBind={requestBinding}
        blockedLines={blockedLines}
        lines={lines}
        open={open}
        connections={fresh ? data.activeConnections : []}
        match={matcher}
      />
      {dialog}
    </>
  )
}

export function ProcessRows({
  lines,
  blockedLines,
  open,
  connections,
  demo,
  bindTo,
  onBind,
  match,
}: {
  match?: ReturnType<typeof businessMatcher>
  lines: Line[]
  open: (process?: string) => void
  blockedLines?: Set<string>
  connections: readonly IConnectionsItem[]
  demo?: RouteDemo
  bindTo?: Line
  onBind?: (name: string, line: Line) => void
}) {
  const navigate = useNavigate()
  const biLocal = useBi()
  const { masked } = useRoutePrivacy()
  const byLeaf = indexLines(lines)
  const [expanded, setExpanded] = useState(false)
  const targets = new Map<string, Line | undefined>()
  type Path = {
    leaf: string
    recorded?: string
    line?: Line
    path: string
    count: number
  }
  const byApp = new Map<
    string,
    {
      name: string
      rows: IConnectionsItem[]
      routes: Map<string, Path>
      paths: Set<string>
      fixed: Set<Line>
      bytes: number
      count: number
      hits: number
      viaBackup: number
      canBind: boolean
    }
  >()
  const bindings = new Map<string, Line>()
  for (const l of lines)
    if (l.enabled)
      for (const process of l.processNames) bindings.set(processKey(process), l)
  for (const conn of connections) {
    if (conn.metadata.type === 'Inner' || isExitCheck(conn.metadata)) continue
    const port = connectionPort(conn.metadata)
    const name = (
      conn.metadata.process ||
      conn.metadata.processPath ||
      (port ? '独立端口 ' + port : '')
    )
      .split(/[\\/]/)
      .pop()
    if (!name) continue
    const key = processKey(name)
    const group = byApp.get(key) ?? {
      name,
      rows: [] as IConnectionsItem[],
      routes: new Map<string, Path>(),
      paths: new Set<string>(),
      fixed: new Set<Line>(),
      bytes: 0,
      count: 0,
      hits: 0,
      viaBackup: 0,
      canBind: false,
    }
    if (!port) group.canBind = true
    const bound = bindings.get(key)
    if (bound && !port && isAuthorizedBackup(conn.chains, bound, byLeaf))
      group.viaBackup++
    const path = classifyConnectionChains(conn.chains)
    const line = residentialLine(conn, byLeaf)
    const leaf = connectionOutbound(conn.chains) ?? ''
    const pathLabel =
      path.lane === 'reject'
        ? biLocal('已拦截', 'Blocked')
        : leaf === 'DIRECT'
          ? biLocal('本地直连', 'Direct')
          : conn.chains.slice().reverse().join(' → ') ||
            biLocal('内核未提供路径', 'No core path')
    group.rows.push(conn)
    const recorded = line ? recordedEntry(conn.chains) : undefined
    const routeKey = JSON.stringify([leaf, line ? recorded : pathLabel])
    const prev = group.routes.get(routeKey)
    if (prev) prev.count++
    else
      group.routes.set(routeKey, {
        leaf,
        recorded,
        line,
        path: pathLabel,
        count: 1,
      })
    if (leaf && path.lane !== 'reject') targets.set(leaf, line)
    group.count++
    if (line) {
      group.fixed.add(line)
      group.hits++
    } else
      group.paths.add(
        demo
          ? conn.chains[0]
          : !conn.chains.length
            ? biLocal('未知路径', 'Unknown path')
            : path.lane === 'direct'
              ? biLocal('本地直连', 'Direct')
              : path.lane === 'reject'
                ? biLocal('已拦截', 'Blocked')
                : leaf,
      )
    group.bytes += conn.upload + conn.download
    byApp.set(key, group)
  }
  const active = [...byApp.values()].sort(
    (a, b) =>
      Number(!!b.fixed.size) - Number(!!a.fixed.size) || b.bytes - a.bytes,
  )
  const list = active.map(
    ({
      name,
      paths,
      routes,
      bytes,
      fixed,
      count,
      hits,
      viaBackup,
      rows,
      canBind,
    }) => {
      const binding = bindings.get(processKey(name))
      const blockedLabel = biLocal('已拦截', 'Blocked')
      const unknownLabel = biLocal('未知路径', 'Unknown path')
      const mixed =
        fixed.size +
          [...paths].filter((p) => p !== blockedLabel && p !== unknownLabel).length >
        1
      const backup =
        binding?.backupProfileId &&
        viaBackup === count &&
        [...fixed].find((l) => l.id === binding.backupProfileId)
      const business = match && applicationBusiness(rows, match)
      const summary = biLocal(`${hits}/${count} 命中专线`, `${hits}/${count} matched`)
      const stateText = demo
        ? ''
        : business &&
            (business.total ||
              business.unknown ||
              (business.outside && (binding || hits)))
          ? businessLabel(business)
          : backup && !mixed
            ? biLocal(`备用专线 · ${backup.name}`, `Backup · ${backup.name}`)
            : binding && !fixed.has(binding) && !mixed
              ? biLocal('绑定未命中', 'Binding missed')
              : mixed
                ? biLocal(`混合出口 · ${summary}`, `Mixed exits · ${summary}`)
                : hits && hits < count
                  ? biLocal(`部分未命中 · ${summary}`, `Partial miss · ${summary}`)
                  : binding
                    ? biLocal('整应用绑定', 'Whole-app bound')
                    : hits
                      ? biLocal(`规则命中 · ${hits}/${count}`, `Rule match · ${hits}/${count}`)
                      : ''
      const isWarning = Boolean(
        !demo &&
          (business
            ? business.misses ||
              business.backup ||
              business.blocked ||
              business.unknown ||
              business.previous
            : mixed ||
              backup ||
              (binding && !fixed.has(binding)) ||
              (hits && hits < count)),
      )
      return {
        state: stateText,
        isWarning,
        routes,
        name,
        path: [...[...fixed].map((line) => line.name), ...paths].join(
          biLocal('、', ', '),
        ),
        usage: parseTraffic(bytes).join(' '),
        idle: false,
        quick:
          canBind &&
          !binding &&
          !!bindTo &&
          !!onBind &&
          (mixed || fixed.has(bindTo)),
      }
    },
  )
  for (const line of lines) {
    for (const name of line.processNames) {
      const appName = name.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()
      if (!appName || byApp.has(processKey(appName))) continue
      const isBlockedLine = Boolean(blockedLines?.has(line.id))
      list.push({
        name: appName,
        state: isBlockedLine
          ? `${line.name} · ${biLocal('中转已阻断', 'Transit blocked')}`
          : '',
        isWarning: isBlockedLine,
        path: line.name,
        usage: line.enabled ? biLocal('已绑定', 'Bound') : biLocal('已暂停', 'Paused'),
        routes: new Map<string, Path>(),
        idle: true,
        quick: false,
      })
    }
  }
  return (
    <div className="flight-section">
      <div className="flight-title">
        <h3>{biLocal('应用分流', 'App Routing')}</h3>
        {!demo && <VerifyExits targets={targets} />}
        {demo ? (
          <span className="demo-count">
            {biLocal(
              `${connections.length} 条模拟连接`,
              `${connections.length} simulated connection(s)`,
            )}
          </span>
        ) : (
          <Button
            size="small"
            onClick={() => void navigate('/fixed-ip?tab=rules')}
          >
            {biLocal('规则库', 'Rule Catalog')}
          </Button>
        )}
        <Button size="small" onClick={() => open()}>
          {biLocal('应用调度', 'App Dispatch')}
        </Button>
      </div>
      {!demo && active.length > 0 && (
        <small className="flight-legend">
          {biLocal(
            '业务连接按网站、应用和端口规则统计。IP 为当前线路单独实测，点击应用查看连接记录。',
            'Protected traffic reflects website, app, and port rules. Exit IP is probed per line; click an app to inspect sockets.',
          )}
        </small>
      )}
      {list
        .slice(0, expanded ? list.length : 4)
        .map(({ name, path, usage, routes, idle, state, isWarning, quick }) => (
          <div className="flight-app-row" key={name}>
            <button
              type="button"
              className={demo ? 'flight-app with-exit' : 'flight-app live-app'}
              onClick={() => open(name)}
            >
              <DispatchIcon name={name} />
              <b title={masked ? undefined : name}>
                {/^独立端口 \d+$/.test(name)
                  ? masked
                    ? biLocal('独立端口', 'Dedicated Port')
                    : biLocal(name, name.replace(/^独立端口 /, 'Dedicated Port '))
                  : name.replace(/\.exe$/i, '') || name}
              </b>
              {demo ? (
                <>
                  <span title={path}>{path}</span>
                  <span className="flight-address">
                    {demo.lines.find((l) => l.name === path)?.exitIp}
                  </span>
                </>
              ) : (
                <span className={isWarning ? 'flight-warning' : 'flight-hit'}>
                  {state ||
                    (idle
                      ? `${path} · ${biLocal('等待连接', 'Waiting for traffic')}`
                      : biLocal('按规则分流', 'Rule-routed'))}
                </span>
              )}
              <small>{usage}</small>
              <ChevronRightRounded />
              {!demo && !idle && (
                <span className="app-routes">
                  {[...routes]
                    .sort((a, b) => Number(!!b[1].line) - Number(!!a[1].line))
                    .map(([routeKey, route]) => (
                      <span key={routeKey} className="app-path">
                        <span className="app-hops">
                          <em>{biLocal(`${route.count} 条`, `${route.count}`)}</em>
                          {route.line ? (
                            <>
                              <b>{route.line.name}</b> ·{' '}
                              <LivePath
                                line={route.line}
                                recorded={route.recorded}
                              />
                            </>
                          ) : masked &&
                            ![
                              biLocal('本地直连', 'Direct'),
                              biLocal('已拦截', 'Blocked'),
                              biLocal('内核未提供路径', 'No core path'),
                            ].includes(route.path) ? (
                            biLocal('普通代理', 'General proxy')
                          ) : (
                            route.path
                          )}
                        </span>
                        <ExitLabel
                          line={route.line}
                          outbound={route.leaf}
                          recorded={route.recorded}
                        />
                      </span>
                    ))}
                </span>
              )}
            </button>
            {quick && bindTo && onBind && (
              <Button
                className="bind-quick"
                size="small"
                onClick={() => onBind(name, bindTo)}
                title={biLocal(
                  `确认后将 ${name} 的新连接绑定到${bindTo.name}`,
                  `Bind new connections from ${name} to ${bindTo.name}`,
                )}
              >
                {biLocal(`整个应用使用${bindTo.name}`, `Bind app to ${bindTo.name}`)}
              </Button>
            )}
          </div>
        ))}
      {list.length > 4 && (
        <Button size="small" onClick={() => setExpanded(!expanded)}>
          {expanded
            ? biLocal('收起应用', 'Show Less')
            : biLocal(`展开全部 ${list.length} 个应用`, `Show All ${list.length} Apps`)}
        </Button>
      )}
      {!list.length && (
        <button
          className="flight-step"
          onClick={() => void navigate('/fixed-ip?tab=apps')}
        >
          <span>
            <HubOutlined />
          </span>
          <div>
            <b>{biLocal('为应用指定出口', 'Assign Fixed IP to Apps')}</b>
            <small>
              {biLocal(
                '选择进程并绑定专线。应用联网后可在这里查看路径。',
                'Select a process and bind a fixed line. Live paths appear here once active.',
              )}
            </small>
          </div>
          <ChevronRightRounded />
        </button>
      )}
    </div>
  )
}

const getDemoCorridors = () =>
  [
    {
      id: 'demo-us',
      label: bi('美区 Claude · 免VPS两跳', 'US Claude · No-VPS 2-Hop'),
      from: '香港',
      fromLabel: bi('香港', 'Hong Kong'),
      to: '洛杉矶',
      toLabel: bi('洛杉矶', 'Los Angeles'),
      port: 18101,
      desc: bi(
        '本机 → 香港节点 → 美国静态住宅 IP，专供 ChatGPT / Claude / Cursor',
        'Local → Hong Kong transit → US static residential IP for ChatGPT / Claude / Cursor',
      ),
    },
    {
      id: 'demo-uk',
      label: bi('英区 TikTok · :18102', 'UK TikTok · :18102'),
      from: '东京',
      fromLabel: bi('东京', 'Tokyo'),
      to: '伦敦',
      toLabel: bi('伦敦', 'London'),
      port: 18102,
      desc: bi(
        '独立端口映射给 AdsPower / 比特浏览器，多账号绝对隔离防关联',
        'Dedicated local port for AdsPower / BitBrowser multi-account isolation',
      ),
    },
    {
      id: 'demo-de',
      label: bi('德区 Stripe · :18105', 'DE Stripe · :18105'),
      from: '新加坡',
      fromLabel: bi('新加坡', 'Singapore'),
      to: '法兰克福',
      toLabel: bi('法兰克福', 'Frankfurt'),
      port: 18105,
      desc: bi(
        '搭配风控关联域名与 QUIC 阻断，稳定守护跨境收款与独立站后台',
        'Paired with risk-control domain rules and QUIC blocking for billing dashboards',
      ),
    },
  ] as const

function PurityScoreRing({
  score,
  letter,
}: {
  score?: number
  letter?: string
}) {
  const biLocal = useBi()
  const hasScore = typeof score === 'number' && !!letter
  const pct = hasScore ? Math.max(0, Math.min(100, score)) : 0
  const radius = 23
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - pct / 100)
  const color = !hasScore
    ? '#94a3b8'
    : letter === 'A+' || letter === 'A'
      ? '#10b981'
      : letter === 'B'
        ? '#0284c7'
        : letter === 'C'
          ? '#d97706'
          : '#ef4444'
  return (
    <Box
      sx={{
        position: 'relative',
        width: 58,
        height: 58,
        flexShrink: 0,
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <svg width="58" height="58" viewBox="0 0 58 58">
        <circle
          cx="29"
          cy="29"
          r={radius}
          fill="none"
          stroke="var(--divider-color)"
          strokeWidth="4.5"
        />
        {hasScore && (
          <circle
            cx="29"
            cy="29"
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 29 29)"
          />
        )}
      </svg>
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Typography
          sx={{
            fontSize: hasScore ? 16 : 13,
            fontWeight: 800,
            lineHeight: 1,
            color: hasScore ? color : 'text.secondary',
          }}
        >
          {hasScore ? letter : biLocal('待测', 'N/A')}
        </Typography>
        {hasScore && (
          <Typography
            sx={{
              fontSize: 10,
              fontWeight: 700,
              color: 'text.secondary',
              mt: 0.2,
            }}
          >
            {biLocal(`${score}分`, `${score}pt`)}
          </Typography>
        )}
      </Box>
    </Box>
  )
}

function FirstRun() {
  const navigate = useNavigate()
  const biLocal = useBi()
  const { proxyView } = useProxiesData()
  const hasEntries = Object.values(proxyView?.records ?? {}).some(
    (item) =>
      item.type !== 'Direct' &&
      item.type !== 'Reject' &&
      item.type !== 'RejectDrop' &&
      item.type !== 'Compatible' &&
      item.type !== 'Pass' &&
      item.type !== 'Selector' &&
      item.type !== 'URLTest' &&
      item.type !== 'Fallback' &&
      item.type !== 'LoadBalance',
  )
  const demoCorridors = getDemoCorridors()
  const [activeId, setActiveId] = useState<string>(demoCorridors[0].id)
  const active =
    demoCorridors.find((item) => item.id === activeId) ?? demoCorridors[0]
  const mapRoutes: MapArcItem[] = demoCorridors.map((item) => ({
    id: item.id,
    label: item.label,
    from: inferPlace(item.from),
    to: inferPlace(item.to),
    port: item.port,
    status: item.id === active.id ? 'ok' : 'idle',
    selected: item.id === active.id,
  }))
  const steps = [
    {
      icon: <ImportExportRounded />,
      title: biLocal('从加密备份恢复', 'Restore from Encrypted Backup'),
      text: biLocal(
        '恢复以前保存的专线、端口池与分流设置',
        'Restore previously saved lines, port pool, and routing rules',
      ),
      href: '/fixed-ip?restore=1',
    },
    {
      icon: <FileDownloadOutlined />,
      title: biLocal(
        '从原版 Clash Verge 导入订阅',
        'Import Subscriptions from Clash Verge',
      ),
      text: biLocal(
        '只读迁移本机订阅，完全保留原版文件',
        'Read-only import that leaves your original Clash Verge files intact',
      ),
      href: '/profile?import=verge',
    },
    {
      icon: <LinkRounded />,
      title: biLocal('直接粘贴订阅链接', 'Paste Subscription URL'),
      text: biLocal(
        '导入机场订阅或添加本地 YAML 配置',
        'Import a proxy subscription or add a local YAML profile',
      ),
      href: '/profile?import=url',
    },
    {
      icon: <LanguageRounded />,
      title: biLocal('查看精选服务商推荐', 'Browse Recommended Providers'),
      text: biLocal(
        '稳定、高性价比、国内支付友好的住宅 IP 与 VPS',
        'Curated static residential IP and VPS providers',
      ),
      href: '/resources',
    },
  ]
  return (
    <>
      <section
        className="v2-hero-radar"
        aria-label={biLocal('全球固定 IP 航线预览', 'Global Fixed IP Route Preview')}
      >
        <div className="v2-map-stage">
          <div className="v2-map-overlay-top">
            {demoCorridors.map((item) => (
              <button
                key={item.id}
                type="button"
                className="v2-map-pill"
                aria-pressed={item.id === active.id}
                onClick={() => setActiveId(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <GlobalRouteMap routes={mapRoutes} onSelect={setActiveId} />
          <div className="v2-map-footer-bar">
            <span>
              {biLocal(
                `航线示例：${active.fromLabel}中转 → ${active.toLabel}住宅出口 · ${active.desc}`,
                `Example route: ${active.fromLabel} transit → ${active.toLabel} residential exit · ${active.desc}`,
              )}
            </span>
            <Button size="small" onClick={() => void navigate('/?demo=1')}>
              {biLocal('进入多 IP 完整演示 ›', 'Open Interactive Demo ›')}
            </Button>
          </div>
        </div>
        <div className="v2-telemetry-card">
          <Stack spacing={1}>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
              <Chip size="small" color="primary" label={`AnchorIP V${appVersion}`} />
              <Chip
                size="small"
                color="success"
                variant="outlined"
                label={biLocal('免 VPS · 精确锁定', 'No-VPS · Exact Lock')}
              />
            </Stack>
            <Typography variant="h6" sx={{ fontWeight: 750, lineHeight: 1.3 }}>
              {biLocal(
                '开启你的第一条纯净固定住宅 IP 专线',
                'Set Up Your First Clean Fixed Residential IP Line',
              )}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>
              {biLocal(
                '无需购买跳板 VPS，直接用现有机场订阅连接静态住宅代理；内置精确 IP 锁定暂停、五项纯净度体检、规则模拟、7×24 可用率监控、Claude Code 防封套件与多端口指纹浏览器矩阵。',
                'Connect your existing subscription directly to a static residential proxy without a jump VPS. Includes exact IP lock pausing, 5-point IP purity checks, route simulation, 24/7 availability tracking, Claude Code guard, and multi-port browser pool.',
              )}
            </Typography>
          </Stack>
          <Stack spacing={1}>
            <Button
              variant="contained"
              fullWidth
              onClick={() =>
                void navigate(
                  `/fixed-ip?mode=novps&step=${hasEntries ? 'residential' : 'airport'}`,
                )
              }
            >
              {biLocal('免 VPS 极简两跳 · 立即配置', 'No-VPS 2-Hop · Configure Now')}
            </Button>
            <Button
              variant="outlined"
              fullWidth
              startIcon={<PlaylistAddRounded fontSize="small" />}
              onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
            >
              {biLocal('批量粘贴住宅 IP 建端口池', 'Batch Import Residential IPs')}
            </Button>
          </Stack>
        </div>
      </section>

      <div className="v2-first-run-grid">
        <button
          type="button"
          className="v2-start-card recommended"
          onClick={() =>
            void navigate(
              `/fixed-ip?mode=novps&step=${hasEntries ? 'residential' : 'airport'}`,
            )
          }
        >
          <Chip
            size="small"
            color="primary"
            label={biLocal('小白推荐 · 无需另购 VPS', 'Recommended · No VPS Needed')}
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>{biLocal('免 VPS 极简两跳专线', 'No-VPS 2-Hop Fixed Line')}</b>
          <small>
            {biLocal(
              '订阅节点直连自备账密静态住宅 IP，无需另购跳板 VPS，自动配置 AI / 社媒分流与 QUIC 阻断。',
              'Relay your subscription node directly to a credential-based residential proxy with automatic AI/social rules and QUIC blocking.',
            )}
          </small>
        </button>
        <button
          type="button"
          className="v2-start-card"
          onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
        >
          <Chip
            size="small"
            color="success"
            variant="outlined"
            label={biLocal('跨境 / 矩阵玩家', 'Multi-Account / Matrix')}
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>{biLocal('批量住宅 IP → 连续独立端口', 'Batch Residential IPs → Dedicated Ports')}</b>
          <small>
            {biLocal(
              '一次粘贴多条住宅 IP，自动顺延分配本机/局域网端口，一键导出给 AdsPower 与比特浏览器。',
              'Paste multiple residential proxies at once, auto-assign sequential local/LAN ports, and export for AdsPower or BitBrowser.',
            )}
          </small>
        </button>
        <button
          type="button"
          className="v2-start-card"
          onClick={() =>
            void navigate(
              `/fixed-ip?mode=three&step=${hasEntries ? 'vps' : 'airport'}`,
            )
          }
        >
          <Chip
            size="small"
            variant="outlined"
            label={biLocal('高阶白名单架构', 'IP-Whitelist Architecture')}
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>{biLocal('三跳独享跳板 VPS', '3-Hop Dedicated Jump VPS')}</b>
          <small>
            {biLocal(
              '支持内置 SSH 一键部署 GOST 跳板，完美适配 IP 白名单免密住宅代理。',
              'Built-in SSH one-click GOST deployment for IP-whitelisted passwordless residential proxies.',
            )}
          </small>
        </button>
      </div>

      <div className="flight-section">
        <div className="flight-title">
          <h3>{biLocal('快捷迁移与资源', 'Quick Migration & Resources')}</h3>
        </div>
        {steps.map((s) => (
          <button
            key={s.href}
            className="flight-step"
            onClick={() => void navigate(s.href)}
          >
            <span>{s.icon}</span>
            <div>
              <b>{s.title}</b>
              <small>{s.text}</small>
            </div>
            <ChevronRightRounded />
          </button>
        ))}
      </div>
    </>
  )
}

export function RouteScene({
  from,
  to,
  ready,
  name,
  status,
  description,
  controls,
}: {
  from?: Place
  to?: Place
  ready: boolean
  name: string
  status: string
  description: string
  controls: React.ReactNode
}) {
  return (
    <section className="flight-hero">
      {from || to ? <RouteMap from={from} to={to} active={ready} /> : null}
      <div className="flight-copy">
        <span
          className={'flight-status' + (ready ? ' online' : '')}
          title={status}
          aria-live="polite"
        >
          {status}
        </span>
        <h2 title={name}>{name}</h2>
        <p title={description}>{description}</p>
        <div className="flight-controls">{controls}</div>
      </div>
    </section>
  )
}

function FixedRouteHero({
  line,
  lines,
  select,
  openApp,
  excluded,
  enabled,
  view,
  network,
  controls,
  showNodes,
  showLines,
  ruleMode,
}: {
  line: Line
  lines: Line[]
  select: (id: string) => void
  openApp: (target?: AppJumpTarget) => void
  excluded: string[]
  enabled: boolean
  view?: ProxyViewV1
  network: string
  controls: React.ReactNode
  showNodes: () => void
  showLines: () => void
  ruleMode: boolean
}) {
  const navigate = useNavigate()
  const biLocal = useBi()
  const { mutate: globalMutate } = useSWRConfig()
  const { masked } = useRoutePrivacy()
  const {
    response: { data },
  } = useConnectionData({ enabled })
  const { data: catalog } = useSWR(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const { data: diagnostics, mutate: mutateDiagnostics } = useSWR(
    'getFixedIpDiagnostics',
    getFixedIpDiagnostics,
    { revalidateOnFocus: false },
  )
  const { data: configForExport, mutate: mutateConfig } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    null,
  )
  const { data: rawCachedPurity } = useCachedPurity(line.id)
  const { data: allPurities } = useAllCachedPurities()
  const cachedPurity = isPuritySnapshotValidForLine(rawCachedPurity, line, {
    requireConfirmed: false,
  })
    ? rawCachedPurity
    : null
  const fresh = useConnectionFeedFresh()
  const reference = useExitReference(line)
  const count = useMemo(
    () => websiteCount(line, catalog, excluded),
    [line, catalog, excluded],
  )
  const {
    sampleKey,
    sample: measured,
    sampledTarget,
    steps,
    entry: node,
    blocked,
    routes,
    outbound,
    error,
    mutate: check,
    isValidating,
    available,
  } = useLinePath(line)
  const apps = useMemo(
    () =>
      protectedApps(
        line,
        lines,
        fresh ? data.activeConnections : [],
        catalog,
        excluded,
        sampledTarget,
        view,
      ),
    [
      line,
      lines,
      fresh,
      data.activeConnections,
      catalog,
      excluded,
      sampledTarget,
      view,
    ],
  )
  const [cliGuardOpen, setCliGuardOpen] = useState(false)
  const [multiDeviceOpen, setMultiDeviceOpen] = useState(false)
  const [purityDialogOpen, setPurityDialogOpen] = useState(false)
  const [runningPurity, setRunningPurity] = useState(false)
  const [liveReport, setLiveReport] = useState<FixedIpChainReport | null>(null)
  const [fixingLeak, setFixingLeak] = useState(false)
  const [swapResumeOpen, setSwapResumeOpen] = useState(false)
  const [cockpitView, setCockpitView] = useState<CockpitViewMode>(
    readCockpitViewMode,
  )
  const [exitFilter, setExitFilter] = useState<'all' | 'current' | 'anomaly'>(
    'all',
  )
  const [showAllExitRows, setShowAllExitRows] = useState(false)
  const switchCockpitView = (next: CockpitViewMode) => {
    setCockpitView(next)
    try {
      localStorage.setItem(COCKPIT_VIEW_KEY, next)
    } catch {
      // ignore storage errors
    }
  }
  const { data: drift } = useExitDriftSummary(line.id)
  const { byLineId: lockPauses, mutate: mutateLockPauses } =
    useFixedIpLockPauses()
  const { data: allRoutes } = useExitRoutes()
  const blockedSet = useBlockedLines(lines)
  const byLeaf = useMemo(
    () => indexLines(enabled ? lines : []),
    [enabled, lines],
  )
  const lockPauseRecord = useMemo(
    () => Object.fromEntries(lockPauses.entries()),
    [lockPauses],
  )
  const currentEntryByLine = useMemo(() => {
    const map = new Map<string, string | undefined>()
    for (const [leafName, item] of byLeaf) {
      map.set(item.id, sampleEntry(leafName, allRoutes, view))
    }
    return map
  }, [byLeaf, allRoutes, view])
  const currentLineEntry = currentEntryByLine.get(line.id)
  const lockBaselinePurity =
    isPuritySnapshotValidForLine(rawCachedPurity, line, {
      requireConfirmed: true,
      maxAgeMs: PURITY_BASELINE_MAX_AGE_MS,
    }) &&
    (!line.useThreeHop ||
      !currentLineEntry ||
      (Boolean(
        rawCachedPurity?.sampledEntry ?? rawCachedPurity?.intel?.sampledEntry,
      ) &&
        entryMatchesTarget(
          rawCachedPurity?.sampledEntry ??
            rawCachedPurity?.intel?.sampledEntry ??
            undefined,
          currentLineEntry,
          view,
        )))
      ? rawCachedPurity
      : null
  const lockPause = lockPauses.get(line.id) ?? null
  const stability = drift
    ? evaluateLineStability(drift, { lockPaused: !!lockPause })
    : null
  const configured = enabled && line.enabled && isLineConfigured(line)
  const primary = line.id === 'main'
  const configure = (step: string) =>
    void navigate(
      primary
        ? step === 'airport' && configured
          ? '/proxies?purpose=entry'
          : '/fixed-ip?step=' + step
        : '/fixed-ip?tab=multi',
    )
  const upstream = entryDialerTarget(outbound, routes)
  const auto =
    line.useThreeHop && (line.firstHopRegion || line.firstHopPool?.length)
      ? autoEntry(
          view,
          line.firstHopRegion,
          line.firstHopPool,
          line.id,
          upstream || undefined,
        )
      : undefined
  const unsafe = configured && blocked
  const directSelected =
    unsafe && memberName(view, line.firstHopTarget) === 'DIRECT'
  const pending = configured && line.useThreeHop && (!upstream || !view)
  const usable =
    configured &&
    !unsafe &&
    !pending &&
    !!view &&
    (ruleMode || !!line.localPort)
  const sample = usable ? measured : undefined
  const lastObservedSampleRef = useRef<string>('')
  useEffect(() => {
    if (!sample?.confirmed) return
    const sampleStamp = `${line.id}:${sample.checkedAt ?? 0}:${sample.exitIp}`
    if (lastObservedSampleRef.current !== sampleStamp) {
      lastObservedSampleRef.current = sampleStamp
      recordExitIpObservation(
        line.id,
        sample.exitIp,
        sample.location ?? undefined,
      )
    }
    const lockEval = evaluateExitLock(line, sample, reference.ip)
    if (lockEval.violated) {
      const samePaused =
        lockPause?.observedIp === lockEval.observedIp &&
        (lockPause?.observedRegion ?? undefined) === lockEval.observedRegion
      if (!samePaused) {
        void updateFixedIpLockPause({
          profileId: line.id,
          paused: true,
          reason: lockEval.reason,
          expectedIp: lockEval.expectedIp,
          observedIp: lockEval.observedIp,
          expectedRegion: lockEval.expectedRegion,
          observedRegion: lockEval.observedRegion,
        }).catch((err) => {
          reportLockEnforcementFailure({
            profileId: line.id,
            reason: errorDetail(err),
            evalKey: `pause:${line.id}:${lockEval.observedIp ?? ''}:${lockEval.observedRegion ?? ''}`,
            retryCount: 0,
            failedAt: Date.now(),
            expectedIp: lockEval.expectedIp,
            observedIp: lockEval.observedIp,
            expectedRegion: lockEval.expectedRegion,
            observedRegion: lockEval.observedRegion,
          })
        })
      }
    } else if (
      lockPause &&
      canAutoResumeLock(lockEval, sample, lockPause)
    ) {
      void updateFixedIpLockPause({
        profileId: line.id,
        paused: false,
        expectedPausedAt: lockPause.pausedAt,
      }).catch(() => {})
    }
  }, [line, lockPause, reference.ip, sample])
  const enforcementFailures = useLockEnforcementFailures()
  const lineEnforcementError = !lockPause
    ? (enforcementFailures[line.id] ?? null)
    : null
  const expired = useSampleExpired(sample?.checkedAt)
  const verdict = useLineVerdict(line, outbound, view, ruleMode)
  const { policy, evidence } = verdict
  const effectiveCachedPurity =
    !sample?.exitIp || cachedPurity?.exitIp === sample.exitIp
      ? cachedPurity
      : null
  const liveLocation = sample?.location?.trim() || ''
  const historicalLocation = !liveLocation
    ? (effectiveCachedPurity?.location?.trim() || '')
    : ''
  const location = liveLocation || historicalLocation
  const liveLockEval =
    sample?.confirmed && !expired
      ? evaluateExitLock(line, sample, reference.ip)
      : null
  const verificationFailed = Boolean(error && !sample)
  const health = protectionStatus({
    enabled: configured,
    blocked: unsafe,
    policy: policy.state,
    business: apps.business,
    sample,
    pinned: line.lockedExitIp || reference.ip,
    fresh: !expired,
    checking: isValidating,
    failed: !!error,
    ready: usable && available && reference.ready && count !== undefined,
    waiting: evidence.waiting,
    strict: line.failClosed && !line.backupProfileId,
    lockPause,
    lockEval: liveLockEval,
    enforcementError: lineEnforcementError,
  })
  const lockBadgeState: {
    badgeClass: string
    chipColor: 'error' | 'warning' | 'success' | 'default'
    label: string
  } = lockPause
    ? {
        badgeClass: 'v2-badge v2-badge-rose',
        chipColor: 'error',
        label: biLocal('已锁定暂停', 'Lock Paused'),
      }
    : lineEnforcementError
      ? {
          badgeClass: 'v2-badge v2-badge-rose',
          chipColor: 'error',
          label: biLocal('阻断未生效', 'Pause Failed'),
        }
      : line.exitLockMode === 'alertOnly'
        ? {
            badgeClass: 'v2-badge v2-badge-cobalt',
            chipColor: 'default',
            label: lockModeShortLabel(line.exitLockMode),
          }
        : liveLockEval?.status === 'violated'
          ? {
              badgeClass: 'v2-badge v2-badge-rose',
              chipColor: 'error',
              label: biLocal('出口偏离', 'Exit Drift'),
            }
          : liveLockEval?.status === 'unknown'
            ? {
                badgeClass: 'v2-badge v2-badge-amber',
                chipColor: 'warning',
                label: biLocal('地区未知', 'Region Unknown'),
              }
            : verificationFailed
              ? {
                  badgeClass: 'v2-badge v2-badge-amber',
                  chipColor: 'warning',
                  label: biLocal('待核验', 'Unverified'),
                }
              : {
                  badgeClass: 'v2-badge v2-badge-emerald',
                  chipColor: 'success',
                  label: lockModeShortLabel(line.exitLockMode),
                }
  const reason = !configured
    ? biLocal('专线设置已保留，确认后启用。', 'Line configuration saved; enable to activate.')
    : verdict.issue || verdict.fallback
      ? verdict.warning
      : unsafe
        ? line.firstHopRegion || line.firstHopPool?.length
          ? biLocal(
              '所选范围没有可用的中转节点，已阻止直连出口。',
              'No available transit node in the selected pool; direct exit blocked.',
            )
          : directSelected
            ? biLocal(
                `「${masked ? '当前入口' : line.firstHopTarget}」当前选中 DIRECT，已阻止直连。请改选地区或具体节点。`,
                `"${masked ? 'Current transit' : line.firstHopTarget}" currently resolves to DIRECT and was blocked. Select a region or specific node.`,
              )
            : biLocal(
                '原入口缺失或可能切至直连，已阻止直连。请改选地区或具体节点。',
                'Previous transit missing or may fall back to DIRECT; direct exit blocked. Select a region or node.',
              )
        : !ruleMode
          ? biLocal(
              '当前模式不使用专线的应用和网站规则。请在顶部切回规则模式。',
              'App and website fixed-IP rules are inactive in this mode. Switch back to Rule mode.',
            )
          : health.reason ||
            (error &&
              (masked
                ? biLocal('出口核验失败，请重新实测', 'Exit verification failed; re-probe')
                : error)) ||
            (policy.state === 'pending' ? verdict.warning : '')

  const handleRunPurityCheck = async () => {
    if (!configured || !usable || !available) {
      void navigate('/fixed-ip')
      return
    }
    setPurityDialogOpen(true)
    setRunningPurity(true)
    const startedAt = Date.now()
    const probeId = nextProbeId('purity')
    try {
      const report = await diagnoseFixedIpChain(line.id, routes?.revision)
      const exitLatencyMs = reportExitLatencyMs(report)
      setLiveReport(report)
      if (report.exitIntel) {
        const checkedNow = Date.now()
        const loc =
          [report.exitIntel.country, report.exitIntel.city]
            .filter(Boolean)
            .join(' · ') || undefined
        saveCachedPurity(
          line.id,
          report.exitIntel,
          lineEndpointFingerprint(line),
        )
        if (report.exitIntel.confirmed) {
          recordExitIpObservation(line.id, report.exitIntel.exitIp, loc)
          const liveSample = {
            exitIp: report.exitIntel.exitIp,
            confirmed: true,
            location: loc,
            startedAt,
            checkedAt: checkedNow,
          }
          const lockEval = evaluateExitLock(line, liveSample, reference.ip)
          recordLineHealthSample(line.id, {
            probeId,
            ts: checkedNow,
            ok: !lockEval.violated,
            kind: lockEval.violated ? 'drift' : 'ok',
            latencyMs: exitLatencyMs,
            exitIp: report.exitIntel.exitIp,
            note: lockEval.violated
              ? biLocal(
                  `${lockEval.reason}（正在等待内核确认暂停）`,
                  `${lockEval.reason} (waiting for core pause confirmation)`,
                )
              : undefined,
          })
          if (sampleKey) {
            await globalMutate(
              sampleKey,
              {
                exitIp: report.exitIntel.exitIp,
                expectedIp: report.exitIntel.expectedIp,
                matched: report.exitIntel.ipMatched,
                confirmed: report.exitIntel.confirmed,
                sampledEntry: report.exitIntel.sampledEntry,
                latencyMs: report.exitIntel.latencyMs,
                endpoint: report.exitIntel.provider,
                location: loc ?? '',
                startedAt,
                checkedAt: checkedNow,
                probeId,
              },
              { revalidate: false },
            )
          }
          if (lockEval.violated) {
            try {
              await updateFixedIpLockPause({
                profileId: line.id,
                paused: true,
                reason: lockEval.reason,
                expectedIp: lockEval.expectedIp,
                observedIp: lockEval.observedIp,
                expectedRegion: lockEval.expectedRegion,
                observedRegion: lockEval.observedRegion,
              })
              recordLineHealthSample(line.id, {
                probeId,
                ts: checkedNow,
                ok: false,
                kind: 'lock_pause',
                latencyMs: exitLatencyMs,
                exitIp: report.exitIntel.exitIp,
                note: lockEval.reason,
              })
            } catch (pauseErr) {
              const msg = errorDetail(pauseErr)
              reportLockEnforcementFailure({
                profileId: line.id,
                reason: msg,
                evalKey: `pause:${line.id}:${lockEval.observedIp ?? ''}:${lockEval.observedRegion ?? ''}`,
                retryCount: 0,
                failedAt: Date.now(),
                expectedIp: lockEval.expectedIp,
                observedIp: lockEval.observedIp,
                expectedRegion: lockEval.expectedRegion,
                observedRegion: lockEval.observedRegion,
              })
              recordLineHealthSample(line.id, {
                probeId,
                ts: checkedNow,
                ok: false,
                kind: 'lock_pause_failed',
                latencyMs: exitLatencyMs,
                exitIp: report.exitIntel.exitIp,
                note: biLocal(`阻断未生效：${msg}`, `Pause not applied: ${msg}`),
              })
              showNotice.error(
                biLocal(
                  `「${line.name}」阻断未生效：${msg}`,
                  `"${line.name}" pause failed: ${msg}`,
                ),
              )
            }
          } else if (
            lockPause &&
            canAutoResumeLock(lockEval, liveSample, lockPause)
          ) {
            await updateFixedIpLockPause({
              profileId: line.id,
              paused: false,
              expectedPausedAt: lockPause.pausedAt,
            })
          }
        } else {
          recordLineHealthSample(line.id, {
            probeId,
            ts: checkedNow,
            ok: report.overallOk,
            kind: report.overallOk ? 'ok' : 'fail',
            latencyMs: exitLatencyMs,
            note: report.overallOk ? undefined : report.summary,
          })
          if (sampleKey) {
            await globalMutate(
              sampleKey,
              {
                exitIp: report.exitIntel.exitIp,
                expectedIp: report.exitIntel.expectedIp,
                matched: report.exitIntel.ipMatched,
                confirmed: report.exitIntel.confirmed,
                sampledEntry: report.exitIntel.sampledEntry,
                latencyMs: report.exitIntel.latencyMs,
                endpoint: report.exitIntel.provider,
                location: loc ?? '',
                startedAt,
                checkedAt: checkedNow,
                probeId,
              },
              { revalidate: false },
            )
          }
        }
      } else {
        const failNow = Date.now()
        invalidateCachedPurity(line.id)
        recordLineHealthSample(line.id, {
          probeId,
          ts: failNow,
          ok: report.overallOk,
          kind: report.overallOk ? 'ok' : 'fail',
          latencyMs: exitLatencyMs,
          note: report.overallOk ? undefined : report.summary,
        })
        if (sampleKey) {
          await globalMutate(
            sampleKey,
            {
              error: report.summary,
              startedAt,
              checkedAt: failNow,
              probeId,
            },
            { revalidate: false },
          )
        }
      }
      showNotice.info(`${line.name} · ${report.summary}`)
    } catch (err) {
      const failNow = Date.now()
      const detail = errorDetail(err)
      invalidateCachedPurity(line.id)
      setLiveReport({
        stages: [],
        exitIntel: null,
        overallOk: false,
        summary: detail,
      })
      recordLineHealthSample(line.id, {
        probeId,
        ts: failNow,
        ok: false,
        kind: 'fail',
        note: detail,
      })
      showNotice.error(
        biLocal(
          `五项纯净度体检失败：${detail}`,
          `5-point purity check failed: ${detail}`,
        ),
      )
    } finally {
      setRunningPurity(false)
    }
  }

  const handleQuickFixShields = async () => {
    setFixingLeak(true)
    try {
      const { value: updated } = await mutate(fixFixedIpLeakSettings, {
        id: 'save-fixed-ip',
        errorNotice: false,
      })
      await Promise.all([mutateDiagnostics(updated, false), mutateConfig()])
      showNotice.success(
        biLocal(
          '已一键开启四重防泄漏护盾（严格防串、QUIC 阻断、Anthropic IPv6 与内核 IPv6 关闭）',
          'Enabled all 4 anti-leak shields (Fail-closed, QUIC block, Anthropic IPv6 block, and core IPv6 off)',
        ),
      )
    } catch (err) {
      showNotice.error(
        biLocal(
          `加固失败：${errorDetail(err)}`,
          `Hardening failed: ${errorDetail(err)}`,
        ),
      )
    } finally {
      setFixingLeak(false)
    }
  }

  const activeLinesForMap = useMemo(
    () =>
      lines.filter(
        (l) =>
          l.vps.server ||
          l.residential.server ||
          l.processNames.length ||
          l.localPort,
      ),
    [lines],
  )

  const { data: placeRev = 0 } = useSWR<number>(
    'anchor:route-places:rev',
    () => 0,
    { revalidateOnFocus: false },
  )

  const mapRoutes: MapArcItem[] = useMemo(() => {
    void placeRev
    return activeLinesForMap.map((item) => {
      const savedLabels = readSavedRoutePlaces(item.id)
      const isSelected = item.id === line.id
      const itemNode = isSelected ? (node ?? '') : ''
      const { from, to } = routePlaces(item, savedLabels, itemNode)
      const rawCached = allPurities?.[item.id]
      const cached = isPuritySnapshotValidForLine(rawCached, item, {
        requireConfirmed: false,
      })
        ? rawCached
        : undefined
      const locStr = isSelected ? location : (cached?.location ?? '')
      const resolvedTo = savedLabels.to
        ? to
        : ((locStr ? inferPlace(locStr) : undefined) ?? to)
      const itemReading = !isSelected
        ? evaluateLineProbeReading(item, cached, {
            currentEntry: currentEntryByLine.get(item.id),
            proxyView: view,
          })
        : undefined
      const itemStatus: MapArcItem['status'] = !enabled || !item.enabled
        ? 'idle'
        : lockPauses.has(item.id) || Boolean(enforcementFailures[item.id])
          ? 'bad'
          : isSelected
            ? health.tone === 'ok'
              ? 'ok'
              : health.tone === 'bad'
                ? 'bad'
                : 'warn'
            : itemReading?.freshConfirmed
              ? itemReading.baselineStatus === 'drifted'
                ? 'bad'
                : itemReading.baselineStatus === 'unconfirmed'
                  ? 'warn'
                  : 'ok'
              : 'idle'
      return {
        id: item.id,
        label: item.name,
        from,
        to: resolvedTo,
        port: item.localPort,
        status: itemStatus,
        selected: isSelected,
        purityLetter: cached?.purityLetter,
      }
    })
  }, [
    activeLinesForMap,
    allPurities,
    currentEntryByLine,
    enabled,
    enforcementFailures,
    health.tone,
    line.id,
    location,
    lockPauses,
    node,
    placeRev,
    view,
  ])

  const modeBadgeLabel = line.skipVpsHop
    ? line.useThreeHop
      ? biLocal('免 VPS 极简两跳', 'No-VPS 2-Hop')
      : biLocal('直连静态住宅', 'Direct Residential')
    : line.useThreeHop
      ? biLocal('三跳白名单', '3-Hop Whitelist')
      : biLocal('直连跳板两跳', 'Direct-to-VPS 2-Hop')

  const displayIp = isValidating
    ? biLocal('检测中…', 'Probing…')
    : !configured
      ? biLocal('已暂停', 'Paused')
      : unsafe
        ? biLocal('入口不可用', 'Transit Blocked')
        : sample?.exitIp
          ? masked
            ? '•••.•••.•••.•••'
            : sample.exitIp
          : error
            ? biLocal('未取得地址', 'Probe Failed')
            : effectiveCachedPurity?.exitIp
              ? masked
                ? '•••.•••.•••.•••'
                : effectiveCachedPurity.exitIp
              : biLocal('尚未检测', 'Not Probed')

  const manualAssets = useResourceAssets()
  const { profiles: allProfiles } = useProfiles()
  const assetExpirySummary = useMemo(
    () =>
      evaluateResourceAssets(
        manualAssets,
        allProfiles?.items ?? undefined,
        configForExport,
      ),
    [manualAssets, allProfiles?.items, configForExport],
  )
  const shieldStrict = line.failClosed && !line.backupProfileId
  const shieldQuic = configForExport?.blockQuic ?? true
  const shieldAnthropicV6 = configForExport?.blockAnthropicIpv6 ?? true
  const shieldIpv6Off = diagnostics?.ipv6Disabled ?? false
  const anyShieldWeak =
    !shieldStrict || !shieldQuic || !shieldAnthropicV6 || (diagnostics && !shieldIpv6Off)

  const handleOpenSwapAndResume = () => {
    if (!configForExport || !lockPause) return
    setSwapResumeOpen(true)
  }

  const liveExitRows = useMemo<LiveExitRow[]>(() => {
    const pinnedIpForLine = (target: (typeof lines)[number]) =>
      target.id === line.id
        ? target.lockedExitIp?.trim() || reference.ip?.trim() || null
        : resolveLinePinnedIp(target)
    const truthCtx: ExitTruthContext = {
      byLeaf,
      catalog,
      excludedDomains: excluded,
      purities: allPurities,
      lockPauses: lockPauseRecord,
      enforcementFailures,
      blockedLines: blockedSet,
      currentEntryByLine,
      proxyView: view,
      masked,
      pinnedIpForLine,
    }
    const dedup = new Map<string, LiveExitRow>()
    const seenProcess = new Set<string>()
    const activeConns = fresh ? data.activeConnections : []

    for (const conn of activeConns) {
      if (conn.metadata.type === 'Inner' || isExitCheck(conn.metadata)) continue
      const port = connectionPort(conn.metadata)
      const rawName = (
        conn.metadata.process ||
        conn.metadata.processPath ||
        (port ? '独立端口 ' + port : '')
      )
        .split(/[\\/]/)
        .pop()
      if (!rawName) continue
      const procKey = processKey(rawName)
      seenProcess.add(procKey)
      const truth = evaluateConnectionExitTruth(conn, truthCtx)
      const rawHost =
        conn.metadata.host ||
        conn.metadata.destinationIP ||
        conn.metadata.remoteDestination ||
        biLocal('未知目标', 'Unknown target')
      const targetHost = masked ? biLocal('目标已隐藏', 'Target masked') : rawHost
      const actualLine = truth.actualLine
      const targetLine = actualLine ?? truth.expectedLine
      const transitText = actualLine
        ? !actualLine.useThreeHop
          ? biLocal('无订阅中转', 'No transit')
          : truth.firstHop
            ? masked
              ? biLocal('订阅中转（已隐藏）', 'Transit (masked)')
              : truth.firstHop
            : biLocal('中转未确认', 'Transit unverified')
        : truth.state === 'blocked'
          ? biLocal('已拦截', 'Blocked')
          : truth.actualOutbound.toUpperCase() === 'DIRECT'
            ? biLocal('本地直连', 'Direct')
            : masked
              ? biLocal('普通代理', 'General proxy')
              : truth.actualOutbound || biLocal('路径未确认', 'Path unverified')
      const vpsText = actualLine
        ? actualLine.skipVpsHop
          ? biLocal('免 VPS', 'No VPS')
          : masked
            ? biLocal('VPS（已隐藏）', 'VPS (masked)')
            : endpointAddress(actualLine.vps) || biLocal('VPS 未填', 'VPS unset')
        : '—'
      const gatewayText = actualLine
        ? masked
          ? actualLine.name
          : `${actualLine.name} · ${biLocal('网关', 'Gateway')} ${endpointAddress(actualLine.residential) || truth.actualOutbound}`
        : truth.state === 'blocked'
          ? biLocal('REJECT（已拦截）', 'REJECT (Blocked)')
          : truth.actualOutbound.toUpperCase() === 'DIRECT'
            ? biLocal('DIRECT（本地直连）', 'DIRECT (Local)')
            : masked
              ? biLocal('普通代理', 'General proxy')
              : truth.actualOutbound || biLocal('未知出站', 'Unknown outbound')
      let probeIpText: string
      let probeMetaText: string
      if (actualLine && truth.probe) {
        probeIpText = truth.probe.displayIp ?? biLocal('公网待实测', 'Unprobed')
        const clock = formatProbeClock(truth.probe.checkedAt)
        probeMetaText = truth.probe.freshConfirmed
          ? truth.state === 'unconfirmed'
            ? clock
              ? biLocal(`双源一致 · 待确认基准 ${clock}`, `Dual-source · Confirm ${clock}`)
              : biLocal('双源一致 · 待确认基准', 'Dual-source · Confirm baseline')
            : clock
              ? biLocal(`专线实测 ${clock}`, `Probed ${clock}`)
              : biLocal('专线双源已验', 'Dual-source verified')
          : `${probeFreshnessLabel(truth.probe.freshness)}${clock ? ' · ' + clock : ''}`
      } else if (truth.state === 'blocked') {
        probeIpText = biLocal('无外网出口', 'No external exit')
        probeMetaText = truth.detail
      } else if (truth.state === 'missed') {
        probeIpText = biLocal('未命中预期专线', 'Missed expected line')
        probeMetaText = truth.expectedLine
          ? biLocal(`预期 ${truth.expectedLine.name}`, `Expected ${truth.expectedLine.name}`)
          : truth.detail
      } else {
        probeIpText = biLocal('非固定专线', 'Non-fixed route')
        probeMetaText = truth.ruleSummary || truth.detail
      }

      const appName = /^独立端口 \d+$/.test(rawName)
        ? masked
          ? biLocal('独立端口', 'Dedicated Port')
          : biLocal(rawName, rawName.replace(/^独立端口 /, 'Dedicated Port '))
        : rawName.replace(/\.exe$/i, '') || rawName
      const key =
        truth.state === 'missed' ||
        truth.state === 'anomaly' ||
        truth.state === 'blocked'
          ? `conn:${conn.id}`
          : `grp:${procKey}:${rawHost}:${truth.state}:${truth.actualOutbound}:${targetLine?.id ?? ''}`
      const bytes = conn.upload + conn.download
      const existing = dedup.get(key)
      if (!existing || bytes > existing.bytes) {
        dedup.set(key, {
          rowKey: key,
          state: truth.state,
          tone: truth.tone,
          badgeLabel:
            truth.state === 'verified'
              ? biLocal('已核验', 'Verified')
              : truth.state === 'unconfirmed'
                ? biLocal('出口待确认', 'Exit Unconfirmed')
                : truth.label,
          appName,
          processName: rawName,
          connectionId: conn.id,
          lineId: targetLine?.id,
          targetHost,
          transitText,
          vpsText,
          gatewayText,
          probeIpText,
          probeMetaText,
          detail: truth.detail,
          bytes,
        })
      }
    }

    for (const item of lines) {
      if (!enabled || !item.enabled || !isLineConfigured(item)) continue
      const reading = evaluateLineProbeReading(item, allPurities?.[item.id], {
        currentEntry: currentEntryByLine.get(item.id),
        proxyView: view,
        masked,
        pinnedIpForLine,
      })
      const clock = formatProbeClock(reading.checkedAt)
      for (const proc of item.processNames) {
        const clean = proc.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()
        if (!clean || clean.startsWith('#')) continue
        const pKey = processKey(clean)
        if (seenProcess.has(pKey)) continue
        seenProcess.add(pKey)
        const waitKey = `wait:${item.id}:${pKey}`
        dedup.set(waitKey, {
          rowKey: waitKey,
          state: 'waiting',
          tone: 'neutral',
          badgeLabel: biLocal('等待连接', 'Waiting'),
          appName: clean.replace(/\.exe$/i, '') || clean,
          processName: clean,
          lineId: item.id,
          targetHost: biLocal('尚未发起新连接', 'No active connection yet'),
          transitText: !item.useThreeHop
            ? biLocal('无订阅中转', 'No transit')
            : currentEntryByLine.get(item.id)
              ? masked
                ? biLocal('订阅中转（已隐藏）', 'Transit (masked)')
                : currentEntryByLine.get(item.id)!
              : biLocal('中转待确认', 'Transit pending'),
          vpsText: item.skipVpsHop
            ? biLocal('免 VPS', 'No VPS')
            : masked
              ? biLocal('VPS（已隐藏）', 'VPS (masked)')
              : endpointAddress(item.vps) || biLocal('VPS 未填', 'VPS unset'),
          gatewayText: masked
            ? item.name
            : `${item.name} · ${biLocal('网关', 'Gateway')} ${endpointAddress(item.residential) || biLocal('待配置', 'Unconfigured')}`,
          probeIpText: reading.displayIp ?? biLocal('公网待实测', 'Unprobed'),
          probeMetaText: reading.freshConfirmed
            ? reading.baselineStatus === 'drifted'
              ? biLocal('专线出口异常（等待新连接）', 'Line exit anomaly (idle)')
              : reading.baselineStatus === 'unconfirmed'
                ? clock
                  ? biLocal(`出口待确认 ${clock}（等待新连接）`, `Exit unconfirmed ${clock} (idle)`)
                  : biLocal('出口待确认（等待新连接）', 'Exit unconfirmed (idle)')
                : clock
                  ? biLocal(`专线基线 ${clock}（等待新连接）`, `Line baseline ${clock} (idle)`)
                  : biLocal('专线已验（等待新连接）', 'Line verified (idle)')
            : biLocal('请让目标应用发起新请求', 'Open target app to establish traffic'),
          detail: biLocal(
            `已绑定「${item.name}」，等待目标应用建立新连接`,
            `Bound to "${item.name}"; waiting for new app connections`,
          ),
          bytes: 0,
        })
      }
    }

    return [...dedup.values()].sort(
      (a, b) =>
        EXIT_TRUTH_SORT_RANK[a.state] - EXIT_TRUTH_SORT_RANK[b.state] ||
        b.bytes - a.bytes ||
        a.appName.localeCompare(b.appName),
    )
  }, [
    allPurities,
    biLocal,
    blockedSet,
    byLeaf,
    catalog,
    currentEntryByLine,
    data.activeConnections,
    enabled,
    enforcementFailures,
    excluded,
    fresh,
    line.id,
    lines,
    lockPauseRecord,
    masked,
    reference.ip,
    view,
  ])

  const anomalyExitRows = useMemo(
    () =>
      liveExitRows.filter(
        (r) =>
          r.state === 'missed' ||
          r.state === 'anomaly' ||
          r.state === 'blocked' ||
          r.state === 'unconfirmed' ||
          r.state === 'unverified',
      ),
    [liveExitRows],
  )
  const firstMissedRow = useMemo(
    () =>
      liveExitRows.find(
        (r) =>
          r.state === 'missed' ||
          r.state === 'anomaly' ||
          r.state === 'blocked',
      ),
    [liveExitRows],
  )
  const filteredExitRows = useMemo(() => {
    if (exitFilter === 'anomaly') return anomalyExitRows
    if (exitFilter === 'current') {
      return liveExitRows.filter((r) => r.lineId === line.id)
    }
    return liveExitRows
  }, [anomalyExitRows, exitFilter, line.id, liveExitRows])
  const visibleExitRows = showAllExitRows
    ? filteredExitRows
    : filteredExitRows.slice(0, cockpitView === 'monitor' ? 14 : 6)

  return (
    <section aria-label={biLocal('固定专线驾驶舱', 'Fixed IP Cockpit')}>
      {lockPause && (
        <Alert
          severity="error"
          icon={<LockOutlined />}
          sx={{ mb: 1.5, borderRadius: 2 }}
          action={
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                size="small"
                color="inherit"
                loading={isValidating}
                onClick={() => void check().catch(() => {})}
              >
                {biLocal('重新检测', 'Re-probe')}
              </Button>
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                onClick={handleOpenSwapAndResume}
              >
                {lockPause.recoveryPending
                  ? biLocal('核验并恢复保护', 'Verify & Restore')
                  : biLocal('核验并确认更换出口', 'Verify & Swap Exit')}
              </Button>
              <Button
                size="small"
                color="inherit"
                onClick={() => void navigate('/resources?cat=residential')}
              >
                {biLocal('检查服务商', 'Providers')}
              </Button>
            </Stack>
          }
        >
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            {lockPause.recoveryPending
              ? biLocal(
                  `保护待恢复「${line.name}」· 重启读取暂停记录异常，重新双源核验并经内核确认前已暂停受保护流量`,
                  `Recovery pending "${line.name}" · Pause state failed to reload cleanly; protected traffic stays paused until verified`,
                )
              : biLocal(
                  `已暂停「${line.name}」· 出口与${lockModeShortLabel(line.exitLockMode)}基准不一致，受保护应用与独立端口已暂停联网`,
                  `Paused "${line.name}" · Exit mismatched ${lockModeShortLabel(line.exitLockMode)} baseline; protected apps and port are paused`,
                )}
          </Typography>
          <Typography variant="caption" sx={{ display: 'block', mt: 0.25 }}>
            {masked
              ? biLocal(
                  '已隐藏公网地址；请重新双源核验或确认更换基准后恢复。',
                  'Public address masked; run a fresh dual-source probe or confirm a new baseline to resume.',
                )
              : lockPause.recoveryPending
                ? lockPause.reason
                : lockPause.expectedIp && lockPause.observedIp
                  ? biLocal(
                      `原锁定出口：${lockPause.expectedIp} → 暂停时记录：${lockPause.observedIp}（恢复前将重新双源检测）`,
                      `Locked exit: ${lockPause.expectedIp} → Recorded at pause: ${lockPause.observedIp} (fresh dual-source probe required before resume)`,
                    )
                  : lockPause.expectedRegion && lockPause.observedRegion
                    ? biLocal(
                        `原锁定地区：${regionDisplayName(lockPause.expectedRegion)} → 暂停时地区：${regionDisplayName(lockPause.observedRegion)}（恢复前将重新双源检测）`,
                        `Locked region: ${regionDisplayName(lockPause.expectedRegion)} → Recorded: ${regionDisplayName(lockPause.observedRegion)} (fresh dual-source probe required)`,
                      )
                    : lockPause.reason}
          </Typography>
          {lockPause.persistError && !lockPause.recoveryPending && (
            <Typography variant="caption" sx={{ display: 'block', mt: 0.25 }}>
              {biLocal(
                `本地暂停文件写入异常：${masked ? maskIpsInText(lockPause.persistError) : lockPause.persistError}（内核阻断已生效）`,
                `Local pause-file write warning: ${masked ? maskIpsInText(lockPause.persistError) : lockPause.persistError} (core pause is active)`,
              )}
            </Typography>
          )}
        </Alert>
      )}
      <ExitSwapResumeDialog
        open={swapResumeOpen}
        line={line}
        lockPause={lockPause}
        masked={masked}
        onClose={() => setSwapResumeOpen(false)}
        onResumed={() => {
          void mutateLockPauses()
          void check().catch(() => {})
        }}
      />
      {!lockPause && reason && (
        <div className="line-note" role="status" style={{ marginTop: 0, marginBottom: 10 }}>
          <span>
            {masked && verdict.fallback
              ? verdict.policyText +
                biLocal(
                  '。下方实测仅适用于原住宅代理。',
                  '. Probes below apply only to the original residential exit.',
                )
              : reason}
          </span>
          {unsafe ? (
            <Button
              size="small"
              variant="contained"
              onClick={() => configure('airport')}
            >
              {biLocal('重选中转入口', 'Reselect Transit')}
            </Button>
          ) : !configured ? (
            <Button size="small" onClick={() => configure('all')}>
              {biLocal('检查并启用', 'Review & Enable')}
            </Button>
          ) : (
            (!!error || health.tone === 'bad') && (
              <Button size="small" onClick={showLines}>
                {biLocal('检查专线', 'Check Line')}
              </Button>
            )
          )}
        </div>
      )}

      {/* Compact Fixed Summary Bar — brings bound apps, anomalies, and lock state above the fold without duplicating IP/buttons */}
      <div
        className="v2-hero-summary-strip"
        data-paused={lockPause || lineEnforcementError ? 'true' : undefined}
      >
        <Stack
          direction="row"
          spacing={0.85}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}
        >
          <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
            {line.name}
          </Typography>
          <span className={lockBadgeState.badgeClass}>
            {lockBadgeState.label}
          </span>
          {line.processNames.filter((n) => n.trim() && !n.trim().startsWith('#'))
            .length > 0 ? (
            <Stack
              direction="row"
              spacing={0.4}
              useFlexGap
              sx={{ alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Typography variant="caption" color="text.secondary">
                {biLocal('保护应用：', 'Protected apps:')}
              </Typography>
              {line.processNames
                .filter((n) => n.trim() && !n.trim().startsWith('#'))
                .slice(0, 3)
                .map((proc) => (
                  <Chip
                    key={proc}
                    size="small"
                    variant="outlined"
                    label={proc.replace(/\.exe$/i, '')}
                    onClick={() => openApp(proc)}
                    sx={{ height: 20, fontSize: 11, cursor: 'pointer' }}
                  />
                ))}
              {line.processNames.filter(
                (n) => n.trim() && !n.trim().startsWith('#'),
              ).length > 3 && (
                <Typography variant="caption" color="text.secondary">
                  +
                  {line.processNames.filter(
                    (n) => n.trim() && !n.trim().startsWith('#'),
                  ).length - 3}
                </Typography>
              )}
            </Stack>
          ) : (
            <Typography variant="caption" color="text.secondary">
              {count
                ? biLocal(`${count} 条网站规则`, `${count} domain rule(s)`)
                : biLocal('按规则 / 独立端口保护', 'Protected via rules / port')}
            </Typography>
          )}
          {(apps.business.misses > 0 || firstMissedRow) && (
            <Chip
              size="small"
              color="error"
              label={
                apps.business.misses > 0
                  ? biLocal(
                      `${apps.business.misses} 条连接未命中`,
                      `${apps.business.misses} Missed`,
                    )
                  : biLocal(
                      `${anomalyExitRows.length} 项出口异常`,
                      `${anomalyExitRows.length} Alert(s)`,
                    )
              }
              onClick={() =>
                firstMissedRow
                  ? openApp({
                      processName: firstMissedRow.processName,
                      connectionId: firstMissedRow.connectionId,
                      lineId: firstMissedRow.lineId,
                    })
                  : openApp()
              }
              sx={{ height: 20, fontSize: 11, cursor: 'pointer', fontWeight: 700 }}
            />
          )}
          {(assetExpirySummary.expiredCount > 0 ||
            assetExpirySummary.expiringCount > 0) && (
            <Chip
              size="small"
              color={assetExpirySummary.expiredCount > 0 ? 'error' : 'warning'}
              label={
                assetExpirySummary.expiredCount > 0
                  ? biLocal(
                      `${assetExpirySummary.expiredCount} 项资源过期`,
                      `${assetExpirySummary.expiredCount} Expired`,
                    )
                  : biLocal(
                      `${assetExpirySummary.expiringCount} 项临期`,
                      `${assetExpirySummary.expiringCount} Expiring`,
                    )
              }
              onClick={() => void navigate('/resources?cat=assets')}
              sx={{ height: 20, fontSize: 11, cursor: 'pointer', fontWeight: 700 }}
            />
          )}
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <div
            className="v2-view-toggle"
            role="group"
            aria-label={biLocal('驾驶舱视图模式', 'Cockpit view mode')}
          >
            <button
              type="button"
              aria-pressed={cockpitView === 'overview'}
              onClick={() => switchCockpitView('overview')}
            >
              {biLocal('航线概览', 'Overview')}
            </button>
            <button
              type="button"
              aria-pressed={cockpitView === 'monitor'}
              onClick={() => switchCockpitView('monitor')}
            >
              {biLocal('出口监控', 'Monitor')}
            </button>
          </div>
          <Typography variant="caption" color="text.secondary">
            {sample?.checkedAt
              ? biLocal(
                  `实测于 ${new Date(sample.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
                  `Probed ${new Date(sample.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
                )
              : cachedPurity?.checkedAt
                ? biLocal(
                    `上次体检 ${new Date(cachedPurity.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
                    `Last check ${new Date(cachedPurity.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
                  )
                : biLocal('尚未实测', 'Not probed yet')}
          </Typography>
          <span className="line-health" data-tone={health.tone}>
            {health.label}
          </span>
        </Stack>
      </div>

      {/* HERO SECTION: Full-Width Live Global IP Route Map + Floating Telemetry Card (hidden in Monitor View) */}
      {cockpitView === 'overview' && (
      <div className="v2-hero-radar">
        <div className="v2-map-stage">
          <div className="v2-map-overlay-top">
            {activeLinesForMap.map((l) => (
              <button
                key={l.id}
                type="button"
                className="v2-map-pill"
                aria-pressed={l.id === line.id}
                onClick={() => select(l.id)}
              >
                <span>{l.name}</span>
                {l.localPort && !masked && <small>:{l.localPort}</small>}
              </button>
            ))}
            <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <RouteLocationEditor route={line} />
              {controls}
              <LinePower />
            </Box>
          </div>

          <GlobalRouteMap
            routes={mapRoutes}
            onSelect={select}
            masked={masked}
          />

          <div className="v2-map-footer-bar">
            <Box sx={{ flex: '1 1 280px', minWidth: 0 }}>
              <RouteTrack steps={steps} blocked={unsafe} />
            </Box>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <span>
                {!line.useThreeHop
                  ? line.skipVpsHop
                    ? biLocal('直连住宅代理', 'Direct Residential')
                    : biLocal('两跳 · 本机直连 VPS', '2-Hop · Direct to VPS')
                  : unsafe
                    ? biLocal('配置路径未接通', 'Configured path unavailable')
                    : masked
                      ? biLocal('订阅入口已隐藏', 'Transit masked')
                      : (auto?.status ??
                        (upstream && upstream !== node
                          ? biLocal('策略组 · ', 'Group · ') + upstream
                          : modeBadgeLabel))}
              </span>
              {!unsafe && (
                <Button size="small" onClick={() => configure('airport')}>
                  {line.useThreeHop
                    ? biLocal('切换中转', 'Switch Transit')
                    : biLocal('改用订阅中转', 'Use Transit')}
                </Button>
              )}
              <Button size="small" onClick={showNodes}>
                {biLocal('日常代理', 'General Proxy')}
              </Button>
            </Stack>
          </div>
        </div>

        {/* Right Floating Exit Telemetry & Purity Card */}
        <div
          className="v2-telemetry-card"
          data-paused={lockPause ? 'true' : undefined}
        >
          <Stack spacing={1.25}>
            <Stack
              direction="row"
              spacing={0.5}
              useFlexGap
              sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  color="primary"
                  variant="outlined"
                  label={modeBadgeLabel}
                  sx={{ fontWeight: 700, fontSize: 11 }}
                />
                {line.exitLockMode !== 'alertOnly' && (
                  <Chip
                    size="small"
                    icon={<LockOutlined sx={{ fontSize: 13 }} />}
                    color={lockBadgeState.chipColor}
                    variant={
                      lockBadgeState.chipColor === 'error'
                        ? 'filled'
                        : 'outlined'
                    }
                    label={lockBadgeState.label}
                    sx={{ fontWeight: 700, fontSize: 11 }}
                  />
                )}
              </Stack>
              <span
                className="line-health"
                data-tone={health.tone}
                aria-live="polite"
              >
                {health.label}
              </span>
            </Stack>

            <Box>
              <div className="v2-exit-ip" aria-live="polite">
                {displayIp}
              </div>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.35, overflowWrap: 'anywhere' }}
              >
                {sample
                  ? [
                      masked
                        ? ''
                        : liveLocation
                          ? liveLocation
                          : historicalLocation
                            ? biLocal(
                                `历史归属：${historicalLocation}（本次未返回地区）`,
                                `Historical: ${historicalLocation} (region missing in latest probe)`,
                              )
                            : liveLockEval?.status === 'unknown'
                              ? biLocal('本次未返回地区', 'Region missing in latest probe')
                              : '',
                      effectiveCachedPurity?.isp && !masked
                        ? effectiveCachedPurity.isp
                        : '',
                      `${sample.latencyMs} ms`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : verificationFailed
                    ? effectiveCachedPurity
                      ? biLocal(
                          `本次核验失败 · 上次历史记录：${masked ? '已隐藏' : [effectiveCachedPurity.location, effectiveCachedPurity.isp].filter(Boolean).join(' · ')}`,
                          `Latest probe failed · Last cached: ${masked ? 'masked' : [effectiveCachedPurity.location, effectiveCachedPurity.isp].filter(Boolean).join(' · ')}`,
                        )
                      : biLocal(
                          '本次出口核验失败，请检查网络与代理状态',
                          'Exit probe failed; check network and proxy health',
                        )
                    : effectiveCachedPurity
                      ? [
                          masked ? '' : effectiveCachedPurity.location,
                          masked ? '' : effectiveCachedPurity.isp,
                          biLocal('上次体检', 'Last purity check'),
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : configured && !unsafe
                        ? biLocal(
                            '点击下方按钮实测当前出口 IP 并自动定位地图',
                            'Click below to probe the current exit IP and pin its location',
                          )
                        : biLocal(
                            '启用专线后即可实测出口与定位地图',
                            'Enable this line to probe its exit IP and map location',
                          )}
              </Typography>
            </Box>

            <div
              className="v2-purity-row"
              style={
                verificationFailed
                  ? { opacity: 0.56, filter: 'grayscale(0.65)' }
                  : undefined
              }
            >
              <PurityScoreRing
                score={effectiveCachedPurity?.purityScore}
                letter={effectiveCachedPurity?.purityLetter}
              />
              <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  {verificationFailed && effectiveCachedPurity
                    ? biLocal('上次体检评分（本次未核实）', 'Last Score (Unverified Now)')
                    : effectiveCachedPurity
                      ? biLocal('IP 纯净度评分', 'IP Purity Score')
                      : biLocal('尚未做五项纯净度体检', 'Purity Check Not Run')}
                </Typography>
                <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {effectiveCachedPurity?.isDualIsp && (
                    <Chip
                      size="small"
                      color={verificationFailed ? 'default' : 'success'}
                      variant={verificationFailed ? 'outlined' : 'filled'}
                      icon={<VerifiedUserRounded fontSize="small" />}
                      label={
                        verificationFailed
                          ? biLocal('上次为双 ISP', 'Last: Dual-ISP')
                          : biLocal('双 ISP 真家宽', 'Dual-ISP')
                      }
                      sx={{ height: 20, fontSize: 10.5 }}
                    />
                  )}
                  <Chip
                    size="small"
                    variant={
                      stability?.state === 'lock_violated'
                        ? 'filled'
                        : 'outlined'
                    }
                    color={
                      verificationFailed
                        ? 'default'
                        : (stability?.color ?? 'default')
                    }
                    label={
                      verificationFailed
                        ? biLocal('本次未核实', 'Unverified Now')
                        : (stability?.label ?? biLocal('尚未检测', 'Not Probed'))
                    }
                    onClick={() => setCliGuardOpen(true)}
                    sx={{ height: 20, fontSize: 10.5, cursor: 'pointer' }}
                  />
                </Stack>
              </Stack>
            </div>
          </Stack>

          <Stack spacing={1}>
            <Stack direction="row" spacing={1}>
              <Button
                variant="contained"
                size="small"
                fullWidth
                loading={isValidating}
                disabled={!configured || !usable || !available}
                onClick={() => void check().catch(() => {})}
              >
                {sample ? biLocal('重新实测', 'Re-probe') : biLocal('实测出口 IP', 'Probe Exit IP')}
              </Button>
              <Button
                variant="outlined"
                size="small"
                fullWidth
                loading={runningPurity}
                disabled={!configured || !usable || !available}
                onClick={() => void handleRunPurityCheck()}
              >
                {biLocal('五项体检', 'Purity Check')}
              </Button>
            </Stack>

            {configured && (
              <Stack spacing={0.5}>
                <Stack
                  direction="row"
                  spacing={0.5}
                  sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <MonitorToggle
                    port={line.localPort}
                    profileId={primary ? undefined : line.id}
                    compact
                  />
                  {(() => {
                    const useFreshSampleForRef = Boolean(
                      sample?.confirmed &&
                        !expired &&
                        (policy.state === 'primary' || !!lockPause) &&
                        !isValidating,
                    )
                    return (
                      <ReferenceControl
                        line={line}
                        reference={reference}
                        sampleIp={
                          useFreshSampleForRef
                            ? sample!.exitIp
                            : lockBaselinePurity?.exitIp
                        }
                        sampleLocation={
                          useFreshSampleForRef
                            ? sample!.location || undefined
                            : lockBaselinePurity?.location
                        }
                      />
                    )
                  })()}
                </Stack>
                <Button
                  size="small"
                  variant="text"
                  fullWidth
                  endIcon={<OpenInNewRounded sx={{ fontSize: 13 }} />}
                  onClick={() =>
                    void openExternalUrl(
                      buildBrowserCheckUrl(
                        sample?.exitIp ??
                          cachedPurity?.exitIp ??
                          line.lockedExitIp ??
                          reference.ip,
                        line.name,
                      ),
                    )
                  }
                  sx={{
                    justifyContent: 'space-between',
                    px: 1.15,
                    py: 0.4,
                    fontSize: 12,
                    whiteSpace: 'nowrap',
                    borderRadius: 1.5,
                    border: '1px dashed',
                    borderColor: 'divider',
                  }}
                >
                  {biLocal(
                    '浏览器验证出口（IP / WebRTC）',
                    'Browser Exit Check (IP / WebRTC)',
                  )}
                </Button>
              </Stack>
            )}
          </Stack>
        </div>
      </div>
      )}

      {/* C1 LIVE PER-APP EXIT TRUTH PANEL (Above the fold on 1280x800 / 1440x900) */}
      <div
        className="v2-live-exit-panel"
        aria-label={biLocal('实时应用出口列表', 'Live Per-App Exit List')}
      >
        <div className="v2-live-exit-header">
          <Stack
            direction="row"
            spacing={0.85}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
              {biLocal('实时应用出口', 'Live App Exits')}
            </Typography>
            <Chip
              size="small"
              clickable
              variant={exitFilter === 'all' ? 'filled' : 'outlined'}
              color={exitFilter === 'all' ? 'primary' : 'default'}
              label={biLocal(`全部 (${liveExitRows.length})`, `All (${liveExitRows.length})`)}
              onClick={() => setExitFilter('all')}
              sx={{ height: 22, fontSize: 11 }}
            />
            <Chip
              size="small"
              clickable
              variant={exitFilter === 'current' ? 'filled' : 'outlined'}
              color={exitFilter === 'current' ? 'primary' : 'default'}
              label={biLocal(
                `本专线 (${liveExitRows.filter((r) => r.lineId === line.id).length})`,
                `This Line (${liveExitRows.filter((r) => r.lineId === line.id).length})`,
              )}
              onClick={() => setExitFilter('current')}
              sx={{ height: 22, fontSize: 11 }}
            />
            <Chip
              size="small"
              clickable
              variant={exitFilter === 'anomaly' ? 'filled' : 'outlined'}
              color={
                anomalyExitRows.length > 0
                  ? 'error'
                  : exitFilter === 'anomaly'
                    ? 'primary'
                    : 'default'
              }
              label={biLocal(
                `异常 / 待核验 (${anomalyExitRows.length})`,
                `Alerts / Unverified (${anomalyExitRows.length})`,
              )}
              onClick={() => setExitFilter('anomaly')}
              sx={{ height: 22, fontSize: 11, fontWeight: anomalyExitRows.length > 0 ? 700 : 500 }}
            />
          </Stack>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            {cockpitView === 'monitor' && (
              <Button
                size="small"
                variant="outlined"
                loading={isValidating}
                disabled={!configured || !usable || !available}
                onClick={() => void check().catch(() => {})}
              >
                {biLocal('实测当前出口', 'Probe Current Exit')}
              </Button>
            )}
            <Button size="small" onClick={() => openApp()}>
              {biLocal('打开应用调度 ›', 'Open App Dispatch ›')}
            </Button>
          </Stack>
        </div>
        {visibleExitRows.length > 0 ? (
          <div className="v2-live-exit-list">
            {visibleExitRows.map((item) => (
              <button
                key={item.rowKey}
                type="button"
                className="v2-live-exit-row"
                data-tone={item.tone}
                title={masked ? maskIpsInText(item.detail) : item.detail}
                onClick={() =>
                  openApp({
                    processName: item.processName,
                    connectionId: item.connectionId,
                    lineId: item.lineId,
                  })
                }
              >
                <span className={EXIT_BADGE_CLASS[item.state]}>
                  {item.badgeLabel}
                </span>
                <span className="v2-live-exit-cell">
                  <strong>{item.appName}</strong>
                  <small>{item.targetHost}</small>
                </span>
                <span className="v2-live-exit-cell v2-live-exit-hops">
                  <strong>
                    {biLocal('中转：', 'Transit: ')}
                    {item.transitText}
                    {item.vpsText !== '—' ? ` · ${item.vpsText}` : ''}
                  </strong>
                  <small>{item.gatewayText}</small>
                </span>
                <span className="v2-live-exit-cell v2-live-exit-probe">
                  <span className="v2-live-exit-mono">{item.probeIpText}</span>
                  <small>{item.probeMetaText}</small>
                </span>
                <ChevronRightRounded fontSize="small" color="action" />
              </button>
            ))}
            {filteredExitRows.length >
              (cockpitView === 'monitor' ? 14 : 6) && (
              <Box
                sx={{
                  px: 1.5,
                  py: 0.65,
                  display: 'flex',
                  justifyContent: 'center',
                  borderTop: 1,
                  borderColor: 'divider',
                }}
              >
                <Button
                  size="small"
                  onClick={() => setShowAllExitRows((v) => !v)}
                >
                  {showAllExitRows
                    ? biLocal('收起列表', 'Show Less')
                    : biLocal(
                        `展开全部 ${filteredExitRows.length} 条记录`,
                        `Show All ${filteredExitRows.length} Rows`,
                      )}
                </Button>
              </Box>
            )}
          </div>
        ) : (
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            sx={{
              px: 1.75,
              py: 1.5,
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
            }}
          >
            <Stack spacing={0.25}>
              <Typography variant="body2" sx={{ fontWeight: 650 }}>
                {exitFilter === 'anomaly'
                  ? biLocal(
                      '当前未发现未命中或出口异常连接',
                      'No missed or abnormal app connections right now',
                    )
                  : biLocal('当前暂无活动应用连接', 'No active app connections yet')}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {exitFilter === 'anomaly'
                  ? biLocal(
                      '可切换到「全部」查看已核验或等待连接的应用。',
                      'Switch to "All" to inspect verified or idle bound apps.',
                    )
                  : biLocal(
                      '打开目标应用发起新请求后，这里会按未命中、待核验、已核验实时展示中转节点、代理网关与专线实测公网 IP。',
                      'Once an app initiates new requests, its transit hop, proxy gateway, and probed public exit IP appear here sorted by alert priority.',
                    )}
              </Typography>
            </Stack>
            <Stack direction="row" spacing={0.75}>
              {exitFilter !== 'all' && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setExitFilter('all')}
                >
                  {biLocal('查看全部', 'View All')}
                </Button>
              )}
              <Button
                size="small"
                variant="outlined"
                onClick={() => void navigate('/fixed-ip?tab=apps')}
              >
                {biLocal('绑定受保护应用', 'Bind Protected Apps')}
              </Button>
            </Stack>
          </Stack>
        )}
      </div>

      {/* V2.3 FOUR QUICK-ACTION CARDS */}
      <div
        className="v2-quick-grid"
        aria-label={biLocal('AnchorIP 快捷工具', 'AnchorIP Quick Tools')}
      >
        <button
          type="button"
          className="v2-quick-card"
          onClick={() => void handleRunPurityCheck()}
        >
          <span
            className="v2-quick-icon"
            style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#059669' }}
          >
            <ShieldOutlined fontSize="small" />
          </span>
          <div>
            <strong>{biLocal('五项纯净度体检', '5-Point Purity Check')}</strong>
            <small>
              {biLocal(
                '住宅 ASN / 双 ISP · 生成脱敏 PNG 图',
                'Residential ASN / Dual-ISP · Redacted PNG',
              )}
            </small>
          </div>
        </button>

        <button
          type="button"
          className="v2-quick-card"
          onClick={() => setCliGuardOpen(true)}
        >
          <span
            className="v2-quick-icon"
            style={{ background: 'rgba(36, 87, 203, 0.12)', color: '#2457CB' }}
          >
            <TerminalRounded fontSize="small" />
          </span>
          <div>
            <strong>{biLocal('终端 / Claude 防封', 'Terminal / Claude Guard')}</strong>
            <small>
              {biLocal(
                '一键隔离终端 · Pre-flight 防封 Hook',
                'Isolated shell · Pre-flight exit guard hook',
              )}
            </small>
          </div>
        </button>

        <button
          type="button"
          className="v2-quick-card"
          onClick={() => setMultiDeviceOpen(true)}
        >
          <span
            className="v2-quick-icon"
            style={{ background: 'rgba(2, 132, 199, 0.12)', color: '#0284c7' }}
          >
            <DevicesRounded fontSize="small" />
          </span>
          <div>
            <strong>{biLocal('多设备同出口', 'Multi-Device Exit')}</strong>
            <small>
              {biLocal(
                '小火箭扫码 · Clash Party · FlClash',
                'Shadowrocket QR · Clash Party · FlClash',
              )}
            </small>
          </div>
        </button>

        <button
          type="button"
          className="v2-quick-card"
          onClick={() => void navigate('/fixed-ip?tab=multi')}
        >
          <span
            className="v2-quick-icon"
            style={{ background: 'rgba(13, 148, 136, 0.12)', color: '#0d9488' }}
          >
            <LanOutlined fontSize="small" />
          </span>
          <div>
            <strong>{biLocal('批量住宅端口池', 'Residential Port Pool')}</strong>
            <small>
              {biLocal(
                '一键导 AdsPower / 比特浏览器清单',
                'Batch export for AdsPower / BitBrowser',
              )}
            </small>
          </div>
        </button>
      </div>

      {/* FOUR-SHIELD ANTI-LEAK STATUS STRIP */}
      <div
        className="v2-shield-bar"
        aria-label={biLocal('四重防泄漏护盾', '4-Layer Anti-Leak Shields')}
      >
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="caption" sx={{ fontWeight: 700, mr: 0.5 }}>
            {biLocal('四重防泄漏护盾', '4-Layer Anti-Leak Shields')}
          </Typography>
          <Chip
            size="small"
            variant="outlined"
            color={shieldStrict ? 'success' : 'warning'}
            icon={shieldStrict ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={
              shieldStrict
                ? biLocal('严格防串 IP', 'Fail-Closed')
                : protectionLabel(line)
            }
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldQuic ? 'success' : 'warning'}
            icon={shieldQuic ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={
              shieldQuic
                ? biLocal('QUIC 阻断 (UDP/443)', 'QUIC Blocked (UDP/443)')
                : biLocal('QUIC 未阻断', 'QUIC Allowed')
            }
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldAnthropicV6 ? 'success' : 'warning'}
            icon={shieldAnthropicV6 ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={
              shieldAnthropicV6
                ? biLocal('Anthropic IPv6 防502', 'Anthropic IPv6 Blocked')
                : biLocal('Anthropic IPv6 未拦截', 'Anthropic IPv6 Open')
            }
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldIpv6Off ? 'success' : 'warning'}
            icon={shieldIpv6Off ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={
              shieldIpv6Off
                ? biLocal('内核 IPv6 已关', 'Core IPv6 Off')
                : biLocal('IPv6 已开启', 'Core IPv6 On')
            }
          />
          <Chip
            size="small"
            variant={
              lockBadgeState.chipColor === 'error' ? 'filled' : 'outlined'
            }
            color={lockBadgeState.chipColor}
            icon={<LockOutlined sx={{ fontSize: 13 }} />}
            label={lockBadgeState.label}
          />
          {(assetExpirySummary.expiredCount > 0 ||
            assetExpirySummary.expiringCount > 0) && (
            <Chip
              size="small"
              color={assetExpirySummary.expiredCount > 0 ? 'error' : 'warning'}
              icon={<WarningAmberRounded />}
              label={
                assetExpirySummary.expiredCount > 0
                  ? biLocal(
                      `${assetExpirySummary.expiredCount} 项资源已过期`,
                      `${assetExpirySummary.expiredCount} asset(s) expired`,
                    )
                  : biLocal(
                      `${assetExpirySummary.expiringCount} 项资源 7 天内到期`,
                      `${assetExpirySummary.expiringCount} asset(s) due in 7d`,
                    )
              }
              onClick={() => void navigate('/resources?cat=assets')}
              sx={{ cursor: 'pointer', fontWeight: 700 }}
            />
          )}
        </Stack>

        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          {anyShieldWeak && (
            <Button
              size="small"
              variant="contained"
              color="warning"
              loading={fixingLeak}
              startIcon={<AutoFixHighRounded fontSize="small" />}
              onClick={() => void handleQuickFixShields()}
            >
              {biLocal('一键全开加固', 'Harden All')}
            </Button>
          )}
          <Button
            size="small"
            startIcon={<AltRouteRounded fontSize="small" />}
            onClick={() => void navigate('/rules')}
          >
            {biLocal('查询怎么走', 'Route Simulator')}
          </Button>
          {configured && (
            <ProtectionCheck
              line={line}
              apps={apps}
              entry={node}
              verdict={verdict}
              openApp={openApp}
            />
          )}
          <Button
            size="small"
            onClick={() => void navigate(primary ? '/fixed-ip' : '/fixed-ip?tab=multi')}
          >
            {biLocal('管理专线 ›', 'Manage Line ›')}
          </Button>
        </Stack>
      </div>

      {configured && (
        <div className="line-scope">
          <span>{biLocal('本线范围', 'Line Scope')}</span>
          <button
            type="button"
            onClick={() =>
              void navigate(
                primary ? '/fixed-ip?tab=rules' : '/fixed-ip?tab=multi',
              )
            }
          >
            {count === undefined
              ? biLocal('查看网站规则', 'View Domain Rules')
              : biLocal(`${count} 条网站规则`, `${count} domain rule(s)`)}
          </button>
          <button
            type="button"
            onClick={() =>
              void navigate(
                primary ? '/fixed-ip?tab=apps' : '/fixed-ip?tab=multi',
              )
            }
          >
            {biLocal(`${apps.bound} 个整应用绑定`, `${apps.bound} bound app(s)`)}
          </button>
          {apps.mixed > 0 ? (
            <button
              className={apps.business.misses ? 'scope-warning' : undefined}
              type="button"
              onClick={() =>
                openApp(apps.rows.find((r) => r.outlets.size > 1)?.name)
              }
            >
              {apps.business.misses
                ? biLocal(
                    `${apps.mixed} 个应用使用多个出口`,
                    `${apps.mixed} app(s) on multiple exits`,
                  )
                : biLocal(
                    `${apps.mixed} 个应用按规则分流`,
                    `${apps.mixed} rule-routed app(s)`,
                  )}
            </button>
          ) : (
            !apps.bound && (
              <small>
                {biLocal('仅按规则或独立端口保护', 'Rules / dedicated port only')}
              </small>
            )
          )}
        </div>
      )}
      {configured && (
        <LineVerdict result={verdict} business={apps.business} stale={!fresh} />
      )}
      <div className="line-facts">
        <span>
          {network} · {protectionLabel(line)}
        </span>
        {configured && (
          <ExitFamilyCheck profileId={primary ? undefined : line.id} />
        )}
      </div>

      {/* Inline Five-Point Purity Scorecard Modal */}
      <Dialog
        open={purityDialogOpen}
        onClose={() => !runningPurity && setPurityDialogOpen(false)}
        maxWidth="md"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        <DialogTitle sx={{ pb: 1 }}>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <ShieldOutlined color="primary" />
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {biLocal('住宅 IP 五项纯净度体检', '5-Point Residential IP Purity Check')} · {line.name}
              </Typography>
            </Stack>
            <IconButton
              size="small"
              disabled={runningPurity}
              onClick={() => setPurityDialogOpen(false)}
            >
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {runningPurity ? (
            <Stack
              spacing={1.5}
              sx={{ py: 4, alignItems: 'center', justifyContent: 'center' }}
            >
              <CircularProgress size={32} />
              <Typography variant="body2" color="text.secondary">
                {biLocal(
                  `正在通过「${line.name}」执行双源出口核验与 ipapi.is 五项纯净度特征检测…`,
                  `Running dual-source exit probe and ipapi.is 5-point purity check through "${line.name}"…`,
                )}
              </Typography>
            </Stack>
          ) : liveReport ? (
            <ChainDiagnosticPanel
              report={liveReport}
              lineName={line.name}
              diagnostics={diagnostics}
              lockPause={lockPause ?? undefined}
              topology={{
                useThreeHop: line.useThreeHop,
                skipVpsHop: line.skipVpsHop,
                localPort: line.localPort,
                pinnedIp: line.lockedExitIp || reference.ip,
              }}
              retesting={runningPurity}
              onRetest={() => void handleRunPurityCheck()}
              onRepairAction={(action) => {
                setPurityDialogOpen(false)
                if (action === 'switch_entry') {
                  configure('airport')
                } else if (action === 'edit_vps') {
                  configure('vps')
                } else if (action === 'edit_residential') {
                  configure('residential')
                } else if (action === 'switch_rule_mode') {
                  void (async () => {
                    try {
                      const res = await mutate(() => patchClashMode('rule'), {
                        id: 'patch-clash-mode',
                        onFulfilled: () => {
                          void setCacheData(['getClashMode'], 'rule')
                          void setCacheData<Record<string, unknown>>(
                            ['getClashConfig'],
                            (old) => (old ? { ...old, mode: 'rule' } : old),
                          )
                        },
                      })
                      if (!res.ok) return
                      await mutateDiagnostics()
                      showNotice.success(
                        biLocal(
                          '已切回规则模式（Rule），原有专线与备用设置未改动',
                          'Switched to Rule mode; existing line and backup settings were preserved',
                        ),
                      )
                    } catch {
                      // mutate already reports the failed command.
                    }
                  })()
                } else if (action === 'open_browser_check') {
                  void openExternalUrl(
                    buildBrowserCheckUrl(
                      liveReport.exitIntel?.exitIp ??
                        sample?.exitIp ??
                        line.lockedExitIp,
                      line.name,
                    ),
                  )
                } else if (action === 'restart_core') {
                  void navigate(
                    `/fixed-ip?diag=1&line=${encodeURIComponent(line.id)}`,
                  )
                }
              }}
            />
          ) : cachedPurity?.intel ? (
            <ChainDiagnosticPanel
              report={{
                stages: [],
                exitIntel: cachedPurity.intel,
                overallOk:
                  cachedPurity.confirmed &&
                  !hasIpQualityRisk(cachedPurity.intel) &&
                  (cachedPurity.intel.ipMatched !== false ||
                    Boolean(
                      (line.lockedExitIp || reference.ip) &&
                        (line.lockedExitIp || reference.ip) ===
                          cachedPurity.intel.exitIp,
                    )),
                summary: biLocal('上次体检缓存结果', 'Cached from last check'),
              }}
              lineName={line.name}
              diagnostics={diagnostics}
              lockPause={lockPause ?? undefined}
              topology={{
                useThreeHop: line.useThreeHop,
                skipVpsHop: line.skipVpsHop,
                localPort: line.localPort,
                pinnedIp: line.lockedExitIp || reference.ip,
              }}
              retesting={runningPurity}
              onRetest={() => void handleRunPurityCheck()}
            />
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              {biLocal(
                '点击下方「重新体检」发起实时五项住宅纯净度检测。',
                'Click "Run Check Again" below to run a live 5-point residential IP check.',
              )}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setPurityDialogOpen(false)}>
            {biLocal('关闭', 'Close')}
          </Button>
          <Button
            variant="contained"
            loading={runningPurity}
            onClick={() => void handleRunPurityCheck()}
          >
            {biLocal('重新体检', 'Run Check Again')}
          </Button>
        </DialogActions>
      </Dialog>

      {cliGuardOpen && (
        <CliGuardModal
          open={cliGuardOpen}
          line={line}
          currentExitIp={sample?.exitIp ?? cachedPurity?.exitIp}
          onClose={() => setCliGuardOpen(false)}
        />
      )}
      {multiDeviceOpen && (
        <MultiDeviceExportModal
          open={multiDeviceOpen}
          line={line}
          presets={catalog?.categories ?? []}
          blockQuic={configForExport?.blockQuic ?? true}
          blockAnthropicIpv6={configForExport?.blockAnthropicIpv6 ?? true}
          onClose={() => setMultiDeviceOpen(false)}
        />
      )}
    </section>
  )
}
export function NetworkOverview({
  selected,
  select,
  openApp,
  showLines,
  showNodes,
}: {
  selected: string
  select: (id: string) => void
  openApp: (target?: AppJumpTarget) => void
  showLines: () => void
  showNodes: () => void
}) {
  const navigate = useNavigate()
  const biLocal = useBi()
  const { current, profiles, error } = useProfiles()
  const {
    data: config,
    isLoading,
    error: configError,
  } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const { proxyView, isProxyViewError } = useProxiesData()
  const { rules } = useRulesData()
  const { currentMode } = useClashModeController()
  const { indicator } = useSystemProxyState()
  const { runningMode } = useSystemState()
  const { verge } = useVerge()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { masked } = useRoutePrivacy()
  const lines = useMemo(() => configuredLines(config), [config])
  const configured = lines.filter(
    (l) =>
      l.vps.server ||
      l.residential.server ||
      l.processNames.length ||
      l.localPort,
  )
  const active = configured.filter((l) => config?.enabled && l.enabled)
  const line =
    selected === 'subscription'
      ? undefined
      : (configured.find((l) => l.id === selected) ??
        active[0] ??
        configured[0])
  const group =
    currentMode === 'global'
      ? proxyView?.global?.name
      : rules?.find((r) => r.type === 'Match')?.proxy
  const chosen =
    currentMode === 'direct' ? 'DIRECT' : memberName(proxyView, group ?? '')
  const ready = runningMode === 'Service' || runningMode === 'Sidecar'
  const activeMode = ready && (indicator || verge?.enable_tun_mode)
  const title =
    chosen === 'DIRECT'
      ? biLocal('本地直连', 'Direct')
      : chosen || current?.name || biLocal('未选择节点', 'No node selected')
  if (configError)
    return (
      <div className="line-note" role="alert">
        <span>
          {biLocal(
            '无法读取专线设置，原文件已保留。请前往恢复中心检查可用备份。',
            'Unable to read fixed-IP settings; original file preserved. Open Recovery Center to inspect backups.',
          )}
        </span>
        <Button onClick={() => void navigate('/settings?recovery=1')}>
          {biLocal('打开恢复中心', 'Open Recovery Center')}
        </Button>
      </div>
    )
  if ((!profiles && !error) || isLoading)
    return (
      <div className="flight-hero flight-loading">
        {biLocal('读取线路…', 'Loading routes…')}
      </div>
    )
  if (
    !current &&
    !configured.length &&
    !profiles?.items?.some((p) => p.type === 'remote' || p.type === 'local')
  )
    return <FirstRun />
  const choose = (
    <Button
      size="small"
      endIcon={<ExpandMoreRounded />}
      onClick={(e) => setAnchor(e.currentTarget)}
    >
      {biLocal('查看线路', 'Switch Line')}
    </Button>
  )
  return (
    <>
      {line ? (
        <FixedRouteHero
          key={line.id}
          lines={lines}
          select={select}
          openApp={openApp}
          excluded={config?.excludedDomains ?? []}
          line={line}
          enabled={!!config?.enabled}
          ruleMode={currentMode === 'rule'}
          showLines={showLines}
          showNodes={showNodes}
          network={
            !ready
              ? biLocal('内核未运行', 'Core stopped')
              : (currentMode === 'rule'
                  ? biLocal('规则模式', 'Rule Mode')
                  : currentMode === 'global'
                    ? biLocal('全局模式', 'Global Mode')
                    : currentMode === 'direct'
                      ? biLocal('直连模式', 'Direct Mode')
                      : biLocal('模式待确认', 'Mode pending')) +
                ' · ' +
                (verge?.enable_tun_mode
                  ? biLocal('TUN 已开', 'TUN On')
                  : indicator
                    ? biLocal('系统代理已开', 'System Proxy On')
                    : biLocal('系统接管未开', 'Proxy Off'))
          }
          view={ready && !isProxyViewError ? proxyView : undefined}
          controls={choose}
        />
      ) : (
        <>
          <section
            className="v2-hero-radar"
            aria-label={biLocal('订阅代理与全球航线概览', 'Subscription & Global Route Overview')}
          >
            <div className="v2-map-stage">
              <div className="v2-map-overlay-top">
                <span className="v2-map-pill" aria-pressed="true">
                  {biLocal('日常订阅', 'Subscription')} ·{' '}
                  {masked ? biLocal('节点已隐藏', 'Node masked') : title}
                </span>
                <Box sx={{ ml: 'auto' }}>
                  {configured.length > 0 && choose}
                </Box>
              </div>
              {(() => {
                const subPlace = inferPlace(chosen)
                return (
                  <GlobalRouteMap
                    masked={masked}
                    routes={
                      subPlace
                        ? [
                            {
                              id: 'sub-current',
                              label: title,
                              to: subPlace,
                              status: activeMode ? 'ok' : 'idle',
                              selected: true,
                              kind: 'subscription',
                            },
                          ]
                        : []
                    }
                    emptyHint={
                      !subPlace
                        ? biLocal(
                            '当前订阅节点地区待检测 · 未配置固定专线',
                            'Current node region undetected · No fixed IP line configured',
                          )
                        : undefined
                    }
                  />
                )
              })()}
              <div className="v2-map-footer-bar">
                <span>
                  {currentMode === 'global'
                    ? biLocal('全局代理', 'Global Proxy')
                    : currentMode === 'direct'
                      ? biLocal('直连模式', 'Direct Mode')
                      : group
                        ? biLocal('默认规则 · ', 'Default Rule · ') + group
                        : biLocal('当前订阅', 'Active Subscription')}
                  {!masked && current?.name && ' · ' + current.name}
                </span>
                <Button size="small" onClick={showNodes}>
                  {biLocal('切换日常节点 ›', 'Switch General Node ›')}
                </Button>
              </div>
            </div>
            <div className="v2-telemetry-card">
              <Stack spacing={1}>
                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                  <Chip
                    size="small"
                    color={activeMode ? 'success' : 'default'}
                    label={
                      !ready
                        ? biLocal('内核未就绪', 'Core Not Ready')
                        : activeMode
                          ? verge?.enable_tun_mode
                            ? biLocal('TUN 已启用', 'TUN Active')
                            : biLocal('系统代理已启用', 'System Proxy Active')
                          : biLocal('仅独立端口模式', 'Port-Only Mode')
                    }
                  />
                  <Chip
                    size="small"
                    color="primary"
                    variant="outlined"
                    label={biLocal('未配固定 IP', 'No Fixed IP')}
                  />
                </Stack>
                <Typography variant="h6" sx={{ fontWeight: 750, lineHeight: 1.3 }}>
                  {masked ? biLocal('地址已隐藏', 'Address Masked') : title}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                  {biLocal(
                    '当前仅使用普通订阅节点。添加一条静态住宅 IP（免 VPS 两跳 1 分钟即可完成），即可锁定纯净出口并解锁五项纯净度体检、终端防封与指纹浏览器端口池。',
                    'Currently using standard subscription nodes. Add a static residential IP (No-VPS 2-hop takes ~1 minute) to lock your exit and unlock 5-point purity checks, terminal guard, and browser port pools.',
                  )}
                </Typography>
              </Stack>
              <Stack spacing={1}>
                <Button
                  variant="contained"
                  fullWidth
                  onClick={() => void navigate('/fixed-ip?mode=novps')}
                >
                  {biLocal('免 VPS 极简两跳 · 配置固定 IP', 'No-VPS 2-Hop · Configure Fixed IP')}
                </Button>
                <Button
                  variant="outlined"
                  fullWidth
                  startIcon={<PlaylistAddRounded fontSize="small" />}
                  onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
                >
                  {biLocal('批量导入住宅 IP 建端口池', 'Batch Import Residential IPs')}
                </Button>
              </Stack>
            </div>
          </section>

          <div className="v2-quick-grid">
            <button
              type="button"
              className="v2-quick-card"
              onClick={() => void navigate('/fixed-ip?mode=novps')}
            >
              <span
                className="v2-quick-icon"
                style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#059669' }}
              >
                <ShieldOutlined fontSize="small" />
              </span>
              <div>
                <strong>{biLocal('免 VPS 极简两跳', 'No-VPS 2-Hop')}</strong>
                <small>
                  {biLocal(
                    '订阅直连账密住宅 IP · 无需另购 VPS',
                    'Subscription to residential proxy · No jump VPS needed',
                  )}
                </small>
              </div>
            </button>
            <button
              type="button"
              className="v2-quick-card"
              onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
            >
              <span
                className="v2-quick-icon"
                style={{ background: 'rgba(13, 148, 136, 0.12)', color: '#0d9488' }}
              >
                <LanOutlined fontSize="small" />
              </span>
              <div>
                <strong>{biLocal('批量住宅端口池', 'Batch Port Pool')}</strong>
                <small>
                  {biLocal(
                    '自动顺延端口 · 导 AdsPower / 比特',
                    'Sequential ports · Export to AdsPower / BitBrowser',
                  )}
                </small>
              </div>
            </button>
            <button
              type="button"
              className="v2-quick-card"
              onClick={() => void navigate('/fixed-ip?tab=rules')}
            >
              <span
                className="v2-quick-icon"
                style={{ background: 'rgba(36, 87, 203, 0.12)', color: '#2457CB' }}
              >
                <TerminalRounded fontSize="small" />
              </span>
              <div>
                <strong>{biLocal('AI / 社媒 / 风控规则库', 'AI / Social / Risk Rules')}</strong>
                <small>
                  {biLocal(
                    '内置 Stripe / Persona 风控防关联规则',
                    'Built-in Stripe / Persona anti-correlation rule sets',
                  )}
                </small>
              </div>
            </button>
            <button
              type="button"
              className="v2-quick-card"
              onClick={() => void navigate('/resources')}
            >
              <span
                className="v2-quick-icon"
                style={{ background: 'rgba(217, 119, 6, 0.12)', color: '#d97706' }}
              >
                <DevicesRounded fontSize="small" />
              </span>
              <div>
                <strong>{biLocal('精选住宅 IP 与 VPS', 'Curated Residential & VPS')}</strong>
                <small>
                  {biLocal(
                    '稳定、平价、国内支付友好服务商',
                    'Reliable, affordable residential IP & VPS providers',
                  )}
                </small>
              </div>
            </button>
          </div>
        </>
      )}
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem
          selected={!line}
          onClick={() => {
            select('subscription')
            setAnchor(null)
          }}
        >
          {biLocal('订阅与默认策略', 'Subscription & Default Policy')}
        </MenuItem>
        {configured.map((l) => (
          <MenuItem
            selected={l.id === line?.id}
            key={l.id}
            onClick={() => {
              select(l.id)
              setAnchor(null)
            }}
          >
            {l.name}
            {' · '}
            {l.localPort
              ? masked
                ? biLocal('独立端口', 'Dedicated Port')
                : biLocal(`端口 ${l.localPort}`, `Port ${l.localPort}`)
              : biLocal('规则分流', 'Rule Routing')}
          </MenuItem>
        ))}
        <MenuItem onClick={() => void navigate('/fixed-ip?tab=multi')}>
          <AddRounded fontSize="small" /> {biLocal('添加地区专线', 'Add Regional Line')}
        </MenuItem>
      </Menu>
      {configured.length > 1 && (
        <RouteTabs lines={configured} selected={line?.id} select={select} />
      )}
      {!line && (
        <div className="flight-links">
          <Button onClick={showNodes}>
            {current
              ? biLocal('日常代理与订阅', 'General Proxy & Subscriptions')
              : biLocal('导入订阅', 'Import Subscription')}
          </Button>
          <Button onClick={showLines}>
            {biLocal('专线状态与出口检测', 'Line Status & Exit Probes')}
          </Button>
          <Button onClick={() => void navigate('/fixed-ip?tab=multi')}>
            {biLocal('多 IP 与端口', 'Multi-IP & Ports')}
          </Button>
        </div>
      )}
      {!line && (
        <ProcessList
          selected={undefined}
          lines={
            config?.enabled
              ? lines
              : lines.map((l) => ({ ...l, enabled: false }))
          }
          open={openApp}
        />
      )}
    </>
  )
}
