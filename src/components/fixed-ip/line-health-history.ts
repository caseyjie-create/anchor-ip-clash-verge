import useSWR, { mutate as swrMutate } from 'swr'

import { bi } from '@/services/anchor-i18n'

const STORAGE_KEY = 'anchor_ip_line_health_v2'
const LEGACY_STORAGE_KEY = 'anchor_ip_line_health_v1'
const WINDOW_30D_MS = 30 * 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MAX_RAW_SAMPLES_PER_LINE = 720
const MAX_HOURLY_BUCKETS_PER_LINE = 720
/** Gaps longer than 20 minutes indicate sleep/shutdown/app-closed and count as unobserved. */
export const UNOBSERVED_GAP_MS = 20 * 60 * 1000
/** Consecutive failures required to raise a confirmed incident (Gatus-style hysteresis). */
export const INCIDENT_FAILURE_THRESHOLD = 2

export type HealthSampleKind =
  | 'ok'
  | 'fail'
  | 'drift'
  | 'lock_pause'
  | 'lock_pause_failed'
  | 'entry_switch'

export interface LineHealthSample {
  ts: number
  ok: boolean
  kind: HealthSampleKind
  probeId?: string
  latencyMs?: number
  exitIp?: string
  note?: string
}

export interface HourlyHealthBucket {
  hourTs: number
  sampleCount: number
  okCount: number
  latSum: number
  latCount: number
  incidentCount: number
  driftCount: number
  maxOutageMs: number
  observedMs?: number
  firstTs: number
  lastTs: number
  lastOkTs?: number
  lastExitIp?: string
}

export interface LineRollupCarry {
  inOutage: boolean
  outageStart: number
  consecutiveFails: number
  prevTs?: number
  prevOk?: boolean
  prevIp?: string
}

interface LineHealthRecord {
  raw: LineHealthSample[]
  hourly: HourlyHealthBucket[]
  carry?: LineRollupCarry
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
  observedSpanMs: number
  lastOkAt?: number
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
  recentSamples: LineHealthSample[]
  timeline: HealthTimelineEvent[]
  lastSampleAt?: number
  lastOkAt?: number
}

type HealthStore = Record<string, LineHealthRecord>

const readStore = (): HealthStore => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as HealthStore
      }
    }
    // Migrate legacy v1 store transparently on first read.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (!legacy) return {}
    const parsedLegacy = JSON.parse(legacy) as unknown
    if (
      !parsedLegacy ||
      typeof parsedLegacy !== 'object' ||
      Array.isArray(parsedLegacy)
    ) {
      return {}
    }
    const migrated: HealthStore = {}
    for (const [id, list] of Object.entries(
      parsedLegacy as Record<string, unknown>,
    )) {
      if (Array.isArray(list)) {
        migrated[id] = {
          raw: list as LineHealthSample[],
          hourly: [],
        }
      }
    }
    return migrated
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

