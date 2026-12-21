import type { ProxyGroupView, ProxyViewV1 } from '@/types/proxy-view'
import { classifyDelay } from '@/utils/delay'

export type EntryObservation = {
  id: string
  outbound: string
  path: string
  pool?: string
  current?: string
}

type Change = {
  at: number
  from: string
  to: string
  detail: string
}

export type EntryTrace = EntryObservation & {
  generation: number
  changes: readonly Change[]
}

export function nodeHealth(
  sample: { time: string; delay: number } | undefined,
  now: number,
) {
  if (!sample) return 'untested'
  const at = Date.parse(sample.time)
  if (!Number.isFinite(at) || at > now + 15_000 || now - at > 180_000)
    return 'stale'
  return classifyDelay(sample.delay)
}

const blocked = (name: string) =>
  /^(?:REJECT(?:-DROP)?|DIRECT|PASS|COMPATIBLE)$/i.test(name)

const displayName = (name: string) =>
  blocked(name) ? '无有效入口（' + name + '）' : name

function describe(
  group: ProxyGroupView,
  view: ProxyViewV1,
  from: string,
  to: string,
  at: number,
) {
  if (blocked(to)) return '优选组未选中节点'
  if (blocked(from)) return '优选组重新选中节点'
  const prior = group.members.find((m) => m.name === from)
  if (!prior && view.providerState === 'ready') return '原节点已移出候选'
  const sample = (name: string) => {
    const refs = group.members.filter((m) => m.name === name)
    const ref = refs[0]
    if (refs.length === 1 && ref.kind === 'node')
      return view.records[ref.recordId]?.history.at(-1)
  }
  const a = sample(from)
  const b = sample(to)
  const status = nodeHealth(a, at)
  if (status === 'timeout') return '原节点探测超时'
  if (status === 'error') return '原节点探测失败'
  if (a && b && status === 'measured' && nodeHealth(b, at) === 'measured')
    return `探测延迟 ${a.delay} → ${b.delay} ms`
  return '内核未提供切换原因'
}

export function observeEntry(
  before: EntryTrace | undefined,
  next: EntryObservation,
  view: ProxyViewV1 | undefined,
  group: ProxyGroupView | undefined,
  at: number,
): EntryTrace {
  const prev = before?.id === next.id ? before : undefined
  const samePool = prev && prev.pool === next.pool
  if (samePool && prev.path === next.path && prev.current === next.current)
    return prev
  const changes = samePool ? prev.changes : []
  const from = samePool && prev.current
  const to = next.current
  const change =
    next.pool && view && group && from && to && from !== to
      ? {
          at,
          from: displayName(from),
          to: displayName(to),
          detail: describe(group, view, from, to, at),
        }
      : undefined
  return {
    ...next,
    generation: prev ? prev.generation + 1 : 0,
    changes: change ? [change, ...changes.slice(0, 19)] : changes,
  }
}

let entries = new Map<string, EntryTrace>()
const listeners = new Set<() => void>()

export function subscribeEntries(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

export function getEntryGeneration(outbound?: string) {
  return (outbound && entries.get(outbound)?.generation) || 0
}

export const entryForLine = (id: string) =>
  [...entries.values()].find((entry) => entry.id === id)

export function updateEntries(
  lines: EntryObservation[],
  view: ProxyViewV1 | undefined,
  groups: Map<string, ProxyGroupView>,
) {
  const next = new Map<string, EntryTrace>()
  const now = Date.now()
  let changed = entries.size !== lines.length
  for (const line of lines) {
    const previous = entries.get(line.outbound)
    const entry = observeEntry(previous, line, view, groups.get(line.id), now)
    next.set(line.outbound, entry)
    if (previous !== entry) changed = true
  }
  if (!changed) return
  entries = next
  for (const notify of listeners) notify()
}
