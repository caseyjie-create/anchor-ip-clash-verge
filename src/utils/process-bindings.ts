import type { FixedIpConfig } from '@/services/cmds'

export const processBasename = (name: string) =>
  name
    .trim()
    .replace(/^"+|"+$/g, '')
    .split(/[\\/]/)
    .pop()
    ?.trim() ?? ''

export const processKey = (name: string) =>
  processBasename(name).replace(/[A-Z]/g, (letter) => letter.toLowerCase())

export function resolveProcessBindings(
  config: FixedIpConfig,
  preferred?: string,
): FixedIpConfig {
  const claimed = new Set<string>()
  const unique = (names: string[]) =>
    names.filter((name) => {
      const key = processKey(name)
      if (!key || name.trim().replace(/^"+/, '').startsWith('#')) return true
      if (claimed.has(key)) return false
      claimed.add(key)
      return true
    })
  // Legacy scenes may bind the same executable more than once. Match the
  // renderer's first enabled regional rule unless the user just reassigned it.
  const extra = config.extraProfiles
  const primary = { id: 'main', processNames: config.processNames }
  const order = [
    ...extra.filter((p) => p.enabled),
    primary,
    ...extra.filter((p) => !p.enabled),
  ]
  const first = order.find((p) => p.id === preferred)
  const changed = new Map<string, string[]>()
  for (const line of first
    ? [first, ...order.filter((p) => p !== first)]
    : order) {
    const names = unique(line.processNames)
    if (names.length !== line.processNames.length) changed.set(line.id, names)
  }
  if (!changed.size) return config
  return {
    ...config,
    processNames: changed.get('main') ?? config.processNames,
    extraProfiles: extra.map((p) => {
      const names = changed.get(p.id)
      return names ? { ...p, processNames: names } : p
    }),
  }
}

export function editProcessBindings(
  config: FixedIpConfig,
  id: string,
  names: string[],
  editing = false,
): FixedIpConfig {
  const updated =
    id === 'main'
      ? { ...config, processNames: names }
      : {
          ...config,
          extraProfiles: config.extraProfiles.map((p) =>
            p.id === id ? { ...p, processNames: names } : p,
          ),
        }
  // A partial filename must not steal a binding from a different line.
  return editing ? updated : resolveProcessBindings(updated, id)
}
