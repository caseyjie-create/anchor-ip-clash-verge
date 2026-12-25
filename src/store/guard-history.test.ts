import { expect, it } from 'vitest'

import { reduceGuardHistory } from './guard-history'

const now = new Date(2026, 11, 23, 12).getTime()
const miss = {
  kind: 'miss' as const,
  target: 'api.example.com',
  lineId: 'main',
  app: 'Chat.exe',
}
const idle = { now, observing: true, issues: [], resolved: [], checks: [] }

it('keeps one incident until positive recovery, even with simultaneous hits', () => {
  const mixed = {
    ...idle,
    issues: [miss, { ...miss, app: 'C:\\Apps\\CHAT.exe' }],
    resolved: [miss],
  }
  const first = reduceGuardHistory(undefined, mixed)
  const repeat = reduceGuardHistory(first, mixed)
  const quiet = reduceGuardHistory(repeat, {
    ...idle,
    resolved: [{ ...miss, observedAt: now - 1 }],
  })
  expect(quiet.incidents).toMatchObject([
    { kind: 'miss', app: 'CHAT.exe', startedAt: now },
  ])
  expect(JSON.stringify(quiet)).not.toContain(miss.target)
  const unrelated = reduceGuardHistory(quiet, {
    ...idle,
    resolved: [{ ...miss, target: 'other.example.com' }],
  })
  expect(unrelated.recoveredCount).toBe(0)
  const fixed = reduceGuardHistory(unrelated, {
    ...idle,
    now: now + 1000,
    resolved: [
      { ...miss, observedAt: now + 500 },
      { ...miss, observedAt: now - 1 },
    ],
  })
  expect(fixed.incidents[0].recoveredAt).toBe(now + 1000)
  const again = reduceGuardHistory(fixed, { ...mixed, now: now + 2000 })
  expect(again).toMatchObject({
    incidentCount: 2,
    recoveredCount: 1,
    missCount: 2,
  })
})

it('requires fresh evidence for each affected destination without persisting them', () => {
  const other = { ...miss, target: 'second.example.com' }
  const first = reduceGuardHistory(undefined, {
    ...idle,
    issues: [miss, other],
  })
  const partial = reduceGuardHistory(first, { ...idle, resolved: [other] })
  expect(partial.recoveredCount).toBe(0)
  const restored = JSON.parse(JSON.stringify(partial))
  const fixed = { ...idle, now: now + 1000, resolved: [miss] }
  expect(reduceGuardHistory(restored, fixed).recoveredCount).toBe(0)
  expect(reduceGuardHistory(partial, fixed).recoveredCount).toBe(1)
  const afterRestart = reduceGuardHistory(restored, {
    ...idle,
    now: now + 2000,
    issues: [{ ...other, observedAt: now + 1500 }],
  })
  const recovered = reduceGuardHistory(afterRestart, {
    ...idle,
    now: now + 3000,
    resolved: [other],
  })
  expect(recovered).toMatchObject({ incidentCount: 2, recoveredCount: 1 })
  expect(recovered.incidents[1].recoveredAt).toBeUndefined()
})

it('rejects hits that predate the latest miss to the same destination', () => {
  const first = reduceGuardHistory(undefined, { ...idle, issues: [miss] })
  const later = reduceGuardHistory(first, {
    ...idle,
    now: now + 3000,
    issues: [
      { ...miss, observedAt: now + 2000 },
      { ...miss, observedAt: Number.NaN },
    ],
  })
  const olderHit = reduceGuardHistory(later, {
    ...idle,
    now: now + 4000,
    resolved: [{ ...miss, observedAt: now + 1000 }],
  })
  expect(olderHit.recoveredCount).toBe(0)
  const fresh = reduceGuardHistory(olderHit, {
    ...idle,
    now: now + 5000,
    resolved: [{ ...miss, observedAt: now + 4000 }],
  })
  expect(fresh).toMatchObject({ incidentCount: 1, recoveredCount: 1 })
})

it('deduplicates probes and excludes blind gaps, restarts and prior days', () => {
  const checks = [{ lineId: 'main', checkedAt: now }]
  const first = reduceGuardHistory(undefined, { ...idle, checks })
  const live = reduceGuardHistory(
    first,
    { ...idle, now: now + 5000, checks },
    now,
  )
  const wake = reduceGuardHistory(
    live,
    { ...idle, now: now + 60_000 },
    now + 5000,
  )
  const fresh = reduceGuardHistory(wake, { ...idle, now: now + 61_000 })
  expect(fresh).toMatchObject({ monitoredMs: 5000, checkCount: 1 })
  const tomorrow = new Date(2026, 11, 24, 0, 0, 1).getTime()
  const next = reduceGuardHistory(
    fresh,
    { ...idle, now: tomorrow, checks },
    tomorrow - 5000,
  )
  expect(next).toMatchObject({ monitoredMs: 0, checkCount: 0 })
})
