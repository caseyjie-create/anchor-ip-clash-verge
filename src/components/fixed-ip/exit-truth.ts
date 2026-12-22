import { bi } from '@/services/anchor-i18n'
import type {
  FixedIpLockPause,
  FixedIpRouteProfile,
  PresetCatalogResponse,
} from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'
import {
  connectionOutbound,
  recordedEntry,
  residentialLine,
} from '@/utils/connection-route'
import { protectionRules } from '@/utils/traffic-classifier'

import { evaluateExitLock } from './exit-lock'
import { entryMatchesTarget } from './line-status'
import { businessMatcher } from './protection-scope'
import {
  type CachedPuritySnapshot,
  PURITY_BASELINE_MAX_AGE_MS,
  isPuritySnapshotValidForLine,
} from './purity-cache'
import { readExitReferenceIp } from './use-exit-reference'
import type { LockEnforcementFailure } from './use-lock-pauses'

export type ExitTruthState =
  | 'missed'
  | 'blocked'
  | 'waiting'
  | 'unconfirmed'
  | 'unverified'
  | 'anomaly'
  | 'verified'
  | 'outside'

export type ExitTruthTone = 'bad' | 'warn' | 'ok' | 'neutral'

export type ProbeFreshness =
  | 'verified'
  | 'single_source'
  | 'expired'
  | 'entry_changed'
  | 'missing'

export type ExitBaselineStatus = 'aligned' | 'unconfirmed' | 'drifted'

export interface LineProbeReading {
  freshness: ProbeFreshness
  freshConfirmed: boolean
  historicalOnly: boolean
  exitIp?: string
  displayIp?: string
  checkedAt?: number
  location?: string
  confirmed: boolean
  baselineStatus?: ExitBaselineStatus
  configuredIsIp?: boolean
}

export interface ConnectionExitTruth {
  state: ExitTruthState
  tone: ExitTruthTone
  expectedLine?: FixedIpRouteProfile
  actualOutbound: string
  actualLine?: FixedIpRouteProfile
  firstHop?: string
  probe?: LineProbeReading
  isBackup: boolean
  closed: boolean
  label: string
  detail: string
  ruleSummary: string
}

export interface AppExitTruth {
  state: ExitTruthState
  tone: ExitTruthTone
  expectedLine?: FixedIpRouteProfile
  primaryHitLine?: FixedIpRouteProfile
  primaryHitProbe?: LineProbeReading
  hitCount: number
  missedCount: number
  blockedCount: number
  backupCount: number
  anomalyCount: number
  verifiedCount: number
  unconfirmedCount: number
  unverifiedCount: number
  outsideCount: number
  mixedExits: boolean
  badgeLabel: string
  detail: string
}

export interface ExitTruthContext {
  byLeaf: ReadonlyMap<string, FixedIpRouteProfile>
  catalog?: PresetCatalogResponse
  excludedDomains?: string[]
  purities?: Record<string, CachedPuritySnapshot>
  lockPauses?: Record<string, FixedIpLockPause>
  enforcementFailures?: Record<string, LockEnforcementFailure>
  blockedLines?: ReadonlySet<string>
  currentEntryByLine?: ReadonlyMap<string, string | undefined>
  proxyView?: ProxyViewV1
  masked?: boolean
  nowMs?: number
  maxAgeMs?: number
  pinnedIpForLine?: (line: FixedIpRouteProfile) => string | null
}

const isRejectOutbound = (outbound?: string) =>
  !!outbound && /^REJECT(-DROP)?$/i.test(outbound)

const isDirectOutbound = (outbound?: string) =>
  !!outbound && outbound.toUpperCase() === 'DIRECT'

const IPV4_TEXT_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const IPV6_TEXT_RE = /\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{0,4}\b/g

export const maskIpsInText = (text: string): string =>
  text.replace(IPV4_TEXT_RE, '••••••').replace(IPV6_TEXT_RE, '••••••')

export const formatProbeClock = (ts?: number): string => {
  if (!ts || !Number.isFinite(ts)) return ''
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return ''
  }
}

const isIpLiteral = (raw?: string | null): boolean => {
  const s = (raw ?? '').trim().replace(/^\[|\]$/g, '')
  if (!s) return false
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(s) || s.includes(':')
}

