import type { FixedIpRouteProfile } from '@/services/cmds'
import { connectionOutbound } from '@/utils/connection-route'

type Connection = IConnectionsItem
type LineOf = (row: Connection) => FixedIpRouteProfile | undefined

export type DispatchFilter = {
  app: string
  closed: boolean
  outlet?: string
  id?: string
}

const exitKey = (row: Connection) =>
  connectionOutbound(row.chains) || '未知出站'

export function dispatchRecords(
  app: { active: Connection[]; closed: Connection[] },
  lineOf: LineOf,
  boundId: string | undefined,
  matches: ((row: Connection) => boolean) | undefined,
  filter: DispatchFilter | undefined,
  priorityOf?: (row: Connection) => number,
) {
  const allExits = new Set<string>()
  let hits = 0
  for (const row of app.active) {
    allExits.add(exitKey(row))
    const line = lineOf(row)
    if (line && (!boundId || line.id === boundId)) hits++
  }

  const active = matches ? app.active.filter(matches) : app.active
  const recent = matches ? app.closed.filter(matches) : app.closed
  const closed = filter?.closed ?? (!active.length && !!recent.length)
  const records = closed ? recent : active
  const exits = new Map<string, { first: Connection; count: number }>()
  const filtered: Connection[] = []
  for (const row of records) {
    const name = exitKey(row)
    const group = exits.get(name)
    if (group) group.count++
    else exits.set(name, { first: row, count: 1 })
    if (!filter?.outlet || name === filter.outlet) filtered.push(row)
  }
  if (!closed) {
    if (priorityOf) {
      filtered.sort(
        (a, b) =>
          priorityOf(a) - priorityOf(b) ||
          Number(!!lineOf(b)) - Number(!!lineOf(a)),
      )
    } else {
      filtered.sort((a, b) => Number(!!lineOf(b)) - Number(!!lineOf(a)))
    }
  }
  const row = filtered.find((r) => r.id === filter?.id) ?? filtered[0]
  const shown = filtered.slice(0, closed ? 40 : 80)
  if (row && !shown.includes(row)) shown[shown.length - 1] = row
  return {
    hits,
    mixed: allExits.size > 1,
    activeCount: active.length,
    closedCount: recent.length,
    closed,
    exits,
    resultCount: filtered.length,
    shown,
    row,
  }
}
