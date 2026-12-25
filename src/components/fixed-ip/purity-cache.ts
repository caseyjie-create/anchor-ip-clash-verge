import useSWR, { mutate as swrMutate } from 'swr'

import type {
  ExitIpIntelligence,
  FixedIpConfig,
  FixedIpRouteProfile,
  HopEndpoint,
} from '@/services/cmds'

const STORAGE_KEY = 'anchor_ip_purity_cache_v1'
export const PURITY_POOL_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const PURITY_BASELINE_MAX_AGE_MS = 6 * 60 * 1000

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
  sampledEntry?: string
  endpointKey?: string
  intel?: ExitIpIntelligence
}

export type ExitProbeSnapshot = Pick<
  CachedPuritySnapshot,
  'exitIp' | 'location' | 'checkedAt' | 'confirmed' | 'sampledEntry' | 'endpointKey'
> & {
  observedBaseline?: string
  intel?: Pick<ExitIpIntelligence, 'expectedIp' | 'ipMatched' | 'sampledEntry' | 'country'>
}

export type EndpointLike = {
  useThreeHop: boolean
  skipVpsHop: boolean
  vps: Pick<HopEndpoint, 'server' | 'port'> & { password?: string }
  residential: Pick<HopEndpoint, 'proxyType' | 'server' | 'port' | 'username'> & {
    password?: string
  }
}

const hashSecret = (raw?: string): string => {
  const s = (raw ?? '').trim()
  if (!s) return ''
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export const lineEndpointFingerprint = (
  line: EndpointLike | FixedIpConfig | FixedIpRouteProfile,
): string =>
  [
    line.useThreeHop ? '3h' : '2h',
    line.skipVpsHop
      ? 'novps'
      : `${line.vps.server.trim().toLowerCase()}:${line.vps.port}:${hashSecret(line.vps.password)}`,
    line.residential.proxyType,
    line.residential.server.trim().toLowerCase(),
    line.residential.port,
    (line.residential.username ?? '').trim(),
    hashSecret(line.residential.password),
  ].join('|')

export const isPuritySnapshotValidForLine = (
  snap: ExitProbeSnapshot | null | undefined,
  line: EndpointLike | FixedIpConfig | FixedIpRouteProfile | undefined,
  opts?: {
    requireConfirmed?: boolean
    maxAgeMs?: number
    nowMs?: number
  },
): boolean => {
  if (!snap || !snap.exitIp?.trim()) return false
  const requireConfirmed = opts?.requireConfirmed ?? true
  if (requireConfirmed && !snap.confirmed) return false
  const nowMs = opts?.nowMs ?? Date.now()
  if (
    typeof opts?.maxAgeMs === 'number' &&
    (!Number.isFinite(snap.checkedAt) || nowMs - snap.checkedAt > opts.maxAgeMs)
  ) {
    return false
  }
  if (line) {
    const currentKey = lineEndpointFingerprint(line)
    if (snap.endpointKey) {
      if (snap.endpointKey !== currentKey) return false
    } else {
      const configuredServer = line.residential.server.trim().toLowerCase()
      const intelServer = snap.intel?.expectedIp?.trim().toLowerCase()
      if (configuredServer && intelServer && configuredServer !== intelServer) {
        return false
      }
      if (
        configuredServer &&
        !intelServer &&
        /^\d{1,3}(?:\.\d{1,3}){3}$/.test(configuredServer) &&
        configuredServer !== snap.exitIp.trim()
      ) {
        return false
      }
    }
  }
  return true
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
  endpointKey?: string,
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
    sampledEntry: intel.sampledEntry ?? undefined,
    endpointKey,
    intel,
  }
  store[id] = snapshot
  writeAll(store)
  void swrMutate(purityCacheKey(id), snapshot, { revalidate: false })
  void swrMutate('anchorPurityCacheAll', { ...store }, { revalidate: false })
}

export const invalidateCachedPurity = (lineId?: string) => {
  const id = lineId || 'main'
  const store = readAll()
  if (id in store) {
    delete store[id]
    writeAll(store)
  }
  void swrMutate(purityCacheKey(id), null, { revalidate: false })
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
