import { useEffect, useMemo, useState } from 'react'

import type { FixedIpRouteProfile } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { proxyRegion, regionLabel } from '@/utils/proxy-region'

type DemoRoute = FixedIpRouteProfile & {
  exitIp: string
}
export type DemoLine = DemoRoute & { entry: DemoEntry }
export interface RouteDemo {
  lines: DemoLine[]
  activeConnections: IConnectionsItem[]
  closedConnections: IConnectionsItem[]
  assign: (processName: string, lineId: string) => void
}

const sources = {
  日本优选: { 'JP · Tokyo 东京 01': 38, 'NRT 03': 97, '日本 大阪 02': 61 },
  美国优选: {
    'US · Los Angeles 洛杉矶 01': 142,
    '美国 纽约 02': 198,
    'Seattle 03': 168,
  },
  香港优选: { 'HK · 香港 01': 23, 'Hong Kong 02': 49 },
  新加坡优选: { 'SG · 新加坡 01': 57, 'Singapore 02': 81 },
  欧洲优选: {
    'NL · Amsterdam 01': 186,
    'DE · Frankfurt 02': 204,
    'UK · London 03': 217,
  },
}
const nodes = Object.values(sources).flatMap((group) =>
  Object.entries(group).map(([name, delay]) => ({
    name,
    delay,
    region: proxyRegion(name),
  })),
)
const capabilities = {
  udp: true,
  xudp: false,
  tfo: false,
  mptcp: false,
  smux: false,
}
export const demoProxyView: ProxyViewV1 = {
  schemaVersion: 1,
  orderSource: 'runtime',
  providerState: 'ready',
  global: null,
  direct: null,
  providers: [],
  standalone: [],
  groups: Object.entries(sources).map(([name, group]) => ({
    ...capabilities,
    type: 'Selector',
    name,
    now: Object.keys(group)[0],
    history: [],
    members: Object.keys(group).map((node) => ({
      kind: 'node',
      name: node,
      recordId: node,
    })),
  })),
  records: Object.fromEntries(
    nodes.map(({ name }) => [
      name,
      {
        ...capabilities,
        name,
        type: 'Trojan',
        recordId: name,
        source: { kind: 'core', proxyName: name },
        history: [],
      },
    ]),
  ),
}

type DemoEntry = {
  name: string
  delay: number
  canFailOver: boolean
  switched: boolean
}

export function demoEntry(
  target: string,
  code: string | undefined,
  failures: string[],
): DemoEntry | undefined {
  const manual =
    demoProxyView.groups.find((group) => group.name === target)?.now ?? target
  const candidates = nodes
    .filter((node) =>
      code ? node.region === regionLabel(code) : node.name === manual,
    )
    .sort((a, b) => a.delay - b.delay)
  const canFailOver = candidates.length > 1
  const switched = !!code && canFailOver && failures.includes(code)
  const selected = candidates[switched ? 1 : 0]
  return (
    selected && {
      name: selected.name,
      delay: selected.delay,
      canFailOver,
      switched,
    }
  )
}

function line(
  id: string,
  city: string,
  firstHopTarget: string,
  localPort: number,
  exitIp: string,
  process: string,
  firstHopRegion?: string,
): DemoRoute {
  const endpoint: FixedIpRouteProfile['vps'] = {
    proxyType: 'socks5',
    server: id + '.example',
    port: 20880,
    username: '',
    password: '',
    udp: true,
  }
  return {
    id,
    name: city + '住宅专线',
    enabled: true,
    useThreeHop: true,
    firstHopTarget,
    firstHopRegion,
    localPort,
    exitIp,
    vps: endpoint,
    residential: {
      ...endpoint,
      server: 'residential-' + id + '.example',
      port: 8443,
    },
    failClosed: true,
    presetIds: [],
    customDomains: [],
    processNames: [process],
  }
}

