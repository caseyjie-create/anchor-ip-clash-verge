import { useSyncExternalStore } from 'react'

import { processBasename, processKey } from '@/utils/process-bindings'

export type GuardIssue = {
  kind: 'miss' | 'drift' | 'enforcement' | 'policy' | 'pause' | 'transit'
  lineId: string
  app?: string
}

export type GuardObservation = GuardIssue & {
  target?: string
  observedAt?: number
}

// Destination evidence lives only in memory. JSON omits symbol keys, including on restart.
const pendingTargets = Symbol('pendingTargets')
type Incident = GuardIssue & {
  startedAt: number
  recoveredAt?: number
  [pendingTargets]?: ReadonlyMap<string, number>
}

type GuardFrame = {
  now: number
  observing: boolean
  issues: GuardObservation[]
  resolved: GuardObservation[]
  checks: { lineId: string; checkedAt: number }[]
}

type GuardHistory = {
  day: number
  incidents: Incident[]
  monitoredMs: number
  checkCount: number
  incidentCount: number
  recoveredCount: number
  driftCount: number
  missCount: number
  latestChecks: [string, number][]
}

const STORAGE_KEY = 'anchor_ip_guard_today_v1'
const MAX_RECOVERED = 100
const MAX_FRAME_GAP_MS = 10_000
const SAVE_INTERVAL_MS = 30_000

const localDay = (now: number) => new Date(now).setHours(0, 0, 0, 0)

const emptyHistory = (day: number): GuardHistory => ({
  day,
  incidents: [],
  monitoredMs: 0,
  checkCount: 0,
  incidentCount: 0,
  recoveredCount: 0,
  driftCount: 0,
  missCount: 0,
  latestChecks: [],
})

const issueKey = ({ kind, lineId, app }: GuardIssue) =>
  JSON.stringify([kind, lineId, processKey(app ?? '')])

export function reduceGuardHistory(
  previous: GuardHistory | undefined,
  frame: GuardFrame,
  lastObservedAt?: number,
): GuardHistory {
  const { now, observing, issues, resolved, checks } = frame
  const day = localDay(now)
  const base = previous?.day === day ? previous : emptyHistory(day)
  const next = { ...base }
  const gap = now - (lastObservedAt ?? now)
  if (observing && base === previous && gap > 0 && gap <= MAX_FRAME_GAP_MS)
    next.monitoredMs += gap

  const latest = new Map(base.latestChecks)
  for (const { lineId, checkedAt } of checks) {
    if (
      checkedAt >= day &&
      checkedAt <= now &&
      checkedAt > (latest.get(lineId) ?? -1)
    ) {
      latest.set(lineId, checkedAt)
      next.checkCount++
    }
  }
  if (next.checkCount !== base.checkCount) next.latestChecks = [...latest]

  if (!issues.length && base.incidentCount === base.recoveredCount) return next
  const current = new Map(issues.map((issue) => [issueKey(issue), issue]))
  const misses = new Map<string, Map<string, number>>()
  for (const issue of issues) {
    if (issue.kind !== 'miss') continue
    const key = issueKey(issue)
    const targets = misses.get(key) ?? new Map<string, number>()
    const target = issue.target ?? ''
    const start = issue.observedAt ?? now
    targets.set(
      target,
      Math.max(
        targets.get(target) ?? 0,
        start > 0 && start <= now ? start : now,
      ),
    )
    misses.set(key, targets)
  }
  const cleared = new Map<string, Map<string, number>>()
  for (const issue of resolved) {
    const at = issue.observedAt ?? now
    if (!(at <= now)) continue
    const key = issueKey(issue)
    const target = issue.target ?? ''
    const hits = cleared.get(key) ?? new Map<string, number>()
    if (at > (hits.get(target) ?? -1)) hits.set(target, at)
    cleared.set(key, hits)
  }
  let changed = false
  const retained = base.incidents.map((incident) => {
    if (incident.recoveredAt !== undefined) return incident
    // A restored miss has no target evidence and cannot own a new session's misses.
    const previous = incident[pendingTargets]
    if (incident.kind === 'miss' && !previous) return incident
    const key = issueKey(incident)
    const ongoing = current.delete(key)
    const hits = cleared.get(key)
    if (previous) {
      const remaining = new Map(previous)
      const active = misses.get(key)
      for (const [target, at] of active ?? [])
        remaining.set(target, Math.max(previous.get(target) ?? now, at))
      for (const [target, since] of previous) {
        if (!active?.has(target) && (hits?.get(target) ?? -1) >= since)
          remaining.delete(target)
      }
      if (remaining.size) {
        if (
          remaining.size === previous.size &&
          [...previous].every(([target, at]) => remaining.get(target) === at)
        )
          return incident
        changed = true
        return { ...incident, [pendingTargets]: remaining }
      }
    } else if (ongoing || (hits?.get('') ?? -1) < incident.startedAt)
      return incident
    changed = true
    next.recoveredCount++
    return { ...incident, [pendingTargets]: undefined, recoveredAt: now }
  })
  if (!current.size && !changed) return next

  const started = Array.from(current, ([key, { kind, lineId, app }]) => {
    next.incidentCount++
    if (kind === 'drift') next.driftCount++
    if (kind === 'miss') next.missCount++
    const targets = misses.get(key)
    return {
      kind,
      lineId,
      app: app && processBasename(app),
      startedAt: now,
      [pendingTargets]:
        targets &&
        new Map(Array.from(targets.keys(), (target) => [target, now])),
    }
  })
  // Evicting open issues would count the same ongoing failure on every frame.
  let recovered = 0
  next.incidents = [
    ...started,
    ...retained.filter(
      (event) =>
        event.recoveredAt === undefined || ++recovered <= MAX_RECOVERED,
    ),
  ]
  return next
}

function readHistory(now: number): GuardHistory {
  const day = localDay(now)
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const data: GuardHistory | null = raw && JSON.parse(raw)
    if (
      data?.day === day &&
      Array.isArray(data.incidents) &&
      Array.isArray(data.latestChecks)
    )
      return data
  } catch {
    // Private storage may be unavailable.
  }
  return emptyHistory(day)
}

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
let published: GuardHistory | undefined
let pending: GuardHistory | undefined
// Never restore a heartbeat across restarts.
let lastObservedAt: number | undefined

export function recordGuardFrame(frame: GuardFrame) {
  const before = (published ??= readHistory(frame.now))
  const next = reduceGuardHistory(pending ?? before, frame, lastObservedAt)
  lastObservedAt = frame.observing ? frame.now : undefined
  pending = next
  const elapsed = next.monitoredMs - before.monitoredMs
  if (
    before.day === next.day &&
    before.incidentCount === next.incidentCount &&
    before.recoveredCount === next.recoveredCount &&
    before.checkCount === next.checkCount &&
    (elapsed === 0 || (frame.observing && elapsed < SAVE_INTERVAL_MS))
  )
    return
  published = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Keep showing this session's observations if storage is full.
  }
  for (const listener of listeners) listener()
}

const snapshot = () => (published ??= readHistory(Date.now()))
export const useGuardHistory = () =>
  useSyncExternalStore(subscribe, snapshot, snapshot)
