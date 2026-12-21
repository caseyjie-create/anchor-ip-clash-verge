import { describe, expect, it } from 'vitest'

import {
  buildBrowserCheckUrl,
  evaluateExitLock,
  extractExitRegion,
} from './exit-lock'

describe('exit-lock helpers', () => {
  it('normalizes country names and ISO codes consistently', () => {
    expect(extractExitRegion('United States · Los Angeles')).toBe('US')
    expect(extractExitRegion('US · San Jose')).toBe('US')
    expect(extractExitRegion('日本 · 东京')).toBe('JP')
    expect(extractExitRegion('UK · London')).toBe('GB')
    expect(extractExitRegion('')).toBeNull()
  })

  it('triggers exact IP lock only on confirmed mismatch', () => {
    const line = {
      exitLockMode: 'exactIpLock' as const,
      lockedExitIp: '203.0.113.25',
    }
    expect(
      evaluateExitLock(line, { exitIp: '203.0.113.25', confirmed: true })
        .violated,
    ).toBe(false)
    expect(
      evaluateExitLock(line, { exitIp: '203.0.113.89', confirmed: false })
        .violated,
    ).toBe(false)
    const breached = evaluateExitLock(line, {
      exitIp: '203.0.113.89',
      confirmed: true,
    })
    expect(breached.violated).toBe(true)
    expect(breached.kind).toBe('ip')
    expect(breached.expectedIp).toBe('203.0.113.25')
    expect(breached.observedIp).toBe('203.0.113.89')
  })

  it('triggers region lock when country drifts even if proxy stays online', () => {
    const line = {
      exitLockMode: 'regionLock' as const,
      lockedExitRegion: 'United States',
    }
    expect(
      evaluateExitLock(line, {
        exitIp: '203.0.113.25',
        confirmed: true,
        location: 'US · New York',
      }).violated,
    ).toBe(false)
    const breached = evaluateExitLock(line, {
      exitIp: '198.51.100.12',
      confirmed: true,
      location: 'Japan · Tokyo',
    })
    expect(breached.violated).toBe(true)
    expect(breached.kind).toBe('region')
    expect(breached.expectedRegion).toBe('US')
    expect(breached.observedRegion).toBe('JP')
  })

  it('puts expected IP only in URL hash fragment, never query string', () => {
    const url = buildBrowserCheckUrl('203.0.113.25', '美国工作专线')
    expect(url).toMatch(/^https:\/\/anchor-ip\.cc\/check\/#/)
    expect(url).not.toContain('?')
    expect(url).toContain('expected=203.0.113.25')
  })
})
