import {
  AddRounded,
  ChevronRightRounded,
  ExpandMoreRounded,
  FileDownloadOutlined,
  HubOutlined,
  LanguageRounded,
  LinkRounded,
  RouteRounded,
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

import {
  autoEntry,
  configuredPath,
  useExitSample,
} from '@/components/fixed-ip/line-status'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData, useRulesData } from '@/providers/app-data-context'
import { getFixedIpConfig, type FixedIpConfig } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  configuredLines,
  connectionPort,
  endpointAddress,
  indexLines,
  residentialLine,
} from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'
import { classifyConnectionChains } from '@/utils/traffic-classifier'

import { DispatchIcon } from './application-dispatch'
import type { RouteDemo } from './route-demo'
import { inferPlace, type Place } from './route-geo'
import { LabeledRoute, RouteLocationEditor } from './route-locations'
import { RouteMap } from './route-map'
import { RouteTrack } from './route-track'

type Line = FixedIpConfig['extraProfiles'][number]
function memberName(view: ProxyViewV1 | undefined, name: string) {
  const seen = new Set<string>()
  while (view && name && !seen.has(name)) {
    seen.add(name)
    const group =
      view.global?.name === name
        ? view.global
        : view.groups.find((g) => g.name === name)
    if (!group?.now || group.type === 'LoadBalance') break
    name = group.now
  }
  return name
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
  return (
    <nav className="flight-lanes" aria-label="查看不同出口">
      {lines.map((l) => (
        <button
          type="button"
          aria-pressed={selected === l.id}
          key={l.id}
          onClick={() => select(l.id)}
          title={l.name + (l.localPort ? ' · 端口 ' + l.localPort : '')}
        >
          <span>{l.name.replace(/住宅专线$/, '') || l.name}</span>
          <small>{!l.enabled ? '暂停' : l.localPort || '规则'}</small>
        </button>
      ))}
    </nav>
  )
}

function LineAddress({ line }: { line: Line }) {
  const { data, error } = useExitSample({
    port: line.localPort,
    profileId: line.id === 'main' ? undefined : line.id,
  })
  const sample =
    line.localPort && data?.expectedIp === line.residential.server.trim()
      ? data
      : undefined
  const text =
    line.localPort && error
      ? '上次检测失败'
      : sample
        ? '上次 ' + sample.exitIp
        : '配置 ' + endpointAddress(line.residential)
  return (
    <span
      className="flight-address"
      title={
        sample && !error
          ? text + ' · ' + new Date(sample.checkedAt).toLocaleTimeString()
          : text
      }
    >
      {text}
    </span>
  )
}

function ProcessList({
  lines,
  open,
}: {
  lines: Line[]
  open: (process?: string) => void
}) {
  const {
    response: { data },
  } = useConnectionData({ enabled: true })
  return (
    <ProcessRows
      lines={lines}
      open={open}
      connections={data.activeConnections}
    />
  )
}

