import useSWR, { mutate as swrMutate } from 'swr'

import {
  getFixedIpLockPauses,
  setFixedIpLockPause,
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

export async function updateFixedIpLockPause(params: {
  profileId: string
  paused: boolean
  reason?: string | null
  expectedIp?: string | null
  observedIp?: string | null
  expectedRegion?: string | null
  observedRegion?: string | null
}): Promise<FixedIpLockPause[]> {
  const updated = await setFixedIpLockPause(params)
  clearLockEnforcementFailure(params.profileId)
  await swrMutate(LOCK_PAUSES_SWR_KEY, updated, { revalidate: false })
  await swrMutate('getExitRoutes')
  return updated
}
