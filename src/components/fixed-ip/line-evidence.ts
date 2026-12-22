import { bi } from '@/services/anchor-i18n'
import type { FixedIpRouteProfile } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  connectionOutbound,
  connectionPort,
  isExitCheck,
  isResidentialProxy,
} from '@/utils/connection-route'
import { processKey } from '@/utils/process-bindings'
import {
  createDomainIndex,
  isAuthorizedBackup,
  matchSensitiveFamily,
  ruleDomain,
} from '@/utils/traffic-classifier'

export function protectionLabel(
  line: Pick<FixedIpRouteProfile, 'failClosed' | 'backupProfileId'>,
) {
  return line.backupProfileId
    ? bi('备用专线', 'Backup Line')
    : line.failClosed
      ? bi('严格保护', 'Strict Guard')
      : bi('允许普通代理', 'Fallback Allowed')
}

export function linePolicy(
  view: ProxyViewV1 | undefined,
  outbound: string | undefined,
  ruleMode: boolean,
) {
  const group =
    outbound &&
    view?.groups.find(
      (g) =>
        (g.name === '固定住宅IP' || g.name.startsWith('固定IP·')) &&
        g.members[0]?.name === outbound,
    )
  const now = group ? group.now : undefined
  const state = !ruleMode
    ? 'inactive'
    : !now
      ? 'pending'
      : now === outbound
        ? 'primary'
        : /^(REJECT(-DROP)?|PASS|COMPATIBLE)$/i.test(now)
          ? 'blocked'
          : now === 'DIRECT'
            ? 'direct'
            : isResidentialProxy(now)
              ? 'backup'
              : 'ordinary'
  return { state, now, group: group || undefined } as const
}

export function lineEvidence(
  line: FixedIpRouteProfile,
  outbound: string | undefined,
  connections: readonly IConnectionsItem[],
  byLeaf?: ReadonlyMap<string, FixedIpRouteProfile>,
  excludedDomains?: readonly string[],
) {
  const bindings = new Set(
    line.processNames.map(processKey).filter((k) => k && !k.startsWith('#')),
  )
  const exclusions = excludedDomains?.length
    ? createDomainIndex([
        { label: 'excluded', suffixes: excludedDomains.map(ruleDomain) },
      ])
    : null
  const seen = new Set<string>()
  let hits = 0
  let misses = 0
  let backup = 0
  let latest = ''
  let latestAt = 0
  for (const { chains, metadata, start } of connections) {
    if (metadata.type === 'Inner' || isExitCheck(metadata)) continue
    const port = connectionPort(metadata)
    // A connection explicitly pinned to another line's dedicated port is intentional.
    if (port && String(line.localPort ?? '') !== port) continue
    const host = metadata.host ?? ''
    if (!port && exclusions && host && matchSensitiveFamily(host, exclusions))
      continue
    const name = metadata.process || metadata.processPath || ''
    const process = processKey(name)
    const bound = bindings.has(process)
    const matched = !!outbound && connectionOutbound(chains) === outbound
    const viaBackup =
      !matched &&
      byLeaf &&
      !port &&
      isAuthorizedBackup(chains, line, byLeaf)
    if (bindings.size ? !bound : !matched && !viaBackup) continue
    if (matched) hits++
    else if (viaBackup) backup++
    else misses++
    seen.add(process)
    const time = Date.parse(start)
    if (time > latestAt) {
      latestAt = time
      latest = process
    }
  }
  return {
    hits,
    misses,
    backup,
    latest,
    latestAt,
    waiting: Math.max(0, bindings.size - seen.size),
  }
}

export function evidenceLabel({
  hits,
  misses,
  backup,
  waiting,
}: ReturnType<typeof lineEvidence>) {
  if (misses) return bi(`${misses} 条未命中本线`, `${misses} missed line`)
  if (backup)
    return bi(
      `${hits} 条主用，${backup} 条备用`,
      `${hits} primary, ${backup} backup`,
    )
  if (!hits) return bi('等待应用连接', 'Waiting for app traffic')
  return bi(
    `${hits} 条命中${waiting ? `，${waiting} 个应用待连接` : ''}`,
    `${hits} hit(s)${waiting ? `, ${waiting} waiting` : ''}`,
  )
}
