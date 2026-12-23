import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildHealthTimeline,
  computeWindowMetrics,
  recordLineHealthSample,
  UNOBSERVED_GAP_MS,
  type LineHealthSample,
} from './line-health-history'

describe('line-health-history', () => {
  const storage = new Map<string, string>()

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('excludes unobserved sleep gaps from outage duration and counts Gatus-style consecutive incidents', () => {
    const base = 1_700_000_000_000
    const min = 60_000
    const samples: LineHealthSample[] = [
      { ts: base, ok: true, kind: 'ok', latencyMs: 120, exitIp: '203.0.113.10' },
      // Single transient failure: does NOT increment incidentCount (threshold=2)
      { ts: base + 5 * min, ok: false, kind: 'fail', note: 'timeout' },
      { ts: base + 10 * min, ok: true, kind: 'ok', latencyMs: 140, exitIp: '203.0.113.10' },
      // Confirmed incident: 2 consecutive failures spanning 5 minutes, then recovered at +25m (10m outage)
      { ts: base + 15 * min, ok: false, kind: 'fail', note: 'auth fail' },
      { ts: base + 20 * min, ok: false, kind: 'fail', note: 'auth fail' },
      { ts: base + 25 * min, ok: true, kind: 'ok', latencyMs: 160, exitIp: '203.0.113.10' },
      // 3-hour sleep gap — must be unobserved, not outage
      {
        ts: base + 25 * min + UNOBSERVED_GAP_MS * 10,
        ok: true,
        kind: 'ok',
        latencyMs: 130,
        exitIp: '203.0.113.88',
      },
    ]

    const metrics = computeWindowMetrics(
      samples,
      24 * 60 * 60 * 1000,
      '24h',
      base + 25 * min + UNOBSERVED_GAP_MS * 10 + min,
    )
    expect(metrics.sampleCount).toBe(7)
    expect(metrics.okCount).toBe(4)
    expect(metrics.incidentCount).toBe(1)
    expect(metrics.driftCount).toBe(1)
    expect(metrics.longestOutageMs).toBe(10 * min)
    expect(metrics.avgLatencyMs).toBe(138)

    const timeline = buildHealthTimeline(samples)
    expect(timeline.some((e) => e.title.includes('恢复观测'))).toBe(true)
  })

  it('persists samples and tracks consecutive failures across calls', () => {
    const t = Date.now()
    recordLineHealthSample('us-1', { ts: t - 60_000, ok: true, kind: 'ok', latencyMs: 180 })
    recordLineHealthSample('us-1', { ts: t - 30_000, ok: false, kind: 'fail', note: 'err 1' })
    const report = recordLineHealthSample('us-1', {
      ts: t,
      ok: false,
      kind: 'lock_pause',
      note: 'IP changed',
    })
    expect(report.consecutiveFailures).toBe(2)
    expect(report.windows.h24.incidentCount).toBe(1)
    expect(report.timeline[0]?.tone).toBe('error')
  })

  it('retains full 30-day metrics via hourly rollup beyond 720 raw samples', () => {
    const start = 1_700_000_000_000
    const stepMs = 5 * 60_000
    const total = 8640 // 30 days at 5-minute intervals
    const failing = 1001
    let lastReport = recordLineHealthSample('long-30d', {
      ts: start,
      ok: false,
      kind: 'fail',
    })
    for (let i = 1; i < total; i++) {
      const ok = i >= failing
      lastReport = recordLineHealthSample('long-30d', {
        ts: start + i * stepMs,
        ok,
        kind: ok ? 'ok' : 'fail',
        latencyMs: ok ? 150 : undefined,
        exitIp: ok ? '203.0.113.10' : undefined,
      })
    }
    expect(lastReport.windows.d30.sampleCount).toBe(total)
    expect(lastReport.windows.d30.okCount).toBe(total - failing)
    expect(lastReport.windows.d30.uptimePct).toBeCloseTo(88.4, 1)
    expect(lastReport.windows.d30.observedSpanMs).toBeGreaterThan(
      29 * 24 * 60 * 60 * 1000,
    )
    expect(lastReport.windows.h24.uptimePct).toBe(100)
  }, 60_000)

  it('excludes offline sleep weeks from observedSpanMs, prevents repeated alertOnly drift inflation, and preserves outage continuity across hourly/raw boundary', () => {
    const base = 1_700_000_000_000
    const min = 60_000
    // 1) Offline 10-day sleep gap must NOT inflate observedSpanMs
    const sleepSamples: LineHealthSample[] = [
      { ts: base, ok: true, kind: 'ok', exitIp: '203.0.113.10' },
      { ts: base + 5 * min, ok: true, kind: 'ok', exitIp: '203.0.113.10' },
      {
        ts: base + 10 * 24 * 60 * min,
        ok: true,
        kind: 'ok',
        exitIp: '203.0.113.10',
      },
      {
        ts: base + 10 * 24 * 60 * min + 5 * min,
        ok: true,
        kind: 'ok',
        exitIp: '203.0.113.10',
      },
    ]
    const sleepMetrics = computeWindowMetrics(
      sleepSamples,
      30 * 24 * 60 * 60 * 1000,
      '30d',
      base + 10 * 24 * 60 * min + 10 * min,
    )
    expect(sleepMetrics.observedSpanMs).toBe(10 * min)

    // 2) Repeating alertOnly drift with the same new IP counts as 1 drift, not 3
    const driftSamples: LineHealthSample[] = [
      { ts: base, ok: true, kind: 'ok', exitIp: '203.0.113.10' },
      { ts: base + 5 * min, ok: true, kind: 'drift', exitIp: '203.0.113.99' },
      { ts: base + 10 * min, ok: true, kind: 'drift', exitIp: '203.0.113.99' },
      { ts: base + 15 * min, ok: true, kind: 'drift', exitIp: '203.0.113.99' },
    ]
    const driftMetrics = computeWindowMetrics(
      driftSamples,
      24 * 60 * 60 * 1000,
      '24h',
      base + 20 * min,
    )
    expect(driftMetrics.driftCount).toBe(1)

    // 3) Outage spanning hourly->raw rollover is counted as 1 incident with full duration
    const step = 5 * min
    let report = recordLineHealthSample('boundary-line', {
      ts: base,
      ok: true,
      kind: 'ok',
      exitIp: '203.0.113.10',
    })
    for (let i = 1; i <= 725; i++) {
      // Failing continuously from sample 4 through sample 8 (spans eviction boundary at 725-720=5)
      const failing = i >= 4 && i <= 8
      report = recordLineHealthSample('boundary-line', {
        ts: base + i * step,
        ok: !failing,
        kind: failing ? 'fail' : 'ok',
        exitIp: failing ? undefined : '203.0.113.10',
      })
    }
    expect(report.windows.d30.incidentCount).toBe(1)
    expect(report.windows.d30.longestOutageMs).toBe(5 * step)
  }, 30_000)

  it('never counts sleep gaps in longestOutageMs and keeps 7d observedSpanMs within 7d window', () => {
    const min = 60_000
    const hour = 60 * min
    const base = 1_750_000_000_000
    // Fail -> 6h sleep gap -> lock_pause -> recover 5 min later: outage must be 5 min (not 365 min)
    const sleepSamples: LineHealthSample[] = [
      { ts: base, ok: false, kind: 'fail', note: 'transient before sleep' },
      { ts: base + 6 * hour, ok: false, kind: 'lock_pause', note: 'drifted after wake' },
      { ts: base + 6 * hour + 5 * min, ok: true, kind: 'ok', latencyMs: 120, exitIp: '203.0.113.18' },
    ]
    const sleepMetrics = computeWindowMetrics(
      sleepSamples,
      24 * hour,
      '24h',
      base + 6 * hour + 5 * min,
    )
    expect(sleepMetrics.observedSpanMs).toBe(5 * min)
    expect(sleepMetrics.longestOutageMs).toBe(5 * min)

    // 8,640 5-minute samples across 30 days ending mid-hour must never overflow 7d window
    const step = 5 * min
    const start = base + 10 * min
    let report = recordLineHealthSample('span-clip-line', {
      ts: start,
      ok: true,
      kind: 'ok',
      latencyMs: 110,
      exitIp: '203.0.113.18',
    })
    for (let i = 1; i < 2400; i++) {
      report = recordLineHealthSample('span-clip-line', {
        ts: start + i * step,
        ok: true,
        kind: 'ok',
        latencyMs: 110,
        exitIp: '203.0.113.18',
      })
    }
    expect(report.windows.d7.observedSpanMs).toBeLessThanOrEqual(7 * 24 * hour)
  }, 60_000)

  it('deduplicates probes by probeId and records lock_pause_failed separately from confirmed lock_pause', () => {
    const base = 1_750_100_000_000
    // Duplicate failure with same probeId counts once and does not falsely trigger 2-fail incident
    recordLineHealthSample('dedup-line', {
      probeId: 'diag-1',
      ts: base,
      ok: false,
      kind: 'fail',
      note: 'timeout',
    })
    let r = recordLineHealthSample('dedup-line', {
      probeId: 'diag-1',
      ts: base + 2,
      ok: false,
      kind: 'fail',
      note: 'timeout',
    })
    expect(r.windows.h24.sampleCount).toBe(1)
    expect(r.windows.h24.incidentCount).toBe(0)

    // Drift probe upgraded to lock_pause_failed never claims confirmed pause in timeline
    recordLineHealthSample('dedup-line', {
      probeId: 'mon-2',
      ts: base + 60_000,
      ok: false,
      kind: 'drift',
      exitIp: '198.51.100.88',
      note: 'waiting for kernel',
    })
    r = recordLineHealthSample('dedup-line', {
      probeId: 'mon-2',
      ts: base + 60_050,
      ok: false,
      kind: 'lock_pause_failed',
      exitIp: '198.51.100.88',
      note: '阻断未生效：busy',
    })
    expect(r.windows.h24.sampleCount).toBe(2)
    expect(r.timeline[0]?.title).toContain('阻断未生效')
    expect(r.timeline[0]?.title).not.toContain('已锁定暂停')
  })
})
