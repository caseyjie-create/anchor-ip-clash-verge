import { configuredPath } from '@/components/fixed-ip/line-status'
import type { FixedIpConfig } from '@/services/cmds'
import {
  configuredLines,
  connectionOutbound,
  connectionPort,
  endpointAddress,
  indexLines,
  isResidentialProxy,
  recordedEntry,
  residentialLine,
} from '@/utils/connection-route'

const TRAFFIC_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']

export interface ConnectionRowView {
  id: string
  host: string
  process: string
  network: string
  type: string
  chains: ChainDisplay
  rule: string
  time: string
  source: string
  destination: string
  uploadText: string
  downloadText: string
  uploadSpeedText: string
  downloadSpeedText: string
  upload: number
  download: number
  uploadSpeed: number
  downloadSpeed: number
  startTime: number
  searchableHost: string
  searchableDestinationIP: string
  searchableProcess: string
}

export const formatConnectionTraffic = (value?: number) => {
  if (typeof value !== 'number') return 'NaN'

  const exp =
    value < 1
      ? 0
      : Math.min(Math.floor(Math.log2(value) / 10), TRAFFIC_UNITS.length - 1)
  const data = value / 1024 ** exp
  const text = Math.round(data) >= 1000 ? data.toFixed(0) : data.toPrecision(3)
  return `${text} ${TRAFFIC_UNITS[exp]}`
}

export function connectionChainFormatter(config?: FixedIpConfig) {
  const lines = indexLines(config?.enabled ? configuredLines(config) : [])
  const paths = new Map(
    [...lines.values()].map((line) => [
      line,
      configuredPath(line)
        .slice(1)
        .map(([name, value]) => name + ' ' + value)
        .join(' → '),
    ]),
  )
  return (row: IConnectionsItem) => {
    const { chains, metadata } = row
    const line = residentialLine(row, lines)
    const port = connectionPort(metadata)
    const outlet = connectionOutbound(chains)
    const kind =
      metadata.type === 'Inner'
        ? '中转'
        : !outlet
          ? '未知'
          : /^REJECT(-DROP)?$/i.test(outlet)
            ? '拦截'
            : outlet.toUpperCase() === 'DIRECT'
              ? '直连'
              : isResidentialProxy(outlet)
                ? '住宅'
                : '代理'
    const label = line?.name || outlet || '未提供出站'
    const raw = chains.slice().reverse()
    const entry = recordedEntry(chains)
    const via = line
      ? (entry ? '记录入口 ' + entry + ' · ' : '') +
        '当前配置 ' +
        endpointAddress(line.residential)
      : raw.filter((hop) => hop !== outlet).join(' → ')
    const detail = [port && '端口 ' + port, via].filter(Boolean).join(' · ')
    const text = [
      kind,
      line?.name,
      port && '端口 ' + port,
      line && '当前配置 ' + paths.get(line),
      raw.length ? '内核记录 ' + raw.join(' → ') : label,
    ]
      .filter(Boolean)
      .join(' · ')
    return { kind, label, detail, text }
  }
}

export type ChainFormatter = ReturnType<typeof connectionChainFormatter>
export type ChainDisplay = ReturnType<ChainFormatter>

export const getConnectionDestination = (connection: IConnectionsItem) => {
  const { metadata } = connection
  return metadata.destinationIP
    ? `${metadata.destinationIP}:${metadata.destinationPort}`
    : `${metadata.remoteDestination}:${metadata.destinationPort}`
}

export const getConnectionHost = (connection: IConnectionsItem) => {
  const { metadata } = connection
  const host =
    metadata.host || metadata.destinationIP || metadata.remoteDestination
  return `${host}:${metadata.destinationPort}`
}

export const getConnectionProcess = (connection: IConnectionsItem) => {
  const { metadata } = connection
  return metadata.process || metadata.processPath || ''
}

export const getConnectionRule = (connection: IConnectionsItem) => {
  const { rulePayload } = connection
  return rulePayload ? `${connection.rule}(${rulePayload})` : connection.rule
}

export const getConnectionSource = (connection: IConnectionsItem) => {
  const { metadata } = connection
  return `${metadata.sourceIP}:${metadata.sourcePort}`
}

export const getConnectionTypeLabel = (connection: IConnectionsItem) => {
  const { metadata } = connection
  return `${metadata.type}(${metadata.network})`
}

export const getConnectionStartTime = (connection: IConnectionsItem) =>
  Date.parse(connection.start || '') || 0

export const createConnectionRowView = (
  connection: IConnectionsItem,
  formatChains: ChainFormatter,
) => {
  const uploadSpeed = connection.curUpload ?? 0
  const downloadSpeed = connection.curDownload ?? 0

  return {
    id: connection.id,
    host: getConnectionHost(connection),
    process: getConnectionProcess(connection),
    network: connection.metadata.network,
    type: connection.metadata.type,
    chains: formatChains(connection),
    rule: getConnectionRule(connection),
    time: connection.start,
    source: getConnectionSource(connection),
    destination: getConnectionDestination(connection),
    uploadText: formatConnectionTraffic(connection.upload),
    downloadText: formatConnectionTraffic(connection.download),
    uploadSpeedText: `${formatConnectionTraffic(uploadSpeed)}/s`,
    downloadSpeedText: `${formatConnectionTraffic(downloadSpeed)}/s`,
    upload: connection.upload ?? 0,
    download: connection.download ?? 0,
    uploadSpeed,
    downloadSpeed,
    startTime: getConnectionStartTime(connection),
    searchableHost: connection.metadata.host || '',
    searchableDestinationIP: connection.metadata.destinationIP || '',
    searchableProcess: connection.metadata.process || '',
  } satisfies ConnectionRowView
}