const foldEvictedIntoHourly = (
  evicted: readonly LineHealthSample[],
  existingHourly: readonly HourlyHealthBucket[],
  initialCarry?: LineRollupCarry,
): { hourly: HourlyHealthBucket[]; carry: LineRollupCarry } => {
  const byHour = new Map<number, HourlyHealthBucket>()
  for (const b of existingHourly) {
    byHour.set(b.hourTs, { ...b })
  }
  const carry: LineRollupCarry = initialCarry
    ? { ...initialCarry }
    : { inOutage: false, outageStart: 0, consecutiveFails: 0 }

  for (const s of evicted) {
    const hourTs = Math.floor(s.ts / HOUR_MS) * HOUR_MS
    let bucket = byHour.get(hourTs)
    if (!bucket) {
      bucket = {
        hourTs,
        sampleCount: 0,
        okCount: 0,
        latSum: 0,
        latCount: 0,
        incidentCount: 0,
        driftCount: 0,
        maxOutageMs: 0,
        observedMs: 0,
        firstTs: s.ts,
        lastTs: s.ts,
      }
      byHour.set(hourTs, bucket)
    }

    // Backdated sample older than already-rolled carry: fold basic counts only without rewinding carry.
    if (carry.prevTs !== undefined && s.ts < carry.prevTs) {
      bucket.sampleCount += 1
      bucket.firstTs = Math.min(bucket.firstTs, s.ts)
      bucket.lastTs = Math.max(bucket.lastTs, s.ts)
      if (s.ok) {
        bucket.okCount += 1
        bucket.lastOkTs = Math.max(bucket.lastOkTs ?? 0, s.ts)
        if (typeof s.latencyMs === 'number' && s.latencyMs > 0) {
          bucket.latSum += s.latencyMs
          bucket.latCount += 1
        }
      }
      continue
    }

    if (carry.prevTs !== undefined && s.ts - carry.prevTs > UNOBSERVED_GAP_MS) {
      if (carry.inOutage) {
        const preSleepHour = Math.floor(carry.prevTs / HOUR_MS) * HOUR_MS
        const preSleepBucket = byHour.get(preSleepHour) ?? bucket
        preSleepBucket.maxOutageMs = Math.max(
          preSleepBucket.maxOutageMs,
          Math.max(0, carry.prevTs - carry.outageStart),
        )
      }
      carry.inOutage = false
      carry.outageStart = 0
      carry.consecutiveFails = 0
      carry.prevOk = undefined
    } else if (carry.prevTs !== undefined && s.ts >= carry.prevTs) {
      bucket.observedMs = (bucket.observedMs ?? 0) + (s.ts - carry.prevTs)
    }

    bucket.sampleCount += 1
    bucket.firstTs = Math.min(bucket.firstTs, s.ts)
    bucket.lastTs = Math.max(bucket.lastTs, s.ts)

    if (s.ok) {
      bucket.okCount += 1
      bucket.lastOkTs = Math.max(bucket.lastOkTs ?? 0, s.ts)
      if (typeof s.latencyMs === 'number' && s.latencyMs > 0) {
        bucket.latSum += s.latencyMs
        bucket.latCount += 1
      }
      if (carry.inOutage) {
        bucket.maxOutageMs = Math.max(
          bucket.maxOutageMs,
          Math.max(0, s.ts - carry.outageStart),
        )
        carry.inOutage = false
      }
      carry.consecutiveFails = 0
    } else {
      carry.consecutiveFails += 1
      if (
        !carry.inOutage &&
        (s.kind === 'lock_pause' ||
          s.kind === 'lock_pause_failed' ||
          carry.consecutiveFails >= INCIDENT_FAILURE_THRESHOLD)
      ) {
        carry.inOutage = true
        carry.outageStart =
          carry.prevTs !== undefined &&
          carry.prevOk === false &&
          s.ts - carry.prevTs <= UNOBSERVED_GAP_MS
            ? carry.prevTs
            : s.ts
        bucket.incidentCount += 1
      }
    }

    if (s.exitIp) {
      if (carry.prevIp) {
        if (s.exitIp !== carry.prevIp) bucket.driftCount += 1
      } else if (s.kind === 'drift') {
        bucket.driftCount += 1
      }
      carry.prevIp = s.exitIp
      bucket.lastExitIp = s.exitIp
    } else if (s.kind === 'drift') {
      bucket.driftCount += 1
    }

    carry.prevTs = s.ts
    carry.prevOk = s.ok
  }

  const hourly = Array.from(byHour.values())
    .sort((a, b) => a.hourTs - b.hourTs)
    .slice(-MAX_HOURLY_BUCKETS_PER_LINE)
  return { hourly, carry }
}

const pruneRecord = (
  record: LineHealthRecord | undefined,
  now: number,
): LineHealthRecord => {
  const cutoff = now - WINDOW_30D_MS
  const cutoffHour = Math.floor(cutoff / HOUR_MS) * HOUR_MS
  const sortedRaw = (record?.raw ?? [])
    .filter((s) => s && typeof s.ts === 'number' && s.ts >= cutoff)
    .sort((a, b) => a.ts - b.ts)

  let hourly = (record?.hourly ?? [])
    .filter((b) => b && typeof b.hourTs === 'number' && b.lastTs >= cutoff && b.hourTs >= cutoffHour - HOUR_MS)
    .sort((a, b) => a.hourTs - b.hourTs)
  let carry = record?.carry

  let raw = sortedRaw
  if (sortedRaw.length > MAX_RAW_SAMPLES_PER_LINE) {
    const splitAt = sortedRaw.length - MAX_RAW_SAMPLES_PER_LINE
    const evicted = sortedRaw.slice(0, splitAt)
    raw = sortedRaw.slice(splitAt)
    const folded = foldEvictedIntoHourly(evicted, hourly, carry)
    hourly = folded.hourly
    carry = folded.carry
  }

  return {
    raw,
    hourly: hourly.slice(-MAX_HOURLY_BUCKETS_PER_LINE),
    carry,
  }
}

