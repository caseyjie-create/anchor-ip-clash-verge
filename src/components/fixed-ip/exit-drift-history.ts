import useSWR, { mutate as swrMutate } from 'swr'

import { bi } from '@/services/anchor-i18n'

const STORAGE_KEY = 'anchor_ip_exit_history_v1'
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const MAX_RECORDS_PER_LINE = 64

export interface ExitIpObservation {
  ip: string
  firstSeen: number
  lastSeen: number
  checks?: number
  location?: string
}

export type DriftLevel =
  | 'untested'
  | 'observing'
  | 'ok'
  | 'notice'
  | 'warn'
  | 'danger'

export type StabilityState =
  | 'untested'
  | 'observing'
  | 'stable'
  | 'drifted'
  | 'lock_violated'

export interface ExitDriftSummary {
  uniqueIps: number
  totalChecks: number
  spanMs: number
  records: ExitIpObservation[]
  level: DriftLevel
  label: string
}

export interface LineStabilityStatus {
  state: StabilityState
  label: string
  shortLabel: string
  color: 'default' | 'info' | 'success' | 'warning' | 'error'
}

type HistoryStore = Record<string, ExitIpObservation[]>

const readStore = (): HistoryStore => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    return parsed as HistoryStore
  } catch {
    return {}
  }
}

const writeStore = (store: HistoryStore) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore WebView storage quota / privacy mode failures.
  }
}

const pruneRecords = (
  records: readonly ExitIpObservation[] | undefined,
  now: number,
): ExitIpObservation[] => {
  if (!records?.length) return []
  const cutoff = now - WINDOW_MS
  return records
    .filter(
      (item) =>
        item &&
        typeof item.ip === 'string' &&
        item.ip.trim().length > 0 &&
        typeof item.lastSeen === 'number' &&
        item.lastSeen >= cutoff,
    )
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, MAX_RECORDS_PER_LINE)
}

export const driftKey = (lineId?: string) => [
  'anchorExitDrift',
  lineId || 'main',
] as const

const STABLE_MIN_CHECKS = 2
const STABLE_MIN_SPAN_MS = 10 * 60 * 1000

export const getExitDriftSummary = (lineId = 'main'): ExitDriftSummary => {
  const id = lineId || 'main'
  const now = Date.now()
  const records = pruneRecords(readStore()[id], now)
  const uniqueIps = records.length
  const totalChecks = records.reduce(
    (sum, item) => sum + (typeof item.checks === 'number' && item.checks > 0 ? item.checks : 1),
    0,
  )
  const earliest = records.reduce(
    (min, item) => Math.min(min, item.firstSeen),
    records[0]?.firstSeen ?? now,
  )
  const latest = records.reduce(
    (max, item) => Math.max(max, item.lastSeen),
    records[0]?.lastSeen ?? now,
  )
  const spanMs = uniqueIps > 0 ? Math.max(0, latest - earliest) : 0

  if (uniqueIps === 0) {
    return {
      uniqueIps: 0,
      totalChecks: 0,
      spanMs: 0,
      records,
      level: 'untested',
      label: bi('尚未检测', 'Untested'),
    }
  }
  if (uniqueIps === 1) {
    if (totalChecks < STABLE_MIN_CHECKS && spanMs < STABLE_MIN_SPAN_MS) {
      return {
        uniqueIps,
        totalChecks,
        spanMs,
        records,
        level: 'observing',
        label: bi('观察中 · 已测 1 次', 'Observing · 1 check'),
      }
    }
    return {
      uniqueIps,
      totalChecks,
      spanMs,
      records,
      level: 'ok',
      label: bi(
        `观察期内稳定 · 已测 ${totalChecks} 次`,
        `Steady · ${totalChecks} checks`,
      ),
    }
  }
  if (uniqueIps <= 3) {
    return {
      uniqueIps,
      totalChecks,
      spanMs,
      records,
      level: 'notice',
      label: bi(
        `30 天出现 ${uniqueIps} 个出口 · 检测到变化`,
        `${uniqueIps} exits in 30d · Drift observed`,
      ),
    }
  }
  if (uniqueIps <= 6) {
    return {
      uniqueIps,
      totalChecks,
      spanMs,
      records,
      level: 'warn',
      label: bi(
        `30 天出现 ${uniqueIps} 个出口 · 频繁变化`,
        `${uniqueIps} exits in 30d · Frequent drift`,
      ),
    }
  }
  return {
    uniqueIps,
    totalChecks,
    spanMs,
    records,
    level: 'danger',
    label: bi(
      `30 天出现 ${uniqueIps} 个出口 · 高危漂移`,
      `${uniqueIps} exits in 30d · High drift`,
    ),
  }
}

