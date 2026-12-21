import useSWR, { mutate as swrMutate } from 'swr'

import type { ExitIpIntelligence } from '@/services/cmds'

const STORAGE_KEY = 'anchor_ip_purity_cache_v1'

export interface CachedPuritySnapshot {
  exitIp: string
  location: string
  isp: string
  purityScore: number
  purityLetter: string
  isDualIsp: boolean
  latencyMs: number
  confirmed: boolean
  checkedAt: number
  intel?: ExitIpIntelligence
}

type PurityStore = Record<string, CachedPuritySnapshot>

const readAll = (): PurityStore => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return {}
    return parsed as PurityStore
  } catch {
    return {}
  }
}

const writeAll = (store: PurityStore) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

export const purityCacheKey = (lineId = 'main') =>
  ['anchorPurityCache', lineId || 'main'] as const

export const getCachedPurity = (
  lineId = 'main',
): CachedPuritySnapshot | null => {
  return readAll()[lineId || 'main'] ?? null
}

export const getAllCachedPurities = (): PurityStore => readAll()

export const saveCachedPurity = (
  lineId: string | undefined,
  intel: ExitIpIntelligence,
) => {
  const id = lineId || 'main'
  const store = readAll()
  const snapshot: CachedPuritySnapshot = {
    exitIp: intel.exitIp,
    location: [intel.country, intel.city].filter(Boolean).join(' · '),
    isp: [intel.asn, intel.org].filter(Boolean).join(' '),
    purityScore: intel.purityScore,
    purityLetter: intel.purityLetter,
    isDualIsp: intel.isDualIsp === true,
    latencyMs: intel.latencyMs,
    confirmed: intel.confirmed,
    checkedAt: Date.now(),
    intel,
  }
  store[id] = snapshot
  writeAll(store)
  void swrMutate(purityCacheKey(id), snapshot, { revalidate: false })
  void swrMutate('anchorPurityCacheAll', { ...store }, { revalidate: false })
}

export const useCachedPurity = (lineId = 'main') => {
  const id = lineId || 'main'
  return useSWR(purityCacheKey(id), () => getCachedPurity(id), {
    revalidateOnFocus: false,
  })
}

export const useAllCachedPurities = () => {
  return useSWR('anchorPurityCacheAll', getAllCachedPurities, {
    revalidateOnFocus: false,
  })
}