const routes = [
  line('main', '洛杉矶', '日本优选', 18101, '192.0.2.86', 'Claude.exe', 'JP'),
  line('ams', '阿姆斯特丹', '香港优选', 18102, '198.51.100.24', 'chrome.exe'),
  line('atl', '亚特兰大', '美国优选', 18103, '203.0.113.46', 'Telegram.exe'),
  line('tyo', '东京', '新加坡优选', 18104, '192.0.2.117', 'Code.exe'),
]
function resolveLine(route: DemoRoute, failures: string[]): DemoLine {
  const entry = demoEntry(route.firstHopTarget, route.firstHopRegion, failures)
  if (!entry) throw new Error('Unknown demo entry')
  return { ...route, entry }
}
const sites = [
  ['claude.ai', 'api.anthropic.com'],
  ['www.instagram.com', 'static.cdninstagram.com'],
  ['web.telegram.org', 'telegram.org'],
  ['github.com', 'api.github.com'],
]
const previous = [
  'console.anthropic.com',
  'www.instagram.com',
  'telegram.org',
  'marketplace.visualstudio.com',
]
const totals = [86.2, 54.8, 32.6, 14.3]

function connection(
  line: DemoLine,
  name: string,
  index: number,
  host: string,
  part: number,
  elapsed: number,
  started: number,
): IConnectionsItem {
  const closed = part === 2
  const rate = [72, 43, 22, 13][index] * (part === 0 ? 800 : 224)
  const bytes = Math.round(
    totals[index] * 1048576 * (part === 0 ? 0.8 : 0.2) +
      (closed ? 0 : rate * (elapsed + Math.sin(elapsed * 0.75 + index))),
  )
  const upload = Math.floor(bytes * 0.12)
  return {
    id: [name, line.id, part].join('/'),
    metadata: {
      network: 'tcp',
      type: 'Mixed',
      host,
      sourceIP: '127.0.0.1',
      sourcePort: String(51000 + index * 10 + part),
      destinationPort: '443',
      process: name,
    },
    upload,
    download: bytes - upload,
    start: new Date(
      started - 1000 * (183 + index * 31 + part * 33),
    ).toISOString(),
    chains: [line.name, line.entry.name],
    rule: 'ProcessName',
    rulePayload: name,
  }
}

export function useRouteDemo() {
  const [config, setConfig] = useState(routes)
  const [failures, setFailures] = useState<string[]>([])
  const lines = useMemo(
    () => config.map((route) => resolveLine(route, failures)),
    [config, failures],
  )
  const [start] = useState(() => Date.now())
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((v) => v + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const activeConnections = useMemo(
    () =>
      routes.flatMap((route, i) => {
        const name = route.processNames[0]
        const selected =
          lines.find((item) => item.processNames.includes(name)) ?? lines[i]
        return sites[i].map((host, j) =>
          connection(selected, name, i, host, j, seconds, start),
        )
      }),
    [lines, seconds, start],
  )
  const closedConnections = useMemo(
    () =>
      routes.map((route, i) =>
        connection(
          resolveLine(route, []),
          route.processNames[0],
          i,
          previous[i],
          2,
          0,
          start,
        ),
      ),
    [start],
  )
  const assign = (processName: string, id: string) =>
    setConfig((current) =>
      current.map((item) => {
        const rest = item.processNames.filter((name) => name !== processName)
        return {
          ...item,
          processNames: item.id === id ? [...rest, processName] : rest,
        }
      }),
    )
  const choose = (
    id: string,
    firstHopTarget: string,
    firstHopRegion?: string,
  ) =>
    setConfig((current) =>
      current.map((item) =>
        item.id === id ? { ...item, firstHopTarget, firstHopRegion } : item,
      ),
    )
  const toggleFailure = (region: string) =>
    setFailures((current) =>
      current.includes(region)
        ? current.filter((code) => code !== region)
        : [...current, region],
    )
  return {
    lines,
    activeConnections,
    closedConnections,
    assign,
    choose,
    failures,
    toggleFailure,
  }
}
