import { bi, isEnglishUi } from '@/services/anchor-i18n'
import type { FixedIpRouteProfile } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'

import { lineEndpointFingerprint } from './purity-cache'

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
  if (!norm) return bi('未识别地区', 'Unknown region')
  const upper = norm.toUpperCase()
  if (isEnglishUi()) {
    try {
      const en = new Intl.DisplayNames(['en'], {
        type: 'region',
        fallback: 'none',
      }).of(upper)
      if (en) return `${en} (${upper})`
    } catch {
      // fall through
    }
    return upper
  }
  const known = REGION_ALIASES[norm.toLowerCase()]
  if (known) return known.label
  const zh = getIntlRegionIndex().codeToZh.get(upper)
  return zh ? `${zh} (${upper})` : norm
}

export const lockModeLabel = (mode?: ExitLockModeValue): string => {
  if (mode === 'exactIpLock') return bi('精确 IP 锁定', 'Exact IP Lock')
  if (mode === 'regionLock') return bi('地区锁定', 'Region Lock')
  return bi('普通保护（仅提醒）', 'Alert Only')
}

export const lockModeShortLabel = (mode?: ExitLockModeValue): string => {
  if (mode === 'exactIpLock') return bi('精确 IP 锁定', 'Exact IP Lock')
  if (mode === 'regionLock') return bi('地区锁定', 'Region Lock')
  return bi('仅提醒', 'Alert Only')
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
      reason: bi(
        '缺少双源确认结果，暂无法判定是否符合锁定条件',
        'Dual-source confirmation missing; cannot verify exit lock yet',
      ),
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
        reason: bi('尚未设置锁定基准 IP', 'Locked baseline IP not set'),
      }
    }
    if (expectedIp !== observedIp) {
      return {
        status: 'violated',
        violated: true,
        kind: 'ip',
        expectedIp,
        observedIp,
        reason: bi(
          `出口 IP 已变更（预期 ${expectedIp}，实测 ${observedIp}），已自动暂停该专线`,
          `Exit IP changed (expected ${expectedIp}, observed ${observedIp}); line auto-paused`,
        ),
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
        ? bi('尚未设置锁定地区', 'Locked region not set')
        : bi(
            '本次探测未返回出口地区信息，无法确认是否符合地区锁定',
            'Probe did not return region metadata; cannot verify Region Lock',
          ),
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
      reason: bi(
        `出口地区已漂移（锁定 ${regionDisplayName(expectedRegion)}，实测 ${regionDisplayName(observedRegion)}），已自动暂停该专线`,
        `Exit region drifted (locked ${regionDisplayName(expectedRegion)}, observed ${regionDisplayName(observedRegion)}); line auto-paused`,
      ),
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

export type ManualSwapCandidate =
  | {
      ok: false
      code:
        | 'missing_sample'
        | 'unconfirmed'
        | 'stale_sample'
        | 'config_changed'
        | 'route_changed'
        | 'pause_changed'
        | 'region_unknown'
      reason: string
    }
  | {
      ok: true
      action: 'resume_original' | 'confirm_new_exit'
      nextIp: string
      nextRegion: string | null
      driftedAgainFromPause: boolean
      checkedAt: number
    }

const canonicalPoolSignature = (
  pool?: FixedIpRouteProfile['firstHopPool'],
): string => {
  if (!pool?.length) return ''
  const rows = pool
    .map((item) => ({
      region: item.region.trim().toUpperCase(),
      nodes: [...new Set(item.nodes.map((n) => n.trim()).filter(Boolean))].sort(),
    }))
    .filter((item) => item.region.length > 0)
    .sort((a, b) => a.region.localeCompare(b.region))
  return rows.length ? JSON.stringify(rows) : ''
}

/**
 * Full path fingerprint for manual exit-swap/resume verification.
 * Extends `lineEndpointFingerprint` with transit target/region/pool, VPS auth/type,
 * local port, and lock mode without changing cached purity keys.
 */
export const lineSwapPathFingerprint = (
  line: FixedIpRouteProfile,
): string => {
  const parts = [
    lineEndpointFingerprint(line),
    line.skipVpsHop
      ? 'novps'
      : `${line.vps.proxyType}:${(line.vps.username ?? '').trim()}`,
    String(line.localPort ?? ''),
    line.exitLockMode ?? 'alertOnly',
    line.enabled ? '1' : '0',
  ]
  if (line.useThreeHop) {
    parts.push(
      (line.firstHopTarget ?? '').trim(),
      (line.firstHopRegion ?? '').trim().toUpperCase(),
      canonicalPoolSignature(line.firstHopPool),
    )
  }
  return parts.join('||')
}

export const loadBalanceMembersSignature = (
  view: ProxyViewV1 | undefined,
  groupName: string | undefined,
): string | null => {
  if (!view || !groupName) return null
  const group = view.groups.find((g) => g.name === groupName)
  if (!group || group.type !== 'LoadBalance') return null
  const sorted = [...new Set(group.members.map((m) => m.name.trim()).filter(Boolean))].sort()
  return JSON.stringify(sorted)
}

export const loadBalanceMembersList = (
  view: ProxyViewV1 | undefined,
  groupName: string | undefined,
): string[] | null => {
  if (!view || !groupName) return null
  const group = view.groups.find((g) => g.name === groupName)
  if (!group || group.type !== 'LoadBalance') return null
  return [...new Set(group.members.map((m) => m.name.trim()).filter(Boolean))].sort()
}

/**
 * Validates a freshly re-probed sample before allowing manual exit swap or resume.
 * Never allows accepting a stale paused-time `observedIp` without fresh dual-source verification,
 * and rejects any transit, pool, dialer, revision, or config drift since the probe ran.
 */
export const validateManualSwapCandidate = (
  line: ExitLockTarget | undefined,
  freshSample: ExitLockSample | undefined,
  activePause:
    | {
        pausedAt: number
        observedIp?: string | null
        observedRegion?: string | null
      }
    | null
    | undefined,
  opts?: {
    initialFingerprint?: string
    currentFingerprint?: string
    initialRevision?: string
    currentRevision?: string
    initialDialerTarget?: string
    currentDialerTarget?: string
    probedEntry?: string
    currentEntry?: string
    useThreeHop?: boolean
    entryBlocked?: boolean
    initialLoadBalanceMembers?: string | null
    currentLoadBalanceMembers?: string | null
    initialPausedAt?: number
    legacyReferenceIp?: string | null
    nowMs?: number
    maxAgeMs?: number
  },
): ManualSwapCandidate => {
  if (!line || !activePause) {
    return {
      ok: false,
      code: 'pause_changed',
      reason: bi(
        '暂停记录已变化或专线不再处于锁定暂停状态，请刷新后重试。',
        'Lock pause state changed or line is no longer paused. Refresh and retry.',
      ),
    }
  }
  if (
    opts?.initialFingerprint &&
    opts?.currentFingerprint &&
    opts.initialFingerprint !== opts.currentFingerprint
  ) {
    return {
      ok: false,
      code: 'config_changed',
      reason: bi(
        '检测后专线配置、中转或端口已变更，请重新双源检测后再确认恢复。',
        'Line configuration, transit, or port changed after probing. Re-probe before resuming.',
      ),
    }
  }
  if (
    typeof opts?.initialPausedAt === 'number' &&
    opts.initialPausedAt !== activePause.pausedAt
  ) {
    return {
      ok: false,
      code: 'pause_changed',
      reason: bi(
        '检测到新的暂停记录，请基于最新状态重新检测。',
        'A newer lock pause occurred. Re-probe before confirming.',
      ),
    }
  }
  if (opts?.entryBlocked) {
    return {
      ok: false,
      code: 'route_changed',
      reason: bi(
        '当前中转入口不可用或指向直连/拦截，请更换中转节点后重新检测。',
        'Current transit entry is blocked or points to DIRECT/REJECT. Switch transit and re-probe.',
      ),
    }
  }
  if (
    opts?.initialRevision !== undefined &&
    opts.currentRevision !== opts.initialRevision
  ) {
    return {
      ok: false,
      code: 'route_changed',
      reason: bi(
        '运行配置版本在检测后已发生变化，请重新双源检测后再确认恢复。',
        'Runtime route revision changed after probing. Re-probe before confirming.',
      ),
    }
  }
  if (
    (opts?.initialDialerTarget !== undefined ||
      opts?.currentDialerTarget !== undefined) &&
    (opts?.initialDialerTarget ?? '') !== (opts?.currentDialerTarget ?? '')
  ) {
    return {
      ok: false,
      code: 'route_changed',
      reason: bi(
        '专线中转代理组在检测后已发生变化，请重新双源检测后再确认恢复。',
        'Transit dialer group changed after probing. Re-probe before confirming.',
      ),
    }
  }
  if (opts?.useThreeHop === true) {
    const probed = opts.probedEntry?.trim() || ''
    const current = opts.currentEntry?.trim() || ''
    if (!probed || !current || probed !== current) {
      return {
        ok: false,
        code: 'route_changed',
        reason: bi(
          '中转节点在检测后已切换，旧检测结果不能用于当前链路，请重新双源检测。',
          'Transit node switched after probing; previous probe cannot resume this route. Re-probe now.',
        ),
      }
    }
    if (
      (opts.initialLoadBalanceMembers ?? null) !==
      (opts.currentLoadBalanceMembers ?? null)
    ) {
      return {
        ok: false,
        code: 'route_changed',
        reason: bi(
          '负载均衡中转候选池在检测后已变化，请重新双源检测后再确认恢复。',
          'LoadBalance transit member pool changed after probing. Re-probe before confirming.',
        ),
      }
    }
  } else if (opts?.useThreeHop === false) {
    if (opts.probedEntry?.trim() || opts.currentEntry?.trim()) {
      return {
        ok: false,
        code: 'route_changed',
        reason: bi(
          '专线拓扑已在直连与中转模式间切换，请重新双源检测后再确认恢复。',
          'Line topology changed between direct and transit modes. Re-probe before confirming.',
        ),
      }
    }
  }
  if (!freshSample || !freshSample.exitIp.trim()) {
    return {
      ok: false,
      code: 'missing_sample',
      reason: bi(
        '尚未拿到最新公网出口检测结果，请点击重新检测。',
        'No fresh public exit probe result yet. Click Re-probe.',
      ),
    }
  }
  if (!freshSample.confirmed) {
    return {
      ok: false,
      code: 'unconfirmed',
      reason: bi(
        '最新检测仅为单源或两源不一致，暂不能确认更换基准，请重试检测。',
        'Latest probe is single-source or mismatched; dual-source confirmation is required before resuming.',
      ),
    }
  }
  const checkedAt = freshSample.checkedAt ?? 0
  const probeStart =
    typeof freshSample.startedAt === 'number' &&
    Number.isFinite(freshSample.startedAt)
      ? Math.min(freshSample.startedAt, checkedAt)
      : checkedAt
  const nowMs = opts?.nowMs ?? Date.now()
  const maxAgeMs = opts?.maxAgeMs ?? LOCK_AUTO_RESUME_MAX_AGE_MS
  if (
    !Number.isFinite(checkedAt) ||
    probeStart <= activePause.pausedAt ||
    nowMs - checkedAt > maxAgeMs
  ) {
    return {
      ok: false,
      code: 'stale_sample',
      reason: bi(
        '当前检测早于暂停时间或已过期，请重新检测后再确认。',
        'Probe predates the pause or has expired. Re-probe before confirming.',
      ),
    }
  }

  const nextIp = freshSample.exitIp.trim()
  const nextRegion = extractExitRegion(freshSample.location)
  const mode: ExitLockModeValue = line.exitLockMode ?? 'alertOnly'
  if (mode === 'regionLock' && !nextRegion) {
    return {
      ok: false,
      code: 'region_unknown',
      reason: bi(
        '最新检测未返回出口地区信息，无法确认地区锁定新基准，请重试。',
        'Fresh probe returned no region metadata; cannot confirm a Region Lock baseline.',
      ),
    }
  }

  const evaluation = evaluateExitLock(line, freshSample, opts?.legacyReferenceIp)
  if (evaluation.status === 'compliant') {
    return {
      ok: true,
      action: 'resume_original',
      nextIp,
      nextRegion: nextRegion ?? extractExitRegion(line.lockedExitRegion),
      driftedAgainFromPause: false,
      checkedAt,
    }
  }

  const pauseIp = activePause.observedIp?.trim() || null
  const pauseRegion = extractExitRegion(activePause.observedRegion)
  const driftedAgainFromPause =
    mode === 'regionLock'
      ? Boolean(
          pauseRegion &&
            nextRegion &&
            pauseRegion.toLowerCase() !== nextRegion.toLowerCase(),
        )
      : Boolean(pauseIp && pauseIp !== nextIp)

  return {
    ok: true,
    action: 'confirm_new_exit',
    nextIp,
    nextRegion: nextRegion ?? extractExitRegion(line.lockedExitRegion),
    driftedAgainFromPause,
    checkedAt,
  }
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
