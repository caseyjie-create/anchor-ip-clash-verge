import useSWR, { mutate as swrMutate } from 'swr'

import {
  confirmFixedIpExitSwap,
  getFixedIpConfig,
  getFixedIpLockPauses,
  setFixedIpLockPause,
  type ConfirmFixedIpExitSwapRequest,
  type ConfirmFixedIpExitSwapResult,
  type FixedIpLockPause,
} from '@/services/cmds'

export const LOCK_PAUSES_SWR_KEY = 'getFixedIpLockPauses'
export const LOCK_ENFORCEMENT_FAILURES_SWR_KEY = 'anchorLockEnforcementFailures'

export interface LockEnforcementFailure {
  profileId: string
  reason: string
  evalKey: string
  retryCount: number
  failedAt: number
  expectedIp?: string
  observedIp?: string
  expectedRegion?: string
  observedRegion?: string
}

const enforcementFailures = new Map<string, LockEnforcementFailure>()

const snapshotEnforcementFailures = (): Record<string, LockEnforcementFailure> =>
  Object.fromEntries(enforcementFailures.entries())

export function useLockEnforcementFailures() {
  const swr = useSWR<Record<string, LockEnforcementFailure>>(
    LOCK_ENFORCEMENT_FAILURES_SWR_KEY,
    () => snapshotEnforcementFailures(),
    {
      fallbackData: snapshotEnforcementFailures(),
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    },
  )
  return swr.data ?? {}
}

export function reportLockEnforcementFailure(failure: LockEnforcementFailure) {
  enforcementFailures.set(failure.profileId, failure)
  void swrMutate(
    LOCK_ENFORCEMENT_FAILURES_SWR_KEY,
    snapshotEnforcementFailures(),
    { revalidate: false },
  )
}

export function clearLockEnforcementFailure(profileId: string) {
  if (!enforcementFailures.delete(profileId)) return
  void swrMutate(
    LOCK_ENFORCEMENT_FAILURES_SWR_KEY,
    snapshotEnforcementFailures(),
    { revalidate: false },
  )
}

export function clearAllLockEnforcementFailures() {
  if (enforcementFailures.size === 0) return
  enforcementFailures.clear()
  void swrMutate(
    LOCK_ENFORCEMENT_FAILURES_SWR_KEY,
    snapshotEnforcementFailures(),
    { revalidate: false },
  )
}

const lockOpSeqByLine = new Map<string, number>()

export function useFixedIpLockPauses() {
  const swr = useSWR<FixedIpLockPause[]>(
    LOCK_PAUSES_SWR_KEY,
    getFixedIpLockPauses,
    {
      revalidateOnFocus: false,
      dedupingInterval: 2000,
    },
  )
  const list = swr.data ?? []
  const byLineId = new Map<string, FixedIpLockPause>()
  for (const item of list) {
    byLineId.set(item.profileId, item)
  }
  return { ...swr, list, byLineId }
}

export function useLockPauses(enabled = true) {
  const swr = useSWR<FixedIpLockPause[]>(
    enabled ? LOCK_PAUSES_SWR_KEY : null,
    getFixedIpLockPauses,
    {
      revalidateOnFocus: false,
      dedupingInterval: 2000,
    },
  )
  const record: Record<string, FixedIpLockPause> = {}
  for (const item of swr.data ?? []) {
    record[item.profileId] = item
  }
  return { ...swr, data: record }
}

export async function updateFixedIpLockPause(params: {
  profileId: string
  paused: boolean
  reason?: string | null
  expectedIp?: string | null
  observedIp?: string | null
  expectedRegion?: string | null
  observedRegion?: string | null
  expectedPausedAt?: number | null
}): Promise<FixedIpLockPause[]> {
  const seq = (lockOpSeqByLine.get(params.profileId) ?? 0) + 1
  lockOpSeqByLine.set(params.profileId, seq)
  try {
    const updated = await setFixedIpLockPause(params)
    // Ignore stale responses if a newer pause/resume started on this line while in flight.
    if (lockOpSeqByLine.get(params.profileId) !== seq) {
      const fresh = await getFixedIpLockPauses()
      await swrMutate(LOCK_PAUSES_SWR_KEY, fresh, { revalidate: false })
      return fresh
    }
    clearLockEnforcementFailure(params.profileId)
    await swrMutate(LOCK_PAUSES_SWR_KEY, updated, { revalidate: false })
    await swrMutate('getExitRoutes')
    return updated
  } catch (err) {
    // Always re-sync UI state from backend truth on error so kernel/file/UI never diverge.
    try {
      const fresh = await getFixedIpLockPauses()
      await swrMutate(LOCK_PAUSES_SWR_KEY, fresh, { revalidate: false })
      await swrMutate('getExitRoutes')
    } catch {
      // Preserve the original failure for the caller.
    }
    throw err
  }
}

export async function confirmExitSwapAndResume(
  request: ConfirmFixedIpExitSwapRequest,
): Promise<ConfirmFixedIpExitSwapResult> {
  const lineId = request.profileId.trim() || 'main'
  const seq = (lockOpSeqByLine.get(lineId) ?? 0) + 1
  lockOpSeqByLine.set(lineId, seq)
  try {
    const result = await confirmFixedIpExitSwap(request)
    if (lockOpSeqByLine.get(lineId) !== seq) {
      const [freshCfg, freshPauses] = await Promise.all([
        getFixedIpConfig(),
        getFixedIpLockPauses(),
      ])
      await Promise.all([
        swrMutate('getFixedIpConfig', freshCfg, { revalidate: false }),
        swrMutate(LOCK_PAUSES_SWR_KEY, freshPauses, { revalidate: false }),
        swrMutate('getExitRoutes'),
      ])
      return { config: freshCfg, pauses: freshPauses }
    }
    clearLockEnforcementFailure(lineId)
    await Promise.all([
      swrMutate('getFixedIpConfig', result.config, { revalidate: false }),
      swrMutate(LOCK_PAUSES_SWR_KEY, result.pauses, { revalidate: false }),
      swrMutate('getExitRoutes'),
    ])
    return result
  } catch (err) {
    // Re-sync config, pause table, and routes from backend truth on any failure.
    try {
      const [freshCfg, freshPauses] = await Promise.all([
        getFixedIpConfig(),
        getFixedIpLockPauses(),
      ])
      await Promise.all([
        swrMutate('getFixedIpConfig', freshCfg, { revalidate: false }),
        swrMutate(LOCK_PAUSES_SWR_KEY, freshPauses, { revalidate: false }),
        swrMutate('getExitRoutes'),
      ])
    } catch {
      // Preserve the original failure for the caller.
    }
    throw err
  }
}
