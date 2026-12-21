import { expect, it } from 'vitest'

import { demoProxyView } from '@/components/home/route-demo'

import { nodeHealth, observeEntry } from './entry-history'

it('invalidates earlier observations on switch, return, and uncertain routing', () => {
  const view = demoProxyView
  const group = view.groups[0]
  const [a, b] = group.members.map((member) => member.name)
  const initial = {
    id: 'main',
    outbound: 'Residential_ISP',
    pool: 'JP',
    path: 'primary',
    current: a,
  }
  const first = observeEntry(undefined, initial, view, group, 0)
  expect(observeEntry(first, initial, view, group, 1)).toBe(first)
  const change = observeEntry(first, { ...initial, current: b }, view, group, 2)
  const back = observeEntry(change, initial, view, group, 3)
  expect(back.generation).toBe(2)
  expect(back.changes[0]).toMatchObject({ from: b, to: a, at: 3 })
  const backup = observeEntry(
    back,
    { ...initial, path: 'backup' },
    view,
    group,
    4,
  )
  expect(backup.generation).toBe(3)
  expect(backup.changes).toBe(back.changes)
  const lost = observeEntry(
    backup,
    { ...initial, current: undefined },
    undefined,
    undefined,
    5,
  )
  const restored = observeEntry(lost, initial, view, group, 6)
  expect(restored.generation).toBe(5)
  expect(restored.changes).toBe(back.changes)
  expect(
    observeEntry(back, { ...initial, pool: 'TW' }, view, group, 7).changes,
  ).toEqual([])
  expect(
    observeEntry(back, { ...initial, id: 'extra' }, view, group, 8).changes,
  ).toEqual([])
})

it('distinguishes a removed member and expiry from a timeout', () => {
  const view = demoProxyView
  const group = view.groups[0]
  const base = {
    id: 'main',
    outbound: 'Residential_ISP',
    pool: 'JP',
    path: 'primary',
  }
  const start = observeEntry(
    undefined,
    { ...base, current: 'old' },
    view,
    group,
    0,
  )
  const result = observeEntry(
    start,
    { ...base, current: group.now },
    view,
    group,
    1,
  )
  expect(result.changes[0].detail).toContain('移出候选')
  const time = new Date(0).toISOString()
  expect(nodeHealth({ time, delay: 0 }, 1)).toBe('timeout')
  expect(nodeHealth({ time, delay: 40 }, 1)).toBe('measured')
  expect(nodeHealth({ time, delay: 40 }, 180_001)).toBe('stale')
  expect(nodeHealth(undefined, 1)).toBe('untested')
})
