import useSWR, { mutate as swrMutate } from 'swr'

const STORAGE_KEY = 'anchor_ip_line_health_v1'
const WINDOW_30D_MS = 30 * 24 * 60 * 60 * 1000
const MAX_SAMPLES_PER_LINE = 720
/** Gaps longer than 20 minutes indicate sleep/shutdown/app-closed and count as unobserved. */
export const UNOBSERVED_GAP_MS = 20 * 60 * 1000
/** Consecutive failures required to raise a confirmed incident (Gatus-style hysteresis). */
export const INCIDENT_FAILURE_THRESHOLD = 2

export type HealthSampleKind =
  | 'ok'
  | 'fail'
  | 'drift'
  | 'lock_pause'
  | 'entry_switch'

export interface LineHealthSample {
  ts: number
  ok: boolean
  kind: HealthSampleKind
  latencyMs?: number
  exitIp?: string
  note?: string
}

export interface WindowHealthMetrics {
  label: string
  windowMs: number
  sampleCount: number
  okCount: number
  uptimePct: number | null
  avgLatencyMs: number | null
  incidentCount: number
  driftCount: number
  longestOutageMs: number
}

export interface HealthTimelineEvent {
  ts: number
  tone: 'ok' | 'warn' | 'error' | 'info'
  title: string
  detail?: string
}

export interface LineHealthReport {
  lineId: string
  windows: {
    h24: WindowHealthMetrics
    d7: WindowHealthMetrics
    d30: WindowHealthMetrics
  }
  consecutiveFailures: number
  timeline: HealthTimelineEvent[]
  lastSampleAt?: number
}

type HealthStore = Record<string, LineHealthSample[]>

const readStore = (): HealthStore => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    return parsed as HealthStore
  } catch {
    return {}
  }
}

const writeStore = (store: HealthStore) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

const pruneSamples = (
  samples: readonly LineHealthSample[] | undefined,
  now: number,
): LineHealthSample[] => {
  if (!samples?.length) return []
  const cutoff = now - WINDOW_30D_MS
  return samples
    .filter((s) => s && typeof s.ts === 'number' && s.ts >= cutoff)
    .sort((a, b) => a.ts - b.ts)
    .slice(-MAX_SAMPLES_PER_LINE)
}

export const healthKey = (lineId = 'main') =>
  ['anchorLineHealth', lineId || 'main'] as const

export function computeWindowMetrics(
  samples: readonly LineHealthSample[],
  windowMs: number,
  label: string,
  now: number,
): WindowHealthMetrics {
  const cutoff = now - windowMs
  const list = samples.filter((s) => s.ts >= cutoff)
  if (!list.length) {
    return {
      label,
      windowMs,
      sampleCount: 0,
      okCount: 0,
      uptimePct: null,
      avgLatencyMs: null,
      incidentCount: 0,
      driftCount: 0,
      longestOutageMs: 0,
    }
  }

  let okCount = 0
  let latSum = 0
  let latCount = 0
  let incidentCount = 0
  let driftCount = 0
  let longestOutageMs = 0

  let inOutage = false
  let outageStart = 0
  let consecutiveFails = 0
  let prevSample: LineHealthSample | null = null
  let prevIp: string | undefined

  for (const s of list) {
    // Sleep / shutdown gap resets outage continuity so offline hours never count as outage.
    if (prevSample && s.ts - prevSample.ts > UNOBSERVED_GAP_MS) {
      if (inOutage) {
        longestOutageMs = Math.max(longestOutageMs, prevSample.ts - outageStart)
      }
      inOutage = false
      consecutiveFails = 0
    }

    if (s.ok) {
      okCount += 1
      if (typeof s.latencyMs === 'number' && s.latencyMs > 0) {
        latSum += s.latencyMs
        latCount += 1
      }
      if (inOutage) {
        longestOutageMs = Math.max(longestOutageMs, s.ts - outageStart)
        inOutage = false
      }
      consecutiveFails = 0
    } else {
      consecutiveFails += 1
      if (
        !inOutage &&
        (s.kind === 'lock_pause' ||
          consecutiveFails >= INCIDENT_FAILURE_THRESHOLD)
      ) {
        inOutage = true
        outageStart = prevSample && !prevSample.ok ? prevSample.ts : s.ts
        incidentCount += 1
      }
    }

    if (s.kind === 'drift') {
      driftCount += 1
    } else if (s.exitIp && prevIp && s.exitIp !== prevIp) {
      driftCount += 1
    }
    if (s.exitIp) prevIp = s.exitIp
    prevSample = s
  }

  if (inOutage && prevSample) {
    longestOutageMs = Math.max(
      longestOutageMs,
      Math.max(0, prevSample.ts - outageStart),
    )
  }

  const uptimePct = Math.round((okCount / list.length) * 1000) / 10
  const avgLatencyMs = latCount > 0 ? Math.round(latSum / latCount) : null

  return {
    label,
    windowMs,
    sampleCount: list.length,
    okCount,
    uptimePct,
    avgLatencyMs,
    incidentCount,
    driftCount,
    longestOutageMs,
  }
}

