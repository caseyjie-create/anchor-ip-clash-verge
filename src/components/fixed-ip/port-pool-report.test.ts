import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import {
  clearExitDriftHistory,
  evaluateLineStability,
  getExitDriftSummary,
  recordExitIpObservation,
} from './exit-drift-history'
import {
  analyzePortPool,
  applyPortPoolRowCheck,
  applyPortPoolSelectAll,
  formatBatchModalExport,
  formatCopiedEndpointNotice,
  formatPortPoolExport,
  selectBatchModalExportLines,
  selectPortPoolExportLines,
} from './port-pool-report'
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

  it('scopes port-pool exports strictly to filtered/selected rows without full-pool fallback and separates sanitized vs credential formats', () => {
    const allLines = Array.from({ length: 10 }, (_, idx) => ({
      ...makeLine(`l${idx + 1}`, `专线 ${idx + 1}`, 18101 + idx),
      localPortUsername: `user${idx + 1}`,
      localPortPassword: `secretPass${idx + 1}`,
    }))
    const filtered = allLines.slice(0, 3)
    const selected = new Set<string>(['l1', 'l2', 'l9']) // l9 is hidden outside filtered
    const summary = analyzePortPool(allLines, {}, {}, new Set<string>())

    // Selected scope intersects with visible filtered rows (only l1 & l2, never hidden l9).
    const selectedOut = selectPortPoolExportLines({
      allLines,
      filteredLines: filtered,
      selectedIds: selected,
      scope: 'selected',
      exportVerifiedOnly: false,
      masterEnabled: true,
      auditSummary: summary,
      isConfigured: () => true,
    })
    expect(selectedOut.map((l) => l.id)).toEqual(['l1', 'l2'])

    // Zero filtered results MUST return [] and NEVER fall back to allLines.
    const zeroFiltered = selectPortPoolExportLines({
      allLines,
      filteredLines: [],
      selectedIds: selected,
      scope: 'filtered',
      exportVerifiedOnly: false,
      masterEnabled: true,
      auditSummary: summary,
      isConfigured: () => true,
    })
    expect(zeroFiltered).toHaveLength(0)

    // Sanitized export omits passwords completely; credentials export emits them only when chosen.
    const sanitized = formatPortPoolExport({
      lines: selectedOut,
      credentialMode: 'sanitized',
      masterEnabled: true,
      auditSummary: summary,
    })
    expect(sanitized.includesPasswords).toBe(false)
    expect(sanitized.raw).not.toContain('secretPass')
    expect(sanitized.csv).not.toContain('secretPass')

    const creds = formatPortPoolExport({
      lines: selectedOut,
      credentialMode: 'credentials',
      showPasswords: false,
      masterEnabled: true,
      auditSummary: summary,
    })
    expect(creds.includesPasswords).toBe(true)
    expect(creds.preview).not.toContain('secretPass')
    expect(creds.preview).toContain('••••••')
    expect(creds.raw).toContain('127.0.0.1:18101:user1:secretPass1')
    expect(creds.csv).toContain('secretPass2')
  })

  it('keeps batch export modal strictly scoped on empty filter and sanitized by default', () => {
    const allLines = [
      {
        ...makeLine('l1', '客户 A', 18101),
        localPortUsername: 'alice',
        localPortPassword: 'secret-alpha',
      },
      {
        ...makeLine('l2', '客户 B', 18102),
        localPortUsername: 'bob',
        localPortPassword: 'secret-beta',
      },
    ]

    // Empty allowedLineIds (e.g. search matched 0 rows) must return [] instead of falling back to all lines.
    expect(
      selectBatchModalExportLines({
        allLines,
        allowedLineIds: [],
        isConfigured: () => true,
      }),
    ).toEqual([])

    const scoped = selectBatchModalExportLines({
      allLines,
      allowedLineIds: ['l1'],
      isConfigured: () => true,
    })
    expect(scoped.map((l) => l.id)).toEqual(['l1'])

    for (const format of ['adspower', 'bitbrowser', 'csv'] as const) {
      const sanitized = formatBatchModalExport({
        lines: scoped,
        format,
        host: '127.0.0.1',
        includeCredentials: false,
      })
      expect(sanitized.includesPasswords).toBe(false)
      expect(sanitized.output).not.toContain('secret-alpha')
      expect(sanitized.preview).not.toContain('secret-alpha')
      expect(sanitized.output).not.toContain('secret-beta')
    }

    const withCreds = formatBatchModalExport({
      lines: scoped,
      format: 'adspower',
      host: '127.0.0.1',
      includeCredentials: true,
      showPasswords: false,
    })
    expect(withCreds.includesPasswords).toBe(true)
    expect(withCreds.preview).not.toContain('secret-alpha')
    expect(withCreds.preview).toContain('••••••')
    expect(withCreds.output).toContain('alice:secret-alpha@127.0.0.1:18101')
  })

  it('redacts credentials in single-line copy toast and never auto-widens selected scope on uncheck', () => {
    // BUG 18: copied endpoint toast must never echo credentials or passwords.
    const namedToast = formatCopiedEndpointNotice({
      scheme: 'socks5',
      host: '127.0.0.1',
      port: 18101,
      hasAuth: true,
      lineName: '美国专线 01',
    })
    expect(namedToast).toContain('美国专线 01')
    expect(namedToast).not.toContain('demo2026')
    expect(namedToast).not.toContain('claude:')

    const portToast = formatCopiedEndpointNotice({
      scheme: 'http',
      host: '127.0.0.1',
      port: 18101,
      hasAuth: true,
    })
    expect(portToast).toContain('http://127.0.0.1:18101')
    expect(portToast).not.toContain('@')

    // BUG 19: checking 1 row narrows to 'selected'; unchecking the last row keeps 'selected' (0 rows).
    const allLines = [
      makeLine('l1', '美国 01', 18101),
      makeLine('l2', '美国 02', 18102),
      makeLine('l3', '日本 01', 18103),
      makeLine('l4', '英国 01', 18104),
    ]
    const summary = analyzePortPool(allLines, {}, {}, new Set<string>())
    const checkedOne = applyPortPoolRowCheck({
      visibleCheckedIds: new Set(),
      lineId: 'l1',
      checked: true,
      currentScope: 'filtered',
    })
    expect(checkedOne.nextScope).toBe('selected')
    expect([...checkedOne.nextCheckedIds]).toEqual(['l1'])

    const uncheckedLast = applyPortPoolRowCheck({
      visibleCheckedIds: checkedOne.nextCheckedIds,
      lineId: 'l1',
      checked: false,
      currentScope: checkedOne.nextScope,
    })
    expect(uncheckedLast.nextScope).toBe('selected')
    expect(uncheckedLast.nextCheckedIds.size).toBe(0)
    expect(
      selectPortPoolExportLines({
        allLines,
        filteredLines: allLines,
        selectedIds: uncheckedLast.nextCheckedIds,
        scope: uncheckedLast.nextScope,
        exportVerifiedOnly: false,
        masterEnabled: true,
        auditSummary: summary,
        isConfigured: () => true,
      }),
    ).toEqual([])

    // Deselecting all via header checkbox also preserves 'selected' (0 rows).
    const deselectedAll = applyPortPoolSelectAll({
      filteredLineIds: allLines.map((l) => l.id),
      checked: false,
      currentScope: 'selected',
    })
    expect(deselectedAll.nextScope).toBe('selected')
    expect(deselectedAll.nextCheckedIds.size).toBe(0)
  })
})
