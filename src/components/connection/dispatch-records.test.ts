import { expect, it } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import { dispatchRecords } from './dispatch-records'

const line = { id: 'main' } as FixedIpRouteProfile
const residential = {
  id: 'actual',
  chains: ['Tokyo', 'US_VPS_Jump', 'Residential_ISP'],
} as IConnectionsItem
const direct = {
  id: 'bypass',
  chains: ['DIRECT', 'Fallback'],
} as IConnectionsItem
const previous = { ...direct, id: 'previous' }
const records = { active: [residential, direct], closed: [previous] }
const lineOf = (row: IConnectionsItem) =>
  row === residential ? line : undefined

it('keeps the full app hit count when searching a single domain', () => {
  const result = dispatchRecords(
    records,
    lineOf,
    line.id,
    (row) => row === direct,
    undefined,
  )
  expect(result).toMatchObject({
    mixed: true,
    hits: 1,
    activeCount: 1,
    closedCount: 0,
  })
  expect(result.shown).toEqual([direct])
})

it('filters by final outbound within the selected connection state', () => {
  const filter = { app: 'browser', closed: false, outlet: 'DIRECT' }
  const current = dispatchRecords(records, lineOf, line.id, undefined, filter)
  expect(current.shown).toEqual([direct])
  expect(current.exits.get('Residential_ISP')?.first).toBe(residential)
  const history = dispatchRecords(records, lineOf, line.id, undefined, {
    ...filter,
    closed: true,
  })
  expect(history.shown).toEqual([previous])
  const afterClose = dispatchRecords(
    { active: [residential], closed: [previous, direct] },
    lineOf,
    line.id,
    undefined,
    filter,
  )
  expect(afterClose.shown).toHaveLength(0)
  expect(afterClose.row).toBeUndefined()
})
