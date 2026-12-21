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
  checkedAt?: number
  startedAt?: number
}

export type ExitLockStatus = 'compliant' | 'violated' | 'unknown'

export interface ExitLockEvaluation {
  status: ExitLockStatus
  violated: boolean
  kind?: 'ip' | 'region'
  expectedIp?: string
  observedIp?: string
  expectedRegion?: string
  observedRegion?: string
  reason?: string
}

export const LOCK_AUTO_RESUME_MAX_AGE_MS = 6 * 60 * 1000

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
  britain: { code: 'GB', label: '英国 (GB)' },
  'great britain': { code: 'GB', label: '英国 (GB)' },
  英国: { code: 'GB', label: '英国 (GB)' },
  sg: { code: 'SG', label: '新加坡 (SG)' },
  singapore: { code: 'SG', label: '新加坡 (SG)' },
  新加坡: { code: 'SG', label: '新加坡 (SG)' },
  hk: { code: 'HK', label: '香港 (HK)' },
  'hong kong': { code: 'HK', label: '香港 (HK)' },
  'hong kong sar china': { code: 'HK', label: '香港 (HK)' },
  香港: { code: 'HK', label: '香港 (HK)' },
  mo: { code: 'MO', label: '澳门 (MO)' },
  macau: { code: 'MO', label: '澳门 (MO)' },
  macao: { code: 'MO', label: '澳门 (MO)' },
  澳门: { code: 'MO', label: '澳门 (MO)' },
  tw: { code: 'TW', label: '台湾 (TW)' },
  taiwan: { code: 'TW', label: '台湾 (TW)' },
  台湾: { code: 'TW', label: '台湾 (TW)' },
  de: { code: 'DE', label: '德国 (DE)' },
  germany: { code: 'DE', label: '德国 (DE)' },
  德国: { code: 'DE', label: '德国 (DE)' },
  nl: { code: 'NL', label: '荷兰 (NL)' },
  netherlands: { code: 'NL', label: '荷兰 (NL)' },
  'the netherlands': { code: 'NL', label: '荷兰 (NL)' },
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
  'republic of korea': { code: 'KR', label: '韩国 (KR)' },
  korea: { code: 'KR', label: '韩国 (KR)' },
  韩国: { code: 'KR', label: '韩国 (KR)' },
  cn: { code: 'CN', label: '中国 (CN)' },
  china: { code: 'CN', label: '中国 (CN)' },
  中国: { code: 'CN', label: '中国 (CN)' },
  ru: { code: 'RU', label: '俄罗斯 (RU)' },
  russia: { code: 'RU', label: '俄罗斯 (RU)' },
  'russian federation': { code: 'RU', label: '俄罗斯 (RU)' },
  俄罗斯: { code: 'RU', label: '俄罗斯 (RU)' },
  tr: { code: 'TR', label: '土耳其 (TR)' },
  turkey: { code: 'TR', label: '土耳其 (TR)' },
  türkiye: { code: 'TR', label: '土耳其 (TR)' },
  turkiye: { code: 'TR', label: '土耳其 (TR)' },
  土耳其: { code: 'TR', label: '土耳其 (TR)' },
  vn: { code: 'VN', label: '越南 (VN)' },
  vietnam: { code: 'VN', label: '越南 (VN)' },
  'viet nam': { code: 'VN', label: '越南 (VN)' },
  越南: { code: 'VN', label: '越南 (VN)' },
  cz: { code: 'CZ', label: '捷克 (CZ)' },
  czechia: { code: 'CZ', label: '捷克 (CZ)' },
  'czech republic': { code: 'CZ', label: '捷克 (CZ)' },
  捷克: { code: 'CZ', label: '捷克 (CZ)' },
}

let cachedIntlRegionIndex: {
  nameToCode: Map<string, string>
  codeToZh: Map<string, string>
} | null = null

const getIntlRegionIndex = () => {
  if (cachedIntlRegionIndex) return cachedIntlRegionIndex
  const nameToCode = new Map<string, string>()
  const codeToZh = new Map<string, string>()
  for (const [k, v] of Object.entries(REGION_ALIASES)) {
    nameToCode.set(k, v.code)
  }
  try {
    const enNames = new Intl.DisplayNames(['en'], {
      type: 'region',
      fallback: 'none',
    })
    const zhNames = new Intl.DisplayNames(['zh-Hans'], {
      type: 'region',
      fallback: 'none',
    })
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b)
        const en = enNames.of(code)
        if (en && en !== code) {
          const enKey = en.trim().toLowerCase()
          if (!nameToCode.has(enKey)) nameToCode.set(enKey, code)
          const zh = zhNames.of(code)
          if (zh && zh !== code) {
            codeToZh.set(code, zh.trim())
            const zhKey = zh.trim().toLowerCase()
            if (!nameToCode.has(zhKey)) nameToCode.set(zhKey, code)
          }
        }
      }
    }
  } catch {
    // Environments without full ICU still keep REGION_ALIASES.
  }
  cachedIntlRegionIndex = { nameToCode, codeToZh }
  return cachedIntlRegionIndex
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
  const cleaned = primary.replace(/\s*\([^)]*\)\s*$/, '').trim()
  const { nameToCode } = getIntlRegionIndex()
  const matched =
    nameToCode.get(primary.toLowerCase()) ??
    nameToCode.get(cleaned.toLowerCase())
  if (matched) return matched
  if (/^[a-z]{2}$/i.test(cleaned)) return cleaned.toUpperCase()
  return cleaned
}

