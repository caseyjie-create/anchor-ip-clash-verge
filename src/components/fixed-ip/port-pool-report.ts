import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'

import { bi } from '@/services/anchor-i18n'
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
  ctx.fillText(
    bi(
      'AnchorIP · 静态住宅 IP 端口池购买验收单（脱敏版）',
      'AnchorIP · Residential IP Port Pool Acceptance Report (Redacted)',
    ),
    30,
    38,
  )

  ctx.fillStyle = '#9bb5d4'
  ctx.font = '400 12px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText(
    bi(
      `验收时间：${new Date().toLocaleString('zh-CN', { hour12: false })}  |  所有公网 IP 已自动脱敏处理`,
      `Verified: ${new Date().toLocaleString('en-US', { hour12: false })}  |  All public IPs are automatically redacted`,
    ),
    30,
    60,
  )

  const kpis = [
    { label: bi('总专线数', 'Total Lines'), value: String(summary.total), color: '#e2ecf8' },
    { label: bi('可用专线', 'Available'), value: String(summary.available), color: '#34d399' },
    {
      label: bi('独立公网出口', 'Unique Exits'),
      value: String(summary.uniqueExitCount),
      color: '#60a5fa',
    },
    {
      label: bi('重复出口组', 'Dup Groups'),
      value: String(summary.duplicateGroupCount),
      color: summary.duplicateGroupCount > 0 ? '#f87171' : '#34d399',
    },
    {
      label: bi('异常 / 暂停', 'Issues / Paused'),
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
    { label: bi('端口', 'Port'), x: 40 },
    { label: bi('专线名称', 'Line Name'), x: 112 },
    { label: bi('脱敏出口 IP', 'Redacted IP'), x: 280 },
    { label: bi('地区 / 运营商', 'Location / ISP'), x: 448 },
    { label: bi('纯净度', 'Purity'), x: 675 },
    { label: bi('延迟', 'Latency'), x: 752 },
    { label: bi('验收结论', 'Status'), x: 822 },
  ]
  for (const col of cols) ctx.fillText(col.label, col.x, tableTop + 19)

  const stateBadge: Record<PoolLineAuditState, { text: string; color: string }> =
    {
      independent: { text: bi('独立可用', 'Independent'), color: '#34d399' },
      duplicate: { text: bi('出口重复', 'Duplicate'), color: '#f87171' },
      failed: { text: bi('不可用', 'Failed'), color: '#f87171' },
      lock_paused: { text: bi('锁定暂停', 'Lock Paused'), color: '#fbbf24' },
      lock_enforcement_failed: { text: bi('阻断未生效', 'Pause Failed'), color: '#f87171' },
      lock_mismatch: { text: bi('出口不符', 'Lock Drift'), color: '#f87171' },
      lock_unverified: { text: bi('地区待核实', 'Region Unverified'), color: '#fbbf24' },
      disabled: { text: bi('未监听', 'Not Listening'), color: '#94a3b8' },
      untested: { text: bi('尚未检测', 'Untested'), color: '#94a3b8' },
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
    ctx.fillText(line.localPort ? `:${line.localPort}` : bi('规则', 'Rule'), 40, y + 17)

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
      ? bi(
          `（仅展示前 ${maxRows} 条，共 ${lines.length} 条）`,
          `(showing first ${maxRows} of ${lines.length})`,
        )
      : ''
  ctx.fillText(
    bi(
      `AnchorIP 锚点专线 · anchor-ip.cc/check  结果仅反映本次检测采样，IP 归属库存在误差仅供参考 ${extraNote}`,
      `AnchorIP · anchor-ip.cc/check  Snapshot from this probe only; IP geolocation databases are approximate ${extraNote}`,
    ),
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

export type PortPoolExportScope = 'filtered' | 'selected' | 'all'
export type PortPoolExportCredentialMode = 'sanitized' | 'credentials'

export function selectPortPoolExportLines(opts: {
  allLines: readonly FixedIpRouteProfile[]
  filteredLines: readonly FixedIpRouteProfile[]
  selectedIds: ReadonlySet<string>
  scope: PortPoolExportScope
  exportVerifiedOnly: boolean
  masterEnabled: boolean
  auditSummary: PortPoolAuditSummary
  isConfigured: (line: FixedIpRouteProfile) => boolean
}): FixedIpRouteProfile[] {
  const {
    allLines,
    filteredLines,
    selectedIds,
    scope,
    exportVerifiedOnly,
    masterEnabled,
    auditSummary,
    isConfigured,
  } = opts
  const base =
    scope === 'all'
      ? allLines
      : scope === 'selected'
        ? filteredLines.filter((line) => selectedIds.has(line.id))
        : filteredLines
  return base.filter((line) => {
    if (!line.localPort || !isConfigured(line)) return false
    if (exportVerifiedOnly) {
      return (
        masterEnabled &&
        line.enabled &&
        auditSummary.byLineId[line.id]?.state === 'independent'
      )
    }
    return masterEnabled ? line.enabled : true
  })
}

export function formatPortPoolExport(opts: {
  lines: readonly FixedIpRouteProfile[]
  credentialMode: PortPoolExportCredentialMode
  showPasswords?: boolean
  masterEnabled: boolean
  auditSummary: PortPoolAuditSummary
}): { raw: string; preview: string; csv: string; includesPasswords: boolean } {
  const {
    lines,
    credentialMode,
    showPasswords = false,
    masterEnabled,
    auditSummary,
  } = opts
  const esc = (v: string) =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v

  if (credentialMode === 'sanitized') {
    const rawLines = lines.map((line) => {
      const hasAuth = Boolean(
        line.localPortUsername?.trim() && line.localPortPassword,
      )
      const row = auditSummary.byLineId[line.id]
      const exitText = row?.exitIp
        ? bi(`出口 ${row.exitIp}`, `Exit ${row.exitIp}`)
        : bi('待实测', 'Unprobed')
      const listenText =
        masterEnabled && line.enabled
          ? bi('监听中', 'Listening')
          : bi('未监听', 'Not listening')
      return `${line.name} | 127.0.0.1:${line.localPort} | ${hasAuth ? bi('已设鉴权(密码已脱敏)', 'Auth enabled (redacted)') : bi('无密码', 'No password')} | ${listenText} | ${exitText}`
    })
    const raw = rawLines.join('\n')
    const csv = [
      'name,protocol,host,port,auth_enabled,listen_state,exit_ip',
      ...lines.map((line) => {
        const hasAuth = Boolean(
          line.localPortUsername?.trim() && line.localPortPassword,
        )
        const row = auditSummary.byLineId[line.id]
        return [
          line.name,
          'socks5',
          '127.0.0.1',
          String(line.localPort),
          hasAuth ? 'yes_redacted' : 'no',
          masterEnabled && line.enabled ? 'listening' : 'not_listening',
          row?.exitIp ?? '',
        ]
          .map(esc)
          .join(',')
      }),
    ].join('\n')
    return { raw, preview: raw, csv, includesPasswords: false }
  }

  const includesPasswords = lines.some(
    (line) =>
      Boolean(line.localPortUsername?.trim()) && Boolean(line.localPortPassword),
  )
  const raw = lines
    .map((line) => {
      const user = line.localPortUsername?.trim() ?? ''
      const pass = line.localPortPassword ?? ''
      return user && pass
        ? `127.0.0.1:${line.localPort}:${user}:${pass}`
        : `127.0.0.1:${line.localPort}`
    })
    .join('\n')
  const preview = showPasswords
    ? raw
    : lines
        .map((line) => {
          const user = line.localPortUsername?.trim() ?? ''
          const pass = line.localPortPassword ?? ''
          return user && pass
            ? `127.0.0.1:${line.localPort}:${user}:••••••`
            : `127.0.0.1:${line.localPort}`
        })
        .join('\n')
  const csv = [
    'name,protocol,host,port,username,password,residential_server',
    ...lines.map((line) =>
      [
        line.name,
        'socks5',
        '127.0.0.1',
        String(line.localPort),
        line.localPortUsername?.trim() ?? '',
        line.localPortPassword ?? '',
        `${line.residential.server}:${line.residential.port}`,
      ]
        .map(esc)
        .join(','),
    ),
  ].join('\n')
  return { raw, preview, csv, includesPasswords }
}

export type BatchExportFormat = 'adspower' | 'bitbrowser' | 'csv'

export function selectBatchModalExportLines(opts: {
  allLines: readonly FixedIpRouteProfile[]
  allowedLineIds?: readonly string[]
  isConfigured: (line: FixedIpRouteProfile) => boolean
}): FixedIpRouteProfile[] {
  const { allLines, allowedLineIds, isConfigured } = opts
  // When a scoped allowlist is passed (including empty []), never fall back to exporting all lines.
  const allowedSet = allowedLineIds !== undefined ? new Set(allowedLineIds) : null
  return allLines.filter((line) => {
    if (!line.localPort || !isConfigured(line)) return false
    if (allowedSet !== null) return allowedSet.has(line.id)
    return line.enabled
  })
}

export function formatBatchModalExport(opts: {
  lines: readonly FixedIpRouteProfile[]
  format: BatchExportFormat
  host: string
  includeCredentials: boolean
  showPasswords?: boolean
}): { output: string; preview: string; includesPasswords: boolean } {
  const {
    lines,
    format,
    host,
    includeCredentials,
    showPasswords = false,
  } = opts
  if (!lines.length) {
    return { output: '', preview: '', includesPasswords: false }
  }
  const hasAnyPassword = lines.some(
    (line) =>
      Boolean(line.localPortUsername?.trim()) && Boolean(line.localPortPassword),
  )
  const includesPasswords = includeCredentials && hasAnyPassword
  const csvEscape = (v: string) =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v

  if (!includeCredentials) {
    if (format === 'adspower') {
      const text = lines
        .map((line) => `socks5://${host}:${line.localPort}`)
        .join('\n')
      return { output: text, preview: text, includesPasswords: false }
    }
    if (format === 'bitbrowser') {
      const text = lines
        .map((line) => `${host}:${line.localPort}`)
        .join('\n')
      return { output: text, preview: text, includesPasswords: false }
    }
    const header =
      'name,protocol,host,port,auth_enabled,residential_server'
    const rows = lines.map((line) => {
      const hasAuth = Boolean(
        line.localPortUsername?.trim() && line.localPortPassword,
      )
      return [
        line.name,
        'socks5',
        host,
        String(line.localPort),
        hasAuth ? 'yes_redacted' : 'no',
        `${line.residential.server}:${line.residential.port}`,
      ]
        .map(csvEscape)
        .join(',')
    })
    const text = [header, ...rows].join('\n')
    return { output: text, preview: text, includesPasswords: false }
  }

  const formatLine = (line: FixedIpRouteProfile, maskPass: boolean) => {
    const user = line.localPortUsername?.trim() ?? ''
    const pass = line.localPortPassword ?? ''
    const renderedPass = maskPass ? '••••••' : pass
    if (format === 'adspower') {
      const auth =
        user && pass
          ? `${encodeURIComponent(user)}:${maskPass ? '••••••' : encodeURIComponent(pass)}@`
          : ''
      return `socks5://${auth}${host}:${line.localPort}`
    }
    if (format === 'bitbrowser') {
      return user && pass
        ? `${host}:${line.localPort}:${user}:${renderedPass}`
        : `${host}:${line.localPort}`
    }
    return [
      line.name,
      'socks5',
      host,
      String(line.localPort),
      user,
      user && pass ? renderedPass : '',
      `${line.residential.server}:${line.residential.port}`,
    ]
      .map(csvEscape)
      .join(',')
  }

  if (format === 'csv') {
    const header =
      'name,protocol,host,port,username,password,residential_server'
    const output = [header, ...lines.map((l) => formatLine(l, false))].join('\n')
    const preview = showPasswords
      ? output
      : [header, ...lines.map((l) => formatLine(l, true))].join('\n')
    return { output, preview, includesPasswords }
  }
  const output = lines.map((l) => formatLine(l, false)).join('\n')
  const preview = showPasswords
    ? output
    : lines.map((l) => formatLine(l, true)).join('\n')
  return { output, preview, includesPasswords }
}

/**
 * Formats a user-facing toast after copying a proxy URI to clipboard.
 * Never reveals usernames or passwords in the toast text.
 */
export function formatCopiedEndpointNotice(opts: {
  scheme?: 'socks5' | 'http'
  host?: string
  port?: number
  hasAuth: boolean
  lineName?: string
}): string {
  const cleanName = opts.lineName?.trim()
  if (cleanName) {
    return opts.hasAuth
      ? bi(
          `已复制 ${cleanName} 的代理地址（含登录凭据，已隐藏显示）`,
          `Copied proxy endpoint for ${cleanName} (with credentials, hidden)`,
        )
      : bi(
          `已复制 ${cleanName} 的代理地址`,
          `Copied proxy endpoint for ${cleanName}`,
        )
  }
  if (opts.scheme && opts.host && opts.port) {
    const base = `${opts.scheme}://${opts.host}:${opts.port}`
    return opts.hasAuth
      ? bi(
          `已复制 ${base}（含登录凭据，已隐藏显示）`,
          `Copied ${base} (with credentials, hidden)`,
        )
      : bi(`已复制 ${base}`, `Copied ${base}`)
  }
  return opts.hasAuth
    ? bi(
        '已复制代理地址（含登录凭据，已隐藏显示）',
        'Copied proxy endpoint (with credentials, hidden)',
      )
    : bi('已复制代理地址', 'Copied proxy endpoint')
}

/**
 * Updates checked line IDs and export scope on a row checkbox toggle.
 * Never widens `exportScope` back to `'filtered'` when unchecking the last row.
 */
export function applyPortPoolRowCheck(opts: {
  visibleCheckedIds: ReadonlySet<string>
  lineId: string
  checked: boolean
  currentScope: PortPoolExportScope
}): { nextCheckedIds: Set<string>; nextScope: PortPoolExportScope } {
  const nextCheckedIds = new Set(opts.visibleCheckedIds)
  if (opts.checked) {
    nextCheckedIds.add(opts.lineId)
    return { nextCheckedIds, nextScope: 'selected' }
  }
  nextCheckedIds.delete(opts.lineId)
  return { nextCheckedIds, nextScope: opts.currentScope }
}

/**
 * Updates checked line IDs and export scope on the header select-all checkbox toggle.
 * Deselecting all keeps `'selected'` (0 rows) until the user explicitly changes scope.
 */
export function applyPortPoolSelectAll(opts: {
  filteredLineIds: readonly string[]
  checked: boolean
  currentScope: PortPoolExportScope
}): { nextCheckedIds: Set<string>; nextScope: PortPoolExportScope } {
  if (opts.checked) {
    return {
      nextCheckedIds: new Set(opts.filteredLineIds),
      nextScope: 'selected',
    }
  }
  return {
    nextCheckedIds: new Set<string>(),
    nextScope: opts.currentScope,
  }
}