export const evaluateLineStability = (
  summary: ExitDriftSummary,
  opts?: { lockViolated?: boolean; lockPaused?: boolean },
): LineStabilityStatus => {
  if (opts?.lockPaused || opts?.lockViolated) {
    return {
      state: 'lock_violated',
      label: opts.lockPaused
        ? bi('锁定已暂停 · 出口不一致', 'Lock Paused · Exit Mismatch')
        : bi('与锁定出口不一致', 'Exit Lock Mismatch'),
      shortLabel: opts.lockPaused
        ? bi('锁定暂停', 'Lock Paused')
        : bi('与锁定不符', 'Lock Mismatch'),
      color: 'error',
    }
  }
  if (summary.uniqueIps === 0) {
    return {
      state: 'untested',
      label: bi('尚未检测', 'Untested'),
      shortLabel: bi('尚未检测', 'Untested'),
      color: 'default',
    }
  }
  if (summary.uniqueIps === 1) {
    if (
      summary.totalChecks < STABLE_MIN_CHECKS &&
      summary.spanMs < STABLE_MIN_SPAN_MS
    ) {
      return {
        state: 'observing',
        label: bi('观察中（仅实测 1 次）', 'Observing (1 probe)'),
        shortLabel: bi('观察中', 'Observing'),
        color: 'info',
      }
    }
    return {
      state: 'stable',
      label: bi('观察期内未发现变化', 'Steady in Observation'),
      shortLabel: bi('稳定', 'Steady'),
      color: 'success',
    }
  }
  return {
    state: 'drifted',
    label: bi(
      `检测到出口变化（${summary.uniqueIps} 个 IP）`,
      `Exit Drift (${summary.uniqueIps} IPs)`,
    ),
    shortLabel: bi(`${summary.uniqueIps} IP · 变化`, `${summary.uniqueIps} IPs · Drift`),
    color: 'warning',
  }
}

export const recordExitIpObservation = (
  lineId: string | undefined,
  ip: string,
  location?: string,
) => {
  const cleanIp = ip.trim()
  if (!cleanIp) return
  const id = lineId || 'main'
  const now = Date.now()
  const store = readStore()
  const existing = pruneRecords(store[id], now)
  const idx = existing.findIndex((item) => item.ip === cleanIp)
  if (idx >= 0) {
    const prevChecks =
      typeof existing[idx].checks === 'number' && existing[idx].checks > 0
        ? existing[idx].checks
        : 1
    existing[idx] = {
      ...existing[idx],
      lastSeen: now,
      checks: prevChecks + 1,
      location: location?.trim() || existing[idx].location,
    }
  } else {
    existing.unshift({
      ip: cleanIp,
      firstSeen: now,
      lastSeen: now,
      checks: 1,
      location: location?.trim() || undefined,
    })
  }
  store[id] = existing
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, MAX_RECORDS_PER_LINE)
  writeStore(store)
  void swrMutate(driftKey(id), getExitDriftSummary(id), { revalidate: false })
}

export const clearExitDriftHistory = (lineId = 'main') => {
  const id = lineId || 'main'
  const store = readStore()
  delete store[id]
  writeStore(store)
  void swrMutate(driftKey(id), getExitDriftSummary(id), { revalidate: false })
}

export const useExitDriftSummary = (lineId = 'main') => {
  const id = lineId || 'main'
  return useSWR(driftKey(id), () => getExitDriftSummary(id), {
    revalidateOnFocus: false,
  })
}
