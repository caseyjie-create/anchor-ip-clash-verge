import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import {
  clearExitDriftHistory,
  evaluateLineStability,
  getExitDriftSummary,
  recordExitIpObservation,
} from './exit-drift-history'
import { analyzePortPool } from './port-pool-report'
import {
  lineEndpointFingerprint,
  PURITY_POOL_MAX_AGE_MS,
  type CachedPuritySnapshot,
} from './purity-cache'

const makeLine = (id: string, name: string, port: number): FixedIpRouteProfile => ({
  id,
  name,
  enabled: true,
  localPort: port,
  localPortAllowLan: false,
  useThreeHop: true,
  skipVpsHop: true,
  firstHopTarget: 'PROXY',
  vps: { proxyType: 'socks5', server: '', port: 0, udp: true },
  residential: {
    proxyType: 'socks5',
    server: '198.51.100.1',
    port: 1080,
    udp: true,
  },
  failClosed: true,
  exitLockMode: 'alertOnly',
  presetIds: [],
  customDomains: [],
  processNames: [],
})

const makePurity = (exitIp: string): CachedPuritySnapshot => ({
  exitIp,
  location: 'US · Los Angeles',
  isp: 'AS7922 Comcast',
  purityScore: 98,
  purityLetter: 'A+',
  isDualIsp: true,
  latencyMs: 180,
  confirmed: true,
  checkedAt: Date.now(),
})

