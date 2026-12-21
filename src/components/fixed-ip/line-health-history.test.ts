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
})
