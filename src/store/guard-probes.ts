import { useLayoutEffect, useSyncExternalStore } from 'react'
import useSWR, { unstable_serialize } from 'swr'

import type { FixedIpExitCheckResult } from '@/services/bindings'

type Result = (FixedIpExitCheckResult | { error: string }) & {
  checkedAt: number
  startedAt: number
  probeId?: string
}

export interface GuardProbe {
  key: string
  active: boolean
  checking: boolean
  failures: number
  result?: Result
}

let probes = new Map<string, GuardProbe>()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(id: string, probe?: GuardProbe) {
  probes = new Map(probes)
  if (probe) probes.set(id, probe)
  else probes.delete(id)
  for (const notify of listeners) notify()
}

let baselines = new Map<string, string>()

export function usePublishGuardBaseline(id: string, baseline?: string | null) {
  useLayoutEffect(() => {
    if (!baseline) return
    baselines = new Map(baselines).set(id, baseline)
    for (const notify of listeners) notify()
    return () => {
      baselines = new Map(baselines)
      baselines.delete(id)
      for (const notify of listeners) notify()
    }
  }, [id, baseline])
}

export const useGuardBaselines = () =>
  useSyncExternalStore(subscribe, () => baselines)
export const useGuardActive = () =>
  useSyncExternalStore(subscribe, () =>
    Array.from(probes.values()).some((p) => p.active),
  )

export const useGuardProbes = () =>
  useSyncExternalStore(subscribe, () => probes)

export function usePublishGuardProbe(
  id: string,
  sampleKey: readonly unknown[] | null,
  active: boolean,
  recheckAt = 0,
) {
  const key = unstable_serialize(sampleKey)
  const { data, isValidating } = useSWR<Result>(sampleKey, null)
  const previous = useSyncExternalStore(subscribe, () => probes.get(id))
  const last = previous?.key === key ? previous : undefined
  const candidate =
    data && last?.result && last.result.startedAt > data.startedAt
      ? last.result
      : data
  const result =
    active && candidate && candidate.startedAt < recheckAt
      ? undefined
      : candidate
  const checking =
    !!key && (isValidating || (active && recheckAt > (result?.startedAt ?? 0)))
  const failures =
    !result || ('exitIp' in result && result.confirmed)
      ? 0
      : (last?.failures ?? 0) +
        Number(last?.result?.checkedAt !== result.checkedAt)

  useLayoutEffect(() => () => publish(id), [id])
  useLayoutEffect(() => {
    publish(id, { key, active, checking, result, failures })
  }, [active, failures, id, checking, key, result])
  return { failures, result, checking }
}
