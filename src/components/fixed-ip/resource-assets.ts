import useSWR, { mutate as swrMutate } from 'swr'

import type { FixedIpConfig } from '@/services/cmds'
import { configuredLines } from '@/utils/connection-route'

const STORAGE_KEY = 'anchor_ip_resource_assets_v1'
const ASSETS_KEY = 'anchorResourceAssets'

export type ResourceAssetKind = 'residential' | 'vps' | 'airport' | 'fingerprint'
export type ResourceCurrency = 'USD' | 'CNY'
export type ExpiryUrgency = 'expired' | 'day1' | 'day3' | 'day7' | 'ok' | 'none'

export interface UserResourceAsset {
  id: string
  kind: ResourceAssetKind
  name: string
  provider: string
  /** ISO date string `YYYY-MM-DD`, empty when unknown. */
  expiresAt?: string
  monthlyCost?: number
  currency: ResourceCurrency
  manageUrl?: string
  linkedLineId?: string
  notes?: string
  /** True for read-only rows synced automatically from Clash subscription metadata. */
  autoFromProfile?: boolean
}

export interface EvaluatedResourceAsset extends UserResourceAsset {
  daysRemaining: number | null
  urgency: ExpiryUrgency
  urgencyLabel: string
  affectedLineName?: string
  affectedApps: string[]
}

const readStore = (): UserResourceAsset[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as UserResourceAsset[]) : []
  } catch {
    return []
  }
}

const writeStore = (items: UserResourceAsset[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore storage quota failures.
  }
}

export function getResourceAssets(): UserResourceAsset[] {
  return readStore()
}

export function upsertResourceAsset(
  asset: Omit<UserResourceAsset, 'id'> & { id?: string },
): UserResourceAsset[] {
  const list = readStore()
  const id = asset.id || `asset_${Date.now().toString(36)}`
  const clean: UserResourceAsset = {
    ...asset,
    id,
    name: asset.name.trim(),
    provider: asset.provider.trim(),
    expiresAt: asset.expiresAt?.trim() || undefined,
    manageUrl: asset.manageUrl?.trim() || undefined,
    linkedLineId: asset.linkedLineId?.trim() || undefined,
    notes: asset.notes?.trim() || undefined,
    autoFromProfile: false,
  }
  const idx = list.findIndex((i) => i.id === id)
  if (idx >= 0) list[idx] = clean
  else list.unshift(clean)
  writeStore(list)
  void swrMutate(ASSETS_KEY, list, false)
  return list
}

export function deleteResourceAsset(id: string): UserResourceAsset[] {
  const next = readStore().filter((i) => i.id !== id)
  writeStore(next)
  void swrMutate(ASSETS_KEY, next, false)
  return next
}

export function useResourceAssets(): UserResourceAsset[] {
  const { data } = useSWR(ASSETS_KEY, getResourceAssets, {
    fallbackData: getResourceAssets(),
    revalidateOnFocus: false,
  })
  return data ?? []
}

export function daysUntilDate(
  isoDate: string | undefined,
  nowMs = Date.now(),
): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())) return null
  const [y, m, d] = isoDate.trim().split('-').map(Number)
  const targetUtc = Date.UTC(y, m - 1, d, 23, 59, 59)
  return Math.ceil((targetUtc - nowMs) / (24 * 60 * 60 * 1000))
}

export function classifyExpiry(days: number | null): {
  urgency: ExpiryUrgency
  label: string
} {
  if (days === null) return { urgency: 'none', label: '未设到期日' }
  if (days < 0) return { urgency: 'expired', label: `已过期 ${Math.abs(days)} 天` }
  if (days === 0) return { urgency: 'day1', label: '今日到期' }
  if (days <= 1) return { urgency: 'day1', label: '剩余 1 天' }
  if (days <= 3) return { urgency: 'day3', label: `剩余 ${days} 天` }
  if (days <= 7) return { urgency: 'day7', label: `剩余 ${days} 天` }
  return { urgency: 'ok', label: `剩余 ${days} 天` }
}

/**
 * Extracts read-only expiry records from remote Clash subscription metadata (`extra.expire`).
 */
export function extractProfileExpiryAssets(
  profiles: readonly IProfileItem[] | undefined,
): UserResourceAsset[] {
  if (!profiles?.length) return []
  const items: UserResourceAsset[] = []
  for (const p of profiles) {
    if (p.type !== 'remote') continue
    const expire = p.extra?.expire
    if (typeof expire !== 'number' || !Number.isFinite(expire) || expire <= 0) {
      continue
    }
    const ms = expire > 1e12 ? expire : expire * 1000
    const d = new Date(ms)
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    items.push({
      id: `profile_auto_${p.uid}`,
      kind: 'airport',
      name: p.name || '机场订阅',
      provider: '订阅自动读取',
      expiresAt: iso,
      currency: 'CNY',
      manageUrl: p.home?.startsWith('https://') ? p.home : undefined,
      autoFromProfile: true,
    })
  }
  return items
}

export function evaluateResourceAssets(
  manualAssets: readonly UserResourceAsset[],
  profiles: readonly IProfileItem[] | undefined,
  fixedIpConfig: FixedIpConfig | undefined,
  nowMs = Date.now(),
): {
  items: EvaluatedResourceAsset[]
  expiringCount: number
  expiredCount: number
  monthlyUsd: number
  monthlyCny: number
} {
  const lines = configuredLines(fixedIpConfig)
  const lineById = new Map(lines.map((l) => [l.id, l]))

  const combined = [
    ...manualAssets,
    ...extractProfileExpiryAssets(profiles),
  ]

  const urgencyRank: Record<ExpiryUrgency, number> = {
    expired: 0,
    day1: 1,
    day3: 2,
    day7: 3,
    ok: 4,
    none: 5,
  }

  let expiringCount = 0
  let expiredCount = 0
  let monthlyUsd = 0
  let monthlyCny = 0

  const evaluated: EvaluatedResourceAsset[] = combined.map((asset) => {
    const days = daysUntilDate(asset.expiresAt, nowMs)
    const { urgency, label } = classifyExpiry(days)
    if (urgency === 'expired') expiredCount += 1
    else if (urgency === 'day1' || urgency === 'day3' || urgency === 'day7') {
      expiringCount += 1
    }
    if (typeof asset.monthlyCost === 'number' && asset.monthlyCost > 0) {
      if (asset.currency === 'CNY') monthlyCny += asset.monthlyCost
      else monthlyUsd += asset.monthlyCost
    }
    const linkedLine = asset.linkedLineId
      ? lineById.get(asset.linkedLineId)
      : undefined
    return {
      ...asset,
      daysRemaining: days,
      urgency,
      urgencyLabel: label,
      affectedLineName: linkedLine?.name,
      affectedApps: linkedLine?.processNames ?? [],
    }
  })

  evaluated.sort((a, b) => {
    const diff = urgencyRank[a.urgency] - urgencyRank[b.urgency]
    if (diff !== 0) return diff
    return (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999)
  })

  return {
    items: evaluated,
    expiringCount,
    expiredCount,
    monthlyUsd: Math.round(monthlyUsd * 100) / 100,
    monthlyCny: Math.round(monthlyCny * 100) / 100,
  }
}