export const resolveLinePinnedIp = (
  line: FixedIpRouteProfile,
  pinnedIpForLine?: (line: FixedIpRouteProfile) => string | null,
): string | null => {
  if (pinnedIpForLine) return pinnedIpForLine(line)?.trim() || null
  return line.lockedExitIp?.trim() || readExitReferenceIp(line)?.trim() || null
}

const evaluateProbeBaseline = (
  line: FixedIpRouteProfile,
  snap: CachedPuritySnapshot,
  pinnedIp: string | null,
): { baselineStatus: ExitBaselineStatus; configuredIsIp: boolean } => {
  const exitIp = snap.exitIp.trim()
  const configuredHost = (
    snap.intel?.expectedIp ||
    line.residential.server ||
    ''
  ).trim()
  const configuredIsIp = isIpLiteral(configuredHost)

  if (pinnedIp) {
    return {
      baselineStatus: pinnedIp === exitIp ? 'aligned' : 'drifted',
      configuredIsIp,
    }
  }

  // Without a confirmed baseline, dual-source consistency alone does not guarantee
  // the egress IP matches what the user expects: compare against configured host/ipMatched.
  if (typeof snap.intel?.ipMatched === 'boolean') {
    return {
      baselineStatus: snap.intel.ipMatched ? 'aligned' : 'unconfirmed',
      configuredIsIp,
    }
  }
  if (configuredIsIp) {
    const cleanHost = configuredHost.replace(/^\[|\]$/g, '').toLowerCase()
    return {
      baselineStatus:
        cleanHost === exitIp.toLowerCase() ? 'aligned' : 'unconfirmed',
      configuredIsIp: true,
    }
  }
  if (configuredHost) {
    return { baselineStatus: 'unconfirmed', configuredIsIp: false }
  }
  return { baselineStatus: 'aligned', configuredIsIp: false }
}

export function evaluateLineProbeReading(
  line: FixedIpRouteProfile,
  snap: CachedPuritySnapshot | null | undefined,
  opts?: {
    recordedEntryName?: string
    currentEntry?: string
    proxyView?: ProxyViewV1
    masked?: boolean
    nowMs?: number
    maxAgeMs?: number
    pinnedIp?: string | null
    pinnedIpForLine?: (line: FixedIpRouteProfile) => string | null
  },
): LineProbeReading {
  const nowMs = opts?.nowMs ?? Date.now()
  const maxAgeMs = opts?.maxAgeMs ?? PURITY_BASELINE_MAX_AGE_MS
  if (!isPuritySnapshotValidForLine(snap, line, { requireConfirmed: false })) {
    return {
      freshness: 'missing',
      freshConfirmed: false,
      historicalOnly: false,
      confirmed: false,
    }
  }
  const validSnap = snap as CachedPuritySnapshot
  const expired =
    !Number.isFinite(validSnap.checkedAt) ||
    nowMs - validSnap.checkedAt > maxAgeMs
  const snapEntry =
    validSnap.sampledEntry ?? validSnap.intel?.sampledEntry ?? undefined
  const snapshotVsCurrent =
    !!snapEntry &&
    !!opts?.currentEntry &&
    !entryMatchesTarget(snapEntry, opts.currentEntry, opts.proxyView)
  const connVsCurrent =
    !!opts?.recordedEntryName &&
    !!opts?.currentEntry &&
    !entryMatchesTarget(
      opts.recordedEntryName,
      opts.currentEntry,
      opts.proxyView,
    )
  const snapshotVsConn =
    !!snapEntry &&
    !!opts?.recordedEntryName &&
    !entryMatchesTarget(snapEntry, opts.recordedEntryName, opts.proxyView)
  const missingEntryProof =
    line.useThreeHop && !!opts?.currentEntry && !snapEntry
  const entryChanged =
    snapshotVsCurrent || connVsCurrent || snapshotVsConn || missingEntryProof
  const freshness: ProbeFreshness = entryChanged
    ? 'entry_changed'
    : !validSnap.confirmed
      ? 'single_source'
      : expired
        ? 'expired'
        : 'verified'
  const freshConfirmed = freshness === 'verified'
  const pinnedIp =
    opts?.pinnedIp !== undefined
      ? opts.pinnedIp?.trim() || null
      : resolveLinePinnedIp(line, opts?.pinnedIpForLine)
  const { baselineStatus, configuredIsIp } = evaluateProbeBaseline(
    line,
    validSnap,
    pinnedIp,
  )
  return {
    freshness,
    freshConfirmed,
    historicalOnly: !freshConfirmed,
    exitIp: opts?.masked ? undefined : validSnap.exitIp,
    displayIp: opts?.masked ? '••••••' : validSnap.exitIp,
    checkedAt: validSnap.checkedAt,
    location: opts?.masked ? undefined : validSnap.location,
    confirmed: validSnap.confirmed,
    baselineStatus,
    configuredIsIp,
  }
}

