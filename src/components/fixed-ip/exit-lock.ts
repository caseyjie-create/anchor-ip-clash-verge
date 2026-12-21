export type ExitLockModeValue = 'alertOnly' | 'regionLock' | 'exactIpLock'

export interface ExitLockTarget {
  exitLockMode?: ExitLockModeValue
  lockedExitIp?: string | null
  lockedExitRegion?: string | null
}

export interface ExitLockSample {
  exitIp: string
  confirmed: boolean
  location?: string | null
}

export interface ExitLockEvaluation {
  violated: boolean
  kind?: 'ip' | 'region'
  expectedIp?: string
  observedIp?: string
  expectedRegion?: string
  observedRegion?: string
  reason?: string
}

const REGION_ALIASES: Record<string, { code: string; label: string }> = {
  us: { code: 'US', label: '美国 (US)' },
  usa: { code: 'US', label: '美国 (US)' },
  'united states': { code: 'US', label: '美国 (US)' },
  'united states of america': { code: 'US', label: '美国 (US)' },
  美国: { code: 'US', label: '美国 (US)' },
  jp: { code: 'JP', label: '日本 (JP)' },
  japan: { code: 'JP', label: '日本 (JP)' },
  日本: { code: 'JP', label: '日本 (JP)' },
  gb: { code: 'GB', label: '英国 (GB)' },
  uk: { code: 'GB', label: '英国 (GB)' },
  'united kingdom': { code: 'GB', label: '英国 (GB)' },
  英国: { code: 'GB', label: '英国 (GB)' },
  sg: { code: 'SG', label: '新加坡 (SG)' },
  singapore: { code: 'SG', label: '新加坡 (SG)' },
  新加坡: { code: 'SG', label: '新加坡 (SG)' },
  hk: { code: 'HK', label: '香港 (HK)' },
  'hong kong': { code: 'HK', label: '香港 (HK)' },
  香港: { code: 'HK', label: '香港 (HK)' },
  tw: { code: 'TW', label: '台湾 (TW)' },
  taiwan: { code: 'TW', label: '台湾 (TW)' },
  台湾: { code: 'TW', label: '台湾 (TW)' },
  de: { code: 'DE', label: '德国 (DE)' },
  germany: { code: 'DE', label: '德国 (DE)' },
  德国: { code: 'DE', label: '德国 (DE)' },
  nl: { code: 'NL', label: '荷兰 (NL)' },
  netherlands: { code: 'NL', label: '荷兰 (NL)' },
  荷兰: { code: 'NL', label: '荷兰 (NL)' },
  fr: { code: 'FR', label: '法国 (FR)' },
  france: { code: 'FR', label: '法国 (FR)' },
  法国: { code: 'FR', label: '法国 (FR)' },
  ca: { code: 'CA', label: '加拿大 (CA)' },
  canada: { code: 'CA', label: '加拿大 (CA)' },
  加拿大: { code: 'CA', label: '加拿大 (CA)' },
  au: { code: 'AU', label: '澳大利亚 (AU)' },
  australia: { code: 'AU', label: '澳大利亚 (AU)' },
  澳大利亚: { code: 'AU', label: '澳大利亚 (AU)' },
  kr: { code: 'KR', label: '韩国 (KR)' },
  'south korea': { code: 'KR', label: '韩国 (KR)' },
  korea: { code: 'KR', label: '韩国 (KR)' },
  韩国: { code: 'KR', label: '韩国 (KR)' },
}

export const extractExitRegion = (
  location?: string | null,
): string | null => {
  if (!location) return null
  const primary = location
    .split(/[·,/|]/)
    .map((s) => s.trim())
    .find(Boolean)
  if (!primary) return null
  const key = primary.toLowerCase()
  const known = REGION_ALIASES[key]
  if (known) return known.code
  if (/^[a-z]{2}$/i.test(primary)) return primary.toUpperCase()
  return primary
}

export const regionDisplayName = (region?: string | null): string => {
  const norm = extractExitRegion(region)
  if (!norm) return '未识别地区'
  const known = REGION_ALIASES[norm.toLowerCase()]
  return known ? known.label : norm
}

export const lockModeLabel = (mode?: ExitLockModeValue): string => {
  if (mode === 'exactIpLock') return '精确 IP 锁定'
  if (mode === 'regionLock') return '地区锁定'
  return '普通保护（仅提醒）'
}

export const lockModeShortLabel = (mode?: ExitLockModeValue): string => {
  if (mode === 'exactIpLock') return '精确 IP 锁定'
  if (mode === 'regionLock') return '地区锁定'
  return '仅提醒'
}

export const evaluateExitLock = (
  line: ExitLockTarget | undefined,
  sample: ExitLockSample | undefined,
  legacyReferenceIp?: string | null,
): ExitLockEvaluation => {
  if (!line || !sample?.confirmed || !sample.exitIp.trim()) {
    return { violated: false }
  }
  const mode: ExitLockModeValue = line.exitLockMode ?? 'alertOnly'
  if (mode === 'alertOnly') return { violated: false }

  const observedIp = sample.exitIp.trim()
  if (mode === 'exactIpLock') {
    const expectedIp = (line.lockedExitIp || legacyReferenceIp || '').trim()
    if (!expectedIp) return { violated: false }
    if (expectedIp !== observedIp) {
      return {
        violated: true,
        kind: 'ip',
        expectedIp,
        observedIp,
        reason: `出口 IP 已变更（预期 ${expectedIp}，实测 ${observedIp}），已自动暂停该专线`,
      }
    }
    return { violated: false }
  }

  const expectedRegion = extractExitRegion(line.lockedExitRegion)
  const observedRegion = extractExitRegion(sample.location)
  if (!expectedRegion || !observedRegion) return { violated: false }
  if (expectedRegion.toLowerCase() !== observedRegion.toLowerCase()) {
    return {
      violated: true,
      kind: 'region',
      expectedRegion,
      observedRegion,
      observedIp,
      reason: `出口地区已漂移（锁定 ${regionDisplayName(expectedRegion)}，实测 ${regionDisplayName(observedRegion)}），已自动暂停该专线`,
    }
  }
  return { violated: false }
}

/**
 * Builds the privacy-safe browser verification URL using URL `#hash` so the
 * expected IP is compared locally in the browser and never sent to any server.
 */
export const buildBrowserCheckUrl = (
  expectedIp?: string | null,
  lineName?: string | null,
): string => {
  const params = new URLSearchParams()
  const cleanIp = expectedIp?.trim()
  if (cleanIp) params.set('expected', cleanIp)
  const cleanLine = lineName?.trim().slice(0, 60)
  if (cleanLine) params.set('line', cleanLine)
  const hash = params.toString()
  return hash
    ? `https://anchor-ip.cc/check/#${hash}`
    : 'https://anchor-ip.cc/check/'
}
