import {
  AddRounded,
  ChevronRightRounded,
  ExpandMoreRounded,
  FileDownloadOutlined,
  HubOutlined,
  ImportExportRounded,
  LanguageRounded,
  LinkRounded,
} from '@mui/icons-material'
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Menu,
  MenuItem,
  Stack,
} from '@mui/material'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import { ExitFamilyCheck } from '@/components/fixed-ip/exit-family-check'
import { protectionLabel } from '@/components/fixed-ip/line-evidence'
import {
  autoEntry,
  memberName,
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
import { ProtectionCheck } from '@/components/fixed-ip/protection-check'
import {
  protectedApps,
  websiteCount,
} from '@/components/fixed-ip/protection-scope'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData, useRulesData } from '@/providers/app-data-context'
import {
  getFixedIpConfig,
  getFixedIpPresetCatalog,
  type FixedIpConfig,
} from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  configuredLines,
  connectionOutbound,
  connectionPort,
  indexLines,
  isExitCheck,
  residentialLine,
} from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'
import { processKey } from '@/utils/process-bindings'
import {
  classifyConnectionChains,
  isAuthorizedBackup,
} from '@/utils/traffic-classifier'

import { DispatchIcon } from './application-dispatch'
import { LinePower } from './fixed-ip-status-card'
import type { RouteDemo } from './route-demo'
import { inferPlace, type Place } from './route-geo'
import { LabeledRoute, RouteLocationEditor } from './route-locations'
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
  const { blockedLines, requestBinding, dialog } = useProcessBinding(
    lines,
    masked,
  )
  return (
    <>
      <ProcessRows
        bindTo={
          selected?.enabled &&
          !blockedLines.has(selected.id) &&
          [...indexLines(lines).values()].some((l) => l.id === selected.id)
            ? selected
            : undefined
        }
        onBind={requestBinding}
        blockedLines={blockedLines}
        lines={lines}
        open={open}
        connections={data.activeConnections}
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
}: {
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
  type Path = { line?: Line; path: string; count: number }
  const byApp = new Map<
    string,
    {
      name: string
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
    const prev = group.routes.get(leaf)
    if (prev) prev.count++
    else group.routes.set(leaf, { line, path: pathLabel, count: 1 })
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
      const summary = hits + '/' + count + ' 命中专线'
      return {
        state: demo
          ? ''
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
          点击应用查看分流原因。应用按已有连接统计，IP 为线路单独实测。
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
                    state.startsWith('备用') ||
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
                    .map(([leaf, route]) => (
                      <span key={leaf} className="app-path">
                        <span className="app-hops">
                          <em>{route.count} 条</em>
                          {route.line ? (
                            <>
                              <b>{route.line.name}</b> ·{' '}
                              <LivePath line={route.line} />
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
                        <ExitLabel line={route.line} outbound={leaf} />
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

const samples = [
  ['东京', '洛杉矶'],
  ['香港', '阿姆斯特丹'],
  ['洛杉矶', '亚特兰大'],
]
function RouteExamples({
  close,
  pair,
  setPair,
}: {
  close: () => void
  pair: string[]
  setPair: (pair: string[]) => void
}) {
  const navigate = useNavigate()
  return (
    <Dialog fullWidth maxWidth="sm" open onClose={close}>
      <DialogTitle>多地区专线示例</DialogTitle>
      <DialogContent>
        <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap' }} spacing={1}>
          {samples.map((item) => (
            <Button
              key={item[0]}
              size="small"
              variant={pair === item ? 'contained' : 'text'}
              onClick={() => setPair(item)}
            >
              {item.join(' → ')}
            </Button>
          ))}
        </Stack>
        <div className="route-example">
          <RouteMap
            active
            from={inferPlace(pair[0])}
            to={inferPlace(pair[1])}
          />
        </div>
        每条专线可单独指定节点、跳板
        VPS、住宅代理和本地端口。这里仅展示地区示例，不会连接服务器。
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>关闭</Button>
        <Button
          variant="contained"
          onClick={() => void navigate('/fixed-ip?step=airport')}
        >
          设置固定 IP
        </Button>
      </DialogActions>
    </Dialog>
  )
}
function FirstRun() {
  const navigate = useNavigate()
  const [pair, setPair] = useState(samples[0])
  const [examples, setExamples] = useState(false)
  const steps = [
    {
      icon: <ImportExportRounded />,
      title: '从加密备份恢复',
      text: '恢复以前保存的专线与分流设置',
      href: '/fixed-ip?restore=1',
    },
    {
      icon: <FileDownloadOutlined />,
      title: '从 Clash Verge 导入',
      text: '只读迁移本机订阅，保留原版文件',
      href: '/profile?import=verge',
    },
    {
      icon: <LinkRounded />,
      title: '使用订阅链接',
      text: '导入机场订阅或添加本地配置',
      href: '/profile?import=url',
    },
    {
      icon: <LanguageRounded />,
      title: '查看服务商推荐',
      text: '选择机场、跳板 VPS 或住宅 IP',
      href: '/resources',
    },
  ]
  return (
    <>
      <section className="flight-hero">
        <RouteMap from={inferPlace(pair[0])} to={inferPlace(pair[1])} />
        <button
          type="button"
          className="flight-sample"
          onClick={() => setExamples(true)}
        >
          示例航线 ↗
        </button>
        <div className="flight-copy">
          <span className="flight-status">尚未配置</span>
          <h2>设置第一条固定专线</h2>
          <p>准备跳板和住宅代理，按网站或整个应用分配出口。</p>
          <div className="flight-controls">
            <Button
              variant="contained"
              onClick={() => void navigate('/fixed-ip?step=airport')}
            >
              开始配置
            </Button>
            <Button onClick={() => void navigate('/profile')}>
              只使用订阅
            </Button>
          </div>
        </div>
      </section>
      <div className="flight-section">
        <div className="flight-title">
          <h3>开始设置</h3>
          <Button size="small" onClick={() => void navigate('/?demo=1')}>
            体验多 IP
          </Button>
          <Button size="small" onClick={() => setExamples(true)}>
            多地区示例
          </Button>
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
      {examples && (
        <RouteExamples
          pair={pair}
          setPair={setPair}
          close={() => setExamples(false)}
        />
      )}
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
  const { masked } = useRoutePrivacy()
  const {
    response: { data },
  } = useConnectionData({ enabled })
  const { data: catalog } = useSWR(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const apps = protectedApps(line, lines, data.activeConnections)
  const count = websiteCount(line, catalog, excluded)
  const {
    sample: measured,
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
  const [more, setMore] = useState(false)
  const configured =
    enabled && line.enabled && !!line.vps.server && !!line.residential.server
  const primary = line.id === 'main'
  const configure = (step: string) =>
    void navigate(
      primary
        ? step === 'airport' && configured
          ? '/proxies?purpose=entry'
          : '/fixed-ip?step=' + step
        : '/fixed-ip?tab=multi',
    )
  const jump = outbound && routes?.dialers[outbound]
  const upstream = jump && routes?.dialers[jump]
  const auto =
    line.useThreeHop && (line.firstHopRegion || line.firstHopPool?.length)
      ? autoEntry(view, line.firstHopRegion, line.firstHopPool, line.id)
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
  const expired = useSampleExpired(sample?.checkedAt)
  const verdict = useLineVerdict(line, outbound, view, ruleMode)
  const { policy, evidence } = verdict
  const location = sample?.location || ''
  const mismatch =
    !!sample &&
    !sample.matched &&
    /^(?:\d{1,3}\.){3}\d{1,3}$|:/.test(sample.expectedIp)
  const status = !configured
    ? '未启用'
    : policy.state === 'direct' ||
        policy.state === 'blocked' ||
        verdict.fallback
      ? verdict.policyText
      : unsafe
        ? '中转已阻断'
        : !view || pending
          ? '等候内核'
          : !ruleMode
            ? '规则分流未生效'
            : policy.state === 'pending'
              ? '规则出站待确认'
              : evidence.misses
                ? '应用未全部命中'
                : error
                  ? '检测失败'
                  : mismatch
                    ? '出口待核对'
                    : !sample
                      ? '住宅出口待实测'
                      : expired
                        ? '上次检测已过 5 分钟'
                        : !evidence.hits || evidence.waiting
                          ? '等待应用验证'
                          : sample.matched
                            ? '本线出口一致'
                            : '本线出口已测'
  const reason = !configured
    ? '专线设置已保留，确认后启用。'
    : verdict.issue || verdict.fallback
      ? verdict.warning
      : unsafe
        ? line.firstHopRegion || line.firstHopPool?.length
          ? '所选范围没有可用的中转节点，已阻止直连 VPS。'
          : directSelected
            ? '「' +
              (masked ? '当前入口' : line.firstHopTarget) +
              '」当前选中 DIRECT，已阻止直连 VPS。请改选地区或具体节点。'
            : '原入口缺失或可能切至直连，已阻止直连 VPS。请改选地区或具体节点。'
        : !ruleMode
          ? '当前模式不使用专线的应用和网站规则。请在顶部切回规则模式。'
          : mismatch
            ? '实测出口与住宅代理地址不同，请向服务商核对。'
            : error
              ? '本次查询失败，请检查入口节点、跳板及住宅代理。'
              : verdict.warning
  return (
    <section className="line-overview" aria-label="固定专线概览">
      <div className="line-toolbar">
        <h2>{line.name}</h2>
        <span
          className="line-health"
          data-tone={
            !configured
              ? 'neutral'
              : verdict.issue || (unsafe && !verdict.fallback) || error
                ? 'bad'
                : mismatch ||
                    policy.state !== 'primary' ||
                    evidence.misses ||
                    !evidence.hits ||
                    evidence.waiting ||
                    expired ||
                    !sample?.matched
                  ? 'warn'
                  : 'ok'
          }
          aria-live="polite"
        >
          {status}
        </span>
        <div className="line-commands">
          {controls}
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
            onClick={() => configure(configured ? 'all' : 'review')}
          >
            管理专线
          </Button>
          <Button
            size="small"
            aria-expanded={more}
            endIcon={<ExpandMoreRounded />}
            onClick={() => setMore(!more)}
          >
            更多
          </Button>
        </div>
      </div>
      {more && (
        <div className="line-more">
          {configured && (
            <Button
              size="small"
              onClick={() =>
                void navigate(
                  '/fixed-ip?step=review&diag=1&line=' +
                    encodeURIComponent(line.id),
                )
              }
              title="检查订阅中转、跳板、住宅出口和应用连接，访问外部 IP 查询服务"
            >
              专线体检
            </Button>
          )}
          <Button size="small" onClick={showNodes}>
            日常代理与订阅
          </Button>
          <Button size="small" onClick={showLines}>
            出口与诊断
          </Button>
          <Button
            size="small"
            onClick={() => void navigate('/fixed-ip?tab=multi')}
          >
            多 IP 与端口
          </Button>
          <RouteLocationEditor route={line} />
          <LinePower />
        </div>
      )}
      {reason && (
        <div className="line-note" role="status">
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
            <Button size="small" onClick={() => configure('review')}>
              检查并启用
            </Button>
          ) : (
            (!!error || mismatch) && (
              <Button size="small" onClick={showLines}>
                检查专线
              </Button>
            )
          )}
        </div>
      )}
      <div className="line-board">
        <div className="flight-chain">
          <RouteTrack steps={steps} blocked={unsafe} />
          <div className="line-transport">
            {!unsafe && (
              <Button size="small" onClick={() => configure('airport')}>
                {line.useThreeHop ? '选择中转节点' : '改用订阅中转'}
              </Button>
            )}
            <span>
              {!line.useThreeHop
                ? '两跳 · 本机直连 VPS'
                : unsafe
                  ? '三跳 · 配置路径未接通'
                  : masked
                    ? '订阅入口已隐藏'
                    : (auto?.status ??
                      (upstream && upstream !== node
                        ? '策略组 · ' + upstream
                        : '三跳 · 订阅中转'))}
            </span>
          </div>
        </div>
        <div className="line-exit-area">
          <LabeledRoute route={line} node={node ?? ''}>
            {(from, to) => (
              <div className="line-number">
                <div className="line-reading">
                  <small>
                    {verdict.issue || verdict.fallback
                      ? '本线住宅实测 · 非当前规则出口'
                      : expired
                        ? '上次检测 · 建议复测'
                        : '住宅出口实测'}
                  </small>
                  <strong data-read={!!sample} aria-live="polite">
                    {isValidating
                      ? '检测中…'
                      : masked && sample
                        ? '••••••'
                        : (sample?.exitIp ??
                          (unsafe
                            ? '入口不可用'
                            : error
                              ? '未取得地址'
                              : !configured
                                ? '已暂停'
                                : '尚未检测'))}
                  </strong>
                  <span>
                    {sample
                      ? [
                          masked ? '' : location,
                          sample.latencyMs + ' ms',
                          new Date(sample.checkedAt).toLocaleTimeString(),
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : configured && !unsafe
                        ? '请通过当前路径重新核对公网 IP'
                        : unsafe
                          ? '重选中转入口后可检测'
                          : '启用专线后可检测'}
                  </span>
                </div>
                {(from || to || location) && !unsafe && !masked && (
                  <RouteMap
                    from={from}
                    to={inferPlace(location) ?? to}
                    active={
                      !!sample &&
                      !expired &&
                      !mismatch &&
                      policy.state === 'primary'
                    }
                  />
                )}
              </div>
            )}
          </LabeledRoute>
          {configured && (
            <div className="line-check">
              <Button
                variant="contained"
                size="small"
                loading={isValidating}
                disabled={!usable || !available}
                title="通过此专线访问外部 IP 查询服务"
                onClick={() => void check().catch(() => {})}
              >
                {sample ? '重新实测' : '实测出口'}
              </Button>
              <MonitorToggle
                port={line.localPort}
                profileId={primary ? undefined : line.id}
                compact
              />
            </div>
          )}
        </div>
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
              className="scope-warning"
              type="button"
              onClick={() =>
                openApp(apps.rows.find((r) => r.outlets.size > 1)?.name)
              }
            >
              {apps.mixed} 个应用使用多个出口
            </button>
          ) : (
            !apps.bound && <small>仅按规则或独立端口保护</small>
          )}
        </div>
      )}
      {configured && <LineVerdict result={verdict} />}
      <div className="line-facts">
        <span>
          {network} · {protectionLabel(line)}
        </span>
        {configured && (
          <ExitFamilyCheck profileId={primary ? undefined : line.id} />
        )}
      </div>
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
  const lines = configuredLines(config)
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
        <section className="flight-hero">
          <RouteMap to={inferPlace(chosen)} />
          <div className="flight-copy">
            <span className={'flight-status' + (activeMode ? ' online' : '')}>
              {!ready
                ? '内核未就绪'
                : activeMode
                  ? verge?.enable_tun_mode
                    ? 'TUN 已启用'
                    : '系统代理已启用'
                  : '仅本地代理'}
            </span>
            <h2>{masked ? '地址已隐藏' : title}</h2>
            <p>
              {currentMode === 'global'
                ? '全局代理'
                : currentMode === 'direct'
                  ? '直连模式'
                  : group
                    ? '默认规则'
                    : '当前订阅'}
              {!masked && current?.name && ' · ' + current.name}
            </p>
            <div className="flight-controls">
              {configured.length ? (
                choose
              ) : (
                <Button variant="contained" onClick={showNodes}>
                  切换节点
                </Button>
              )}
              <Button onClick={() => void navigate('/fixed-ip?step=airport')}>
                设置固定 IP
              </Button>
            </div>
          </div>
        </section>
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