export function probeFreshnessLabel(freshness: ProbeFreshness): string {
  switch (freshness) {
    case 'verified':
      return bi('近期双源一致', 'Fresh dual-source')
    case 'single_source':
      return bi('仅单源，未交叉确认', 'Single-source only')
    case 'expired':
      return bi('检测已过期（历史参考）', 'Expired (historical)')
    case 'entry_changed':
      return bi('切换入口前记录', 'Before transit change')
    case 'missing':
      return bi('公网待实测', 'Unprobed')
  }
}

function buildRuleLookup(ctx: ExitTruthContext) {
  const presets = new Map(
    ctx.catalog?.categories.flatMap(({ items }) =>
      items.map((item) => [item.id, item] as const),
    ),
  )
  const expectedRuleOf = protectionRules(
    ctx.byLeaf,
    presets,
    ctx.excludedDomains ?? [],
  )
  const matchOutcome = businessMatcher(
    ctx.byLeaf,
    ctx.catalog,
    ctx.excludedDomains ?? [],
  )
  return { expectedRuleOf, matchOutcome }
}

export function evaluateConnectionExitTruth(
  row: IConnectionsItem,
  ctx: ExitTruthContext,
  opts?: {
    closed?: boolean
    fallbackBoundLine?: FixedIpRouteProfile
  },
): ConnectionExitTruth {
  const closed = !!opts?.closed
  const masked = !!ctx.masked
  const { expectedRuleOf, matchOutcome } = buildRuleLookup(ctx)
  const expectedMatch = expectedRuleOf(row)
  const expectedLine =
    expectedMatch && expectedMatch !== null
      ? expectedMatch.line
      : opts?.fallbackBoundLine
  const outcome = matchOutcome(row)
  const actualOutbound = connectionOutbound(row.chains) || ''
  const actualLine = residentialLine(row, ctx.byLeaf)
  const firstHop = recordedEntry(row.chains)
  const ruleSummary = row.rule
    ? row.rulePayload && !masked
      ? `${row.rule}(${row.rulePayload})`
      : row.rule
    : bi('未知规则', 'Unknown rule')

  // 1. Blocked (REJECT / REJECT-DROP) never attaches any external public IP.
  if (isRejectOutbound(actualOutbound)) {
    return {
      state: 'blocked',
      tone: outcome === 'blocked' ? 'warn' : 'neutral',
      expectedLine,
      actualOutbound,
      actualLine: undefined,
      firstHop: undefined,
      probe: undefined,
      isBackup: false,
      closed,
      label: bi('已拦截 · 无外网出口', 'Blocked · No External Exit'),
      detail: expectedLine
        ? bi(
            `连接命中拦截规则，未通过「${expectedLine.name}」发出。`,
            `Matched REJECT rule; did not exit via "${expectedLine.name}".`,
          )
        : bi('本次请求已拦截，没有外网出口。', 'Request blocked with no external exit.'),
      ruleSummary,
    }
  }

  // 2. Historical closed connections never get overwritten by newer live probes.
  if (closed) {
    const missed = outcome === 'misses'
    const outside = outcome === 'outside'
    return {
      state: missed ? 'missed' : outside ? 'outside' : 'unverified',
      tone: missed ? 'bad' : 'neutral',
      expectedLine,
      actualOutbound: actualOutbound || bi('未知出站', 'Unknown'),
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe: undefined,
      isBackup: outcome === 'backup',
      closed: true,
      label: missed
        ? bi('历史未命中 · 出口未知', 'Closed Miss · Exit Unknown')
        : actualLine
          ? `${actualLine.name} · ${bi('已关闭历史', 'Closed History')}`
          : isDirectOutbound(actualOutbound)
            ? bi('本地直连 · 已关闭', 'Direct · Closed')
            : `${actualOutbound || bi('未知出站', 'Unknown')} · ${bi('已关闭', 'Closed')}`,
      detail: bi(
        '已关闭连接仅保留当时的内核出站记录，后续新检测不会覆盖历史连接。',
        'Closed connections retain only the core outbound recorded at the time; newer probes never overwrite closed history.',
      ),
      ruleSummary,
    }
  }

  // 3. Protected miss (DIRECT or unauthorized outbound, including wrong line):
  // NEVER substitute expectedLine's IP as this connection's exit!
  if (outcome === 'misses') {
    const actualDesc = actualLine
      ? actualLine.name
      : isDirectOutbound(actualOutbound)
        ? bi('DIRECT 本地直连', 'DIRECT (Local)')
        : actualOutbound || bi('未知出站', 'Unknown')
    return {
      state: 'missed',
      tone: 'bad',
      expectedLine,
      actualOutbound: actualOutbound || bi('未知出站', 'Unknown'),
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe: actualLine
        ? evaluateLineProbeReading(actualLine, ctx.purities?.[actualLine.id], {
            recordedEntryName: firstHop,
            currentEntry: ctx.currentEntryByLine?.get(actualLine.id),
            proxyView: ctx.proxyView,
            masked,
            nowMs: ctx.nowMs,
            maxAgeMs: ctx.maxAgeMs,
          })
        : undefined,
      isBackup: false,
      closed: false,
      label: actualLine
        ? bi(`未命中预期 · 实际走 ${actualLine.name}`, `Missed · Used ${actualLine.name}`)
        : bi('未命中 · 出口未知', 'Missed · Exit Unknown'),
      detail: expectedLine
        ? bi(
            `预期走「${expectedLine.name}」，但实际出站为 ${actualDesc}（${ruleSummary}）。`,
            `Expected "${expectedLine.name}", but actual outbound was ${actualDesc} (${ruleSummary}).`,
          )
        : bi(
            `受保护连接未命中目标专线，实际出站为 ${actualDesc}。`,
            `Protected connection missed expected line; actual outbound was ${actualDesc}.`,
          ),
      ruleSummary,
    }
  }

  // 4. Allowed non-protected split-tunnel traffic (e.g. Chrome normal site -> DIRECT):
  // Must NOT trigger business alarm, and must NEVER borrow bound line's IP.
  if (outcome === 'outside' && !actualLine) {
    return {
      state: 'outside',
      tone: 'neutral',
      expectedLine: undefined,
      actualOutbound: actualOutbound || bi('未知出站', 'Unknown'),
      actualLine: undefined,
      firstHop: undefined,
      probe: undefined,
      isBackup: false,
      closed: false,
      label: isDirectOutbound(actualOutbound)
        ? bi('正常直连（非受保护目标）', 'Normal Direct (Unprotected)')
        : bi(
            `普通代理 · ${masked ? '其他出口' : actualOutbound || '未知'}`,
            `General Proxy · ${masked ? 'Other Exit' : actualOutbound || 'Unknown'}`,
          ),
      detail: bi(
        '该目标不在固定 IP 保护范围内，按常规分流规则出站。',
        'Target is outside Fixed IP protection scope and follows normal split-tunnel rules.',
      ),
      ruleSummary,
    }
  }

  // 5. Connection did not hit any configured residential line and wasn't outside/missed.
  if (!actualLine) {
    return {
      state: 'unverified',
      tone: 'warn',
      expectedLine,
      actualOutbound: actualOutbound || bi('未知出站', 'Unknown'),
      actualLine: undefined,
      firstHop: undefined,
      probe: undefined,
      isBackup: false,
      closed: false,
      label: isDirectOutbound(actualOutbound)
        ? bi('本地直连 · 出口未知', 'Direct · Exit Unknown')
        : `${masked ? bi('其他出口', 'Other Exit') : actualOutbound || bi('未知出站', 'Unknown')} · ${bi('待确认', 'Unverified')}`,
      detail: bi(
        '该连接未命中固定住宅专线，无法套用专线检测 IP。',
        'Connection did not use a Fixed IP line; line probe IP does not apply.',
      ),
      ruleSummary,
    }
  }

  // 6. Connection actually hit a configured residential line (primary, extra, or authorized backup).
  const snap = ctx.purities?.[actualLine.id]
  const pinnedIp = resolveLinePinnedIp(actualLine, ctx.pinnedIpForLine)
  const probe = evaluateLineProbeReading(actualLine, snap, {
    recordedEntryName: firstHop,
    currentEntry: ctx.currentEntryByLine?.get(actualLine.id),
    proxyView: ctx.proxyView,
    masked,
    nowMs: ctx.nowMs,
    maxAgeMs: ctx.maxAgeMs,
    pinnedIp,
  })
  const isBackup = outcome === 'backup'
  const lineBlocked = !!ctx.blockedLines?.has(actualLine.id)
  const pause = ctx.lockPauses?.[actualLine.id]
  const enforceFail = ctx.enforcementFailures?.[actualLine.id]

  if (enforceFail) {
    return {
      state: 'anomaly',
      tone: 'bad',
      expectedLine,
      actualOutbound,
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe,
      isBackup,
      closed: false,
      label: `${actualLine.name} · ${bi('阻断未生效', 'Block Failed')}`,
      detail: masked
        ? bi(
            '出口偏离锁定基准，但阻断未生效（详情已隐藏），请立即重试阻断。',
            'Exit drifted from locked baseline and lock pause failed (details masked). Retry pausing now.',
          )
        : enforceFail.reason,
      ruleSummary,
    }
  }
  if (pause) {
    return {
      state: 'anomaly',
      tone: 'bad',
      expectedLine,
      actualOutbound,
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe,
      isBackup,
      closed: false,
      label: `${actualLine.name} · ${bi('出口锁定已暂停', 'Lock Paused')}`,
      detail: masked
        ? pause.recoveryPending
          ? bi(
              '本地暂停记录待恢复，该专线已暂停放行（IP 与路径已隐藏）。',
              'Pause state recovery pending; line is held paused (IP masked).',
            )
          : bi(
              '出口偏离锁定基准，该专线已自动暂停（原 IP 与变化后 IP 已隐藏）。',
              'Exit drifted from locked baseline; this line is paused (IPs masked).',
            )
        : pause.reason,
      ruleSummary,
    }
  }
  if (lineBlocked) {
    return {
      state: 'anomaly',
      tone: 'bad',
      expectedLine,
      actualOutbound,
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe,
      isBackup,
      closed: false,
      label: `${actualLine.name} · ${bi('中转已阻断', 'Transit Blocked')}`,
      detail: bi(
        '该专线当前入口不可用，请重新选择中转节点后再核验。',
        'Transit entry for this line is unavailable. Select another transit node and re-verify.',
      ),
      ruleSummary,
    }
  }

  if (probe.freshConfirmed && snap) {
    const lockEval = evaluateExitLock(
      actualLine,
      {
        exitIp: snap.exitIp,
        confirmed: snap.confirmed,
        location: snap.location || snap.intel?.country || undefined,
      },
      pinnedIp,
    )
    const pinnedDrift = !!pinnedIp && pinnedIp !== snap.exitIp
    if (lockEval.status === 'violated' || pinnedDrift) {
      return {
        state: 'anomaly',
        tone: 'bad',
        expectedLine,
        actualOutbound,
        actualLine,
        firstHop: masked ? undefined : firstHop,
        probe,
        isBackup,
        closed: false,
        label: `${actualLine.name} · ${bi('出口异常', 'Exit Anomaly')}`,
        detail: masked
          ? bi(
              '最新双源实测出口与锁定基准不一致（IP 已隐藏），请核验后处理。',
              'Latest dual-source exit differs from the locked baseline (IP masked).',
            )
          : lockEval.reason ||
            bi(
              '最新双源实测 IP 与已确认固定基准不一致，请核验后处理。',
              'Latest dual-source exit IP differs from the pinned baseline.',
            ),
        ruleSummary,
      }
    }
    if (lockEval.status === 'unknown') {
      return {
        state: 'unverified',
        tone: 'warn',
        expectedLine,
        actualOutbound,
        actualLine,
        firstHop: masked ? undefined : firstHop,
        probe,
        isBackup,
        closed: false,
        label: `${actualLine.name} · ${bi('地区未知，待核实', 'Region Unknown')}`,
        detail:
          lockEval.reason ||
          bi(
            '本次探测未返回地区信息，暂不能确认符合地区锁定。',
            'Probe returned no region metadata; cannot confirm Region Lock.',
          ),
        ruleSummary,
      }
    }
    if (probe.baselineStatus === 'unconfirmed') {
      const clock = formatProbeClock(probe.checkedAt)
      return {
        state: 'unconfirmed',
        tone: 'warn',
        expectedLine,
        actualOutbound,
        actualLine,
        firstHop: masked ? undefined : firstHop,
        probe,
        isBackup,
        closed: false,
        label: masked
          ? `${actualLine.name} · ${bi('出口待确认', 'Exit Unconfirmed')}`
          : `${bi('出口待确认', 'Exit Unconfirmed')} · ${probe.displayIp}`,
        detail: probe.configuredIsIp
          ? masked
            ? bi(
                `双源实测一致${clock ? `（${clock}）` : ''}，但与配置的代理地址不同且尚未确认固定基准（IP 已隐藏）。`,
                `Dual-source probe is consistent${clock ? ` (${clock})` : ''}, but differs from the configured proxy IP with no pinned baseline (IP masked).`,
              )
            : bi(
                `双源实测出口 ${snap.exitIp} 与配置地址 ${snap.intel?.expectedIp || actualLine.residential.server} 不同，尚未确认基准；请核对是否为网关转发后确认固定基准。`,
                `Dual-source exit ${snap.exitIp} differs from configured ${snap.intel?.expectedIp || actualLine.residential.server} with no pinned baseline; verify gateway ownership and pin it.`,
              )
          : bi(
              `代理地址为域名且尚未确认固定基准${clock ? `（${clock}）` : ''}，请核对实测出口归属后确认基准。`,
              `Proxy uses a domain hostname with no pinned baseline${clock ? ` (${clock})` : ''}; verify ownership and pin the static exit.`,
            ),
        ruleSummary,
      }
    }
    const clock = formatProbeClock(probe.checkedAt)
    return {
      state: 'verified',
      tone: isBackup ? 'warn' : 'ok',
      expectedLine,
      actualOutbound,
      actualLine,
      firstHop: masked ? undefined : firstHop,
      probe,
      isBackup,
      closed: false,
      label: masked
        ? isBackup
          ? `${actualLine.name}${bi('（备用）· 已核验', ' (Backup) · Verified')}`
          : `${actualLine.name} · ${bi('已核验', 'Verified')}`
        : isBackup
          ? `${bi('备用 ', 'Backup ')}${actualLine.name} · ${probe.displayIp}`
          : `${bi('已核验', 'Verified')} · ${probe.displayIp}`,
      detail: bi(
        `${actualLine.name} 近期双源一致${clock ? `（${clock}）` : ''}。`,
        `${actualLine.name} dual-source verified${clock ? ` (${clock})` : ''}.`,
      ),
      ruleSummary,
    }
  }

  // Hit the actual line, but probe is missing, single-source, expired, or pre-switch.
  const freshnessText = probeFreshnessLabel(probe.freshness)
  const clock = formatProbeClock(probe.checkedAt)
  return {
    state: 'unverified',
    tone: 'warn',
    expectedLine,
    actualOutbound,
    actualLine,
    firstHop: masked ? undefined : firstHop,
    probe,
    isBackup,
    closed: false,
    label:
      probe.historicalOnly && probe.displayIp
        ? bi(
            `${actualLine.name} · 待核验（历史 ${probe.displayIp}）`,
            `${actualLine.name} · Unverified (prev ${probe.displayIp})`,
          )
        : `${actualLine.name} · ${freshnessText}`,
    detail: probe.historicalOnly
      ? bi(
          `${freshnessText}${clock ? ` · 采样于 ${clock}` : ''}，请重新检测确认当前出口。`,
          `${freshnessText}${clock ? ` · probed ${clock}` : ''}; re-probe to confirm current exit.`,
        )
      : bi(
          '连接已命中该专线，但尚无近期双源检测样本，请重新检测。',
          'Connection hit this line, but no fresh dual-source probe exists yet.',
        ),
    ruleSummary,
  }
}

