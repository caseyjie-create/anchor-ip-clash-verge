import { bi } from '@/services/anchor-i18n'
import type {
  FixedIpRouteProfile,
  PresetCatalogResponse,
} from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  connectionOutbound,
  connectionPort,
  indexLines,
  isExitCheck,
  predatesBinding,
  recordedEntry,
} from '@/utils/connection-route'
import { processBasename, processKey } from '@/utils/process-bindings'
import {
  isAuthorizedBackup,
  protectionRules,
  ruleDomain,
} from '@/utils/traffic-classifier'

import { entryMatchesTarget } from './line-status'

function counts() {
  return {
    total: 0,
    hits: 0,
    misses: 0,
    backup: 0,
    blocked: 0,
    unknown: 0,
    outside: 0,
    previous: 0,
  }
}
type Business = ReturnType<typeof counts>

export function businessLabel(b: Business) {
  return (
    [
      b.total && bi(`业务连接 ${b.hits}/${b.total} 命中`, `Protected ${b.hits}/${b.total} matched`),
      b.backup && bi(`${b.backup} 条指定备用`, `${b.backup} backup`),
      b.misses && bi(`${b.misses} 条未命中`, `${b.misses} missed`),
      b.blocked && bi(`${b.blocked} 条已拦截`, `${b.blocked} blocked`),
      b.previous && bi(`${b.previous} 条仍走旧入口`, `${b.previous} on old entry`),
      b.unknown && bi(`${b.unknown} 条待确认`, `${b.unknown} pending`),
      b.outside && bi(`其他请求 ${b.outside} 条`, `${b.outside} outside scope`),
    ]
      .filter(Boolean)
      .join(' · ') || bi('等待业务连接', 'Waiting for app traffic')
  )
}

export function businessMatcher(
  byLeaf: ReadonlyMap<string, FixedIpRouteProfile>,
  catalog: PresetCatalogResponse | undefined,
  excluded: string[],
) {
  const match = protectionRules(
    byLeaf,
    new Map(
      catalog?.categories.flatMap(({ items }) =>
        items.map((item) => [item.id, item] as const),
      ),
    ),
    excluded,
  )
  return (row: IConnectionsItem, lineId?: string) =>
    businessOutcome(row, match(row), lineId)
}

export function businessOutcome(
  row: IConnectionsItem,
  expected: ReturnType<ReturnType<typeof protectionRules>>,
  lineId?: string,
) {
  if (expected === null) return 'unknown'
  if (!expected || (lineId && expected.line.id !== lineId)) return 'outside'
  if (predatesBinding(row, expected.line.id)) return 'unknown'
  const leaf = connectionOutbound(row.chains)
  if (!leaf || leaf === '固定住宅IP' || leaf.startsWith('固定IP·'))
    return 'unresolved'
  if (/^REJECT(-DROP)?$/i.test(leaf)) return 'blocked'
  if (leaf === expected.leaf) return 'hits'
  if (
    !connectionPort(row.metadata) &&
    isAuthorizedBackup(row.chains, expected.line, expected.lines)
  )
    return 'backup'
  return 'misses'
}

type Outcome = ReturnType<ReturnType<typeof businessMatcher>>
function add(b: Business, outcome: Outcome) {
  b[outcome === 'unresolved' ? 'unknown' : outcome]++
  if (outcome !== 'outside' && outcome !== 'unknown') b.total++
}

export function applicationBusiness(
  rows: readonly IConnectionsItem[],
  match: ReturnType<typeof businessMatcher>,
) {
  const summary = counts()
  for (const row of rows) add(summary, match(row))
  return summary
}

export function protectedApps(
  line: FixedIpRouteProfile,
  lines: FixedIpRouteProfile[],
  connections: readonly IConnectionsItem[],
  catalog?: PresetCatalogResponse,
  excluded: string[] = [],
  currentEntry?: string,
  view?: ProxyViewV1,
) {
  const byLeaf = indexLines(lines)
  const match = businessMatcher(byLeaf, catalog, excluded)
  const bindings = new Set(
    line.processNames
      .map(processKey)
      .filter((key) => key && !key.startsWith('#')),
  )
  const apps = new Map<
    string,
    {
      name: string
      hits: number
      total: number
      other: number
      backup: number
      blocked: number
      unknown: number
      business: Business
      outlets: Set<string>
    }
  >()
  function app(name: string) {
    const key = processKey(name)
    let item = apps.get(key)
    if (!item) {
      item = {
        name: processBasename(name),
        hits: 0,
        total: 0,
        other: 0,
        backup: 0,
        blocked: 0,
        unknown: 0,
        business: counts(),
        outlets: new Set(),
      }
      apps.set(key, item)
    }
    return item
  }
  for (const name of line.processNames)
    if (bindings.has(processKey(name))) app(name)
  for (const row of connections) {
    const { metadata, chains } = row
    if (metadata.type === 'Inner' || isExitCheck(metadata)) continue
    const port = connectionPort(metadata)
    const name =
      metadata.process ||
      metadata.processPath ||
      (port ? bi(`独立端口 ${port}`, `Dedicated port ${port}`) : bi('未知进程', 'Unknown process'))
    const item = app(name)
    const outcome = match(row, line.id)
    add(item.business, outcome)
    const recorded = recordedEntry(chains)
    if (
      outcome === 'hits' &&
      recorded &&
      !entryMatchesTarget(recorded, currentEntry, view)
    )
      item.business.previous++
    const leaf = connectionOutbound(chains)
    item.total++
    if (!leaf) item.unknown++
    else if (/^REJECT(-DROP)?$/i.test(leaf)) item.blocked++
    else {
      item.outlets.add(leaf)
      if (byLeaf.get(leaf)?.id === line.id) item.hits++
      else if (
        !connectionPort(metadata) &&
        isAuthorizedBackup(chains, line, byLeaf)
      )
        item.backup++
      else item.other++
    }
  }
  const rows = [...apps.values()].filter(
    (a) =>
      a.hits ||
      a.backup ||
      a.business.total ||
      bindings.has(processKey(a.name)),
  )
  rows.sort(
    (a, b) =>
      b.business.misses - a.business.misses ||
      b.other - a.other ||
      b.blocked - a.blocked ||
      b.total - a.total,
  )
  const business = counts()
  const byProcess = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    byProcess.set(processKey(row.name), row)
    for (const k of Object.keys(business) as (keyof Business)[])
      business[k] += row.business[k]
  }
  return {
    rows,
    byProcess,
    business,
    bound: bindings.size,
    mixed: rows.filter((a) => a.outlets.size > 1).length,
  }
}

export function websiteCount(
  line: FixedIpRouteProfile,
  catalog: PresetCatalogResponse | undefined,
  excluded: string[],
) {
  if (!catalog && line.presetIds.length) return undefined
  const ids = new Set(line.presetIds)
  const names = new Set<string>()
  const exclusions = new Set(line.id === 'main' ? excluded.map(ruleDomain) : [])
  const add = (raw: string) => {
    const domain = ruleDomain(raw)
    if (domain && !exclusions.has(domain)) names.add(domain)
  }
  for (const category of catalog?.categories ?? []) {
    for (const item of category.items)
      if (ids.has(item.id)) {
        item.domains.forEach(add)
        for (const cidr of item.cidrs ?? []) names.add(cidr.toLowerCase())
      }
  }
  line.customDomains.forEach(add)
  return names.size
}
