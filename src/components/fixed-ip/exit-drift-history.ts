import useSWR, { mutate as swrMutate } from 'swr'

const STORAGE_KEY = 'anchor_ip_exit_history_v1'
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const MAX_RECORDS_PER_LINE = 64

export interface ExitIpObservation {
  ip: string
  firstSeen: number
  lastSeen: number
  location?: string
}

export type DriftLevel = 'ok' | 'notice' | 'warn' | 'danger'

export interface ExitDriftSummary {
  uniqueIps: number
  records: ExitIpObservation[]
  level: DriftLevel
  label: string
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

export const getExitDriftSummary = (lineId = 'main'): ExitDriftSummary => {
  const id = lineId || 'main'
  const now = Date.now()
  const records = pruneRecords(readStore()[id], now)
  const uniqueIps = records.length

  if (uniqueIps === 0) {
    return {
      uniqueIps: 0,
      records,
      level: 'ok',
      label: '暂无 30 天实测记录',
    }
  }
  if (uniqueIps === 1) {
    return {
      uniqueIps,
      records,
      level: 'ok',
      label: '30 天仅 1 个出口 · 稳定',
    }
  }
  if (uniqueIps <= 3) {
    return {
      uniqueIps,
      records,
      level: 'notice',
      label: `30 天出现 ${uniqueIps} 个出口 · 注意`,
    }
  }
  if (uniqueIps <= 6) {
    return {
      uniqueIps,
      records,
      level: 'warn',
      label: `30 天出现 ${uniqueIps} 个出口 · 警告`,
    }
  }
  return {
    uniqueIps,
    records,
    level: 'danger',
    label: `30 天出现 ${uniqueIps} 个出口 · 高危`,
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
    existing[idx] = {
      ...existing[idx],
      lastSeen: now,
      location: location?.trim() || existing[idx].location,
    }
  } else {
    existing.unshift({
      ip: cleanIp,
      firstSeen: now,
      lastSeen: now,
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
