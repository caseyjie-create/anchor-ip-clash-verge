import cities from '@/assets/geo/cities.json'
import regions from '@/assets/geo/regions.json'
import { isEnglishUi } from '@/services/anchor-i18n'

const labels: Record<string, string> = {}
const names = new Map<string, string>()
const codes = new Map<string, string>()
const byLabel = new Map<string, string>()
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
  if (!(code in regions)) continue
  for (const name of [local, city]) {
    if (
      /^(?:[\u3400-\u9fff]{2,}|[a-z ]{4,})$/i.test(name) &&
      !names.has(name.toLowerCase())
    )
      register(name, code)
  }
}
for (const [code, [label, aliases, shortCodes]] of Object.entries(
  regions as unknown as Record<string, [string, string[], string[]]>,
)) {
  labels[code] = label
  byLabel.set(label, code)
  register(label, code)
  for (const alias of aliases) register(alias, code)
  codes.set(code, code)
  for (const shortCode of shortCodes) codes.set(shortCode, code)
}

let enRegionNames: Intl.DisplayNames | null = null
const getEnRegionName = (code: string): string => {
  try {
    enRegionNames ??= new Intl.DisplayNames(['en'], { type: 'region' })
    return enRegionNames.of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

export const regionLabel = (code: string) => labels[code] ?? code
export const displayRegionLabel = (codeOrLabel: string): string => {
  if (!isEnglishUi()) return labels[codeOrLabel] ?? codeOrLabel
  if (codeOrLabel === '其他') return 'Other'
  const code = labels[codeOrLabel] ? codeOrLabel : byLabel.get(codeOrLabel)
  if (!code) return codeOrLabel
  if (code.toUpperCase() === 'EU') return 'Europe'
  return getEnRegionName(code)
}
export const regionCode = (label: string) => byLabel.get(label)
export const autoGroupName = (code: string) => `AnchorIP_Auto_${code}`
export const poolGroupName = (id: string) =>
  'AnchorIP_Auto_Pool_' +
  Array.from(new TextEncoder().encode(id), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
export const poolLabel = (
  pool: readonly { region: string; nodes: string[] }[],
) =>
  pool
    .map(({ region }) => displayRegionLabel(region))
    .join(isEnglishUi() ? ', ' : '、')

export const isSubscriptionNotice = (name: string) =>
  /套餐(?:到期|重置|剩余|有效|流量)|订阅(?:获取|更新|到期|地址|链接)|剩余流量|流量(?:剩余|重置|用尽|已用)|到期(?:时间|日期)|官网地址|traffic\s*(?:left|reset)|expire[sd]?\s*[:：]/i.test(
    name,
  )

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
  if (isSubscriptionNotice(name)) return undefined
  const text = name
    .normalize('NFKC')
    .replace(
      /\b(?:CN2(?:GIA)?|TV|no\s+(?:ping|proxy|delay|available))\b/gi,
      ' ',
    )
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|(?:[\w-]+\.)+[a-z]{2,}\b)\S*/gi, ' ')
  const flag = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0]
  if (flag) {
    if (flag === '🇺🇲') return labels.US
    if (flag === '🇨🇳' && hasTaiwanName(text)) return labels.TW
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

const automaticNames = new Map(names)
for (const [key, code] of codes) {
  if (key !== 'TV') automaticNames.set(key.toLowerCase(), code)
}
const automaticTokens = new RegExp(
  [...automaticNames.keys()]
    .sort((a, b) => b.length - a.length)
    .map((key) => {
      const escaped = key.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&')
      if (!/^[a-z]/.test(key)) return escaped
      const suffix =
        key === 'cn'
          ? '(?!2)'
          : key === 'no'
            ? '(?!\\s+(?:ping|proxy|delay|available))'
            : ''
      return '(?<![a-z])' + escaped + suffix + '(?![a-z])'
    })
    .join('|') + '|[🇦-🇿]{2}',
  'gu',
)

function hasTaiwanName(text: string) {
  for (const [token] of text.toLowerCase().matchAll(automaticTokens)) {
    if (automaticNames.get(token) === 'TW') return true
  }
  return false
}

// Match raw names like Mihomo. Only manual search normalizes compatibility characters.
export function automaticRegion(name: string) {
  if (
    isSubscriptionNotice(name) ||
    /^(?:AnchorIP_|US_VPS_Jump|Residential_ISP)|:\/\/|[a-z0-9_-]+\.[a-z]{2,}\b/i.test(
      name,
    )
  )
    return undefined
  let label: string | undefined
  for (const [token] of name.toLowerCase().matchAll(automaticTokens)) {
    if (token === '🇨🇳' && hasTaiwanName(name)) continue
    const code = automaticNames.get(token)
    const next = code ? labels[code] : proxyRegion(token)
    if (!next || (label && label !== next)) return undefined
    label = next
  }
  return label
}

export function matchesRegion(name: string, region: string): boolean {
  return !region || (proxyRegion(name) ?? '其他') === region
}