describe('port-pool stability and duplicate exit detection', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
      clear: () => store.clear(),
    })
    clearExitDriftHistory('l1')
    clearExitDriftHistory('l2')
    clearExitDriftHistory('l3')
    clearExitDriftHistory('l4')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('distinguishes untested, observing, stable, drifted, and lock_violated states', () => {
    expect(evaluateLineStability(getExitDriftSummary('l1')).state).toBe('untested')

    recordExitIpObservation('l1', '203.0.113.10', 'US · LA')
    expect(evaluateLineStability(getExitDriftSummary('l1')).state).toBe('observing')

    recordExitIpObservation('l1', '203.0.113.10', 'US · LA')
    expect(evaluateLineStability(getExitDriftSummary('l1')).state).toBe('stable')

    expect(
      evaluateLineStability(getExitDriftSummary('l1'), { lockPaused: true }).state,
    ).toBe('lock_violated')

    recordExitIpObservation('l1', '203.0.113.99', 'US · NY')
    expect(evaluateLineStability(getExitDriftSummary('l1')).state).toBe('drifted')
  })

  it('detects duplicate public exit IPs, failures, and untested lines accurately', () => {
    const lines = [
      makeLine('l1', '美国 01', 18101),
      makeLine('l2', '美国 02', 18102),
      makeLine('l3', '美国 03', 18103),
      makeLine('l4', '日本 01', 18104),
    ]
    const purities: Record<string, CachedPuritySnapshot> = {
      l1: { ...makePurity('203.0.113.21'), endpointKey: lineEndpointFingerprint(lines[0]) },
      l2: { ...makePurity('203.0.113.22'), endpointKey: lineEndpointFingerprint(lines[1]) },
      l3: { ...makePurity('203.0.113.21'), endpointKey: lineEndpointFingerprint(lines[2]) },
    }
    const summary = analyzePortPool(
      lines,
      purities,
      { l4: '认证失败' },
      new Set<string>(),
    )
    expect(summary.total).toBe(4)
    expect(summary.available).toBe(3)
    expect(summary.uniqueExitCount).toBe(2)
    expect(summary.duplicateGroupCount).toBe(1)
    expect(summary.duplicateLineCount).toBe(2)
    expect(summary.failedCount).toBe(1)
    expect(summary.byLineId.l1.state).toBe('duplicate')
    expect(summary.byLineId.l1.duplicatePeerNames).toEqual(['美国 03'])
    expect(summary.byLineId.l2.state).toBe('independent')
    expect(summary.byLineId.l4.state).toBe('failed')
  })

  it('excludes single-source, expired, and changed-endpoint snapshots from independent pool exits', () => {
    const now = 1_750_000_000_000
    const l1 = makeLine('l1', '单源未确认', 18101)
    const l2 = makeLine('l2', '过期样本', 18102)
    const l3 = makeLine('l3', '已换代理', 18103)
    const purities: Record<string, CachedPuritySnapshot> = {
      l1: {
        ...makePurity('203.0.113.31'),
        confirmed: false,
        checkedAt: now - 10_000,
        endpointKey: lineEndpointFingerprint(l1),
      },
      l2: {
        ...makePurity('203.0.113.32'),
        confirmed: true,
        checkedAt: now - PURITY_POOL_MAX_AGE_MS - 60_000,
        endpointKey: lineEndpointFingerprint(l2),
      },
      l3: {
        ...makePurity('203.0.113.33'),
        confirmed: true,
        checkedAt: now - 10_000,
        endpointKey: '3h|novps|socks5|198.51.100.99|1080|',
      },
    }
    const summary = analyzePortPool(
      [l1, l2, l3],
      purities,
      {},
      new Set<string>(),
      now,
    )
    expect(summary.available).toBe(0)
    expect(summary.uniqueExitCount).toBe(0)
    expect(summary.untestedCount).toBe(3)
    expect(summary.byLineId.l1.state).toBe('untested')
    expect(summary.byLineId.l2.state).toBe('untested')
    expect(summary.byLineId.l3.state).toBe('untested')
  })

  it('excludes disabled and lock-paused lines from duplicate/available counts and hashes residential password into fingerprint', () => {
    const l1 = makeLine('l1', '美国 01', 18101)
    const l2 = { ...makeLine('l2', '美国 02（已禁用）', 18102), enabled: false }
    const l3 = makeLine('l3', '美国 03（已暂停）', 18103)
    const purities: Record<string, CachedPuritySnapshot> = {
      l1: { ...makePurity('203.0.113.21'), endpointKey: lineEndpointFingerprint(l1) },
      l2: { ...makePurity('203.0.113.21'), endpointKey: lineEndpointFingerprint(l2) },
      l3: { ...makePurity('203.0.113.21'), endpointKey: lineEndpointFingerprint(l3) },
    }
    const summary = analyzePortPool(
      [l1, l2, l3],
      purities,
      {},
      new Set<string>(['l3']),
    )
    expect(summary.available).toBe(1)
    expect(summary.uniqueExitCount).toBe(1)
    expect(summary.duplicateGroupCount).toBe(0)
    expect(summary.byLineId.l1.state).toBe('independent')
    expect(summary.byLineId.l2.state).toBe('disabled')
    expect(summary.byLineId.l3.state).toBe('lock_paused')

    const fp1 = lineEndpointFingerprint({
      ...l1,
      residential: { ...l1.residential, password: 'pw-a' },
    })
    const fp2 = lineEndpointFingerprint({
      ...l1,
      residential: { ...l1.residential, password: 'pw-b' },
    })
    expect(fp1).not.toBe(fp2)
    expect(fp1).not.toContain('pw-a')
  })

  it('excludes lock-enforcement failures, lock mismatches, unknown regions, and master-disabled pools from independent available exits', () => {
    const l1 = {
      ...makeLine('l1', '暂停失败线', 18101),
      exitLockMode: 'exactIpLock' as const,
      lockedExitIp: '203.0.113.18',
    }
    const l2 = {
      ...makeLine('l2', '出口不符线', 18102),
      exitLockMode: 'exactIpLock' as const,
      lockedExitIp: '203.0.113.22',
    }
    const l3 = {
      ...makeLine('l3', '地区未知线', 18103),
      exitLockMode: 'regionLock' as const,
      lockedExitRegion: 'JP',
    }
    const l4 = makeLine('l4', '正常独立线', 18104)
    const purities: Record<string, CachedPuritySnapshot> = {
      l1: { ...makePurity('198.51.100.88'), endpointKey: lineEndpointFingerprint(l1) },
      l2: { ...makePurity('198.51.100.99'), endpointKey: lineEndpointFingerprint(l2) },
      l3: { ...makePurity('203.0.113.66'), location: '', endpointKey: lineEndpointFingerprint(l3) },
      l4: { ...makePurity('203.0.113.77'), endpointKey: lineEndpointFingerprint(l4) },
    }
    const summary = analyzePortPool(
      [l1, l2, l3, l4],
      purities,
      {},
      new Set<string>(),
      undefined,
      {
        masterEnabled: true,
        enforcementFailures: {
          l1: {
            profileId: 'l1',
            reason: 'core busy',
            evalKey: 'pause:l1:198.51.100.88:',
            retryCount: 2,
            failedAt: Date.now(),
          },
        },
      },
    )
    expect(summary.available).toBe(1)
    expect(summary.uniqueExitCount).toBe(1)
    expect(summary.lockIssueCount).toBe(3)
    expect(summary.byLineId.l1.state).toBe('lock_enforcement_failed')
    expect(summary.byLineId.l2.state).toBe('lock_mismatch')
    expect(summary.byLineId.l3.state).toBe('lock_unverified')
    expect(summary.byLineId.l4.state).toBe('independent')

    // Master switch off marks all lines disabled with 0 available.
    const masterOff = analyzePortPool(
      [l1, l4],
      purities,
      {},
      new Set<string>(),
      undefined,
      { masterEnabled: false },
    )
    expect(masterOff.available).toBe(0)
    expect(masterOff.uniqueExitCount).toBe(0)
    expect(masterOff.disabledCount).toBe(2)
    expect(masterOff.byLineId.l4.state).toBe('disabled')
  })
})
