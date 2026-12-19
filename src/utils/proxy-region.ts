import cities from '@/assets/geo/cities.json'
import regions from '@/assets/geo/regions.json'

const labels: Record<string, string> = {}
const names = new Map<string, string>()
const codes = new Map<string, string>()
const byLabel = new Map<string, string>()
const taggedRegions = new Set<string>()
const register = (name: string, code: string) => {
  if (name) names.set(name.toLowerCase(), code)
}
for (const [local, city, code] of cities as [
  string,
  string,
  string,
  number,
  number,
][]) {
  if (/^\p{Script=Han}{2,}$/u.test(local) && !names.has(local))
    register(local, code)
  if (/^[a-z ]{4,}$/i.test(city) && !names.has(city.toLowerCase()))
    register(city, code)
}
for (const [code, [label, aliases, shortCodes]] of Object.entries(
  regions as unknown as Record<string, [string, string[], string[]]>,
)) {
  if (shortCodes.length) taggedRegions.add(code)
  labels[code] = label
  byLabel.set(label, code)
  register(label, code)
  for (const alias of aliases) register(alias, code)
  codes.set(code, code)
  for (const shortCode of shortCodes) codes.set(shortCode, code)
}

export const regionLabel = (code: string) => labels[code] ?? code
export const regionCode = (label: string) => byLabel.get(label)
export const autoGroupName = (code: string) => `AnchorIP_Auto_${code}`

const namedRegions = new RegExp(
  [...names.keys()]
    .sort((a, b) => b.length - a.length)
    .map((value) => {
      const escaped = value.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&')
      return /^[a-z]/.test(value)
        ? '(?<![a-z])' + escaped + '(?![a-z])'
        : escaped
    })
    .join('|'),
  'u',
)

// Strip links before tokenizing. A domain suffix or subscription path is not a location.
export function proxyRegion(name: string): string | undefined {
  const text = name
    .normalize('NFKC')
    .replace(
      /\b(?:CN2(?:GIA)?|TV|no\s+(?:ping|proxy|delay|available))\b/gi,
      ' ',
    )
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|(?:[\w-]+\.)+[a-z]{2,}\b)\S*/gi, ' ')
  const flag = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0]
  if (flag) {
    const code = Array.from(flag, (c) =>
      String.fromCharCode((c.codePointAt(0) ?? 0) - 0x1f1e6 + 65),
    ).join('')
    if (labels[code]) return labels[code]
  }
  const hit = text.toLowerCase().match(namedRegions)?.[0]
  if (hit) return labels[names.get(hit)!]
  for (const token of text.match(/[a-z]+/gi) ?? []) {
    const code = codes.get(token.toUpperCase())
    if (code) return labels[code]
  }
  return undefined
}

// A conflicting country marker or a hostname cannot be trusted for automatic routing.
export function automaticRegion(name: string) {
  if (/(?::\/\/|[a-z0-9_-]+\.[a-z]{2,}\b)/i.test(name)) return undefined
  const label = proxyRegion(name)
  if (!label || /[\u{1F1E6}-\u{1F1FF}]{2}/u.test(name)) return label
  const tokens = name
    .replace(/CN2(?:GIA)?/gi, '')
    .toUpperCase()
    .match(/[A-Z]+/g)
  for (const code of taggedRegions) {
    if (label.includes(labels[code])) continue
    if (tokens?.includes(code) || name.includes(labels[code])) return undefined
  }
  return label
}

export function matchesRegion(name: string, region: string): boolean {
  return !region || (proxyRegion(name) ?? '其他') === region
}
