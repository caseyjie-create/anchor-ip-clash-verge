import { describe, expect, it } from 'vitest'

import {
  buildBrowserCheckUrl,
  canAutoResumeLock,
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

  it('treats missing region as unknown and prevents stale or unknown samples from auto-resuming a pause', () => {
    const pausedAt = 1_700_000_100_000
    const pause = { pausedAt }
    const regionLine = {
      exitLockMode: 'regionLock' as const,
      lockedExitRegion: 'US',
    }

    // Missing location => status 'unknown', must NOT auto-resume
    const unknownEval = evaluateExitLock(regionLine, {
      exitIp: '203.0.113.25',
      confirmed: true,
      location: '',
      checkedAt: pausedAt + 10_000,
    })
    expect(unknownEval.violated).toBe(false)
    expect(unknownEval.status).toBe('unknown')
    expect(
      canAutoResumeLock(
        unknownEval,
        { exitIp: '203.0.113.25', confirmed: true, checkedAt: pausedAt + 10_000 },
        pause,
        { nowMs: pausedAt + 15_000 },
      ),
    ).toBe(false)

    // Older compliant sample measured BEFORE pausedAt must NOT auto-resume
    const exactLine = {
      exitLockMode: 'exactIpLock' as const,
      lockedExitIp: '203.0.113.25',
    }
    const staleSample = {
      exitIp: '203.0.113.25',
      confirmed: true,
      checkedAt: pausedAt - 5_000,
    }
    const compliantEval = evaluateExitLock(exactLine, staleSample)
    expect(compliantEval.status).toBe('compliant')
    expect(
      canAutoResumeLock(compliantEval, staleSample, pause, {
        nowMs: pausedAt + 5_000,
      }),
    ).toBe(false)

    // Probe that STARTED before pausedAt must NOT auto-resume even if checkedAt > pausedAt
    const inFlightPrePauseSample = {
      exitIp: '203.0.113.25',
      confirmed: true,
      startedAt: pausedAt - 2_000,
      checkedAt: pausedAt + 3_000,
    }
    expect(
      canAutoResumeLock(
        evaluateExitLock(exactLine, inFlightPrePauseSample),
        inFlightPrePauseSample,
        pause,
        { nowMs: pausedAt + 5_000 },
      ),
    ).toBe(false)

    // Global ISO country normalization matches full English/Chinese names to ISO-2 codes
    expect(extractExitRegion('Malaysia · Kuala Lumpur')).toBe('MY')
    expect(extractExitRegion('马来西亚')).toBe('MY')
    expect(
      evaluateExitLock(
        { exitLockMode: 'regionLock', lockedExitRegion: 'Malaysia' },
        { exitIp: '203.0.113.55', confirmed: true, location: 'MY · Kuala Lumpur' },
      ).violated,
    ).toBe(false)

    // Fresh compliant sample measured strictly AFTER pausedAt may auto-resume
    const freshSample = {
      exitIp: '203.0.113.25',
      confirmed: true,
      startedAt: pausedAt + 1_000,
      checkedAt: pausedAt + 5_000,
    }
    expect(
      canAutoResumeLock(
        evaluateExitLock(exactLine, freshSample),
        freshSample,
        pause,
        { nowMs: pausedAt + 10_000 },
      ),
    ).toBe(true)
  })
})