export function ProcessRows({
  lines,
  open,
  connections,
  demo,
}: {
  lines: Line[]
  open: (process?: string) => void
  connections: readonly IConnectionsItem[]
  demo?: RouteDemo
}) {
  const navigate = useNavigate()
  const byLeaf = indexLines(lines)
  const showExit = !!demo || byLeaf.size > 0
  const byApp = new Map<
    string,
    { name: string; paths: Set<string>; fixed: Set<Line>; bytes: number }
  >()
  for (const conn of connections) {
    if (conn.metadata.type === 'Inner') continue
    const port = connectionPort(conn.metadata)
    const name = (
      conn.metadata.process ||
      conn.metadata.processPath ||
      (port ? '独立端口 ' + port : '')
    )
      .split(/[\\/]/)
      .pop()
    if (!name) continue
    const key = name.toLowerCase()
    const group = byApp.get(key) ?? {
      name,
      paths: new Set<string>(),
      fixed: new Set<Line>(),
      bytes: 0,
    }
    const path = classifyConnectionChains(conn.chains)
    const line = residentialLine(conn, byLeaf)
    if (line) group.fixed.add(line)
    else
      group.paths.add(
        demo
          ? conn.chains[0]
          : !conn.chains.length
            ? '未知路径'
            : path.lane === 'direct'
              ? '本地直连'
              : path.lane === 'reject'
                ? '已拦截'
                : conn.chains[0],
      )
    group.bytes += conn.upload + conn.download
    byApp.set(key, group)
  }
  const active = [...byApp.values()].sort(
    (a, b) =>
      Number(!!b.fixed.size) - Number(!!a.fixed.size) || b.bytes - a.bytes,
  )
  const list = active.map(({ name, paths, bytes, fixed }) => ({
    fixed: [...fixed],
    name,
    path: [...[...fixed].map((line) => line.name), ...paths].join('、'),
    usage: parseTraffic(bytes).join(' '),
    idle: false,
  }))
  for (const line of lines) {
    for (const name of line.processNames) {
      const appName = name.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()
      if (!appName || byApp.has(appName.toLowerCase())) continue
      list.push({
        name: appName,
        path: line.name,
        usage: line.enabled ? '已绑定' : '已暂停',
        fixed: [line],
        idle: true,
      })
    }
  }
  return (
    <div className="flight-section">
      <div className="flight-title">
        <h3>应用分流</h3>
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
      {list.slice(0, 4).map(({ name, path, usage, fixed, idle }) => (
        <button
          key={name + '-' + path}
          className={showExit ? 'flight-app with-exit' : 'flight-app'}
          onClick={() => open(name)}
        >
          <DispatchIcon name={name} />
          <b title={name}>{name.replace(/\.exe$/i, '')}</b>
          <span title={path}>{path}</span>
          {showExit &&
            (demo ? (
              <span className="flight-address">
                {demo.lines.find((l) => l.name === path)?.exitIp}
              </span>
            ) : fixed.length ? (
              <span className="flight-addresses">
                {fixed.map((line) =>
                  idle ? (
                    <span className="flight-address" key={line.id}>
                      配置 {endpointAddress(line.residential)}
                    </span>
                  ) : (
                    <LineAddress key={line.id} line={line} />
                  ),
                )}
              </span>
            ) : (
              <span className="flight-address">
                {path === '已拦截' ? '无出口' : '未命中专线'}
              </span>
            ))}
          <small>{usage}</small>
          <ChevronRightRounded />
        </button>
      ))}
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
      icon: <RouteRounded />,
      title: '设置固定 IP',
      text: '连接跳板 VPS 和住宅代理，为应用分配独立出口',
      href: '/fixed-ip?step=airport',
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
          <h2>添加第一条线路</h2>
          <p>已有 Clash Verge 订阅可以直接迁移。</p>
          <div className="flight-controls">
            <Button
              variant="contained"
              onClick={() => void navigate('/profile')}
            >
              导入订阅
            </Button>
            <Button onClick={() => void navigate('/resources?cat=airport')}>
              查找服务商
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
      <RouteMap from={from} to={to} active={ready} />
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
  enabled,
  view,
  controls,
}: {
  line: Line
  enabled: boolean
  view?: ProxyViewV1
  controls: React.ReactNode
}) {
  const { data, error } = useExitSample({
    port: line.localPort,
    profileId: line.id === 'main' ? undefined : line.id,
  })
  const configured =
    enabled && line.enabled && !!line.vps.server && !!line.residential.server
  const auto =
    line.useThreeHop && line.firstHopRegion
      ? autoEntry(view, line.firstHopRegion)
      : undefined
  const node = auto ? (auto.node ?? '') : memberName(view, line.firstHopTarget)
  const ready = configured && (!auto || !!auto.available)
  const steps = configuredPath(line)
  if (node && line.useThreeHop) steps[1] = ['订阅节点', node]
  return (
    <>
      <LabeledRoute route={line} node={node}>
        {(from, to) => (
          <RouteScene
            from={from}
            to={to}
            ready={ready}
            name={line.id === 'main' && to ? to.name + '住宅专线' : line.name}
            status={
              (configured ? (auto?.status ?? '专线配置已启用') : '专线未启用') +
              (line.localPort ? ' · 端口 ' + line.localPort : '')
            }
            description={
              data && ready && !error && line.localPort
                ? '上次检测 ' +
                  data.exitIp +
                  ' · ' +
                  new Date(data.checkedAt).toLocaleTimeString()
                : to && from
                  ? from.name + ' → ' + to.name + ' · 地区示意'
                  : '住宅代理 ' + endpointAddress(line.residential)
            }
            controls={
              <>
                {controls}
                <RouteLocationEditor route={line} />
              </>
            }
          />
        )}
      </LabeledRoute>
      <div className="flight-chain" aria-label="当前专线配置">
        <RouteTrack steps={steps} />
      </div>
    </>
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
  const { data: config, isLoading } = useSWR(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const { proxyView, isProxyViewError } = useProxiesData()
  const { rules } = useRulesData()
  const { currentMode } = useClashModeController()
  const { indicator } = useSystemProxyState()
  const { runningMode } = useSystemState()
  const { verge } = useVerge()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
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
        (!current ? configured[0] : undefined))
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
      variant="contained"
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
          line={line}
          enabled={!!config?.enabled}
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
            <h2 title={title}>{title}</h2>
            <p>
              {currentMode === 'global'
                ? '全局代理'
                : currentMode === 'direct'
                  ? '直连模式'
                  : group
                    ? '默认规则'
                    : '当前订阅'}
              {current?.name && ' · ' + current.name}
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
            {l.localPort ? '端口 ' + l.localPort : '规则分流'}
          </MenuItem>
        ))}
        <MenuItem onClick={() => void navigate('/fixed-ip?tab=multi')}>
          <AddRounded fontSize="small" /> 添加地区专线
        </MenuItem>
      </Menu>
      {configured.length > 1 && (
        <RouteTabs lines={configured} selected={line?.id} select={select} />
      )}
      <div className="flight-links">
        <Button onClick={showNodes}>
          {current ? '切换订阅与节点' : '导入订阅'}
        </Button>
        <Button onClick={showLines}>专线状态与出口检测</Button>
        <Button onClick={() => void navigate('/fixed-ip?tab=multi')}>
          多 IP 与端口
        </Button>
      </div>
      <ProcessList
        lines={
          config?.enabled ? lines : lines.map((l) => ({ ...l, enabled: false }))
        }
        open={openApp}
      />
    </>
  )
}