export const healthKey = (lineId = 'main') =>
  ['anchorLineHealth', lineId || 'main'] as const

export function computeWindowMetrics(
  samples: readonly LineHealthSample[],
  windowMs: number,
  label: string,
  now: number,
  hourlyBuckets: readonly HourlyHealthBucket[] = [],
  carry?: LineRollupCarry,
): WindowHealthMetrics {
  const cutoff = now - windowMs
  const list = samples.filter((s) => s.ts >= cutoff)
  const buckets = hourlyBuckets.filter((b) => b.lastTs >= cutoff)

  if (!list.length && !buckets.length) {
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
      observedSpanMs: 0,
    }
  }

  let sampleCount = 0
  let okCount = 0
  let latSum = 0
  let latCount = 0
  let incidentCount = 0
  let driftCount = 0
  let longestOutageMs = 0
  let observedSpanMs = 0
  let lastOkAt: number | undefined
  let prevIp: string | undefined
  let lastBucketTs: number | undefined

  for (const b of buckets) {
    sampleCount += b.sampleCount
    okCount += b.okCount
    latSum += b.latSum
    latCount += b.latCount
    incidentCount += b.incidentCount
    driftCount += b.driftCount
    longestOutageMs = Math.max(longestOutageMs, b.maxOutageMs)
    const rawSpan = Math.max(0, b.lastTs - b.firstTs)
    const clippedSpan = Math.max(0, b.lastTs - Math.max(cutoff, b.firstTs))
    if (typeof b.observedMs === 'number') {
      if (b.firstTs >= cutoff) {
        observedSpanMs += Math.min(b.observedMs, HOUR_MS)
      } else if (rawSpan > 0) {
        observedSpanMs += Math.min(
          clippedSpan,
          Math.round((b.observedMs * clippedSpan) / rawSpan),
        )
      } else {
        observedSpanMs += Math.min(b.observedMs, clippedSpan)
      }
    } else {
      observedSpanMs += clippedSpan
    }
    if (b.lastOkTs) lastOkAt = Math.max(lastOkAt ?? 0, b.lastOkTs)
    if (b.lastExitIp) prevIp = b.lastExitIp
    lastBucketTs = Math.max(lastBucketTs ?? 0, b.lastTs)
  }

  const canSeedFromCarry =
    buckets.length > 0 &&
    carry?.prevTs !== undefined &&
    carry.prevTs >= cutoff &&
    (!list.length || list[0].ts >= carry.prevTs)

  let inOutage = canSeedFromCarry ? Boolean(carry?.inOutage) : false
  let outageStart = canSeedFromCarry ? (carry?.outageStart ?? 0) : 0
  let consecutiveFails = canSeedFromCarry ? (carry?.consecutiveFails ?? 0) : 0
  let prevTs: number | undefined = canSeedFromCarry
    ? carry?.prevTs
    : lastBucketTs
  let prevOk: boolean | undefined = canSeedFromCarry ? carry?.prevOk : undefined
  if (canSeedFromCarry && carry?.prevIp) {
    prevIp = carry.prevIp
  }

  for (const s of list) {
    sampleCount += 1

    // Sleep / shutdown gap resets outage continuity so offline hours never count as outage or observed span.
    if (prevTs !== undefined && s.ts - prevTs > UNOBSERVED_GAP_MS) {
      if (inOutage) {
        longestOutageMs = Math.max(longestOutageMs, Math.max(0, prevTs - outageStart))
      }
      inOutage = false
      outageStart = 0
      consecutiveFails = 0
      prevOk = undefined
    } else if (prevTs !== undefined && s.ts >= prevTs) {
      observedSpanMs += s.ts - prevTs
    }

    if (s.ok) {
      okCount += 1
      lastOkAt = Math.max(lastOkAt ?? 0, s.ts)
      if (typeof s.latencyMs === 'number' && s.latencyMs > 0) {
        latSum += s.latencyMs
        latCount += 1
      }
      if (inOutage) {
        longestOutageMs = Math.max(longestOutageMs, Math.max(0, s.ts - outageStart))
        inOutage = false
      }
      consecutiveFails = 0
    } else {
      consecutiveFails += 1
      if (
        !inOutage &&
        (s.kind === 'lock_pause' ||
          s.kind === 'lock_pause_failed' ||
          consecutiveFails >= INCIDENT_FAILURE_THRESHOLD)
      ) {
        inOutage = true
        outageStart =
          prevTs !== undefined &&
          prevOk === false &&
          s.ts - prevTs <= UNOBSERVED_GAP_MS
            ? prevTs
            : s.ts
        incidentCount += 1
      }
    }

    if (s.exitIp) {
      if (prevIp) {
        if (s.exitIp !== prevIp) driftCount += 1
      } else if (s.kind === 'drift') {
        driftCount += 1
      }
      prevIp = s.exitIp
    } else if (s.kind === 'drift') {
      driftCount += 1
    }

    prevTs = s.ts
    prevOk = s.ok
  }

  if (inOutage && prevTs !== undefined) {
    longestOutageMs = Math.max(
      longestOutageMs,
      Math.max(0, prevTs - outageStart),
    )
  }

  observedSpanMs = Math.min(observedSpanMs, windowMs)

  const uptimePct = Math.round((okCount / sampleCount) * 1000) / 10
  const avgLatencyMs = latCount > 0 ? Math.round(latSum / latCount) : null

  return {
    label,
    windowMs,
    sampleCount,
    okCount,
    uptimePct,
    avgLatencyMs,
    incidentCount,
    driftCount,
    longestOutageMs,
    observedSpanMs,
    lastOkAt,
  }
}

