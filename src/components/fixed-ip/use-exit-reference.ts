import useSWR from 'swr'

import type { FixedIpRouteProfile } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

export function exitReferenceStorageKey(line?: FixedIpRouteProfile) {
  return line
    ? 'anchor_ip_reference_' +
        JSON.stringify([
          line.id,
          line.residential.server.trim(),
          line.residential.port,
          line.residential.username?.trim() ?? '',
        ])
    : null
}

export function readExitReferenceIp(line?: FixedIpRouteProfile): string | null {
  const key = exitReferenceStorageKey(line)
  if (!key) return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function useExitReference(line?: FixedIpRouteProfile) {
  const key = exitReferenceStorageKey(line)
  const { data, error, mutate } = useSWR(
    key,
    () => (key ? localStorage.getItem(key) : null),
    { shouldRetryOnError: false },
  )
  const save = (value: string | null) => {
    if (!key) return false
    try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
      void mutate(value, { revalidate: false })
      return true
    } catch {
      showNotice.error('未能保存出口基准，请检查本机存储')
      return false
    }
  }
  return { ip: data, ready: !error && data !== undefined, save, key }
}
