import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'

import type { FixedIpRouteProfile } from '@/services/cmds'

import {
  evaluateLineStability,
  getExitDriftSummary,
  type LineStabilityStatus,
} from './exit-drift-history'
import { evaluateExitLock } from './exit-lock'
import {
  isPuritySnapshotValidForLine,
  PURITY_POOL_MAX_AGE_MS,
  type CachedPuritySnapshot,
} from './purity-cache'
import type { LockEnforcementFailure } from './use-lock-pauses'

export type PoolLineAuditState =
  | 'independent'
  | 'duplicate'
  | 'failed'
  | 'lock_paused'
  | 'lock_enforcement_failed'
  | 'lock_mismatch'
  | 'lock_unverified'
  | 'disabled'
  | 'untested'

export interface PoolLineAuditRow {
  lineId: string
  state: PoolLineAuditState
  exitIp?: string
  duplicatePeerNames: string[]
  error?: string
  stability: LineStabilityStatus
}

export interface PortPoolAuditSummary {
  total: number
  tested: number
  available: number
  uniqueExitCount: number
  duplicateGroupCount: number
  duplicateLineCount: number
  failedCount: number
  lockPausedCount: number
  lockIssueCount: number
  disabledCount: number
  untestedCount: number
  stableCount: number
  observingCount: number
  driftedCount: number
  byLineId: Record<string, PoolLineAuditRow>
}

export interface AnalyzePortPoolOptions {
  masterEnabled?: boolean
  enforcementFailures?: Record<string, LockEnforcementFailure>
}

export function analyzePortPool(
  lines: readonly FixedIpRouteProfile[],
  purities: Record<string, CachedPuritySnapshot> | undefined,
  failedErrors: Record<string, string>,
  pausedLineIds: ReadonlySet<string>,
  nowMs = Date.now(),
  opts?: AnalyzePortPoolOptions,
): PortPoolAuditSummary {
  const masterEnabled = opts?.masterEnabled ?? true
  const enforcementFailures = opts?.enforcementFailures ?? {}
  const validPurities = new Map<string, CachedPuritySnapshot>()
  const lockEvaluations = new Map<string, ReturnType<typeof evaluateExitLock>>()
  const ipOwners = new Map<string, { id: string; name: string }[]>()
  for (const line of lines) {
    if (failedErrors[line.id]) continue
    const snap = purities?.[line.id]
    if (
      !isPuritySnapshotValidForLine(snap, line, {
        requireConfirmed: true,
        maxAgeMs: PURITY_POOL_MAX_AGE_MS,
        nowMs,
      })
    ) {
      continue
    }
    const validSnap = snap!
    validPurities.set(line.id, validSnap)
    const lockEval = evaluateExitLock(line, {
      exitIp: validSnap.exitIp,
      confirmed: true,
      location: validSnap.location,
      checkedAt: validSnap.checkedAt,
    })
    lockEvaluations.set(line.id, lockEval)
    if (
      !masterEnabled ||
      !line.enabled ||
      pausedLineIds.has(line.id) ||
      Boolean(enforcementFailures[line.id]) ||
      lockEval.violated ||
      lockEval.status === 'unknown'
    ) {
      continue
    }
    const ip = validSnap.exitIp.trim()
    const list = ipOwners.get(ip) ?? []
    list.push({ id: line.id, name: line.name })
    ipOwners.set(ip, list)
  }

  let tested = 0
  let available = 0
  let duplicateLineCount = 0
  let failedCount = 0
  let lockPausedCount = 0
  let lockIssueCount = 0
  let disabledCount = 0
  let untestedCount = 0
  let stableCount = 0
  let observingCount = 0
  let driftedCount = 0
  const byLineId: Record<string, PoolLineAuditRow> = {}

  for (const line of lines) {
    const isActive = masterEnabled && line.enabled
    const isPaused = isActive && pausedLineIds.has(line.id)
    const enforcementFailure = isActive ? enforcementFailures[line.id] : undefined
    const err = failedErrors[line.id]
    const snap = validPurities.get(line.id)
    const lockEval = lockEvaluations.get(line.id)
    const exitIp = snap?.exitIp?.trim() || undefined
    const drift = getExitDriftSummary(line.id)
    const hasLockViolation = Boolean(
      isPaused || enforcementFailure || (isActive && lockEval?.violated),
    )
    const stability = evaluateLineStability(drift, {
      lockPaused: hasLockViolation,
    })

    if (stability.state === 'stable') stableCount++
    else if (stability.state === 'observing') observingCount++
    else if (stability.state === 'drifted') driftedCount++

    let state: PoolLineAuditState = 'untested'
    let duplicatePeerNames: string[] = []
    let rowError: string | undefined = err

    if (!isActive) {
      state = 'disabled'
      disabledCount++
    } else if (isPaused) {
      state = 'lock_paused'
      lockPausedCount++
      if (exitIp) tested++
    } else if (enforcementFailure) {
      state = 'lock_enforcement_failed'
      lockIssueCount++
      rowError = enforcementFailure.reason
      if (exitIp) tested++
    } else if (err) {
      state = 'failed'
      failedCount++
      tested++
    } else if (exitIp) {
      tested++
      if (lockEval?.violated) {
        state = 'lock_mismatch'
        lockIssueCount++
        rowError = lockEval.reason
      } else if (lockEval?.status === 'unknown') {
        state = 'lock_unverified'
        lockIssueCount++
        rowError = lockEval.reason
      } else {
        available++
        const peers = (ipOwners.get(exitIp) ?? []).filter((p) => p.id !== line.id)
        if (peers.length > 0) {
          state = 'duplicate'
          duplicatePeerNames = peers.map((p) => p.name)
          duplicateLineCount++
        } else {
          state = 'independent'
        }
      }
    } else {
      untestedCount++
    }

    byLineId[line.id] = {
      lineId: line.id,
      state,
      exitIp,
      duplicatePeerNames,
      error: rowError,
      stability,
    }
  }

  let duplicateGroupCount = 0
  for (const owners of ipOwners.values()) {
    if (owners.length > 1) duplicateGroupCount++
  }

  return {
    total: lines.length,
    tested,
    available,
    uniqueExitCount: ipOwners.size,
    duplicateGroupCount,
    duplicateLineCount,
    failedCount,
    lockPausedCount,
    lockIssueCount,
    disabledCount,
    untestedCount,
    stableCount,
    observingCount,
    driftedCount,
    byLineId,
  }
}