export function buildHealthTimeline(
  samples: readonly LineHealthSample[],
): HealthTimelineEvent[] {
  const events: HealthTimelineEvent[] = []
  let prevOk: boolean | null = null
  let prevTs: number | null = null
  let prevDriftIp: string | null = null

  for (const s of samples) {
    const gap = prevTs !== null && s.ts - prevTs > UNOBSERVED_GAP_MS
    if (gap) {
      events.push({
        ts: s.ts,
        tone: 'info',
        title: bi(
          '恢复观测（此前休眠或软件未运行）',
          'Observation resumed (device slept or app was closed)',
        ),
      })
      prevOk = null
      prevDriftIp = null
    }

    if (s.kind === 'lock_pause') {
      events.push({
        ts: s.ts,
        tone: 'error',
        title: bi(
          '出口偏离基准 · 已锁定暂停受保护应用',
          'Exit drifted from baseline · Protected apps paused',
        ),
        detail: s.note,
      })
      prevOk = false
      prevDriftIp = null
    } else if (s.kind === 'lock_pause_failed') {
      events.push({
        ts: s.ts,
        tone: 'error',
        title: bi(
          '出口偏离基准 · 阻断未生效（暂停失败）',
          'Exit drifted from baseline · Lock pause failed',
        ),
        detail: s.note,
      })
      prevOk = false
      prevDriftIp = null
    } else if (s.kind === 'drift') {
      const ipKey = s.exitIp ?? ''
      if (!ipKey || ipKey !== prevDriftIp || !s.ok) {
        events.push({
          ts: s.ts,
          tone: 'warn',
          title: !s.ok
            ? bi('检测到出口偏离锁定基准', 'Exit drifted from locked baseline')
            : bi('检测到公网出口发生变化', 'Public exit IP changed'),
          detail: s.note,
        })
        prevDriftIp = ipKey || null
      }
      prevOk = s.ok
    } else if (s.kind === 'entry_switch') {
      events.push({
        ts: s.ts,
        tone: 'info',
        title: bi('中转入口发生切换', 'Transit entry hop switched'),
        detail: s.note,
      })
    } else if (!s.ok && prevOk !== false) {
      events.push({
        ts: s.ts,
        tone: 'error',
        title: bi('专线探测不可用', 'Line probe unreachable'),
        detail: s.note,
      })
      prevOk = false
    } else if (s.ok && prevOk === false) {
      events.push({
        ts: s.ts,
        tone: 'ok',
        title: bi('专线恢复正常并验证通过', 'Line recovered and verified'),
        detail: s.latencyMs
          ? bi(`延迟 ${s.latencyMs}ms`, `Latency ${s.latencyMs}ms`)
          : s.note,
      })
      prevOk = true
      prevDriftIp = null
    } else if (s.ok && prevOk === null) {
      events.push({
        ts: s.ts,
        tone: 'ok',
        title: bi('专线运行正常', 'Line healthy'),
        detail: s.latencyMs
          ? bi(`延迟 ${s.latencyMs}ms`, `Latency ${s.latencyMs}ms`)
          : undefined,
      })
      prevOk = true
      prevDriftIp = null
    }
    prevTs = s.ts
  }

  return events.reverse().slice(0, 30)
}

