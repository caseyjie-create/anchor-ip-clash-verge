import useSWR, { mutate as swrMutate } from 'swr'

import {
  getFixedIpLockPauses,
  setFixedIpLockPause,
  type FixedIpLockPause,
} from '@/services/cmds'

export const LOCK_PAUSES_SWR_KEY = 'getFixedIpLockPauses'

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
  await swrMutate(LOCK_PAUSES_SWR_KEY, updated, { revalidate: false })
  await swrMutate('getExitRoutes')
  return updated
}