export function buildHealthTimeline(
  samples: readonly LineHealthSample[],
): HealthTimelineEvent[] {
  const events: HealthTimelineEvent[] = []
  let prevOk: boolean | null = null
  let prevTs: number | null = null

  for (const s of samples) {
    const gap = prevTs !== null && s.ts - prevTs > UNOBSERVED_GAP_MS
    if (gap) {
      events.push({
        ts: s.ts,
        tone: 'info',
        title: '恢复观测（此前休眠或软件未运行）',
      })
      prevOk = null
    }

    if (s.kind === 'lock_pause') {
      events.push({
        ts: s.ts,
        tone: 'error',
        title: '出口偏离基准 · 已锁定暂停受保护应用',
        detail: s.note,
      })
      prevOk = false
    } else if (s.kind === 'drift') {
      events.push({
        ts: s.ts,
        tone: 'warn',
        title: '检测到公网出口发生变化',
        detail: s.note,
      })
      prevOk = s.ok
    } else if (s.kind === 'entry_switch') {
      events.push({
        ts: s.ts,
        tone: 'info',
        title: '中转入口发生切换',
        detail: s.note,
      })
    } else if (!s.ok && prevOk !== false) {
      events.push({
        ts: s.ts,
        tone: 'error',
        title: '专线探测不可用',
        detail: s.note,
      })
      prevOk = false
    } else if (s.ok && prevOk === false) {
      events.push({
        ts: s.ts,
        tone: 'ok',
        title: '专线恢复正常并验证通过',
        detail: s.latencyMs ? `延迟 ${s.latencyMs}ms` : s.note,
      })
      prevOk = true
    } else if (s.ok && prevOk === null) {
      events.push({
        ts: s.ts,
        tone: 'ok',
        title: '专线运行正常',
        detail: s.latencyMs ? `延迟 ${s.latencyMs}ms` : undefined,
      })
      prevOk = true
    }
    prevTs = s.ts
  }

  return events.reverse().slice(0, 30)
}

export function getLineHealthReport(
  lineId = 'main',
  now = Date.now(),
): LineHealthReport {
  const id = lineId || 'main'
  const samples = pruneSamples(readStore()[id], now)
  let consecutiveFailures = 0
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].ok) break
    consecutiveFailures += 1
  }

  return {
    lineId: id,
    windows: {
      h24: computeWindowMetrics(samples, 24 * 60 * 60 * 1000, '最近 24 小时', now),
      d7: computeWindowMetrics(
        samples,
        7 * 24 * 60 * 60 * 1000,
        '最近 7 天',
        now,
      ),
      d30: computeWindowMetrics(samples, WINDOW_30D_MS, '最近 30 天', now),
    },
    consecutiveFailures,
    timeline: buildHealthTimeline(samples),
    lastSampleAt: samples.at(-1)?.ts,
  }
}

export function recordLineHealthSample(
  lineId: string,
  sample: Omit<LineHealthSample, 'ts'> & { ts?: number },
): LineHealthReport {
  const id = lineId || 'main'
  const now = sample.ts ?? Date.now()
  const store = readStore()
  const existing = pruneSamples(store[id], now)
  existing.push({ ...sample, ts: now })
  store[id] = pruneSamples(existing, now)
  writeStore(store)
  const report = getLineHealthReport(id, now)
  void swrMutate(healthKey(id), report, false)
  return report
}

export function clearLineHealthHistory(lineId?: string) {
  if (!lineId) {
    writeStore({})
    return
  }
  const store = readStore()
  delete store[lineId]
  writeStore(store)
  void swrMutate(healthKey(lineId), getLineHealthReport(lineId), false)
}

export function useLineHealthReport(lineId?: string): LineHealthReport {
  const id = lineId || 'main'
  const { data } = useSWR(healthKey(id), () => getLineHealthReport(id), {
    fallbackData: getLineHealthReport(id),
    revalidateOnFocus: false,
  })
  return data ?? getLineHealthReport(id)
}