export const regionDisplayName = (region?: string | null): string => {
  const norm = extractExitRegion(region)
  if (!norm) return '未识别地区'
  const known = REGION_ALIASES[norm.toLowerCase()]
  if (known) return known.label
  const zh = getIntlRegionIndex().codeToZh.get(norm.toUpperCase())
  return zh ? `${zh} (${norm.toUpperCase()})` : norm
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
  if (!line) {
    return { status: 'unknown', violated: false }
  }
  const mode: ExitLockModeValue = line.exitLockMode ?? 'alertOnly'
  if (mode === 'alertOnly') {
    return { status: 'compliant', violated: false }
  }
  if (!sample?.confirmed || !sample.exitIp.trim()) {
    return {
      status: 'unknown',
      violated: false,
      reason: '缺少双源确认结果，暂无法判定是否符合锁定条件',
    }
  }

  const observedIp = sample.exitIp.trim()
  if (mode === 'exactIpLock') {
    const expectedIp = (line.lockedExitIp || legacyReferenceIp || '').trim()
    if (!expectedIp) {
      return {
        status: 'unknown',
        violated: false,
        observedIp,
        reason: '尚未设置锁定基准 IP',
      }
    }
    if (expectedIp !== observedIp) {
      return {
        status: 'violated',
        violated: true,
        kind: 'ip',
        expectedIp,
        observedIp,
        reason: `出口 IP 已变更（预期 ${expectedIp}，实测 ${observedIp}），已自动暂停该专线`,
      }
    }
    return {
      status: 'compliant',
      violated: false,
      kind: 'ip',
      expectedIp,
      observedIp,
    }
  }

  const expectedRegion = extractExitRegion(line.lockedExitRegion)
  const observedRegion = extractExitRegion(sample.location)
  if (!expectedRegion || !observedRegion) {
    return {
      status: 'unknown',
      violated: false,
      kind: 'region',
      expectedRegion: expectedRegion ?? undefined,
      observedIp,
      reason: !expectedRegion
        ? '尚未设置锁定地区'
        : '本次探测未返回出口地区信息，无法确认是否符合地区锁定',
    }
  }
  if (expectedRegion.toLowerCase() !== observedRegion.toLowerCase()) {
    return {
      status: 'violated',
      violated: true,
      kind: 'region',
      expectedRegion,
      observedRegion,
      observedIp,
      reason: `出口地区已漂移（锁定 ${regionDisplayName(expectedRegion)}，实测 ${regionDisplayName(observedRegion)}），已自动暂停该专线`,
    }
  }
  return {
    status: 'compliant',
    violated: false,
    kind: 'region',
    expectedRegion,
    observedRegion,
    observedIp,
  }
}

/**
 * Only a fresh, dual-source confirmed sample measured strictly AFTER `pausedAt`
 * that explicitly satisfies the active lock policy may auto-resume a paused line.
 */
export const canAutoResumeLock = (
  evaluation: ExitLockEvaluation,
  sample: ExitLockSample | undefined,
  activePause: { pausedAt: number } | null | undefined,
  opts?: {
    nowMs?: number
    maxAgeMs?: number
    expectedFingerprint?: string
    sampleFingerprint?: string
  },
): boolean => {
  if (!activePause) return false
  if (evaluation.status !== 'compliant') return false
  if (!sample?.confirmed) return false
  if (typeof sample.checkedAt !== 'number' || !Number.isFinite(sample.checkedAt)) {
    return false
  }
  const probeStart =
    typeof sample.startedAt === 'number' && Number.isFinite(sample.startedAt)
      ? Math.min(sample.startedAt, sample.checkedAt)
      : sample.checkedAt
  if (probeStart <= activePause.pausedAt) {
    return false
  }
  const nowMs = opts?.nowMs ?? Date.now()
  const maxAgeMs = opts?.maxAgeMs ?? LOCK_AUTO_RESUME_MAX_AGE_MS
  if (nowMs - sample.checkedAt > maxAgeMs) {
    return false
  }
  if (
    opts?.expectedFingerprint &&
    opts?.sampleFingerprint &&
    opts.expectedFingerprint !== opts.sampleFingerprint
  ) {
    return false
  }
  return true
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