const maskIp = (ip?: string): string => {
  if (!ip) return '—'
  const clean = ip.trim()
  if (clean.includes(':')) {
    const parts = clean.split(':')
    return parts.length >= 2 ? `${parts[0]}:${parts[1]}:****:****` : '****:****'
  }
  const parts = clean.split('.')
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.*.*` : '***.***.*.*'
}

export async function exportPortPoolAcceptancePng(
  lines: readonly FixedIpRouteProfile[],
  purities: Record<string, CachedPuritySnapshot> | undefined,
  summary: PortPoolAuditSummary,
): Promise<boolean> {
  const maxRows = Math.min(lines.length, 24)
  const width = 980
  const headerH = 148
  const rowH = 34
  const footerH = 44
  const height = headerH + 36 + maxRows * rowH + footerH
  const scale = 2

  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  ctx.scale(scale, scale)

  const grad = ctx.createLinearGradient(0, 0, width, height)
  grad.addColorStop(0, '#0b192e')
  grad.addColorStop(1, '#132744')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#82bbff'
  ctx.font = '700 18px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText('AnchorIP · 静态住宅 IP 端口池购买验收单（脱敏版）', 30, 38)

  ctx.fillStyle = '#9bb5d4'
  ctx.font = '400 12px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText(
    `验收时间：${new Date().toLocaleString('zh-CN', { hour12: false })}  |  所有公网 IP 已自动脱敏处理`,
    30,
    60,
  )

  const kpis = [
    { label: '总专线数', value: String(summary.total), color: '#e2ecf8' },
    { label: '可用专线', value: String(summary.available), color: '#34d399' },
    {
      label: '独立公网出口',
      value: String(summary.uniqueExitCount),
      color: '#60a5fa',
    },
    {
      label: '重复出口组',
      value: String(summary.duplicateGroupCount),
      color: summary.duplicateGroupCount > 0 ? '#f87171' : '#34d399',
    },
    {
      label: '异常 / 暂停',
      value: String(
        summary.failedCount + summary.lockPausedCount + summary.lockIssueCount,
      ),
      color:
        summary.failedCount + summary.lockPausedCount + summary.lockIssueCount >
        0
          ? '#fbbf24'
          : '#34d399',
    },
  ]

  const boxW = (width - 60 - 4 * 12) / 5
  kpis.forEach((k, idx) => {
    const x = 30 + idx * (boxW + 12)
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.strokeStyle = 'rgba(130,187,255,0.22)'
    ctx.beginPath()
    ctx.roundRect(x, 76, boxW, 54, 8)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#9bb5d4'
    ctx.font = '500 11px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.fillText(k.label, x + 12, 95)

    ctx.fillStyle = k.color
    ctx.font = '700 20px Consolas, "Segoe UI", sans-serif'
    ctx.fillText(k.value, x + 12, 120)
  })

  // Table header
  const tableTop = headerH
  ctx.fillStyle = 'rgba(130,187,255,0.14)'
  ctx.fillRect(30, tableTop, width - 60, 30)
  ctx.fillStyle = '#d7e7fb'
  ctx.font = '700 12px "Segoe UI", "Microsoft YaHei", sans-serif'
  const cols = [
    { label: '端口', x: 40 },
    { label: '专线名称', x: 112 },
    { label: '脱敏出口 IP', x: 280 },
    { label: '地区 / 运营商', x: 448 },
    { label: '纯净度', x: 675 },
    { label: '延迟', x: 752 },
    { label: '验收结论', x: 822 },
  ]
  for (const col of cols) ctx.fillText(col.label, col.x, tableTop + 19)

  const stateBadge: Record<PoolLineAuditState, { text: string; color: string }> =
    {
      independent: { text: '独立可用', color: '#34d399' },
      duplicate: { text: '出口重复', color: '#f87171' },
      failed: { text: '不可用', color: '#f87171' },
      lock_paused: { text: '锁定暂停', color: '#fbbf24' },
      lock_enforcement_failed: { text: '阻断未生效', color: '#f87171' },
      lock_mismatch: { text: '出口不符', color: '#f87171' },
      lock_unverified: { text: '地区待核实', color: '#fbbf24' },
      disabled: { text: '未监听', color: '#94a3b8' },
      untested: { text: '尚未检测', color: '#94a3b8' },
    }

  for (let i = 0; i < maxRows; i++) {
    const line = lines[i]
    const row = summary.byLineId[line.id]
    const rawSnap = purities?.[line.id]
    const snap =
      row?.state !== 'failed' &&
      row?.state !== 'untested' &&
      isPuritySnapshotValidForLine(rawSnap, line, {
        requireConfirmed: true,
        maxAgeMs: PURITY_POOL_MAX_AGE_MS,
      })
        ? rawSnap
        : undefined
    const y = tableTop + 34 + i * rowH
    if (i % 2 === 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)'
      ctx.fillRect(30, y - 4, width - 60, rowH)
    }
    ctx.fillStyle = '#e2ecf8'
    ctx.font = '600 12px Consolas, monospace'
    ctx.fillText(line.localPort ? `:${line.localPort}` : '规则', 40, y + 17)

    ctx.font = '500 12px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.fillText(line.name.slice(0, 16), 112, y + 17)

    ctx.font = '600 12px Consolas, monospace'
    ctx.fillText(maskIp(snap?.exitIp), 280, y + 17)

    ctx.fillStyle = '#afc6df'
    ctx.font = '400 11.5px "Segoe UI", "Microsoft YaHei", sans-serif'
    const geo = [snap?.location, snap?.isp].filter(Boolean).join(' · ') || '—'
    ctx.fillText(geo.slice(0, 28), 448, y + 17)

    ctx.fillStyle =
      snap?.purityLetter === 'A+' || snap?.purityLetter === 'A'
        ? '#34d399'
        : snap?.purityLetter === 'B'
          ? '#60a5fa'
          : snap
            ? '#fbbf24'
            : '#94a3b8'
    ctx.font = '700 12px Consolas, sans-serif'
    ctx.fillText(
      snap ? `${snap.purityLetter} ${snap.purityScore}` : '—',
      675,
      y + 17,
    )

    ctx.fillStyle = '#cbdcf0'
    ctx.font = '400 12px Consolas, sans-serif'
    ctx.fillText(snap ? `${snap.latencyMs}ms` : '—', 752, y + 17)

    const verdict = stateBadge[row?.state ?? 'untested']
    ctx.fillStyle = verdict.color
    ctx.font = '700 12px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.fillText(verdict.text, 822, y + 17)
  }

  ctx.fillStyle = '#7f9fc2'
  ctx.font = '400 11.5px "Segoe UI", "Microsoft YaHei", sans-serif'
  const extraNote =
    lines.length > maxRows
      ? `（仅展示前 ${maxRows} 条，共 ${lines.length} 条）`
      : ''
  ctx.fillText(
    `AnchorIP 锚点专线 · anchor-ip.cc/check  结果仅反映本次检测采样，IP 归属库存在误差仅供参考 ${extraNote}`,
    30,
    height - 16,
  )

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  )
  if (!blob) return false
  const targetPath = await saveDialog({
    defaultPath: 'anchorip-port-pool-acceptance.png',
    filters: [{ name: 'PNG Image', extensions: ['png'] }],
  })
  if (!targetPath) return false
  const bytes = new Uint8Array(await blob.arrayBuffer())
  await writeFile(targetPath, bytes)
  return true
}