const buildLineHealthReport = (
  id: string,
  record: LineHealthRecord,
  now: number,
): LineHealthReport => {
  const samples = record.raw
  const hourly = record.hourly
  let consecutiveFailures = 0
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].ok) break
    consecutiveFailures += 1
  }

  const h24 = computeWindowMetrics(
    samples,
    24 * 60 * 60 * 1000,
    bi('最近 24 小时', 'Last 24h'),
    now,
    hourly,
    record.carry,
  )
  const d7 = computeWindowMetrics(
    samples,
    7 * 24 * 60 * 60 * 1000,
    bi('最近 7 天', 'Last 7d'),
    now,
    hourly,
    record.carry,
  )
  const d30 = computeWindowMetrics(
    samples,
    WINDOW_30D_MS,
    bi('最近 30 天', 'Last 30d'),
    now,
    hourly,
    record.carry,
  )

  return {
    lineId: id,
    windows: { h24, d7, d30 },
    consecutiveFailures,
    recentSamples: samples.slice(-36),
    timeline: buildHealthTimeline(samples),
    lastSampleAt: samples.at(-1)?.ts ?? hourly.at(-1)?.lastTs,
    lastOkAt: d30.lastOkAt,
  }
}

export function getLineHealthReport(
  lineId = 'main',
  now = Date.now(),
): LineHealthReport {
  const id = lineId || 'main'
  const record = pruneRecord(readStore()[id], now)
  return buildLineHealthReport(id, record, now)
}

export function recordLineHealthSample(
  lineId: string,
  sample: Omit<LineHealthSample, 'ts'> & { ts?: number },
): LineHealthReport {
  const id = lineId || 'main'
  const sampleTs = sample.ts ?? Date.now()
  const store = readStore()
  const existing = store[id]
  const latestExisting = Math.max(
    existing?.raw.at(-1)?.ts ?? 0,
    existing?.hourly.at(-1)?.lastTs ?? 0,
  )
  const effectiveNow = Math.max(sampleTs, latestExisting)
  const current: LineHealthRecord = existing
    ? {
        raw: [...existing.raw],
        hourly: existing.hourly,
        carry: existing.carry,
      }
    : { raw: [], hourly: [] }
  const nextEntry: LineHealthSample = { ...sample, ts: sampleTs }
  if (sample.probeId) {
    let existingIdx = -1
    for (let i = current.raw.length - 1; i >= 0; i--) {
      if (current.raw[i].probeId === sample.probeId) {
        existingIdx = i
        break
      }
    }
    if (existingIdx >= 0) {
      const prev = current.raw[existingIdx]
      const upgradingLockOutcome =
        (sample.kind === 'lock_pause' || sample.kind === 'lock_pause_failed') &&
        prev.kind !== sample.kind
      if (upgradingLockOutcome) {
        current.raw[existingIdx] = {
          ...prev,
          ...nextEntry,
          ts: prev.ts,
        }
      } else {
        return buildLineHealthReport(id, pruneRecord(current, effectiveNow), effectiveNow)
      }
    } else {
      current.raw.push(nextEntry)
    }
  } else {
    current.raw.push(nextEntry)
  }
  const pruned = pruneRecord(current, effectiveNow)
  store[id] = pruned
  writeStore(store)
  const report = buildLineHealthReport(id, pruned, effectiveNow)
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
