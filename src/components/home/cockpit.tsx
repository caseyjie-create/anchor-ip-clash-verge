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
  extractExitRegion,
  lockModeShortLabel,
  regionDisplayName,
} from '@/components/fixed-ip/exit-lock'
import { ReferenceControl } from '@/components/fixed-ip/exit-reference'
import { protectionLabel } from '@/components/fixed-ip/line-evidence'
import { recordLineHealthSample } from '@/components/fixed-ip/line-health-history'
import {
  autoEntry,
  entryDialerTarget,
  memberName,
  nextProbeId,
  reportExitLatencyMs,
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
import {
  diagnoseFixedIpChain,
  fixFixedIpLeakSettings,
  getFixedIpConfig,
  getFixedIpDiagnostics,
  getFixedIpPresetCatalog,
  saveFixedIpConfig,
  type FixedIpChainReport,
  type FixedIpConfig,
  type PresetCatalogResponse,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  configuredLines,
  connectionOutbound,
  connectionPort,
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
  return (
    <nav className="flight-lanes" aria-label="查看不同出口">
      {lines.map((l) => (
        <button
          type="button"
          aria-pressed={selected === l.id}
          key={l.id}
          onClick={() => select(l.id)}
          title={
            l.name + (l.localPort && !masked ? ' · 端口 ' + l.localPort : '')
          }
        >
          <span>{l.name.replace(/住宅专线$/, '') || l.name}</span>
          <small>
            {!l.enabled
              ? '暂停'
              : masked && l.localPort
                ? '端口'
                : l.localPort || '规则'}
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
        ? '已拦截'
        : leaf === 'DIRECT'
          ? '本地直连'
          : conn.chains.slice().reverse().join(' → ') || '内核未提供路径'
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
            ? '未知路径'
            : path.lane === 'direct'
              ? '本地直连'
              : path.lane === 'reject'
                ? '已拦截'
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
      const mixed =
        fixed.size +
          [...paths].filter((p) => p !== '已拦截' && p !== '未知路径').length >
        1
      const backup =
        binding?.backupProfileId &&
        viaBackup === count &&
        [...fixed].find((l) => l.id === binding.backupProfileId)
      const business = match && applicationBusiness(rows, match)
      const summary = hits + '/' + count + ' 命中专线'
      return {
        state: demo
          ? ''
          : business &&
              (business.total ||
                business.unknown ||
                (business.outside && (binding || hits)))
            ? businessLabel(business)
            : backup && !mixed
              ? '备用专线 · ' + backup.name
              : binding && !fixed.has(binding) && !mixed
                ? '绑定未命中'
                : mixed
                  ? '混合出口 · ' + summary
                  : hits && hits < count
                    ? '部分未命中 · ' + summary
                    : binding
                      ? '整应用绑定'
                      : hits
                        ? '规则命中 · ' + hits + '/' + count
                        : '',
        routes,
        name,
        path: [...[...fixed].map((line) => line.name), ...paths].join('、'),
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
      list.push({
        name: appName,
        state: blockedLines?.has(line.id) ? line.name + ' · 中转已阻断' : '',
        path: line.name,
        usage: line.enabled ? '已绑定' : '已暂停',
        routes: new Map<string, Path>(),
        idle: true,
        quick: false,
      })
    }
  }
  return (
    <div className="flight-section">
      <div className="flight-title">
        <h3>应用分流</h3>
        {!demo && <VerifyExits targets={targets} />}
        {demo ? (
          <span className="demo-count">{connections.length} 条模拟连接</span>
        ) : (
          <Button
            size="small"
            onClick={() => void navigate('/fixed-ip?tab=rules')}
          >
            规则库
          </Button>
        )}
        <Button size="small" onClick={() => open()}>
          应用调度
        </Button>
      </div>
      {!demo && active.length > 0 && (
        <small className="flight-legend">
          业务连接按网站、应用和端口规则统计。IP
          为当前线路单独实测，点击应用查看连接记录。
        </small>
      )}
      {list
        .slice(0, expanded ? list.length : 4)
        .map(({ name, path, usage, routes, idle, state, quick }) => (
          <div className="flight-app-row" key={name}>
            <button
              type="button"
              className={demo ? 'flight-app with-exit' : 'flight-app live-app'}
              onClick={() => open(name)}
            >
              <DispatchIcon name={name} />
              <b title={masked ? undefined : name}>
                {masked && /^独立端口 \d+$/.test(name)
                  ? '独立端口'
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
                <span
                  className={
                    state.startsWith('混合') ||
                    state.includes('备用') ||
                    state.includes('待确认') ||
                    state.includes('已拦截') ||
                    state.includes('未命中') ||
                    state.includes('已阻断')
                      ? 'flight-warning'
                      : 'flight-hit'
                  }
                >
                  {state || (idle ? path + ' · 等待连接' : '按规则分流')}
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
                          <em>{route.count} 条</em>
                          {route.line ? (
                            <>
                              <b>{route.line.name}</b> ·{' '}
                              <LivePath
                                line={route.line}
                                recorded={route.recorded}
                              />
                            </>
                          ) : masked &&
                            !['本地直连', '已拦截', '内核未提供路径'].includes(
                              route.path,
                            ) ? (
                            '普通代理'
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
                title={'确认后将 ' + name + ' 的新连接绑定到' + bindTo.name}
              >
                整个应用使用{bindTo.name}
              </Button>
            )}
          </div>
        ))}
      {list.length > 4 && (
        <Button size="small" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起应用' : '展开全部 ' + list.length + ' 个应用'}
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
            <b>为应用指定出口</b>
            <small>选择进程并绑定专线。应用联网后可在这里查看路径。</small>
          </div>
          <ChevronRightRounded />
        </button>
      )}
    </div>
  )
}

const DEMO_CORRIDORS = [
  {
    id: 'demo-us',
    label: '美区 Claude · 免VPS两跳',
    from: '香港',
    to: '洛杉矶',
    port: 18101,
    desc: '本机 → 香港节点 → 美国静态住宅 IP，专供 ChatGPT / Claude / Cursor',
  },
  {
    id: 'demo-uk',
    label: '英区 TikTok · :18102',
    from: '东京',
    to: '伦敦',
    port: 18102,
    desc: '独立端口映射给 AdsPower / 比特浏览器，多账号绝对隔离防关联',
  },
  {
    id: 'demo-de',
    label: '德区 Stripe · :18105',
    from: '新加坡',
    to: '法兰克福',
    port: 18105,
    desc: '搭配风控关联域名与 QUIC 阻断，稳定守护跨境收款与独立站后台',
  },
] as const

function PurityScoreRing({
  score,
  letter,
}: {
  score?: number
  letter?: string
}) {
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
          {hasScore ? letter : '待测'}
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
            {score}分
          </Typography>
        )}
      </Box>
    </Box>
  )
}

function FirstRun() {
  const navigate = useNavigate()
  const [activeId, setActiveId] = useState<string>(DEMO_CORRIDORS[0].id)
  const active =
    DEMO_CORRIDORS.find((item) => item.id === activeId) ?? DEMO_CORRIDORS[0]
  const mapRoutes: MapArcItem[] = DEMO_CORRIDORS.map((item) => ({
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
      title: '从加密备份恢复',
      text: '恢复以前保存的专线、端口池与分流设置',
      href: '/fixed-ip?restore=1',
    },
    {
      icon: <FileDownloadOutlined />,
      title: '从原版 Clash Verge 导入订阅',
      text: '只读迁移本机订阅，完全保留原版文件',
      href: '/profile?import=verge',
    },
    {
      icon: <LinkRounded />,
      title: '直接粘贴订阅链接',
      text: '导入机场订阅或添加本地 YAML 配置',
      href: '/profile?import=url',
    },
    {
      icon: <LanguageRounded />,
      title: '查看精选服务商推荐',
      text: '稳定、高性价比、国内支付友好的住宅 IP 与 VPS',
      href: '/resources',
    },
  ]
  return (
    <>
      <section className="v2-hero-radar" aria-label="全球固定 IP 航线预览">
        <div className="v2-map-stage">
          <div className="v2-map-overlay-top">
            {DEMO_CORRIDORS.map((item) => (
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
              航线示例：{active.from}中转 → {active.to}住宅出口 · {active.desc}
            </span>
            <Button size="small" onClick={() => void navigate('/?demo=1')}>
              进入多 IP 完整演示 ›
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
                label="免 VPS · 精确锁定"
              />
            </Stack>
            <Typography variant="h6" sx={{ fontWeight: 750, lineHeight: 1.3 }}>
              开启你的第一条纯净固定住宅 IP 专线
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>
              无需购买跳板 VPS，直接用现有机场订阅连接静态住宅代理；内置精确 IP 锁定暂停、五项纯净度体检、规则模拟、7×24 可用率监控、Claude Code 防封套件与多端口指纹浏览器矩阵。
            </Typography>
          </Stack>
          <Stack spacing={1}>
            <Button
              variant="contained"
              fullWidth
              onClick={() => void navigate('/fixed-ip?mode=novps')}
            >
              免 VPS 极简两跳 · 立即配置
            </Button>
            <Button
              variant="outlined"
              fullWidth
              startIcon={<PlaylistAddRounded fontSize="small" />}
              onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
            >
              批量粘贴住宅 IP 建端口池
            </Button>
          </Stack>
        </div>
      </section>

      <div className="v2-first-run-grid">
        <button
          type="button"
          className="v2-start-card recommended"
          onClick={() => void navigate('/fixed-ip?mode=novps')}
        >
          <Chip
            size="small"
            color="primary"
            label="小白推荐 · 零 VPS 成本"
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>免 VPS 极简两跳专线</b>
          <small>
            订阅节点直连账密静态住宅 IP，自动配置 AI / 社媒 / 风控分流与 QUIC 阻断。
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
            label="跨境 / 矩阵玩家"
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>批量住宅 IP → 连续独立端口</b>
          <small>
            一次粘贴多条住宅 IP，自动顺延分配本机/局域网端口，一键导出给 AdsPower 与比特浏览器。
          </small>
        </button>
        <button
          type="button"
          className="v2-start-card"
          onClick={() => void navigate('/fixed-ip?mode=three')}
        >
          <Chip
            size="small"
            variant="outlined"
            label="高阶白名单架构"
            sx={{ alignSelf: 'flex-start' }}
          />
          <b>三跳独享跳板 VPS</b>
          <small>
            支持内置 SSH 一键部署 GOST 跳板，完美适配 IP 白名单免密住宅代理。
          </small>
        </button>
      </div>

      <div className="flight-section">
        <div className="flight-title">
          <h3>快捷迁移与资源</h3>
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
  openApp: (name?: string) => void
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
  const lockBaselinePurity = isPuritySnapshotValidForLine(
    rawCachedPurity,
    line,
    {
      requireConfirmed: true,
      maxAgeMs: PURITY_BASELINE_MAX_AGE_MS,
    },
  )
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
  const [confirmingSwap, setConfirmingSwap] = useState(false)
  const { data: drift } = useExitDriftSummary(line.id)
  const { byLineId: lockPauses, mutate: mutateLockPauses } =
    useFixedIpLockPauses()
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
      void updateFixedIpLockPause({ profileId: line.id, paused: false }).catch(
        () => {},
      )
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
        label: '已锁定暂停',
      }
    : lineEnforcementError
      ? {
          badgeClass: 'v2-badge v2-badge-rose',
          chipColor: 'error',
          label: '阻断未生效',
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
              label: '出口偏离',
            }
          : liveLockEval?.status === 'unknown'
            ? {
                badgeClass: 'v2-badge v2-badge-amber',
                chipColor: 'warning',
                label: '地区未知',
              }
            : verificationFailed
              ? {
                  badgeClass: 'v2-badge v2-badge-amber',
                  chipColor: 'warning',
                  label: '待核验',
                }
              : {
                  badgeClass: 'v2-badge v2-badge-emerald',
                  chipColor: 'success',
                  label: lockModeShortLabel(line.exitLockMode),
                }
  const reason = !configured
    ? '专线设置已保留，确认后启用。'
    : verdict.issue || verdict.fallback
      ? verdict.warning
      : unsafe
        ? line.firstHopRegion || line.firstHopPool?.length
          ? '所选范围没有可用的中转节点，已阻止直连出口。'
          : directSelected
            ? '「' +
              (masked ? '当前入口' : line.firstHopTarget) +
              '」当前选中 DIRECT，已阻止直连。请改选地区或具体节点。'
            : '原入口缺失或可能切至直连，已阻止直连。请改选地区或具体节点。'
        : !ruleMode
          ? '当前模式不使用专线的应用和网站规则。请在顶部切回规则模式。'
          : health.reason ||
            (error && (masked ? '出口核验失败，请重新实测' : error)) ||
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
              ? `${lockEval.reason}（正在等待内核确认暂停）`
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
                note: `阻断未生效：${msg}`,
              })
              showNotice.error(`「${line.name}」阻断未生效：${msg}`)
            }
          } else if (
            lockPause &&
            canAutoResumeLock(lockEval, liveSample, lockPause)
          ) {
            await updateFixedIpLockPause({ profileId: line.id, paused: false })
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
      recordLineHealthSample(line.id, {
        probeId,
        ts: failNow,
        ok: false,
        kind: 'fail',
        note: detail,
      })
      showNotice.error(`五项纯净度体检失败：${detail}`)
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
      showNotice.success('已一键开启四重防泄漏护盾（严格防串、QUIC 阻断、Anthropic IPv6 与内核 IPv6 关闭）')
    } catch (err) {
      showNotice.error(`加固失败：${errorDetail(err)}`)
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
            : cached?.confirmed
              ? 'ok'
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
    enabled,
    enforcementFailures,
    health.tone,
    line.id,
    location,
    lockPauses,
    node,
    placeRev,
  ])

  const modeBadgeLabel = line.skipVpsHop
    ? line.useThreeHop
      ? '免 VPS 极简两跳'
      : '直连静态住宅'
    : line.useThreeHop
      ? '三跳白名单'
      : '直连跳板两跳'

  const displayIp = isValidating
    ? '检测中…'
    : !configured
      ? '已暂停'
      : unsafe
        ? '入口不可用'
        : sample?.exitIp
          ? masked
            ? '•••.•••.•••.•••'
            : sample.exitIp
          : error
            ? '未取得地址'
            : effectiveCachedPurity?.exitIp
              ? masked
                ? '•••.•••.•••.•••'
                : effectiveCachedPurity.exitIp
              : '尚未检测'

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

  const handleConfirmSwapAndResume = async () => {
    if (!configForExport || !lockPause) return
    const nextIp = lockPause.observedIp || sample?.exitIp || cachedPurity?.exitIp
    const nextRegion =
      lockPause.observedRegion || extractExitRegion(location) || line.lockedExitRegion
    setConfirmingSwap(true)
    try {
      const next: FixedIpConfig =
        line.id === 'main'
          ? {
              ...configForExport,
              lockedExitIp: nextIp ?? configForExport.lockedExitIp,
              lockedExitRegion: nextRegion ?? configForExport.lockedExitRegion,
            }
          : {
              ...configForExport,
              extraProfiles: configForExport.extraProfiles.map((p) =>
                p.id === line.id
                  ? {
                      ...p,
                      lockedExitIp: nextIp ?? p.lockedExitIp,
                      lockedExitRegion: nextRegion ?? p.lockedExitRegion,
                    }
                  : p,
              ),
            }
      const saved = await saveFixedIpConfig(next)
      if (nextIp) {
        reference.save(nextIp)
        if (cachedPurity?.exitIp && cachedPurity.exitIp !== nextIp) {
          invalidateCachedPurity(line.id)
        }
      }
      await Promise.all([
        mutateConfig(saved, false),
        mutateLockPauses(),
      ])
      showNotice.success(`已确认新出口并恢复「${line.name}」`)
    } catch (err) {
      showNotice.error(`恢复专线失败：${errorDetail(err)}`)
    } finally {
      setConfirmingSwap(false)
    }
  }

  return (
    <section aria-label="固定专线驾驶舱">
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
                重新检测
              </Button>
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                loading={confirmingSwap}
                onClick={() => void handleConfirmSwapAndResume()}
              >
                确认更换出口
              </Button>
              <Button
                size="small"
                color="inherit"
                onClick={() => void navigate('/resources?cat=residential')}
              >
                检查服务商
              </Button>
            </Stack>
          }
        >
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            已暂停「{line.name}」· 出口与{lockModeShortLabel(line.exitLockMode)}基准不一致，受保护应用与独立端口已暂停联网
          </Typography>
          <Typography variant="caption" sx={{ display: 'block', mt: 0.25 }}>
            {masked
              ? '已隐藏公网地址；请重新检测或确认更换基准后恢复。'
              : lockPause.expectedIp && lockPause.observedIp
                ? `原锁定出口：${lockPause.expectedIp} → 实测新出口：${lockPause.observedIp}`
                : lockPause.expectedRegion && lockPause.observedRegion
                  ? `原锁定地区：${regionDisplayName(lockPause.expectedRegion)} → 实测地区：${regionDisplayName(lockPause.observedRegion)}`
                  : lockPause.reason}
          </Typography>
        </Alert>
      )}
      {!lockPause && reason && (
        <div className="line-note" role="status" style={{ marginTop: 0, marginBottom: 10 }}>
          <span>
            {masked && verdict.fallback
              ? verdict.policyText + '。下方实测仅适用于原住宅代理。'
              : reason}
          </span>
          {unsafe ? (
            <Button
              size="small"
              variant="contained"
              onClick={() => configure('airport')}
            >
              重选中转入口
            </Button>
          ) : !configured ? (
            <Button size="small" onClick={() => configure('all')}>
              检查并启用
            </Button>
          ) : (
            (!!error || health.tone === 'bad') && (
              <Button size="small" onClick={showLines}>
                检查专线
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
                保护应用：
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
              {count ? `${count} 条网站规则` : '按规则 / 独立端口保护'}
            </Typography>
          )}
          {apps.business.misses > 0 && (
            <Chip
              size="small"
              color="error"
              label={`${apps.business.misses} 条连接未命中`}
              onClick={() => openApp()}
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
                  ? `${assetExpirySummary.expiredCount} 项资源过期`
                  : `${assetExpirySummary.expiringCount} 项临期`
              }
              onClick={() => void navigate('/resources?cat=assets')}
              sx={{ height: 20, fontSize: 11, cursor: 'pointer', fontWeight: 700 }}
            />
          )}
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary">
            {sample?.checkedAt
              ? `实测于 ${new Date(sample.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : cachedPurity?.checkedAt
                ? `上次体检 ${new Date(cachedPurity.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : '尚未实测'}
          </Typography>
          <span className="line-health" data-tone={health.tone}>
            {health.label}
          </span>
        </Stack>
      </div>

      {/* HERO SECTION: Full-Width Live Global IP Route Map + Floating Telemetry Card */}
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
                    ? '直连住宅代理'
                    : '两跳 · 本机直连 VPS'
                  : unsafe
                    ? '配置路径未接通'
                    : masked
                      ? '订阅入口已隐藏'
                      : (auto?.status ??
                        (upstream && upstream !== node
                          ? '策略组 · ' + upstream
                          : modeBadgeLabel))}
              </span>
              {!unsafe && (
                <Button size="small" onClick={() => configure('airport')}>
                  {line.useThreeHop ? '切换中转' : '改用订阅中转'}
                </Button>
              )}
              <Button size="small" onClick={showNodes}>
                日常代理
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
                            ? `历史归属：${historicalLocation}（本次未返回地区）`
                            : liveLockEval?.status === 'unknown'
                              ? '本次未返回地区'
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
                      ? `本次核验失败 · 上次历史记录：${masked ? '已隐藏' : [effectiveCachedPurity.location, effectiveCachedPurity.isp].filter(Boolean).join(' · ')}`
                      : '本次出口核验失败，请检查网络与代理状态'
                    : effectiveCachedPurity
                      ? [
                          masked ? '' : effectiveCachedPurity.location,
                          masked ? '' : effectiveCachedPurity.isp,
                          '上次体检',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : configured && !unsafe
                        ? '点击下方按钮实测当前出口 IP 并自动定位地图'
                        : '启用专线后即可实测出口与定位地图'}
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
                    ? '上次体检评分（本次未核实）'
                    : effectiveCachedPurity
                      ? 'IP 纯净度评分'
                      : '尚未做五项纯净度体检'}
                </Typography>
                <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {effectiveCachedPurity?.isDualIsp && (
                    <Chip
                      size="small"
                      color={verificationFailed ? 'default' : 'success'}
                      variant={verificationFailed ? 'outlined' : 'filled'}
                      icon={<VerifiedUserRounded fontSize="small" />}
                      label={
                        verificationFailed ? '上次为双 ISP' : '双 ISP 真家宽'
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
                        ? '本次未核实'
                        : (stability?.label ?? '尚未检测')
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
                {sample ? '重新实测' : '实测出口 IP'}
              </Button>
              <Button
                variant="outlined"
                size="small"
                fullWidth
                loading={runningPurity}
                disabled={!configured || !usable || !available}
                onClick={() => void handleRunPurityCheck()}
              >
                五项体检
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
                  浏览器验证出口（IP / WebRTC）
                </Button>
              </Stack>
            )}
          </Stack>
        </div>
      </div>

      {/* V2.3 FOUR QUICK-ACTION CARDS */}
      <div className="v2-quick-grid" aria-label="AnchorIP 快捷工具">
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
            <strong>五项纯净度体检</strong>
            <small>住宅 ASN / 双 ISP · 生成脱敏 PNG 图</small>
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
            <strong>终端 / Claude 防封</strong>
            <small>一键隔离终端 · Pre-flight 防封 Hook</small>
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
            <strong>多设备同出口</strong>
            <small>小火箭扫码 · Clash Party · FlClash</small>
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
            <strong>批量住宅端口池</strong>
            <small>一键导 AdsPower / 比特浏览器清单</small>
          </div>
        </button>
      </div>

      {/* FOUR-SHIELD ANTI-LEAK STATUS STRIP */}
      <div className="v2-shield-bar" aria-label="四重防泄漏护盾">
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="caption" sx={{ fontWeight: 700, mr: 0.5 }}>
            四重防泄漏护盾
          </Typography>
          <Chip
            size="small"
            variant="outlined"
            color={shieldStrict ? 'success' : 'warning'}
            icon={shieldStrict ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={shieldStrict ? '严格防串 IP' : protectionLabel(line)}
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldQuic ? 'success' : 'warning'}
            icon={shieldQuic ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={shieldQuic ? 'QUIC 阻断 (UDP/443)' : 'QUIC 未阻断'}
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldAnthropicV6 ? 'success' : 'warning'}
            icon={shieldAnthropicV6 ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={shieldAnthropicV6 ? 'Anthropic IPv6 防502' : 'Anthropic IPv6 未拦截'}
          />
          <Chip
            size="small"
            variant="outlined"
            color={shieldIpv6Off ? 'success' : 'warning'}
            icon={shieldIpv6Off ? <CheckCircleOutlineRounded /> : <WarningAmberRounded />}
            label={shieldIpv6Off ? '内核 IPv6 已关' : 'IPv6 已开启'}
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
                  ? `${assetExpirySummary.expiredCount} 项资源已过期`
                  : `${assetExpirySummary.expiringCount} 项资源 7 天内到期`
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
              一键全开加固
            </Button>
          )}
          <Button
            size="small"
            startIcon={<AltRouteRounded fontSize="small" />}
            onClick={() => void navigate('/rules')}
          >
            查询怎么走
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
            管理专线 ›
          </Button>
        </Stack>
      </div>

      {configured && (
        <div className="line-scope">
          <span>本线范围</span>
          <button
            type="button"
            onClick={() =>
              void navigate(
                primary ? '/fixed-ip?tab=rules' : '/fixed-ip?tab=multi',
              )
            }
          >
            {count === undefined ? '查看网站规则' : count + ' 条网站规则'}
          </button>
          <button
            type="button"
            onClick={() =>
              void navigate(
                primary ? '/fixed-ip?tab=apps' : '/fixed-ip?tab=multi',
              )
            }
          >
            {apps.bound} 个整应用绑定
          </button>
          {apps.mixed > 0 ? (
            <button
              className={apps.business.misses ? 'scope-warning' : undefined}
              type="button"
              onClick={() =>
                openApp(apps.rows.find((r) => r.outlets.size > 1)?.name)
              }
            >
              {apps.mixed} 个应用
              {apps.business.misses ? '使用多个出口' : '按规则分流'}
            </button>
          ) : (
            !apps.bound && <small>仅按规则或独立端口保护</small>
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
                住宅 IP 五项纯净度体检 · {line.name}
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
                正在通过「{line.name}」执行双源出口核验与 ipapi.is 五项纯净度特征检测…
              </Typography>
            </Stack>
          ) : liveReport ? (
            <ChainDiagnosticPanel
              report={liveReport}
              lineName={line.name}
              diagnostics={diagnostics}
              lockPause={lockPause ?? undefined}
            />
          ) : cachedPurity?.intel ? (
            <ChainDiagnosticPanel
              report={{
                stages: [],
                exitIntel: cachedPurity.intel,
                overallOk: cachedPurity.confirmed,
                summary: '上次体检缓存结果',
              }}
              lineName={line.name}
              diagnostics={diagnostics}
              lockPause={lockPause ?? undefined}
            />
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              点击下方「重新体检」发起实时五项住宅纯净度检测。
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setPurityDialogOpen(false)}>关闭</Button>
          <Button
            variant="contained"
            loading={runningPurity}
            onClick={() => void handleRunPurityCheck()}
          >
            重新体检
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
  openApp: (name?: string) => void
  showLines: () => void
  showNodes: () => void
}) {
  const navigate = useNavigate()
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
    chosen === 'DIRECT' ? '本地直连' : chosen || current?.name || '未选择节点'
  if (configError)
    return (
      <div className="line-note" role="alert">
        <span>
          无法读取专线设置，原文件已保留。请前往恢复中心检查可用备份。
        </span>
        <Button onClick={() => void navigate('/settings?recovery=1')}>
          打开恢复中心
        </Button>
      </div>
    )
  if ((!profiles && !error) || isLoading)
    return <div className="flight-hero flight-loading">读取线路…</div>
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
      查看线路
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
              ? '内核未运行'
              : (currentMode === 'rule'
                  ? '规则模式'
                  : currentMode === 'global'
                    ? '全局模式'
                    : currentMode === 'direct'
                      ? '直连模式'
                      : '模式待确认') +
                ' · ' +
                (verge?.enable_tun_mode
                  ? 'TUN 已开'
                  : indicator
                    ? '系统代理已开'
                    : '系统接管未开')
          }
          view={ready && !isProxyViewError ? proxyView : undefined}
          controls={choose}
        />
      ) : (
        <>
          <section className="v2-hero-radar" aria-label="订阅代理与全球航线概览">
            <div className="v2-map-stage">
              <div className="v2-map-overlay-top">
                <span className="v2-map-pill" aria-pressed="true">
                  日常订阅 · {masked ? '节点已隐藏' : title}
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
                        ? '当前订阅节点地区待检测 · 未配置固定专线'
                        : undefined
                    }
                  />
                )
              })()}
              <div className="v2-map-footer-bar">
                <span>
                  {currentMode === 'global'
                    ? '全局代理'
                    : currentMode === 'direct'
                      ? '直连模式'
                      : group
                        ? '默认规则 · ' + group
                        : '当前订阅'}
                  {!masked && current?.name && ' · ' + current.name}
                </span>
                <Button size="small" onClick={showNodes}>
                  切换日常节点 ›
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
                        ? '内核未就绪'
                        : activeMode
                          ? verge?.enable_tun_mode
                            ? 'TUN 已启用'
                            : '系统代理已启用'
                          : '仅独立端口模式'
                    }
                  />
                  <Chip size="small" color="primary" variant="outlined" label="未配固定 IP" />
                </Stack>
                <Typography variant="h6" sx={{ fontWeight: 750, lineHeight: 1.3 }}>
                  {masked ? '地址已隐藏' : title}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                  当前仅使用普通订阅节点。添加一条静态住宅 IP（免 VPS 两跳 1 分钟即可完成），即可锁定纯净出口并解锁五项纯净度体检、终端防封与指纹浏览器端口池。
                </Typography>
              </Stack>
              <Stack spacing={1}>
                <Button
                  variant="contained"
                  fullWidth
                  onClick={() => void navigate('/fixed-ip?mode=novps')}
                >
                  免 VPS 极简两跳 · 配置固定 IP
                </Button>
                <Button
                  variant="outlined"
                  fullWidth
                  startIcon={<PlaylistAddRounded fontSize="small" />}
                  onClick={() => void navigate('/fixed-ip?tab=multi&batch=1')}
                >
                  批量导入住宅 IP 建端口池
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
                <strong>免 VPS 极简两跳</strong>
                <small>订阅直连账密住宅 IP · 零 VPS 成本</small>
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
                <strong>批量住宅端口池</strong>
                <small>自动顺延端口 · 导 AdsPower / 比特</small>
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
                <strong>AI / 社媒 / 风控规则库</strong>
                <small>内置 Stripe / Persona 风控防关联规则</small>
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
                <strong>精选住宅 IP 与 VPS</strong>
                <small>稳定、平价、国内支付友好服务商</small>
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
          订阅与默认策略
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
                ? '独立端口'
                : '端口 ' + l.localPort
              : '规则分流'}
          </MenuItem>
        ))}
        <MenuItem onClick={() => void navigate('/fixed-ip?tab=multi')}>
          <AddRounded fontSize="small" /> 添加地区专线
        </MenuItem>
      </Menu>
      {configured.length > 1 && (
        <RouteTabs lines={configured} selected={line?.id} select={select} />
      )}
      {!line && (
        <div className="flight-links">
          <Button onClick={showNodes}>
            {current ? '日常代理与订阅' : '导入订阅'}
          </Button>
          <Button onClick={showLines}>专线状态与出口检测</Button>
          <Button onClick={() => void navigate('/fixed-ip?tab=multi')}>
            多 IP 与端口
          </Button>
        </div>
      )}
      <ProcessList
        selected={config?.enabled && currentMode === 'rule' ? line : undefined}
        lines={
          config?.enabled ? lines : lines.map((l) => ({ ...l, enabled: false }))
        }
        open={openApp}
      />
    </>
  )
}
