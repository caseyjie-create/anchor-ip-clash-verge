import type {
  FixedIpRouteProfile,
  PresetCatalogResponse,
} from '@/services/cmds'
import {
  connectionOutbound,
  connectionPort,
  indexLines,
  isExitCheck,
} from '@/utils/connection-route'
import { processBasename, processKey } from '@/utils/process-bindings'
import { isAuthorizedBackup } from '@/utils/traffic-classifier'

export function protectedApps(
  line: FixedIpRouteProfile,
  lines: FixedIpRouteProfile[],
  connections: readonly IConnectionsItem[],
) {
  const byLeaf = indexLines(lines)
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
        outlets: new Set(),
      }
      apps.set(key, item)
    }
    return item
  }
  for (const name of line.processNames)
    if (bindings.has(processKey(name))) app(name)
  for (const { metadata, chains } of connections) {
    if (metadata.type === 'Inner' || isExitCheck(metadata)) continue
    const name = metadata.process || metadata.processPath
    if (!name || !processKey(name)) continue
    const item = app(name)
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
    (a) => a.hits || a.backup || bindings.has(processKey(a.name)),
  )
  rows.sort(
    (a, b) => b.other - a.other || b.blocked - a.blocked || b.total - a.total,
  )
  return {
    rows,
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
  for (const category of catalog?.categories ?? []) {
    for (const item of category.items)
      if (ids.has(item.id)) {
        for (const name of [...item.domains, ...(item.cidrs ?? [])])
          names.add(name.toLowerCase())
      }
  }
  for (const raw of line.customDomains) {
    const domain = raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split(/[/?#]/)[0]
      .replace(/^\*\./, '')
    if (domain.includes('.')) names.add(domain)
  }
  for (const raw of excluded) names.delete(raw.trim().toLowerCase())
  return names.size
}
