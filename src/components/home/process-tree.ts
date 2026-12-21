import type { FixedIpRouteProfile, ProcessTreeEntry } from '@/services/cmds'
import { connectionOutbound, residentialLine } from '@/utils/connection-route'
import { processBasename } from '@/utils/process-bindings'

export interface ChildProcessRouteRow {
  name: string
  pids: number[]
  parentName: string
  connectionCount: number
  actualOutbound: string
  matchedLineId?: string
  matchedLineName?: string
  status: 'matched' | 'drifted' | 'ambiguous' | 'active' | 'idle'
  ambiguous?: boolean
}

const normalizeProc = (raw: string) =>
  processBasename(raw).trim().toLowerCase()

/**
 * Finds descendant processes of `parentName` and compares their live Mihomo
 * connections against the parent's bound fixed IP line.
 */
export function inspectChildProcessRoutes(
  parentName: string,
  expectedLine: FixedIpRouteProfile | undefined,
  tree: ProcessTreeEntry[],
  connections: IConnectionsItem[],
  linesByLeaf: ReadonlyMap<string, FixedIpRouteProfile>,
): ChildProcessRouteRow[] {
  const parentKey = normalizeProc(parentName)
  if (!parentKey || !tree.length) return []

  const byPid = new Map<number, ProcessTreeEntry>()
  const childrenByParent = new Map<number, ProcessTreeEntry[]>()
  const rootPids: number[] = []

  for (const entry of tree) {
    byPid.set(entry.pid, entry)
    if (entry.parentPid != null) {
      const list = childrenByParent.get(entry.parentPid) ?? []
      list.push(entry)
      childrenByParent.set(entry.parentPid, list)
    }
    if (normalizeProc(entry.name) === parentKey) {
      rootPids.push(entry.pid)
    }
  }
  if (!rootPids.length) return []

  // Walk full descendant tree with cycle guard so deeper children spawned by the
  // same parent app are not misclassified as unrelated external same-name instances.
  const visited = new Set<number>(rootPids)
  const queue: number[] = [...rootPids]
  const grouped = new Map<
    string,
    { name: string; pids: number[]; parentName: string }
  >()

  while (queue.length > 0 && visited.size < 4096) {
    const currentPid = queue.shift()!
    for (const child of childrenByParent.get(currentPid) ?? []) {
      if (visited.has(child.pid)) continue
      visited.add(child.pid)
      queue.push(child.pid)

      const childKey = normalizeProc(child.name)
      if (!childKey || childKey === parentKey) continue
      const existing = grouped.get(childKey)
      if (existing) {
        existing.pids.push(child.pid)
      } else {
        const directParent = byPid.get(currentPid)?.name ?? parentName
        grouped.set(childKey, {
          name: processBasename(child.name),
          pids: [child.pid],
          parentName: processBasename(directParent),
        })
      }
    }
  }

  if (!grouped.size) return []

  // Detect same-name processes running outside this parent's subtree. Because Mihomo
  // connection records only carry executable name/path (not PID), attributing connections
  // when unrelated same-name instances exist would blame the wrong parent app.
  const externalSameName = new Set<string>()
  for (const entry of tree) {
    if (visited.has(entry.pid)) continue
    const key = normalizeProc(entry.name)
    if (key && grouped.has(key)) {
      externalSameName.add(key)
    }
  }

  const connsByProc = new Map<string, IConnectionsItem[]>()
  for (const conn of connections) {
    const key = normalizeProc(
      conn.metadata.process || conn.metadata.processPath || '',
    )
    if (!key || !grouped.has(key)) continue
    const list = connsByProc.get(key) ?? []
    list.push(conn)
    connsByProc.set(key, list)
  }

  const rows: ChildProcessRouteRow[] = []
  for (const [childKey, info] of grouped.entries()) {
    const procConns = connsByProc.get(childKey) ?? []
    if (!procConns.length) {
      rows.push({
        name: info.name,
        pids: info.pids,
        parentName: info.parentName,
        connectionCount: 0,
        actualOutbound: '当前无活动连接',
        status: 'idle',
      })
      continue
    }

    if (externalSameName.has(childKey)) {
      rows.push({
        name: info.name,
        pids: info.pids,
        parentName: info.parentName,
        connectionCount: procConns.length,
        actualOutbound: '同名进程，待确认',
        status: 'ambiguous',
        ambiguous: true,
      })
      continue
    }

    let driftedConn: IConnectionsItem | undefined
    let matchedLine: FixedIpRouteProfile | undefined
    for (const conn of procConns) {
      const line = residentialLine(conn, linesByLeaf)
      if (expectedLine) {
        if (line?.id === expectedLine.id) {
          matchedLine = line
        } else {
          driftedConn = conn
        }
      } else if (line) {
        matchedLine = line
      }
    }

    const sample = driftedConn ?? procConns[0]
    const outbound = connectionOutbound(sample.chains) || '未知'
    const sampleLine = residentialLine(sample, linesByLeaf)
    const status: ChildProcessRouteRow['status'] = expectedLine
      ? driftedConn
        ? 'drifted'
        : 'matched'
      : matchedLine
        ? 'matched'
        : 'active'

    rows.push({
      name: info.name,
      pids: info.pids,
      parentName: info.parentName,
      connectionCount: procConns.length,
      actualOutbound: sampleLine?.name || outbound,
      matchedLineId: sampleLine?.id,
      matchedLineName: sampleLine?.name,
      status,
    })
  }

  const order = { drifted: 0, ambiguous: 1, matched: 2, active: 3, idle: 4 }
  rows.sort((a, b) => {
    const diff = order[a.status] - order[b.status]
    if (diff !== 0) return diff
    return b.connectionCount - a.connectionCount || a.name.localeCompare(b.name)
  })
  return rows
}