export function evaluateAppExitTruth(
  activeConnections: readonly IConnectionsItem[],
  expectedBoundLine: FixedIpRouteProfile | undefined,
  ctx: ExitTruthContext,
): AppExitTruth {
  if (!activeConnections.length) {
    return {
      state: 'waiting',
      tone: 'neutral',
      expectedLine: expectedBoundLine,
      hitCount: 0,
      missedCount: 0,
      blockedCount: 0,
      backupCount: 0,
      anomalyCount: 0,
      verifiedCount: 0,
      unconfirmedCount: 0,
      unverifiedCount: 0,
      outsideCount: 0,
      mixedExits: false,
      badgeLabel: expectedBoundLine
        ? `${expectedBoundLine.name} · ${bi('等待新连接', 'Waiting')}`
        : bi('等待新连接', 'Waiting'),
      detail: expectedBoundLine
        ? bi(
            `已绑定「${expectedBoundLine.name}」，当前暂无活动连接，发起新请求后将核对实际出站。`,
            `Bound to "${expectedBoundLine.name}" with no active connections; start a request to verify outbound.`,
          )
        : bi('当前暂无活动连接。', 'No active connections.'),
    }
  }

  const outbounds = new Set<string>()
  let hitCount = 0
  let missedCount = 0
  let blockedCount = 0
  let backupCount = 0
  let anomalyCount = 0
  let verifiedCount = 0
  let unconfirmedCount = 0
  let unverifiedCount = 0
  let outsideCount = 0
  let primaryHitLine: FixedIpRouteProfile | undefined
  let primaryHitProbe: LineProbeReading | undefined

  for (const row of activeConnections) {
    const truth = evaluateConnectionExitTruth(row, ctx, {
      closed: false,
      fallbackBoundLine: expectedBoundLine,
    })
    outbounds.add(truth.actualOutbound || '未知出站')
    if (truth.actualLine && truth.state !== 'missed') {
      hitCount++
      if (!primaryHitLine) {
        primaryHitLine = truth.actualLine
        primaryHitProbe = truth.probe
      }
    }
    if (truth.isBackup) backupCount++
    switch (truth.state) {
      case 'missed':
        missedCount++
        break
      case 'blocked':
        blockedCount++
        break
      case 'anomaly':
        anomalyCount++
        break
      case 'verified':
        verifiedCount++
        break
      case 'unconfirmed':
        unconfirmedCount++
        break
      case 'unverified':
        unverifiedCount++
        break
      case 'outside':
        outsideCount++
        break
      default:
        break
    }
  }

  const mixedExits = outbounds.size > 1
  const masked = !!ctx.masked

  if (missedCount > 0) {
    return {
      state: 'missed',
      tone: 'bad',
      expectedLine: expectedBoundLine,
      primaryHitLine,
      primaryHitProbe,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel:
        hitCount === 0
          ? bi('未命中 · 出口未知', 'Missed · Exit Unknown')
          : bi(`${missedCount} 条未命中 · 需核对`, `${missedCount} missed · Check`),
      detail: expectedBoundLine
        ? bi(
            `存在 ${missedCount} 条受保护连接未命中「${expectedBoundLine.name}」，不会套用预期专线 IP。`,
            `${missedCount} protected connection(s) missed "${expectedBoundLine.name}"; expected line IP is not applied.`,
          )
        : bi(
            `存在 ${missedCount} 条受保护连接未命中预期专线。`,
            `${missedCount} protected connection(s) missed expected line.`,
          ),
    }
  }

  if (anomalyCount > 0) {
    return {
      state: 'anomaly',
      tone: 'bad',
      expectedLine: expectedBoundLine,
      primaryHitLine,
      primaryHitProbe,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel: primaryHitLine
        ? `${primaryHitLine.name} · ${bi('出口异常', 'Exit Anomaly')}`
        : bi('出口异常', 'Exit Anomaly'),
      detail: bi(
        '实际命中专线的出口检测偏离锁定基准或处于暂停/阻断异常。',
        'Active line exit drifted from locked baseline or has a pause/block error.',
      ),
    }
  }

  if (blockedCount > 0 && hitCount === 0) {
    return {
      state: 'blocked',
      tone: 'warn',
      expectedLine: expectedBoundLine,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel: bi('已拦截 · 无外网出口', 'Blocked · No External Exit'),
      detail: bi(
        `当前 ${blockedCount} 条连接均被 REJECT 拦截，没有产生外网出口。`,
        `All ${blockedCount} connection(s) matched REJECT with no external exit.`,
      ),
    }
  }

  if (hitCount === 0) {
    return {
      state: outsideCount > 0 ? 'outside' : 'unverified',
      tone: 'neutral',
      expectedLine: expectedBoundLine,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel:
        outsideCount > 0
          ? bi('常规分流（未触发固定专线）', 'Split Tunnel (No Fixed Line)')
          : bi('未命中固定专线', 'No Fixed IP Hit'),
      detail: bi(
        '当前活动连接均未命中固定住宅专线，不展示专线 IP。',
        'No active connections routed through a Fixed IP line.',
      ),
    }
  }

  if (unconfirmedCount > 0) {
    const labelIp = masked ? undefined : primaryHitProbe?.displayIp
    return {
      state: 'unconfirmed',
      tone: 'warn',
      expectedLine: expectedBoundLine,
      primaryHitLine,
      primaryHitProbe,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel: labelIp
        ? `${bi('出口待确认', 'Exit Unconfirmed')} · ${labelIp}`
        : `${primaryHitLine?.name ?? bi('固定专线', 'Fixed Line')} · ${bi('出口待确认', 'Exit Unconfirmed')}`,
      detail: bi(
        '双源检测一致，但实测公网出口与配置地址不同且尚未确认固定基准；请核对后确认基准。',
        'Dual-source probe is consistent, but the public exit differs from the configured host with no pinned baseline yet.',
      ),
    }
  }

  if (unverifiedCount > 0 || !primaryHitProbe?.freshConfirmed) {
    const clock = formatProbeClock(primaryHitProbe?.checkedAt)
    return {
      state: 'unverified',
      tone: 'warn',
      expectedLine: expectedBoundLine,
      primaryHitLine,
      primaryHitProbe,
      hitCount,
      missedCount,
      blockedCount,
      backupCount,
      anomalyCount,
      verifiedCount,
      unconfirmedCount,
      unverifiedCount,
      outsideCount,
      mixedExits,
      badgeLabel:
        primaryHitLine && primaryHitProbe?.historicalOnly && !masked
          ? bi(
              `${primaryHitLine.name} · 待核验（历史 ${primaryHitProbe.displayIp}）`,
              `${primaryHitLine.name} · Unverified (prev ${primaryHitProbe.displayIp})`,
            )
          : `${primaryHitLine?.name ?? bi('固定专线', 'Fixed Line')} · ${bi('待核验', 'Unverified')}`,
      detail: primaryHitProbe?.historicalOnly
        ? bi(
            `${probeFreshnessLabel(primaryHitProbe.freshness)}${clock ? `（${clock}）` : ''}，仅作历史参考，请重新检测。`,
            `${probeFreshnessLabel(primaryHitProbe.freshness)}${clock ? ` (${clock})` : ''}; historical only, re-probe to verify.`,
          )
        : bi(
            '已命中专线，但缺少近期双源确认样本。',
            'Hit Fixed IP line, but a fresh dual-source probe is still required.',
          ),
    }
  }

  const labelIp = masked ? undefined : primaryHitProbe.displayIp
  return {
    state: 'verified',
    tone: backupCount > 0 || mixedExits ? 'warn' : 'ok',
    expectedLine: expectedBoundLine,
    primaryHitLine,
    primaryHitProbe,
    hitCount,
    missedCount,
    blockedCount,
    backupCount,
    anomalyCount,
    verifiedCount,
    unconfirmedCount,
    unverifiedCount,
    outsideCount,
    mixedExits,
    badgeLabel:
      backupCount > 0
        ? `${primaryHitLine?.name ?? bi('备用专线', 'Backup Line')}${bi('（备用）', ' (Backup)')}${labelIp ? ` · ${labelIp}` : ''}`
        : mixedExits
          ? `${primaryHitLine?.name ?? bi('固定专线', 'Fixed Line')} · ${bi('存在其他分流', 'Mixed Routes')}${labelIp ? ` · ${labelIp}` : ''}`
          : labelIp
            ? `${bi('已核验', 'Verified')} · ${labelIp}`
            : `${primaryHitLine?.name ?? bi('固定专线', 'Fixed Line')} · ${bi('已核验', 'Verified')}`,
    detail: bi(
      `实际命中「${primaryHitLine?.name ?? '固定专线'}」，近期双源一致。`,
      `Routed through "${primaryHitLine?.name ?? 'Fixed Line'}" with fresh dual-source verification.`,
    ),
  }
}
