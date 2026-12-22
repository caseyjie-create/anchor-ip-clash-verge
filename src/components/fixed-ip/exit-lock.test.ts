import { describe, expect, it } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import {
  buildBrowserCheckUrl,
  canAutoResumeLock,
  evaluateExitLock,
  extractExitRegion,
  lineSwapPathFingerprint,
  validateManualSwapCandidate,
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

  it('requires fresh dual-source re-probe before manual swap and flags A -> B -> C drift', () => {
    const pausedAt = 1_700_000_100_000
    const line = {
      exitLockMode: 'exactIpLock' as const,
      lockedExitIp: '203.0.113.10',
      lockedExitRegion: 'US',
    }
    const pause = {
      pausedAt,
      observedIp: '203.0.113.20',
      observedRegion: 'US',
    }

    // 1. A -> B -> C: fresh dual-source probe sees C (203.0.113.30), never silently accepts B.
    const abc = validateManualSwapCandidate(
      line,
      {
        exitIp: '203.0.113.30',
        confirmed: true,
        location: 'US · San Jose',
        startedAt: pausedAt + 2_000,
        checkedAt: pausedAt + 4_000,
      },
      pause,
      {
        initialFingerprint: 'fp1',
        currentFingerprint: 'fp1',
        initialPausedAt: pausedAt,
        nowMs: pausedAt + 5_000,
      },
    )
    expect(abc.ok).toBe(true)
    if (abc.ok) {
      expect(abc.action).toBe('confirm_new_exit')
      expect(abc.nextIp).toBe('203.0.113.30')
      expect(abc.driftedAgainFromPause).toBe(true)
    }

    // 2. Single-source or late pre-pause sample or config change keeps protection active.
    const single = validateManualSwapCandidate(
      line,
      {
        exitIp: '203.0.113.30',
        confirmed: false,
        startedAt: pausedAt + 2_000,
        checkedAt: pausedAt + 4_000,
      },
      pause,
      { nowMs: pausedAt + 5_000 },
    )
    expect(single.ok).toBe(false)
    if (!single.ok) expect(single.code).toBe('unconfirmed')

    const late = validateManualSwapCandidate(
      line,
      {
        exitIp: '203.0.113.30',
        confirmed: true,
        startedAt: pausedAt - 500,
        checkedAt: pausedAt + 3_000,
      },
      pause,
      { nowMs: pausedAt + 5_000 },
    )
    expect(late.ok).toBe(false)
    if (!late.ok) expect(late.code).toBe('stale_sample')

    const cfgChanged = validateManualSwapCandidate(
      line,
      {
        exitIp: '203.0.113.30',
        confirmed: true,
        startedAt: pausedAt + 2_000,
        checkedAt: pausedAt + 4_000,
      },
      pause,
      {
        initialFingerprint: 'fp1',
        currentFingerprint: 'fp2',
        nowMs: pausedAt + 5_000,
      },
    )
    expect(cfgChanged.ok).toBe(false)
    if (!cfgChanged.ok) expect(cfgChanged.code).toBe('config_changed')

    // 3. A -> B -> A: exit returned to original baseline -> resume_original without changing baseline.
    const restored = validateManualSwapCandidate(
      line,
      {
        exitIp: '203.0.113.10',
        confirmed: true,
        location: 'US · Los Angeles',
        startedAt: pausedAt + 2_000,
        checkedAt: pausedAt + 4_000,
      },
      pause,
      { nowMs: pausedAt + 5_000 },
    )
    expect(restored.ok).toBe(true)
    if (restored.ok) {
      expect(restored.action).toBe('resume_original')
      expect(restored.nextIp).toBe('203.0.113.10')
    }
  })

  it('rejects manual swap/resume when transit node, pool, dialer, or revision drifts after probing', () => {
    const pausedAt = 1_700_000_100_000
    const baseLine: FixedIpRouteProfile = {
      id: 'main',
      name: '主专线',
      enabled: true,
      useThreeHop: true,
      skipVpsHop: true,
      firstHopTarget: 'PROXY',
      firstHopRegion: undefined,
      firstHopPool: [{ region: 'JP', nodes: ['JP-02', 'JP-01'] }],
      vps: { proxyType: 'socks5', server: '', port: 0, udp: true },
      residential: {
        proxyType: 'socks5',
        server: '203.0.113.10',
        port: 8443,
        udp: true,
      },
      localPort: 18101,
      localPortAllowLan: false,
      failClosed: true,
      exitLockMode: 'exactIpLock',
      lockedExitIp: '203.0.113.10',
      lockedExitRegion: 'US',
      presetIds: [],
      customDomains: [],
      processNames: [],
    }
    // Pool order normalization keeps identical fingerprint; changing pool/target/port changes it.
    const samePoolReordered = {
      ...baseLine,
      firstHopPool: [{ region: 'jp', nodes: ['JP-01', 'JP-02'] }],
    }
    expect(lineSwapPathFingerprint(baseLine)).toBe(
      lineSwapPathFingerprint(samePoolReordered),
    )
    expect(
      lineSwapPathFingerprint({
        ...baseLine,
        firstHopPool: [{ region: 'KR', nodes: ['KR-01'] }],
      }),
    ).not.toBe(lineSwapPathFingerprint(baseLine))
    expect(
      lineSwapPathFingerprint({ ...baseLine, localPort: 18109 }),
    ).not.toBe(lineSwapPathFingerprint(baseLine))

    const pause = {
      pausedAt,
      observedIp: '203.0.113.89',
      observedRegion: 'US',
    }
    const fresh = {
      exitIp: '203.0.113.89',
      confirmed: true,
      location: 'US · Los Angeles',
      startedAt: pausedAt + 2_000,
      checkedAt: pausedAt + 4_000,
    }
    const fp = lineSwapPathFingerprint(baseLine)

    // Matching transit + revision + dialer succeeds.
    expect(
      validateManualSwapCandidate(baseLine, fresh, pause, {
        initialFingerprint: fp,
        currentFingerprint: fp,
        initialRevision: 'r1',
        currentRevision: 'r1',
        initialDialerTarget: 'PROXY',
        currentDialerTarget: 'PROXY',
        probedEntry: 'JP-01',
        currentEntry: 'JP-01',
        useThreeHop: true,
        entryBlocked: false,
        initialPausedAt: pausedAt,
        nowMs: pausedAt + 5_000,
      }).ok,
    ).toBe(true)

    // Transit node switched JP-01 -> KR-01 between probe and confirm MUST reject with route_changed.
    const transitSwitched = validateManualSwapCandidate(baseLine, fresh, pause, {
      initialFingerprint: fp,
      currentFingerprint: fp,
      initialRevision: 'r1',
      currentRevision: 'r1',
      initialDialerTarget: 'PROXY',
      currentDialerTarget: 'PROXY',
      probedEntry: 'JP-01',
      currentEntry: 'KR-01',
      useThreeHop: true,
      entryBlocked: false,
      initialPausedAt: pausedAt,
      nowMs: pausedAt + 5_000,
    })
    expect(transitSwitched.ok).toBe(false)
    if (!transitSwitched.ok) expect(transitSwitched.code).toBe('route_changed')

    // Missing currentEntry in 3-hop must never wildcard-match.
    const missingEntry = validateManualSwapCandidate(baseLine, fresh, pause, {
      initialFingerprint: fp,
      currentFingerprint: fp,
      probedEntry: 'JP-01',
      currentEntry: undefined,
      useThreeHop: true,
      initialPausedAt: pausedAt,
      nowMs: pausedAt + 5_000,
    })
    expect(missingEntry.ok).toBe(false)
    if (!missingEntry.ok) expect(missingEntry.code).toBe('route_changed')

    // LoadBalance pool member change MUST reject.
    const lbChanged = validateManualSwapCandidate(baseLine, fresh, pause, {
      initialFingerprint: fp,
      currentFingerprint: fp,
      probedEntry: 'LB_POOL',
      currentEntry: 'LB_POOL',
      useThreeHop: true,
      initialLoadBalanceMembers: '["US-01","US-02"]',
      currentLoadBalanceMembers: '["US-01"]',
      initialPausedAt: pausedAt,
      nowMs: pausedAt + 5_000,
    })
    expect(lbChanged.ok).toBe(false)
    if (!lbChanged.ok) expect(lbChanged.code).toBe('route_changed')
  })
})
