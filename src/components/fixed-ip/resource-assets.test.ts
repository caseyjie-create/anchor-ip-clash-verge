import { describe, expect, it } from 'vitest'

import {
  classifyExpiry,
  evaluateResourceAssets,
  type UserResourceAsset,
} from './resource-assets'

describe('resource-assets', () => {
  it('classifies expiry tiers accurately for 7d/3d/1d reminders and expired items', () => {
    expect(classifyExpiry(-2).urgency).toBe('expired')
    expect(classifyExpiry(1).urgency).toBe('day1')
    expect(classifyExpiry(3).urgency).toBe('day3')
    expect(classifyExpiry(7).urgency).toBe('day7')
    expect(classifyExpiry(20).urgency).toBe('ok')
    expect(classifyExpiry(null).urgency).toBe('none')
  })

  it('merges manual assets with subscription expire timestamps and rolls up monthly costs', () => {
    const now = Date.UTC(2026, 11, 21, 10, 0, 0) // 2026-12-21
    const manual: UserResourceAsset[] = [
      {
        id: 'res-1',
        kind: 'residential',
        name: '美国住宅 01',
        provider: 'Cliproxy',
        expiresAt: '2026-12-23',
        monthlyCost: 6.5,
        currency: 'USD',
        linkedLineId: 'main',
      },
      {
        id: 'vps-1',
        kind: 'vps',
        name: '洛杉矶 VPS',
        provider: 'RackNerd',
        expiresAt: '2026-12-19',
        monthlyCost: 1.5,
        currency: 'USD',
      },
    ]
    const profiles = [
      {
        uid: 'p1',
        type: 'remote',
        name: '香港中转订阅',
        home: 'https://example.com/user',
        extra: {
          upload: 0,
          download: 0,
          total: 100,
          expire: Math.floor(Date.UTC(2026, 11, 26) / 1000),
        },
      },
    ] as unknown as IProfileItem[]

    const res = evaluateResourceAssets(manual, profiles, undefined, now)
    expect(res.expiredCount).toBe(1)
    expect(res.expiringCount).toBe(2)
    expect(res.monthlyUsd).toBe(8)
    expect(res.items[0].id).toBe('vps-1')
    expect(res.items.some((i) => i.autoFromProfile && i.name === '香港中转订阅')).toBe(true)
  })
})
