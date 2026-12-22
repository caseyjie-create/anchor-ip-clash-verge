import {
  AddRounded,
  CloseRounded,
  ContentCopyRounded,
  ContentPasteGoRounded,
  DeleteOutlineRounded,
  DownloadRounded,
  EditRounded,
  FactCheckRounded,
  ImageOutlined,
  LanRounded,
  LockOutlined,
  MoreVertRounded,
  OpenInNewRounded,
  PlayArrowRounded,
  PlaylistAddRounded,
  QrCode2Rounded,
  SearchRounded,
  TerminalRounded,
  VisibilityOffRounded,
  VisibilityRounded,
} from '@mui/icons-material'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  LinearProgress,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  alpha,
} from '@mui/material'
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeTextFile } from '@tauri-apps/plugin-fs'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import { FirstHopPicker } from '@/components/fixed-ip/first-hop-picker'
import { LocalPortField } from '@/components/fixed-ip/local-ports'
import { ProtectionChoice } from '@/components/fixed-ip/protection-choice'
import { RouteLocationEditor } from '@/components/home/route-locations'
import { bi, useBi } from '@/services/anchor-i18n'
import {
  diagnoseFixedIpChain,
  getFixedIpLockPauses,
  getLocalLanIps,
  type FixedIpConfig,
  type FixedIpRouteProfile,
  type HopProxyType,
  type PresetCategory,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'
import getSystem from '@/utils/get-system'
import { openExternalUrl } from '@/utils/open-external-url'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'
import { processKey } from '@/utils/process-bindings'

import { recordExitIpObservation } from './exit-drift-history'
import {
  buildBrowserCheckUrl,
  canAutoResumeLock,
  evaluateExitLock,
} from './exit-lock'
import { ExitSwapResumeDialog } from './exit-swap-resume-dialog'
import { ListField } from './extra-profiles-panel'
import { recordLineHealthSample } from './line-health-history'
import {
  nextProbeId,
  reportExitLatencyMs,
  useExitRoutes,
} from './line-status'
import {
  analyzePortPool,
  applyPortPoolRowCheck,
  applyPortPoolSelectAll,
  exportPortPoolAcceptancePng,
  formatCopiedEndpointNotice,
  formatPortPoolExport,
  selectPortPoolExportLines,
  type PoolLineAuditState,
  type PortPoolExportCredentialMode,
  type PortPoolExportScope,
} from './port-pool-report'
import {
  isPuritySnapshotValidForLine,
  lineEndpointFingerprint,
  PURITY_POOL_MAX_AGE_MS,
  saveCachedPurity,
  useAllCachedPurities,
} from './purity-cache'
import {
  reportLockEnforcementFailure,
  updateFixedIpLockPause,
  useFixedIpLockPauses,
  useLockEnforcementFailures,
} from './use-lock-pauses'

interface PortPoolWorkspaceProps {
  config: FixedIpConfig
  view?: ProxyViewV1
  safeGroups?: readonly string[]
  presets: PresetCategory[]
  processPresets: string[]
  updateProcesses: (id: string, names: string[], editing?: boolean) => void
  onUpdateConfig: (updater: (prev: FixedIpConfig) => FixedIpConfig) => void
  onOpenVps: (id: string, activity: 'deploy' | 'maintain') => void
  onOpenBatchImport: () => void
  onOpenBatchExport: (opts?: {
    verifiedOnly?: boolean
    allowedLineIds?: string[]
    scopeLabel?: string
  }) => void
  onOpenCliGuard: (line: FixedIpRouteProfile) => void
  onOpenMultiDevice: (line: FixedIpRouteProfile) => void
  onEditMainLine: () => void
  onTestLine?: (lineId: string) => void
  testingLineId?: string | null
  dirty?: boolean
  canApply?: boolean
  onSaveAndApply?: () => void
}

const toBase64Utf8 = (input: string) => {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

const buildShadowrocketUri = (
  scheme: 'socks' | 'http',
  server: string,
  port: number,
  username: string | undefined,
  password: string | undefined,
  remark: string,
) => {
  const auth = username?.trim() ? `${username.trim()}:${password ?? ''}@` : ''
  return `${scheme}://${toBase64Utf8(`${auth}${server.trim()}:${port}`)}?remarks=${encodeURIComponent(remark)}`
}

const createProfile = (
  config: FixedIpConfig,
): FixedIpRouteProfile => {
  const usedNames = new Set(config.extraProfiles.map((p) => p.name.trim()))
  let num = config.extraProfiles.length + 1
  const makeName = (n: number) => bi(`住宅端口 #${n}`, `Port Line #${n}`)
  while (usedNames.has(makeName(num))) num++
  const usedPorts = new Set<number>([
    config.localPort ?? 18100,
    ...config.extraProfiles.map((p) => p.localPort ?? 0),
  ])
  let port = Math.max(18101, ...usedPorts) + 1
  while (usedPorts.has(port) && port < 65535) port++
  return {
    id: `region-${Date.now().toString(36).slice(-4)}-${num}`,
    name: makeName(num),
    enabled: true,
    localPort: port,
    localPortAllowLan: false,
    useThreeHop: true,
    skipVpsHop: true,
    firstHopTarget:
      config.firstHopRegion || config.firstHopPool
        ? ''
        : config.firstHopTarget || 'PROXY',
    firstHopRegion: config.firstHopRegion,
    firstHopPool: config.firstHopPool,
    vps: {
      proxyType: 'socks5',
      server: '',
      port: 20880,
      username: '',
      password: '',
      udp: true,
    },
    residential: {
      proxyType: 'socks5',
      server: '',
      port: 8443,
      username: '',
      password: '',
      udp: true,
    },
    failClosed: true,
    exitLockMode: 'alertOnly',
    presetIds: [],
    customDomains: [],
    processNames: [],
  }
}

function lineChainMode(
  profile: Pick<FixedIpRouteProfile, 'useThreeHop' | 'skipVpsHop'>,
): 'novps' | 'three' | 'direct_vps' {
  if (profile.useThreeHop && profile.skipVpsHop) return 'novps'
  if (profile.useThreeHop) return 'three'
  return 'direct_vps'
}

export const PortPoolWorkspace = ({
  config,
  view,
  safeGroups,
  presets,
  processPresets,
  updateProcesses,
  onUpdateConfig,
  onOpenVps,
  onOpenBatchImport,
  onOpenBatchExport,
  onOpenCliGuard,
  onOpenMultiDevice,
  onEditMainLine,
  onTestLine,
  testingLineId,
  dirty,
  canApply,
  onSaveAndApply,
}: PortPoolWorkspaceProps) => {
  const navigate = useNavigate()
  const biLocal = useBi()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'lock_issue' | PoolLineAuditState
  >('all')
  const [exportVerifiedOnly, setExportVerifiedOnly] = useState(false)
  const [exportScope, setExportScope] = useState<PortPoolExportScope>('filtered')
  const [exportCredentialMode, setExportCredentialMode] =
    useState<PortPoolExportCredentialMode>('sanitized')
  const [checkedLineIds, setCheckedLineIds] = useState<Set<string>>(() => new Set())
  const [swapResumeLineId, setSwapResumeLineId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string>('main')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTab, setEditTab] = useState<'chain' | 'port' | 'binding'>('chain')
  const [qrMode, setQrMode] = useState<'lan' | 'residential'>('lan')
  const [batchProgress, setBatchProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  const [failedErrors, setFailedErrors] = useState<Record<string, string>>({})
  const [exportingReport, setExportingReport] = useState(false)
  const [showExportPasswords, setShowExportPasswords] = useState(false)
  const [qrExpanded, setQrExpanded] = useState(false)
  const [retryingLockLineId, setRetryingLockLineId] = useState<string | null>(
    null,
  )
  const [rowMenuState, setRowMenuState] = useState<{
    anchorEl: HTMLElement
    lineId: string
  } | null>(null)

  useEffect(() => {
    if (!showExportPasswords) return
    const timer = window.setTimeout(() => setShowExportPasswords(false), 15_000)
    return () => window.clearTimeout(timer)
  }, [showExportPasswords])

  const { data: lanIps } = useSWR('getLocalLanIps', getLocalLanIps, {
    revalidateOnFocus: false,
  })
  const { data: purities } = useAllCachedPurities()
  const { data: routes } = useExitRoutes()
  const { byLineId: lockPauses, mutate: mutateLockPauses } =
    useFixedIpLockPauses()
  const enforcementFailures = useLockEnforcementFailures()

  const allLines = useMemo(() => configuredLines(config), [config])
  const pausedIds = useMemo(
    () => new Set(lockPauses.keys()),
    [lockPauses],
  )
  const auditSummary = useMemo(
    () =>
      analyzePortPool(allLines, purities, failedErrors, pausedIds, undefined, {
        masterEnabled: config.enabled,
        enforcementFailures,
      }),
    [allLines, config.enabled, enforcementFailures, failedErrors, pausedIds, purities],
  )

  const lockIssueLines = useMemo(
    () =>
      allLines.filter((line) => {
        const st = auditSummary.byLineId[line.id]?.state
        return (
          st === 'lock_enforcement_failed' ||
          st === 'lock_mismatch' ||
          st === 'lock_unverified'
        )
      }),
    [allLines, auditSummary.byLineId],
  )

  const effectiveStatusFilter =
    (statusFilter === 'lock_paused' && auditSummary.lockPausedCount === 0) ||
    (statusFilter === 'lock_issue' && auditSummary.lockIssueCount === 0)
      ? 'all'
      : statusFilter

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allLines.filter((line) => {
      const row = auditSummary.byLineId[line.id]
      if (effectiveStatusFilter === 'lock_issue') {
        if (
          row?.state !== 'lock_enforcement_failed' &&
          row?.state !== 'lock_mismatch' &&
          row?.state !== 'lock_unverified'
        ) {
          return false
        }
      } else if (
        effectiveStatusFilter !== 'all' &&
        row?.state !== effectiveStatusFilter
      ) {
        return false
      }
      if (!q) return true
      const purity = purities?.[line.id]
      return [
        line.name,
        line.localPort ? String(line.localPort) : '',
        line.residential.server,
        purity?.exitIp,
        purity?.location,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [allLines, auditSummary.byLineId, effectiveStatusFilter, purities, search])

  const rowMenuLine = rowMenuState
    ? allLines.find((l) => l.id === rowMenuState.lineId)
    : undefined

  const selectedLine =
    allLines.find((l) => l.id === selectedId) ?? allLines[0]
  const editingProfile = editingId
    ? config.extraProfiles.find((p) => p.id === editingId)
    : undefined
  const editingMode = editingProfile ? lineChainMode(editingProfile) : 'novps'

  const sites = useMemo(
    () =>
      new Map(
        presets.flatMap((c) =>
          c.items.map((item) => [item.id, { ...item, category: c.title }] as const),
        ),
      ),
    [presets],
  )

  const activePortsCount = config.enabled
    ? allLines.filter((l) => l.enabled && l.localPort && isLineConfigured(l))
        .length
    : 0
  const lanPortsCount = config.enabled
    ? allLines.filter(
        (l) =>
          l.enabled &&
          l.localPort &&
          l.localPortAllowLan &&
          isLineConfigured(l),
      ).length
    : 0
  const primaryLanIp = lanIps?.[0]

  const visibleCheckedIds = useMemo(() => {
    const next = new Set<string>()
    for (const line of filteredLines) {
      if (checkedLineIds.has(line.id)) next.add(line.id)
    }
    return next
  }, [checkedLineIds, filteredLines])

  const exportableLines = useMemo(
    () =>
      selectPortPoolExportLines({
        allLines,
        filteredLines,
        selectedIds: visibleCheckedIds,
        scope: exportScope,
        exportVerifiedOnly,
        masterEnabled: config.enabled,
        auditSummary,
        isConfigured: isLineConfigured,
      }),
    [
      allLines,
      filteredLines,
      visibleCheckedIds,
      exportScope,
      exportVerifiedOnly,
      config.enabled,
      auditSummary,
    ],
  )

  const handleRetryPauseForLine = async (line: FixedIpRouteProfile) => {
    const snap = purities?.[line.id]
    const lockEval = snap
      ? evaluateExitLock(line, {
          exitIp: snap.exitIp,
          confirmed: Boolean(snap.confirmed),
          location: snap.location,
          checkedAt: snap.checkedAt,
        })
      : null
    const existingFail = enforcementFailures[line.id]
    const reason =
      lockEval?.reason ||
      existingFail?.reason ||
      biLocal(
        '实测出口偏离锁定基准，手动重试暂停该专线',
        'Probed exit drifted from locked baseline; manually retrying pause',
      )
    const expectedIp = lockEval?.expectedIp ?? existingFail?.expectedIp
    const observedIp =
      lockEval?.observedIp ?? existingFail?.observedIp ?? snap?.exitIp
    const expectedRegion =
      lockEval?.expectedRegion ?? existingFail?.expectedRegion
    const observedRegion =
      lockEval?.observedRegion ?? existingFail?.observedRegion
    const probeId = nextProbeId('pool-retry')
    setRetryingLockLineId(line.id)
    try {
      await updateFixedIpLockPause({
        profileId: line.id,
        paused: true,
        reason,
        expectedIp,
        observedIp,
        expectedRegion,
        observedRegion,
      })
      recordLineHealthSample(line.id, {
        probeId,
        ok: false,
        kind: 'lock_pause',
        exitIp: observedIp,
        note: reason,
      })
      showNotice.error(
        biLocal(
          `「${line.name}」已强制暂停该专线联网`,
          `"${line.name}" traffic forcefully paused`,
        ),
      )
    } catch (err) {
      const msg = errorDetail(err)
      reportLockEnforcementFailure({
        profileId: line.id,
        reason: msg,
        evalKey: `pause:${line.id}:${observedIp ?? ''}:${observedRegion ?? ''}`,
        retryCount: (existingFail?.retryCount ?? 0) + 1,
        failedAt: Date.now(),
        expectedIp,
        observedIp,
        expectedRegion,
        observedRegion,
      })
      recordLineHealthSample(line.id, {
        probeId,
        ok: false,
        kind: 'lock_pause_failed',
        exitIp: observedIp,
        note: biLocal(`阻断未生效：${msg}`, `Pause not applied: ${msg}`),
      })
      showNotice.error(
        biLocal(
          `「${line.name}」阻断仍未生效：${msg}`,
          `"${line.name}" pause still failed: ${msg}`,
        ),
      )
    } finally {
      setRetryingLockLineId(null)
    }
  }

  const handleBatchAuditPool = async () => {
    if (dirty) {
      showNotice.warning(
        biLocal(
          '请先点击右上角「保存并应用」后再批量体检端口池',
          'Click "Save & Apply" first before batch-probing the port pool',
        ),
      )
      return
    }
    if (!config.enabled) {
      showNotice.warning(
        biLocal(
          '请先开启并保存固定专线总控，再批量体检端口池',
          'Enable and save the Fixed IP master switch before batch-probing',
        ),
      )
      return
    }
    const targets = allLines.filter((l) => l.enabled && isLineConfigured(l))
    if (!targets.length) {
      showNotice.warning(
        biLocal(
          '暂无已启用且配置完整的专线可检测',
          'No enabled and fully configured lines to probe',
        ),
      )
      return
    }
    setBatchProgress({ done: 0, total: targets.length })
    setFailedErrors({})
    const queue = [...targets]
    let completed = 0
    let failedCount = 0
    let lockPausedCount = 0
    let enforcementFailedCount = 0
    let lockUnverifiedCount = 0
    const nextErrors: Record<string, string> = {}
    const pendingLockChecks: Array<{
      line: FixedIpRouteProfile
      probeId: string
      latencyMs?: number
      liveSample: {
        exitIp: string
        confirmed: true
        location?: string
        startedAt: number
        checkedAt: number
      }
      lockEval: ReturnType<typeof evaluateExitLock>
    }> = []

    const worker = async () => {
      for (let line = queue.shift(); line; line = queue.shift()) {
        const startedAt = Date.now()
        const probeId = nextProbeId('pool')
        try {
          const report = await diagnoseFixedIpChain(line.id, routes?.revision)
          const exitLatencyMs = reportExitLatencyMs(report)
          if (report.exitIntel) {
            const checkedNow = Date.now()
            saveCachedPurity(
              line.id,
              report.exitIntel,
              lineEndpointFingerprint(line),
            )
            if (report.exitIntel.confirmed) {
              const loc =
                [report.exitIntel.country, report.exitIntel.city]
                  .filter(Boolean)
                  .join(' · ') || undefined
              recordExitIpObservation(line.id, report.exitIntel.exitIp, loc)
              const liveSample = {
                exitIp: report.exitIntel.exitIp,
                confirmed: true as const,
                location: loc,
                startedAt,
                checkedAt: checkedNow,
              }
              const lockEval = evaluateExitLock(line, liveSample)
              if (lockEval.status === 'unknown') {
                lockUnverifiedCount++
              }
              recordLineHealthSample(line.id, {
                probeId,
                ts: checkedNow,
                ok: !lockEval.violated,
                // Record `drift` first; upgrade to `lock_pause` or `lock_pause_failed` only after kernel responds.
                kind: lockEval.violated ? 'drift' : 'ok',
                latencyMs: exitLatencyMs,
                exitIp: report.exitIntel.exitIp,
                note: lockEval.violated
                  ? biLocal(
                      `${lockEval.reason}（正在等待内核确认暂停）`,
                      `${lockEval.reason} (waiting for core pause confirmation)`,
                    )
                  : undefined,
              })
              pendingLockChecks.push({
                line,
                probeId,
                latencyMs: exitLatencyMs,
                liveSample,
                lockEval,
              })
            } else {
              recordLineHealthSample(line.id, {
                probeId,
                ts: checkedNow,
                ok: report.overallOk,
                kind: report.overallOk ? 'ok' : 'fail',
                latencyMs: exitLatencyMs,
                note: report.overallOk ? undefined : report.summary,
              })
            }
          } else {
            failedCount++
            const reason =
              report.summary || biLocal('未能获取出口 IP', 'Failed to obtain exit IP')
            nextErrors[line.id] = reason
            recordLineHealthSample(line.id, {
              probeId,
              ok: false,
              kind: 'fail',
              latencyMs: exitLatencyMs,
              note: reason,
            })
          }
        } catch (err) {
          failedCount++
          const detail = errorDetail(err)
          nextErrors[line.id] = detail
          recordLineHealthSample(line.id, {
            probeId,
            ok: false,
            kind: 'fail',
            note: detail,
          })
        } finally {
          completed++
          setBatchProgress({ done: completed, total: targets.length })
        }
      }
    }

    await Promise.all([worker(), worker(), worker()])

    if (pendingLockChecks.length > 0) {
      const freshPauseList = await getFixedIpLockPauses().catch(() => [])
      const freshPauseByLine = new Map(
        freshPauseList.map((item) => [item.profileId, item]),
      )
      for (const {
        line,
        probeId,
        latencyMs,
        liveSample,
        lockEval,
      } of pendingLockChecks) {
        const existingPause = freshPauseByLine.get(line.id)
        try {
          if (lockEval.violated) {
            await updateFixedIpLockPause({
              profileId: line.id,
              paused: true,
              reason: lockEval.reason,
              expectedIp: lockEval.expectedIp,
              observedIp: lockEval.observedIp,
              expectedRegion: lockEval.expectedRegion,
              observedRegion: lockEval.observedRegion,
            })
            lockPausedCount++
            recordLineHealthSample(line.id, {
              probeId,
              ts: liveSample.checkedAt,
              ok: false,
              kind: 'lock_pause',
              latencyMs,
              exitIp: liveSample.exitIp,
              note: lockEval.reason,
            })
          } else if (
            existingPause &&
            canAutoResumeLock(lockEval, liveSample, existingPause)
          ) {
            await updateFixedIpLockPause({
              profileId: line.id,
              paused: false,
              expectedPausedAt: existingPause.pausedAt,
            })
          }
        } catch (err) {
          if (lockEval.violated) {
            enforcementFailedCount++
            const msg = errorDetail(err)
            reportLockEnforcementFailure({
              profileId: line.id,
              reason: msg,
              evalKey: `pause:${line.id}:${lockEval.observedIp ?? ''}:${lockEval.observedRegion ?? ''}`,
              retryCount: 0,
              failedAt: Date.now(),
              expectedIp: lockEval.expectedIp,
              observedIp: lockEval.observedIp,
              expectedRegion: lockEval.expectedRegion,
              observedRegion: lockEval.observedRegion,
            })
            recordLineHealthSample(line.id, {
              probeId,
              ts: liveSample.checkedAt,
              ok: false,
              kind: 'lock_pause_failed',
              latencyMs,
              exitIp: liveSample.exitIp,
              note: biLocal(`阻断未生效：${msg}`, `Pause not applied: ${msg}`),
            })
          }
        }
      }
    }

    setFailedErrors(nextErrors)
    setBatchProgress(null)
    if (enforcementFailedCount > 0) {
      showNotice.error(
        biLocal(
          `批量体检发现 ${enforcementFailedCount} 条专线出口偏离但阻断未生效，已移出已验清单，请立即点击重试阻断`,
          `Batch audit found ${enforcementFailedCount} line(s) whose exit drifted but pause failed; removed from verified export. Retry pause immediately.`,
        ),
      )
    } else if (failedCount > 0 || lockPausedCount > 0 || lockUnverifiedCount > 0) {
      const issues = [
        lockPausedCount > 0
          ? biLocal(`${lockPausedCount} 条锁定暂停`, `${lockPausedCount} lock paused`)
          : '',
        lockUnverifiedCount > 0
          ? biLocal(`${lockUnverifiedCount} 条地区待核实`, `${lockUnverifiedCount} region unverified`)
          : '',
        failedCount > 0
          ? biLocal(`${failedCount} 条不可用`, `${failedCount} failed`)
          : '',
      ]
        .filter(Boolean)
        .join(biLocal('、', ', '))
      showNotice.warning(
        biLocal(
          `批量体检完成：${issues}，异常线路已移出已验清单`,
          `Batch audit complete: ${issues}; affected lines excluded from verified export`,
        ),
      )
    } else {
      showNotice.success(
        biLocal(
          `已完成全部 ${targets.length} 条端口的出口纯净度与重复检测`,
          `Completed exit purity & duplicate checks for all ${targets.length} port(s)`,
        ),
      )
    }
  }

  const handleExportAcceptancePng = async () => {
    setExportingReport(true)
    try {
      const saved = await exportPortPoolAcceptancePng(
        allLines,
        purities,
        auditSummary,
      )
      if (saved) {
        showNotice.success(
          biLocal(
            '已保存脱敏端口池购买验收单 PNG',
            'Saved redacted port-pool acceptance report PNG',
          ),
        )
      }
    } catch (err) {
      showNotice.error(
        biLocal(
          `导出验收单失败：${errorDetail(err)}`,
          `Failed to export acceptance report: ${errorDetail(err)}`,
        ),
      )
    } finally {
      setExportingReport(false)
    }
  }

  const exportFormatted = useMemo(
    () =>
      formatPortPoolExport({
        lines: exportableLines,
        credentialMode: exportCredentialMode,
        showPasswords: showExportPasswords,
        masterEnabled: config.enabled,
        auditSummary,
      }),
    [
      exportableLines,
      exportCredentialMode,
      showExportPasswords,
      config.enabled,
      auditSummary,
    ],
  )
  const quickFingerprintRaw = exportFormatted.raw
  const quickFingerprintPreview = exportFormatted.preview
  const hasExportPasswords = exportFormatted.includesPasswords

  const handleToggleLine = (line: FixedIpRouteProfile, checked: boolean) => {
    if (line.id === 'main') {
      onUpdateConfig((prev) => ({ ...prev, enabled: checked }))
    } else {
      onUpdateConfig((prev) => ({
        ...prev,
        extraProfiles: prev.extraProfiles.map((p) =>
          p.id === line.id ? { ...p, enabled: checked } : p,
        ),
      }))
    }
  }

  const handleUpdateExtra = (
    id: string,
    updater: (prev: FixedIpRouteProfile) => FixedIpRouteProfile,
  ) => {
    onUpdateConfig((prev) => ({
      ...prev,
      extraProfiles: prev.extraProfiles.map((p) =>
        p.id === id ? updater(p) : p,
      ),
    }))
  }

  const handleDeleteExtra = (id: string) => {
    onUpdateConfig((prev) => ({
      ...prev,
      extraProfiles: prev.extraProfiles.filter((p) => p.id !== id),
    }))
    if (selectedId === id) setSelectedId('main')
    if (editingId === id) setEditingId(null)
  }

  const handleAddSingle = () => {
    const created = createProfile(config)
    onUpdateConfig((prev) => ({
      ...prev,
      extraProfiles: [...prev.extraProfiles, created],
    }))
    setSelectedId(created.id)
    setEditingId(created.id)
  }

  const copyLineEndpoint = (line: FixedIpRouteProfile) => {
    const hasLocalAuth = Boolean(
      line.localPortUsername?.trim() && line.localPortPassword,
    )
    const auth = hasLocalAuth
      ? `${encodeURIComponent(line.localPortUsername!.trim())}:${encodeURIComponent(line.localPortPassword!)}@`
      : ''
    if (line.localPort) {
      const host =
        line.localPortAllowLan && primaryLanIp ? primaryLanIp : '127.0.0.1'
      const uri = `socks5://${auth}${host}:${line.localPort}`
      void writeText(uri).then(() =>
        showNotice.success(
          formatCopiedEndpointNotice({
            scheme: 'socks5',
            host,
            port: line.localPort,
            hasAuth: hasLocalAuth,
            lineName: line.name,
          }),
        ),
      )
      return
    }
    if (line.residential.server.trim()) {
      const hasResAuth = Boolean(line.residential.username?.trim())
      const resAuth = hasResAuth
        ? `${encodeURIComponent(line.residential.username!.trim())}:${encodeURIComponent(line.residential.password ?? '')}@`
        : ''
      const uri = `${line.residential.proxyType}://${resAuth}${line.residential.server.trim()}:${line.residential.port}`
      void writeText(uri).then(() =>
        showNotice.success(
          formatCopiedEndpointNotice({
            hasAuth: hasResAuth,
            lineName: line.name,
          }),
        ),
      )
    }
  }

  const handleQuickCsvExport = async () => {
    if (!exportableLines.length) {
      showNotice.warning(
        biLocal(
          '当前导出范围内暂无可导出的独立端口',
          'No exportable dedicated ports in the current export scope',
        ),
      )
      return
    }
    const csv = exportFormatted.csv
    try {
      const path = await saveDialog({
        defaultPath:
          exportCredentialMode === 'sanitized'
            ? 'anchor-ip-port-pool-sanitized.csv'
            : 'anchor-ip-port-pool-credentials.csv',
        filters: [{ name: 'CSV File', extensions: ['csv'] }],
      })
      if (path) {
        await writeTextFile(path, csv)
        showNotice.success(
          biLocal(
            `已导出 ${exportableLines.length} 条端口到 CSV（${
              exportCredentialMode === 'sanitized'
                ? '脱敏无密码'
                : hasExportPasswords
                  ? '含明文密码'
                  : '无密码'
            }）`,
            `Exported ${exportableLines.length} port(s) to CSV (${
              exportCredentialMode === 'sanitized'
                ? 'sanitized, no passwords'
                : hasExportPasswords
                  ? 'with plaintext passwords'
                  : 'no passwords'
            })`,
          ),
        )
      }
    } catch (err) {
      showNotice.error(
        biLocal(
          `导出 CSV 失败：${errorDetail(err)}`,
          `CSV export failed: ${errorDetail(err)}`,
        ),
      )
    }
  }

  const handlePasteExtraResidential = async (id: string) => {
    try {
      const text = await readText()
      const parsed = parseProxyEndpointString(text)
      if (!parsed) {
        showNotice.error(
          biLocal(
            '未能识别剪贴板内容，支持 IP:端口:用户:密码 或 socks5:// 链接',
            'Could not parse clipboard text; supports IP:Port:User:Pass or socks5:// URI',
          ),
        )
        return
      }
      handleUpdateExtra(id, (prev) => ({
        ...prev,
        residential: {
          ...prev.residential,
          proxyType: parsed.proxyType ?? prev.residential.proxyType,
          server: parsed.server,
          port: parsed.port,
          username: parsed.username ?? '',
          password: parsed.password ?? '',
        },
      }))
      showNotice.success(
        biLocal(
          `已解析并填充住宅代理：${parsed.server}:${parsed.port}`,
          `Parsed residential proxy: ${parsed.server}:${parsed.port}`,
        ),
      )
    } catch {
      showNotice.error(biLocal('读取剪贴板失败', 'Failed to read clipboard'))
    }
  }

  const canLanQr = !!(
    config.enabled &&
    selectedLine?.enabled &&
    selectedLine.localPort &&
    selectedLine.localPortAllowLan &&
    primaryLanIp
  )
  const effectiveQrMode =
    qrMode === 'lan' && canLanQr ? 'lan' : 'residential'
  const selectedQrUri = useMemo(() => {
    if (!selectedLine) return ''
    if (effectiveQrMode === 'lan' && primaryLanIp && selectedLine.localPort) {
      return buildShadowrocketUri(
        'socks',
        primaryLanIp,
        selectedLine.localPort,
        selectedLine.localPortUsername,
        selectedLine.localPortPassword,
        `AnchorIP LAN · ${selectedLine.name}`,
      )
    }
    if (!selectedLine.residential.server.trim()) return ''
    return buildShadowrocketUri(
      selectedLine.residential.proxyType === 'http' ? 'http' : 'socks',
      selectedLine.residential.server,
      selectedLine.residential.port,
      selectedLine.residential.username,
      selectedLine.residential.password,
      `AnchorIP · ${selectedLine.name}`,
    )
  }, [effectiveQrMode, primaryLanIp, selectedLine])

  const selectedEndpointText = useMemo(() => {
    if (!selectedLine) return ''
    if (selectedLine.localPort) {
      const auth =
        selectedLine.localPortUsername?.trim() && selectedLine.localPortPassword
          ? `${selectedLine.localPortUsername.trim()}:••••@`
          : ''
      const host =
        selectedLine.localPortAllowLan && primaryLanIp
          ? primaryLanIp
          : '127.0.0.1'
      return `socks5://${auth}${host}:${selectedLine.localPort}`
    }
    return selectedLine.residential.server.trim()
      ? `${selectedLine.residential.proxyType}://${selectedLine.residential.server.trim()}:${selectedLine.residential.port}`
      : biLocal('尚未配置代理地址', 'Proxy endpoint not configured')
  }, [biLocal, primaryLanIp, selectedLine])

  const totalIssueCount =
    auditSummary.failedCount +
    auditSummary.lockPausedCount +
    auditSummary.lockIssueCount +
    auditSummary.duplicateLineCount

  return (
    <Stack spacing={1.5}>
      {/* Compact single-line KPI summary on <=640px narrow viewports so port rows appear above the fold */}
      <div className="port-pool-narrow-summary">
        {!config.enabled ? (
          <span className="v2-badge v2-badge-amber">
            {biLocal('总控已关 · 0 监听', 'Master Off · 0 Listening')}
          </span>
        ) : totalIssueCount > 0 ? (
          <span className="v2-badge v2-badge-rose">
            {biLocal(`${totalIssueCount} 项异常/暂停`, `${totalIssueCount} Issue(s)`)}
          </span>
        ) : (
          <span className="v2-badge v2-badge-emerald">
            {biLocal(`${auditSummary.uniqueExitCount} 独立出口`, `${auditSummary.uniqueExitCount} Unique Exits`)}
          </span>
        )}
        <span>{biLocal(`${activePortsCount} 端口运行`, `${activePortsCount} Active Port(s)`)}</span>
        {primaryLanIp && <span>LAN {primaryLanIp}</span>}
      </div>

      {/* Top 3-Card V2 KPI Strip (desktop / regular viewports) */}
      <div className="v2-kpi-grid port-pool-kpi-grid">
        <div className="v2-kpi-card">
          <div className="v2-kpi-label">
            <span>{biLocal('运行中独立端口', 'Active Dedicated Ports')}</span>
            <span
              className={
                activePortsCount > 0
                  ? 'v2-badge v2-badge-emerald'
                  : 'v2-badge v2-badge-amber'
              }
            >
              {config.enabled
                ? biLocal('总控已启', 'Master On')
                : biLocal('总控已关 · 未监听', 'Master Off · Stopped')}
            </span>
          </div>
          <div className="v2-kpi-value">{activePortsCount}</div>
        </div>

        <div
          className="v2-kpi-card"
          style={{ cursor: primaryLanIp ? 'pointer' : 'default' }}
          onClick={() => {
            if (primaryLanIp) {
              void writeText(primaryLanIp).then(() =>
                showNotice.success(
                  biLocal(
                    `已复制本机局域网 IP：${primaryLanIp}`,
                    `Copied local LAN IP: ${primaryLanIp}`,
                  ),
                ),
              )
            }
          }}
        >
          <div className="v2-kpi-label">
            <span>{biLocal('局域网共享（ProxyCat）', 'LAN Sharing')}</span>
            <span className="v2-badge v2-badge-cyan">
              <LanRounded sx={{ fontSize: 12 }} />
              {primaryLanIp
                ? biLocal('点击复制 IP', 'Click to Copy')
                : biLocal('本机仅回环', 'Loopback Only')}
            </span>
          </div>
          <div className="v2-kpi-value" style={{ fontSize: 18 }}>
            {biLocal(`${lanPortsCount} 端口`, `${lanPortsCount} Port(s)`)}
            {primaryLanIp ? ` · ${primaryLanIp}` : ''}
          </div>
        </div>

        <div className="v2-kpi-card">
          <div className="v2-kpi-label">
            <span>{biLocal('独立出口与稳定度', 'Unique Exits & Stability')}</span>
            <span
              className={
                !config.enabled
                  ? 'v2-badge v2-badge-amber'
                  : auditSummary.lockIssueCount > 0 ||
                      auditSummary.duplicateGroupCount > 0 ||
                      auditSummary.failedCount > 0 ||
                      auditSummary.lockPausedCount > 0 ||
                      auditSummary.driftedCount > 0
                    ? 'v2-badge v2-badge-amber'
                    : auditSummary.tested === 0
                      ? 'v2-badge v2-badge-cobalt'
                      : auditSummary.stableCount > 0 &&
                          auditSummary.stableCount === auditSummary.tested
                        ? 'v2-badge v2-badge-emerald'
                        : 'v2-badge v2-badge-cyan'
              }
            >
              {!config.enabled
                ? biLocal('总控关闭 · 未监听', 'Master Off · Stopped')
                : auditSummary.lockIssueCount > 0
                  ? biLocal(
                      `${auditSummary.lockIssueCount} 条锁定异常`,
                      `${auditSummary.lockIssueCount} Lock Alert(s)`,
                    )
                  : auditSummary.duplicateGroupCount > 0
                    ? biLocal(
                        `${auditSummary.duplicateGroupCount} 组重复出口`,
                        `${auditSummary.duplicateGroupCount} Dup Group(s)`,
                      )
                    : auditSummary.lockPausedCount > 0
                      ? biLocal(
                          `${auditSummary.lockPausedCount} 条锁定暂停`,
                          `${auditSummary.lockPausedCount} Lock Paused`,
                        )
                      : auditSummary.failedCount > 0
                        ? biLocal(
                            `${auditSummary.failedCount} 条不可用`,
                            `${auditSummary.failedCount} Failed`,
                          )
                        : auditSummary.driftedCount > 0
                          ? biLocal(
                              `${auditSummary.driftedCount} 条有变化`,
                              `${auditSummary.driftedCount} Drifted`,
                            )
                          : auditSummary.tested === 0
                            ? biLocal('尚未检测', 'Not Probed')
                            : auditSummary.stableCount === auditSummary.tested
                              ? biLocal('观察期内稳定', 'Stable in Window')
                              : biLocal(
                                  `${auditSummary.observingCount} 条观察中`,
                                  `${auditSummary.observingCount} Observing`,
                                )}
            </span>
          </div>
          <div className="v2-kpi-value" style={{ fontSize: 18 }}>
            {biLocal(
              `${auditSummary.uniqueExitCount} 独立出口 · ${auditSummary.stableCount} 稳定 / ${auditSummary.total}`,
              `${auditSummary.uniqueExitCount} Unique · ${auditSummary.stableCount} Stable / ${auditSummary.total}`,
            )}
          </div>
        </div>
      </div>

      {!config.enabled && (
        <Alert severity="warning" sx={{ py: 0.4, borderRadius: 2 }}>
          {biLocal(
            '全部专线总控当前已关闭，本地独立端口均处于「未监听」状态（仅展示已保存配置与历史检测）。开启右上角「全部专线」并保存后即可恢复监听与扫码接入。',
            'The Fixed IP master switch is off; local dedicated ports are not listening (showing saved configs and cached checks). Turn on the master switch and save to resume listening.',
          )}
        </Alert>
      )}

      {config.enabled && lockIssueLines.length > 0 && (
        <Alert
          severity="error"
          sx={{ py: 0.5, borderRadius: 2 }}
          action={
            lockIssueLines.some(
              (l) =>
                auditSummary.byLineId[l.id]?.state ===
                  'lock_enforcement_failed' ||
                auditSummary.byLineId[l.id]?.state === 'lock_mismatch',
            ) ? (
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                disabled={retryingLockLineId !== null}
                onClick={() => {
                  const target = lockIssueLines.find(
                    (l) =>
                      auditSummary.byLineId[l.id]?.state ===
                        'lock_enforcement_failed' ||
                      auditSummary.byLineId[l.id]?.state === 'lock_mismatch',
                  )
                  if (target) void handleRetryPauseForLine(target)
                }}
              >
                {retryingLockLineId
                  ? biLocal('正在重试…', 'Retrying…')
                  : biLocal('立即重试阻断', 'Retry Pause Now')}
              </Button>
            ) : undefined
          }
        >
          {biLocal(
            `检测到 ${lockIssueLines.length} 条专线存在锁定异常（${lockIssueLines
              .map((l) => {
                const st = auditSummary.byLineId[l.id]?.state
                const tag =
                  st === 'lock_enforcement_failed'
                    ? '阻断未生效'
                    : st === 'lock_mismatch'
                      ? '出口不符'
                      : '地区待核实'
                return `${l.name}：${tag}`
              })
              .join('；')}），已自动移出「仅独立已验」导出清单。`,
            `${lockIssueLines.length} line(s) have lock alerts (${lockIssueLines
              .map((l) => {
                const st = auditSummary.byLineId[l.id]?.state
                const tag =
                  st === 'lock_enforcement_failed'
                    ? 'Pause failed'
                    : st === 'lock_mismatch'
                      ? 'Exit drift'
                      : 'Region unverified'
                return `${l.name}: ${tag}`
              })
              .join('; ')}) and were excluded from Verified Unique export.`,
          )}
        </Alert>
      )}

      {/* Primary Actions Bar */}
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {biLocal(
            '为 AdsPower / 比特浏览器 / 手机局域网分配一账号一端口，支持一键批量验重、五项纯净度与脱敏验收单导出。',
            'Assign one dedicated port per AdsPower / BitBrowser profile or LAN device, with one-click duplicate checks, purity scoring, and redacted PNG reports.',
          )}
        </Typography>
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant="contained"
            startIcon={<PlaylistAddRounded />}
            onClick={onOpenBatchImport}
          >
            {biLocal('+ 批量粘贴住宅 IP', '+ Batch Import IPs')}
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="success"
            loading={batchProgress !== null}
            startIcon={<FactCheckRounded />}
            onClick={() => void handleBatchAuditPool()}
          >
            {batchProgress
              ? biLocal(
                  `批量体检 ${batchProgress.done}/${batchProgress.total}`,
                  `Probing ${batchProgress.done}/${batchProgress.total}`,
                )
              : biLocal('一键体检全部端口', 'Audit All Ports')}
          </Button>
          <Button
            size="small"
            variant="outlined"
            loading={exportingReport}
            startIcon={<ImageOutlined fontSize="small" />}
            onClick={() => void handleExportAcceptancePng()}
          >
            {biLocal('验收单 PNG', 'Report PNG')}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<DownloadRounded fontSize="small" />}
            onClick={() =>
              onOpenBatchExport({
                verifiedOnly: exportVerifiedOnly,
                allowedLineIds: exportableLines.map((l) => l.id),
                scopeLabel:
                  exportScope === 'selected'
                    ? biLocal('仅已勾选专线', 'Selected lines only')
                    : exportScope === 'filtered'
                      ? biLocal('当前筛选结果', 'Current filtered view')
                      : biLocal('全部已启用端口', 'All enabled ports'),
              })
            }
          >
            {biLocal(
              `导出清单 (${exportableLines.length})`,
              `Export Modal (${exportableLines.length})`,
            )}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<AddRounded />}
            onClick={handleAddSingle}
          >
            {biLocal('单条', 'Add Line')}
          </Button>
        </Stack>
      </Stack>

      {batchProgress && (
        <Box sx={{ width: '100%' }}>
          <LinearProgress
            variant="determinate"
            value={Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}
            sx={{ height: 5, borderRadius: 3 }}
          />
        </Box>
      )}

      {/* Main Split Workspace: Left 70% Matrix Table + Right 30% Quick QR & Export Panel */}
      <Grid container spacing={1.75} sx={{ alignItems: 'flex-start' }}>
        <Grid size={{ xs: 12, lg: 8.2 }}>
          <Box
            sx={{
              borderRadius: 2.5,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
              overflow: 'hidden',
            }}
          >
            <Stack
              spacing={1}
              sx={{ p: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}
            >
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
              >
                <Typography variant="caption" sx={{ fontWeight: 700 }} color="text.secondary">
                  {!config.enabled
                    ? biLocal(
                        `总控已关闭 · 0 条监听中（共 ${auditSummary.total} 条配置）`,
                        `Master off · 0 listening (${auditSummary.total} configured)`,
                      )
                    : biLocal(
                        `${auditSummary.total} 条专线 · ${auditSummary.available} 条可用 · ${auditSummary.uniqueExitCount} 个独立出口`,
                        `${auditSummary.total} line(s) · ${auditSummary.available} available · ${auditSummary.uniqueExitCount} unique exit(s)`,
                      )}
                  {config.enabled && auditSummary.duplicateGroupCount > 0
                    ? biLocal(
                        ` · ${auditSummary.duplicateGroupCount} 组重复`,
                        ` · ${auditSummary.duplicateGroupCount} dup group(s)`,
                      )
                    : ''}
                  {config.enabled &&
                  auditSummary.failedCount +
                    auditSummary.lockPausedCount +
                    auditSummary.lockIssueCount >
                    0
                    ? biLocal(
                        ` · ${auditSummary.failedCount + auditSummary.lockPausedCount + auditSummary.lockIssueCount} 条异常`,
                        ` · ${auditSummary.failedCount + auditSummary.lockPausedCount + auditSummary.lockIssueCount} issue(s)`,
                      )
                    : ''}
                </Typography>
                <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {(
                    [
                      ['all', biLocal(`全部 (${auditSummary.total})`, `All (${auditSummary.total})`)],
                      [
                        'independent',
                        biLocal(
                          `独立可用 (${auditSummary.available - auditSummary.duplicateLineCount})`,
                          `Unique OK (${auditSummary.available - auditSummary.duplicateLineCount})`,
                        ),
                      ],
                      [
                        'duplicate',
                        biLocal(
                          `重复出口 (${auditSummary.duplicateLineCount})`,
                          `Duplicate (${auditSummary.duplicateLineCount})`,
                        ),
                      ],
                      ...(auditSummary.lockIssueCount > 0
                        ? ([
                            [
                              'lock_issue',
                              biLocal(
                                `锁定异常 (${auditSummary.lockIssueCount})`,
                                `Lock Alert (${auditSummary.lockIssueCount})`,
                              ),
                            ],
                          ] as const)
                        : []),
                      ...(auditSummary.lockPausedCount > 0
                        ? ([
                            [
                              'lock_paused',
                              biLocal(
                                `锁定暂停 (${auditSummary.lockPausedCount})`,
                                `Lock Paused (${auditSummary.lockPausedCount})`,
                              ),
                            ],
                          ] as const)
                        : []),
                      [
                        'failed',
                        biLocal(
                          `不可用 (${auditSummary.failedCount})`,
                          `Failed (${auditSummary.failedCount})`,
                        ),
                      ],
                      [
                        'untested',
                        biLocal(
                          `未检测 (${auditSummary.untestedCount})`,
                          `Untested (${auditSummary.untestedCount})`,
                        ),
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <Chip
                      key={key}
                      size="small"
                      label={label}
                      color={
                        effectiveStatusFilter === key
                          ? key === 'duplicate' ||
                            key === 'failed' ||
                            key === 'lock_paused' ||
                            key === 'lock_issue'
                            ? 'error'
                            : key === 'independent'
                              ? 'success'
                              : 'primary'
                          : 'default'
                      }
                      variant={effectiveStatusFilter === key ? 'filled' : 'outlined'}
                      onClick={() => setStatusFilter(key)}
                      sx={{ height: 22, fontSize: 11 }}
                    />
                  ))}
                </Stack>
              </Stack>
              <TextField
                size="small"
                fullWidth
                placeholder={biLocal(
                  '搜索端口、专线名称、地区或出口 IP…',
                  'Search port, line name, region, or exit IP…',
                )}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchRounded fontSize="small" />
                      </InputAdornment>
                    ),
                  },
                }}
              />
            </Stack>

            <TableContainer sx={{ maxHeight: 540 }}>
              <Table
                size="small"
                stickyHeader
                className="port-pool-table"
                sx={{ tableLayout: 'auto' }}
              >
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox" sx={{ px: 0.5, width: 34 }}>
                      <Checkbox
                        size="small"
                        disabled={filteredLines.length === 0}
                        aria-label={biLocal('全选当前筛选专线', 'Select all filtered lines')}
                        checked={
                          filteredLines.length > 0 &&
                          visibleCheckedIds.size === filteredLines.length
                        }
                        indeterminate={
                          visibleCheckedIds.size > 0 &&
                          visibleCheckedIds.size < filteredLines.length
                        }
                        onChange={(e) => {
                          const { nextCheckedIds, nextScope } =
                            applyPortPoolSelectAll({
                              filteredLineIds: filteredLines.map((l) => l.id),
                              checked: e.target.checked,
                              currentScope: exportScope,
                            })
                          setCheckedLineIds(nextCheckedIds)
                          setExportScope(nextScope)
                        }}
                      />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, width: 58, whiteSpace: 'nowrap' }}>
                      {biLocal('启用', 'On')}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      {biLocal('专线', 'Line')}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      {biLocal('端口', 'Port')}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      {biLocal('实测出口', 'Probed Exit')}
                    </TableCell>
                    <TableCell
                      className="port-pool-col-hide-narrow"
                      sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}
                    >
                      {biLocal('稳定度', 'Stability')}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{ fontWeight: 700, px: 1, width: 96, whiteSpace: 'nowrap' }}
                    >
                      {biLocal('操作', 'Actions')}
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredLines.map((line) => {
                    const isMain = line.id === 'main'
                    const isSelected = selectedLine?.id === line.id
                    const rawPurity = purities?.[line.id]
                    const purity = isPuritySnapshotValidForLine(rawPurity, line, {
                      requireConfirmed: false,
                      maxAgeMs: PURITY_POOL_MAX_AGE_MS,
                    })
                      ? rawPurity
                      : undefined
                    const auditRow = auditSummary.byLineId[line.id]
                    const stability = auditRow?.stability
                    const hasAuth =
                      !!line.localPortUsername?.trim() && !!line.localPortPassword
                    return (
                      <TableRow
                        key={line.id}
                        hover
                        selected={isSelected}
                        onClick={() => setSelectedId(line.id)}
                        sx={{
                          cursor: 'pointer',
                          '&.Mui-selected': {
                            bgcolor: 'var(--v2-surface-tint)',
                            boxShadow: 'inset 3px 0 0 var(--primary-main)',
                          },
                        }}
                      >
                        <TableCell
                          padding="checkbox"
                          onClick={(e) => e.stopPropagation()}
                          sx={{ px: 0.5 }}
                        >
                          <Checkbox
                            size="small"
                            aria-label={biLocal(`勾选 ${line.name}`, `Select ${line.name}`)}
                            checked={visibleCheckedIds.has(line.id)}
                            onChange={(e) => {
                              const { nextCheckedIds, nextScope } =
                                applyPortPoolRowCheck({
                                  visibleCheckedIds,
                                  lineId: line.id,
                                  checked: e.target.checked,
                                  currentScope: exportScope,
                                })
                              setCheckedLineIds(nextCheckedIds)
                              setExportScope(nextScope)
                            }}
                          />
                        </TableCell>
                        <TableCell
                          onClick={(e) => e.stopPropagation()}
                          sx={{ py: 0.9, px: 1 }}
                        >
                          {isMain ? (
                            <Tooltip
                              title={biLocal(
                                '主专线跟随顶栏总开关；点击右侧编辑可修改主专线',
                                'Primary line follows the top master switch; click Edit on the right to modify',
                              )}
                            >
                              <Chip
                                size="small"
                                label={
                                  config.enabled && isLineConfigured(line)
                                    ? biLocal('总控开', 'Master On')
                                    : isLineConfigured(line)
                                      ? biLocal('总控关', 'Master Off')
                                      : biLocal('未配置', 'Unset')
                                }
                                color={
                                  config.enabled && isLineConfigured(line)
                                    ? 'success'
                                    : 'default'
                                }
                                variant={
                                  config.enabled && isLineConfigured(line)
                                    ? 'filled'
                                    : 'outlined'
                                }
                                sx={{ height: 22, fontSize: 10.5, fontWeight: 700 }}
                              />
                            </Tooltip>
                          ) : (
                            <Switch
                              size="small"
                              checked={line.enabled}
                              onChange={(e) =>
                                handleToggleLine(line, e.target.checked)
                              }
                            />
                          )}
                        </TableCell>

                        <TableCell sx={{ py: 0.9, px: 1, minWidth: 112 }}>
                          <Typography
                            variant="body2"
                            sx={{ fontWeight: 700, lineHeight: 1.3 }}
                          >
                            {line.name}
                          </Typography>
                          <Stack direction="row" spacing={0.4} useFlexGap sx={{ mt: 0.35, flexWrap: 'wrap' }}>
                            <span
                              className={
                                line.skipVpsHop
                                  ? 'v2-badge v2-badge-emerald'
                                  : line.useThreeHop
                                    ? 'v2-badge v2-badge-cobalt'
                                    : 'v2-badge v2-badge-violet'
                              }
                            >
                              {line.skipVpsHop
                                ? biLocal('免VPS', 'No-VPS')
                                : line.useThreeHop
                                  ? biLocal('三跳', '3-Hop')
                                  : biLocal('直连VPS', 'Direct VPS')}
                            </span>
                            {isMain && (
                              <span className="v2-badge v2-badge-amber">
                                {biLocal('主专线', 'Primary')}
                              </span>
                            )}
                          </Stack>
                        </TableCell>

                        <TableCell sx={{ py: 0.9, px: 1, whiteSpace: 'nowrap' }}>
                          {line.localPort ? (
                            <Stack spacing={0.25}>
                              <Typography
                                variant="body2"
                                sx={{
                                  fontFamily: 'Consolas, monospace',
                                  fontWeight: 700,
                                }}
                              >
                                :{line.localPort}
                              </Typography>
                              <Stack direction="row" spacing={0.4} sx={{ alignItems: 'center' }}>
                                <Chip
                                  size="small"
                                  color={line.localPortAllowLan ? 'primary' : 'default'}
                                  variant="outlined"
                                  label={
                                    line.localPortAllowLan
                                      ? 'LAN'
                                      : biLocal('本机', 'Local')
                                  }
                                  sx={{ height: 17, fontSize: 10 }}
                                />
                                {hasAuth && (
                                  <Tooltip
                                    title={biLocal(
                                      '已启用端口账密认证',
                                      'Port authentication enabled',
                                    )}
                                  >
                                    <LockOutlined
                                      sx={{ fontSize: 13, color: 'text.secondary' }}
                                    />
                                  </Tooltip>
                                )}
                              </Stack>
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              {biLocal('仅规则', 'Rule only')}
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell sx={{ py: 0.9, px: 1, minWidth: 140 }}>
                          {auditRow?.state === 'failed' ? (
                            <Stack spacing={0.25}>
                              <Tooltip
                                title={
                                  auditRow.error ||
                                  biLocal('连接检测失败', 'Connection probe failed')
                                }
                              >
                                <Chip
                                  size="small"
                                  color="error"
                                  label={biLocal('不可用', 'Failed')}
                                  sx={{ height: 18, fontSize: 10, alignSelf: 'flex-start' }}
                                />
                              </Tooltip>
                              <Typography variant="caption" color="error.main" noWrap sx={{ maxWidth: 165 }}>
                                {auditRow.error}
                              </Typography>
                            </Stack>
                          ) : purity ? (
                            <Stack spacing={0.25}>
                              <Typography
                                variant="caption"
                                noWrap
                                sx={{
                                  fontFamily: 'Consolas, monospace',
                                  fontWeight: 700,
                                }}
                              >
                                {purity.exitIp}
                              </Typography>
                              {purity.location && (
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                  noWrap
                                  sx={{ fontSize: 11, maxWidth: 165 }}
                                >
                                  {purity.location}
                                </Typography>
                              )}
                              <Stack direction="row" spacing={0.4} useFlexGap sx={{ flexWrap: 'wrap' }}>
                                <Chip
                                  size="small"
                                  color={
                                    purity.purityLetter === 'A+' ||
                                    purity.purityLetter === 'A'
                                      ? 'success'
                                      : purity.purityLetter === 'B'
                                        ? 'info'
                                        : 'warning'
                                  }
                                  label={`${purity.purityLetter} ${purity.purityScore}`}
                                  sx={{ height: 18, fontSize: 10 }}
                                />
                                {auditRow?.state === 'disabled' ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={biLocal('未监听', 'Not Listening')}
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : auditRow?.state ===
                                  'lock_enforcement_failed' ? (
                                  <Tooltip
                                    title={
                                      auditRow.error ||
                                      biLocal('内核暂停失败，请重试', 'Core pause failed; click to retry')
                                    }
                                  >
                                    <Chip
                                      size="small"
                                      color="error"
                                      label={biLocal('阻断未生效', 'Pause Failed')}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleRetryPauseForLine(line)
                                      }}
                                      sx={{ height: 18, fontSize: 10, cursor: 'pointer' }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_mismatch' ? (
                                  <Tooltip
                                    title={
                                      auditRow.error ||
                                      biLocal('实测出口与锁定条件不符', 'Probed exit mismatched lock policy')
                                    }
                                  >
                                    <Chip
                                      size="small"
                                      color="error"
                                      label={biLocal('出口不符', 'Lock Drift')}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleRetryPauseForLine(line)
                                      }}
                                      sx={{ height: 18, fontSize: 10, cursor: 'pointer' }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_unverified' ? (
                                  <Tooltip
                                    title={
                                      auditRow.error ||
                                      biLocal(
                                        '本次探测未返回地区，待核实',
                                        'Probe did not return region; verification required',
                                      )
                                    }
                                  >
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      color="warning"
                                      label={biLocal('地区待核实', 'Region Pending')}
                                      sx={{ height: 18, fontSize: 10 }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_paused' ? (
                                  <Tooltip
                                    title={biLocal(
                                      '点击重新双源核验并确认更换出口或恢复专线',
                                      'Click to run a fresh dual-source probe and swap or resume',
                                    )}
                                  >
                                    <Chip
                                      size="small"
                                      color="error"
                                      label={
                                        lockPauses.get(line.id)?.recoveryPending
                                          ? biLocal('保护待恢复', 'Recovery Pending')
                                          : biLocal('锁定暂停 · 核验', 'Paused · Verify')
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setSwapResumeLineId(line.id)
                                      }}
                                      sx={{ height: 18, fontSize: 10, cursor: 'pointer' }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'duplicate' ? (
                                  <Tooltip
                                    title={biLocal(
                                      `与 ${auditRow.duplicatePeerNames.join('、')} 共用同一公网出口`,
                                      `Shares public exit IP with ${auditRow.duplicatePeerNames.join(', ')}`,
                                    )}
                                  >
                                    <Chip
                                      size="small"
                                      color="error"
                                      label={biLocal(
                                        `与 ${auditRow.duplicatePeerNames[0]} 重复`,
                                        `Dup: ${auditRow.duplicatePeerNames[0]}`,
                                      )}
                                      sx={{ height: 18, fontSize: 10 }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'independent' ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    color="success"
                                    label={biLocal('独立', 'Unique')}
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : !purity.confirmed ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    color="warning"
                                    label={biLocal('单源待验', 'Single Source')}
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : null}
                              </Stack>
                            </Stack>
                          ) : line.residential.server.trim() ? (
                            <Stack spacing={0.25}>
                              <Typography
                                variant="caption"
                                noWrap
                                sx={{ fontFamily: 'Consolas, monospace', maxWidth: 165 }}
                              >
                                {line.residential.server}:{line.residential.port}
                              </Typography>
                              <Chip
                                size="small"
                                variant="outlined"
                                label={biLocal('待实测', 'Unprobed')}
                                sx={{ height: 18, fontSize: 10, alignSelf: 'flex-start' }}
                              />
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="warning.main">
                              {biLocal('待配置住宅 IP', 'Configure Residential IP')}
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell
                          className="port-pool-col-hide-narrow"
                          sx={{ py: 0.9, px: 1, whiteSpace: 'nowrap' }}
                        >
                          <Tooltip
                            title={
                              stability?.label ?? biLocal('尚未检测', 'Not Probed')
                            }
                          >
                            <Chip
                              size="small"
                              variant={
                                stability?.state === 'lock_violated'
                                  ? 'filled'
                                  : 'outlined'
                              }
                              color={stability?.color ?? 'default'}
                              label={
                                stability?.shortLabel ??
                                biLocal('尚未检测', 'Unprobed')
                              }
                              sx={{ height: 20, fontSize: 10.5, fontWeight: 650 }}
                            />
                          </Tooltip>
                        </TableCell>

                        <TableCell
                          align="right"
                          onClick={(e) => e.stopPropagation()}
                          sx={{ py: 0.9, px: 0.75, whiteSpace: 'nowrap' }}
                        >
                          {onTestLine && (
                            <Tooltip
                              title={
                                config.enabled && isLineConfigured(line)
                                  ? biLocal(
                                      '实测出口 IP 与五项纯净度',
                                      'Probe exit IP & 5-point purity',
                                    )
                                  : biLocal(
                                      '保存并启用后可实测',
                                      'Save and enable line before probing',
                                    )
                              }
                            >
                              <span>
                                <IconButton
                                  size="small"
                                  color="primary"
                                  disabled={
                                    !config.enabled ||
                                    !line.enabled ||
                                    !isLineConfigured(line) ||
                                    testingLineId !== null
                                  }
                                  onClick={() => onTestLine(line.id)}
                                >
                                  {testingLineId === line.id ? (
                                    <CircularProgress size={14} />
                                  ) : (
                                    <PlayArrowRounded fontSize="inherit" />
                                  )}
                                </IconButton>
                              </span>
                            </Tooltip>
                          )}
                          <Tooltip title={biLocal('编辑专线详情', 'Edit line details')}>
                            <IconButton
                              size="small"
                              onClick={() => {
                                if (isMain) {
                                  onEditMainLine()
                                } else {
                                  setEditTab('chain')
                                  setEditingId(line.id)
                                }
                              }}
                            >
                              <EditRounded fontSize="inherit" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={biLocal('更多操作', 'More actions')}>
                            <IconButton
                              size="small"
                              aria-label={biLocal('更多操作', 'More actions')}
                              onClick={(e) =>
                                setRowMenuState({
                                  anchorEl: e.currentTarget,
                                  lineId: line.id,
                                })
                              }
                            >
                              <MoreVertRounded fontSize="inherit" />
                            </IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </TableContainer>
            <Menu
              anchorEl={rowMenuState?.anchorEl ?? null}
              open={Boolean(rowMenuState && rowMenuLine)}
              onClose={() => setRowMenuState(null)}
            >
              {rowMenuLine && (
                [
                  <MenuItem
                    key="copy"
                    onClick={() => {
                      copyLineEndpoint(rowMenuLine)
                      setRowMenuState(null)
                    }}
                  >
                    <ListItemIcon>
                      <ContentCopyRounded fontSize="small" />
                    </ListItemIcon>
                    <ListItemText>
                      {biLocal('复制代理地址', 'Copy Proxy Endpoint')}
                    </ListItemText>
                  </MenuItem>,
                  <MenuItem
                    key="browser"
                    onClick={() => {
                      const rowPurity = purities?.[rowMenuLine.id]
                      const validRowPurity = isPuritySnapshotValidForLine(
                        rowPurity,
                        rowMenuLine,
                        {
                          requireConfirmed: false,
                          maxAgeMs: PURITY_POOL_MAX_AGE_MS,
                        },
                      )
                        ? rowPurity
                        : undefined
                      void openExternalUrl(
                        buildBrowserCheckUrl(
                          validRowPurity?.exitIp ?? rowMenuLine.lockedExitIp,
                          rowMenuLine.name,
                        ),
                      )
                      setRowMenuState(null)
                    }}
                  >
                    <ListItemIcon>
                      <OpenInNewRounded fontSize="small" />
                    </ListItemIcon>
                    <ListItemText>
                      {biLocal('浏览器验证真实出口', 'Verify Live Browser Exit')}
                    </ListItemText>
                  </MenuItem>,
                  <MenuItem
                    key="cli"
                    onClick={() => {
                      onOpenCliGuard(rowMenuLine)
                      setRowMenuState(null)
                    }}
                  >
                    <ListItemIcon>
                      <TerminalRounded fontSize="small" />
                    </ListItemIcon>
                    <ListItemText>
                      {biLocal('终端 / Claude 防封套件', 'Terminal / Claude Guard')}
                    </ListItemText>
                  </MenuItem>,
                  <MenuItem
                    key="qr"
                    onClick={() => {
                      onOpenMultiDevice(rowMenuLine)
                      setRowMenuState(null)
                    }}
                  >
                    <ListItemIcon>
                      <QrCode2Rounded fontSize="small" />
                    </ListItemIcon>
                    <ListItemText>
                      {biLocal('多设备扫码与覆写导出', 'Multi-Device QR & Export')}
                    </ListItemText>
                  </MenuItem>,
                  ...(rowMenuLine.id !== 'main'
                    ? [
                        <Divider key="div" />,
                        <MenuItem
                          key="delete"
                          sx={{ color: 'error.main' }}
                          onClick={() => {
                            handleDeleteExtra(rowMenuLine.id)
                            setRowMenuState(null)
                          }}
                        >
                          <ListItemIcon sx={{ color: 'error.main' }}>
                            <DeleteOutlineRounded fontSize="small" />
                          </ListItemIcon>
                          <ListItemText>
                            {biLocal('删除此附加专线', 'Delete Line')}
                          </ListItemText>
                        </MenuItem>,
                      ]
                    : []),
                ]
              )}
            </Menu>
          </Box>
        </Grid>

        {/* Right 30%: Instant QR Code & Fingerprint Browser Export Preview */}
        <Grid size={{ xs: 12, lg: 3.8 }}>
          <Box
            sx={{
              p: 1.75,
              borderRadius: 2.5,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
            }}
          >
            {selectedLine ? (
              <Stack spacing={1.5}>
                <Stack
                  direction="row"
                  sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
                    {biLocal('快捷接入', 'Quick Access')} · {selectedLine.name}
                  </Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    label="Shadowrocket / iOS"
                    sx={{ height: 20, fontSize: 10.5 }}
                  />
                </Stack>

                <Stack direction="row" spacing={0.75}>
                  <Chip
                    size="small"
                    color={effectiveQrMode === 'lan' ? 'primary' : 'default'}
                    variant={effectiveQrMode === 'lan' ? 'filled' : 'outlined'}
                    disabled={!canLanQr}
                    label={biLocal('同 Wi-Fi 局域网端口', 'Same Wi-Fi LAN Port')}
                    onClick={() => setQrMode('lan')}
                    sx={{ flex: 1 }}
                  />
                  <Chip
                    size="small"
                    color={effectiveQrMode === 'residential' ? 'primary' : 'default'}
                    variant={
                      effectiveQrMode === 'residential' ? 'filled' : 'outlined'
                    }
                    label={biLocal('直连住宅节点', 'Direct Residential')}
                    onClick={() => setQrMode('residential')}
                    sx={{ flex: 1 }}
                  />
                </Stack>

                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    py: 1.25,
                    px: 1,
                    borderRadius: 2,
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? alpha('#ffffff', 0.04)
                        : '#f8fafc',
                    border: '1px solid',
                    borderColor: 'divider',
                  }}
                >
                  {!config.enabled || !selectedLine.enabled ? (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ py: 2, textAlign: 'center' }}
                    >
                      {!config.enabled
                        ? biLocal(
                            '总控已关闭，本地端口未监听，暂不提供即时局域网扫码接入',
                            'Master switch is off; local ports are not listening for LAN QR pairing',
                          )
                        : biLocal(
                            '当前专线未启用，启用并保存后可扫码接入',
                            'This line is disabled; enable and save to reveal its QR code',
                          )}
                    </Typography>
                  ) : selectedQrUri ? (
                    qrExpanded ? (
                      <>
                        <Box
                          sx={{
                            p: 1.25,
                            borderRadius: 1.5,
                            bgcolor: '#ffffff',
                            border: '1px solid rgba(0,0,0,0.08)',
                          }}
                        >
                          <QRCodeSVG value={selectedQrUri} size={136} level="M" />
                        </Box>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ mt: 0.75 }}
                        >
                          {biLocal(
                            'iPhone 小火箭扫码即可接入同出口（二维码含连接凭据）',
                            'Scan with Shadowrocket on iOS to share this exit (QR contains credentials)',
                          )}
                        </Typography>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => setQrExpanded(false)}
                          sx={{ mt: 0.25, fontSize: 11.5 }}
                        >
                          {biLocal('收起二维码', 'Hide QR Code')}
                        </Button>
                      </>
                    ) : (
                      <Stack spacing={0.5} sx={{ alignItems: 'center', py: 1 }}>
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<QrCode2Rounded fontSize="small" />}
                          onClick={() => setQrExpanded(true)}
                        >
                          {biLocal('展开小火箭扫码二维码', 'Show Shadowrocket QR')}
                        </Button>
                        <Typography variant="caption" color="text.secondary">
                          {biLocal(
                            '默认收起，避免演示或截图时带出连接凭据',
                            'Hidden by default to protect credentials during screen sharing',
                          )}
                        </Typography>
                      </Stack>
                    )
                  ) : (
                    <Typography variant="caption" color="text.secondary" sx={{ py: 3 }}>
                      {biLocal(
                        '填写住宅代理地址后自动生成扫码二维码',
                        'Enter a residential proxy endpoint to generate a QR code',
                      )}
                    </Typography>
                  )}
                </Box>

                <Stack
                  direction="row"
                  spacing={0.5}
                  sx={{
                    alignItems: 'center',
                    px: 1.25,
                    py: 0.75,
                    borderRadius: 1.5,
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: (theme) => alpha(theme.palette.primary.main, 0.04),
                  }}
                >
                  <Typography
                    variant="caption"
                    noWrap
                    sx={{
                      flex: 1,
                      fontFamily: 'Consolas, monospace',
                      fontWeight: 600,
                    }}
                  >
                    {!config.enabled
                      ? `${selectedEndpointText}${biLocal('（未监听）', ' (Stopped)')}`
                      : selectedEndpointText}
                  </Typography>
                  <IconButton
                    size="small"
                    disabled={!config.enabled}
                    onClick={() => copyLineEndpoint(selectedLine)}
                  >
                    <ContentCopyRounded fontSize="inherit" />
                  </IconButton>
                </Stack>

                <Box>
                  <Stack
                    direction="row"
                    sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 0.5, gap: 0.5, flexWrap: 'wrap' }}
                  >
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      {!config.enabled && !exportVerifiedOnly
                        ? biLocal('预配置清单（端口未监听）', 'Pre-Configured List (Stopped)')
                        : biLocal(
                            '指纹浏览器批量导出（AdsPower / 比特）',
                            'Browser Batch Export (AdsPower / BitBrowser)',
                          )}
                    </Typography>
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                      {hasExportPasswords && (
                        <Tooltip
                          title={
                            showExportPasswords
                              ? biLocal('隐藏预览中的密码', 'Mask passwords in preview')
                              : biLocal(
                                  '临时显示完整密码（15 秒后自动遮挡）',
                                  'Temporarily reveal passwords (auto-masks in 15s)',
                                )
                          }
                        >
                          <IconButton
                            size="small"
                            aria-label={
                              showExportPasswords
                                ? biLocal('隐藏预览密码', 'Mask preview passwords')
                                : biLocal('显示预览密码', 'Show preview passwords')
                            }
                            onClick={() =>
                              setShowExportPasswords((prev) => !prev)
                            }
                            sx={{ p: 0.35 }}
                          >
                            {showExportPasswords ? (
                              <VisibilityOffRounded sx={{ fontSize: 15 }} />
                            ) : (
                              <VisibilityRounded sx={{ fontSize: 15 }} />
                            )}
                          </IconButton>
                        </Tooltip>
                      )}
                      <FormControlLabel
                        sx={{ m: 0 }}
                        control={
                          <Switch
                            size="small"
                            checked={exportVerifiedOnly}
                            onChange={(e) => setExportVerifiedOnly(e.target.checked)}
                          />
                        }
                        label={
                          <Typography variant="caption" color="text.secondary">
                            {biLocal('仅独立已验', 'Verified Unique Only')}
                          </Typography>
                        }
                      />
                    </Stack>
                  </Stack>
                  <Stack
                    direction="row"
                    spacing={0.5}
                    useFlexGap
                    sx={{ mb: 0.6, flexWrap: 'wrap', alignItems: 'center' }}
                  >
                    {(
                      [
                        [
                          'filtered',
                          biLocal(
                            `当前筛选 (${filteredLines.length})`,
                            `Filtered (${filteredLines.length})`,
                          ),
                        ],
                        [
                          'selected',
                          biLocal(
                            `已勾选 (${visibleCheckedIds.size})`,
                            `Selected (${visibleCheckedIds.size})`,
                          ),
                        ],
                        [
                          'all',
                          biLocal(`全池 (${allLines.length})`, `All (${allLines.length})`),
                        ],
                      ] as const
                    ).map(([scopeKey, label]) => (
                      <Chip
                        key={scopeKey}
                        size="small"
                        label={label}
                        color={exportScope === scopeKey ? 'primary' : 'default'}
                        variant={exportScope === scopeKey ? 'filled' : 'outlined'}
                        onClick={() => setExportScope(scopeKey)}
                        sx={{ height: 22, fontSize: 11 }}
                      />
                    ))}
                  </Stack>
                  <Stack
                    direction="row"
                    spacing={0.5}
                    useFlexGap
                    sx={{ mb: 0.6, flexWrap: 'wrap', alignItems: 'center' }}
                  >
                    <Chip
                      size="small"
                      label={biLocal('脱敏清单（不含密码）', 'Sanitized (No Passwords)')}
                      color={exportCredentialMode === 'sanitized' ? 'success' : 'default'}
                      variant={exportCredentialMode === 'sanitized' ? 'filled' : 'outlined'}
                      onClick={() => setExportCredentialMode('sanitized')}
                      sx={{ height: 22, fontSize: 11 }}
                    />
                    <Chip
                      size="small"
                      label={biLocal(
                        '含凭据导入（AdsPower/比特）',
                        'With Credentials (AdsPower)',
                      )}
                      color={exportCredentialMode === 'credentials' ? 'warning' : 'default'}
                      variant={exportCredentialMode === 'credentials' ? 'filled' : 'outlined'}
                      onClick={() => setExportCredentialMode('credentials')}
                      sx={{ height: 22, fontSize: 11 }}
                    />
                  </Stack>
                  <Box
                    component="pre"
                    sx={(theme) => ({
                      m: 0,
                      p: 1.25,
                      borderRadius: 1.5,
                      maxHeight: 110,
                      overflow: 'auto',
                      fontFamily: 'Consolas, monospace',
                      fontSize: 11.5,
                      lineHeight: 1.55,
                      bgcolor:
                        theme.palette.mode === 'dark'
                          ? alpha('#000000', 0.3)
                          : '#f8fafc',
                      border: `1px solid ${theme.palette.divider}`,
                    })}
                  >
                    {quickFingerprintPreview ||
                      (exportScope === 'selected' && visibleCheckedIds.size === 0
                        ? biLocal(
                            '当前已勾选 0 条（不会自动扩大导出范围）。请勾选专线，或手动切换至「当前筛选 / 全池」。',
                            '0 lines selected (export scope will not auto-expand). Select rows or switch to "Filtered / All" manually.',
                          )
                        : exportScope === 'filtered' && filteredLines.length === 0
                          ? biLocal(
                              '当前筛选结果为 0 条，不会回退导出全池。',
                              'Current filter matches 0 lines (never falls back to the full pool).',
                            )
                          : exportVerifiedOnly
                            ? !config.enabled
                              ? biLocal(
                                  '总控已关闭，暂无正在监听且已验通过的独立出口。',
                                  'Master switch is off; no active verified unique exits.',
                                )
                              : biLocal(
                                  '当前导出范围内暂无已实测通过且无重复的独立出口，请先点击「一键体检全部端口」。',
                                  'No verified unique exits in this scope yet; click "Audit All Ports" first.',
                                )
                            : biLocal(
                                '当前导出范围内暂无已配置独立端口的专线。',
                                'No lines with dedicated ports in the current export scope.',
                              ))}
                  </Box>
                  <Typography
                    variant="caption"
                    color={
                      exportCredentialMode === 'credentials' && hasExportPasswords
                        ? 'warning.main'
                        : 'text.secondary'
                    }
                    sx={{ display: 'block', mt: 0.4, fontSize: 10.5 }}
                  >
                    {exportCredentialMode === 'sanitized'
                      ? biLocal(
                          `脱敏交付模式：将导出 ${exportableLines.length} 条，不包含任何端口或住宅密码。`,
                          `Sanitized mode: exporting ${exportableLines.length} line(s) with all passwords excluded.`,
                        )
                      : hasExportPasswords
                        ? biLocal(
                            `含凭据导入模式：将导出 ${exportableLines.length} 条完整账号与明文密码（预览默认遮挡）。`,
                            `Credential mode: exporting ${exportableLines.length} line(s) with plaintext passwords (masked in preview by default).`,
                          )
                        : biLocal(
                            `含凭据导入模式：将导出 ${exportableLines.length} 条本地代理端点（当前未设置端口密码）。`,
                            `Credential mode: exporting ${exportableLines.length} local proxy endpoint(s) (no port passwords configured).`,
                          )}
                  </Typography>
                </Box>

                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    variant="contained"
                    fullWidth
                    disabled={!exportableLines.length}
                    onClick={() =>
                      void writeText(quickFingerprintRaw).then(() =>
                        showNotice.success(
                          biLocal(
                            `已复制 ${exportableLines.length} 条${!config.enabled ? '预配置' : ''}清单（${
                              exportCredentialMode === 'sanitized'
                                ? '脱敏无密码'
                                : hasExportPasswords
                                  ? '含明文密码'
                                  : '无密码'
                            }）`,
                            `Copied ${exportableLines.length} ${!config.enabled ? 'pre-configured ' : ''}line(s) (${
                              exportCredentialMode === 'sanitized'
                                ? 'sanitized'
                                : hasExportPasswords
                                  ? 'with plaintext passwords'
                                  : 'no passwords'
                            })`,
                          ),
                        ),
                      )
                    }
                  >
                    {exportCredentialMode === 'sanitized'
                      ? biLocal(
                          `复制 ${exportableLines.length} 条（脱敏）`,
                          `Copy ${exportableLines.length} (Sanitized)`,
                        )
                      : biLocal(
                          `复制 ${exportableLines.length} 条${hasExportPasswords ? '（含密码）' : ''}`,
                          `Copy ${exportableLines.length}${hasExportPasswords ? ' (With Passwords)' : ''}`,
                        )}
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={!exportableLines.length}
                    onClick={() => void handleQuickCsvExport()}
                  >
                    {exportCredentialMode === 'sanitized'
                      ? biLocal('脱敏 .CSV', 'Sanitized CSV')
                      : biLocal('含凭据 .CSV', 'Credentials CSV')}
                  </Button>
                </Stack>
                <Button
                  size="small"
                  variant="text"
                  endIcon={<OpenInNewRounded fontSize="inherit" />}
                  onClick={() => void navigate('/resources?cat=fingerprint')}
                  sx={{ justifyContent: 'space-between', px: 0.75, fontSize: 12 }}
                >
                  {biLocal(
                    '需要指纹浏览器？查看 AdsPower 推荐',
                    'Need an antidetect browser? View AdsPower',
                  )}
                </Button>
              </Stack>
            ) : null}
          </Box>
        </Grid>
      </Grid>

      {/* Profile Detail Editor Dialog */}
      <Dialog
        open={!!editingProfile}
        onClose={() => setEditingId(null)}
        maxWidth="md"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        {editingProfile && (
          <>
            <DialogTitle sx={{ pb: 0 }}>
              <Stack
                direction="row"
                sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
              >
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  {biLocal('编辑附加专线', 'Edit Additional Line')} · {editingProfile.name}
                </Typography>
                <IconButton size="small" onClick={() => setEditingId(null)}>
                  <CloseRounded fontSize="small" />
                </IconButton>
              </Stack>
              <Tabs
                value={editTab}
                onChange={(_, v) => setEditTab(v)}
                sx={{ minHeight: 36 }}
              >
                <Tab value="chain" label={biLocal('1. 链路与代理', '1. Chain & Proxy')} />
                <Tab value="port" label={biLocal('2. 端口与安全', '2. Port & Lock')} />
                <Tab value="binding" label={biLocal('3. 网站与进程绑定', '3. Sites & Apps')} />
              </Tabs>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2}>
                {editTab === 'chain' && (
                  <>
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <TextField
                    size="small"
                    label={biLocal('专线名称', 'Line Name')}
                    value={editingProfile.name}
                    onChange={(e) =>
                      handleUpdateExtra(editingProfile.id, (prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                    sx={{ minWidth: 220 }}
                  />
                  <TextField
                    select
                    size="small"
                    label={biLocal('链路模式', 'Chain Mode')}
                    value={editingMode}
                    onChange={(e) => {
                      const mode = e.target.value
                      handleUpdateExtra(editingProfile.id, (prev) => ({
                        ...prev,
                        useThreeHop: mode !== 'direct_vps',
                        skipVpsHop: mode === 'novps',
                      }))
                    }}
                    sx={{ minWidth: 230 }}
                  >
                    <MenuItem value="novps">
                      {biLocal('免 VPS 极简两跳（订阅 → 住宅 IP）', 'No-VPS 2-Hop (Transit → Residential)')}
                    </MenuItem>
                    <MenuItem value="three">
                      {biLocal('三跳白名单（订阅 → VPS → 住宅 IP）', '3-Hop Whitelist (Transit → VPS → Residential)')}
                    </MenuItem>
                    <MenuItem value="direct_vps">
                      {biLocal('直连跳板两跳（本机 → VPS → 住宅 IP）', 'Direct-to-VPS 2-Hop (Local → VPS → Residential)')}
                    </MenuItem>
                  </TextField>
                  <RouteLocationEditor route={editingProfile} />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ContentPasteGoRounded fontSize="small" />}
                    onClick={() =>
                      void handlePasteExtraResidential(editingProfile.id)
                    }
                  >
                    {biLocal('粘贴解析住宅 IP', 'Paste Proxy URI')}
                  </Button>
                </Stack>

                {editingMode !== 'direct_vps' && (
                  <FirstHopPicker
                    view={view}
                    safeGroups={safeGroups}
                    selection={editingProfile}
                    onChange={(choice) =>
                      handleUpdateExtra(editingProfile.id, (prev) => ({
                        ...prev,
                        ...choice,
                      }))
                    }
                  />
                )}

                {!editingProfile.skipVpsHop && (
                  <Stack spacing={1}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>
                        {biLocal('跳板 VPS', 'Jump VPS')}
                      </Typography>
                      <Button
                        size="small"
                        onClick={() => onOpenVps(editingProfile.id, 'deploy')}
                      >
                        {biLocal('一键部署 VPS', 'Deploy VPS')}
                      </Button>
                      <Button
                        size="small"
                        onClick={() => onOpenVps(editingProfile.id, 'maintain')}
                      >
                        {biLocal('VPS 运维', 'Maintain VPS')}
                      </Button>
                    </Stack>
                    <Grid container spacing={1.25}>
                      <Grid size={{ xs: 4, sm: 2 }}>
                        <TextField
                          select
                          size="small"
                          fullWidth
                          label={biLocal('协议', 'Protocol')}
                          value={editingProfile.vps.proxyType}
                          onChange={(e) =>
                            handleUpdateExtra(editingProfile.id, (prev) => ({
                              ...prev,
                              vps: {
                                ...prev.vps,
                                proxyType: e.target.value as HopProxyType,
                              },
                            }))
                          }
                        >
                          <MenuItem value="socks5">SOCKS5</MenuItem>
                          <MenuItem value="http">HTTP</MenuItem>
                        </TextField>
                      </Grid>
                      <Grid size={{ xs: 8, sm: 4 }}>
                        <TextField
                          size="small"
                          fullWidth
                          label={biLocal('跳板地址', 'VPS Host')}
                          value={editingProfile.vps.server}
                          onChange={(e) =>
                            handleUpdateExtra(editingProfile.id, (prev) => ({
                              ...prev,
                              vps: { ...prev.vps, server: e.target.value },
                            }))
                          }
                        />
                      </Grid>
                      <Grid size={{ xs: 4, sm: 2 }}>
                        <TextField
                          size="small"
                          fullWidth
                          type="number"
                          label={biLocal('端口', 'Port')}
                          value={editingProfile.vps.port || ''}
                          onChange={(e) =>
                            handleUpdateExtra(editingProfile.id, (prev) => ({
                              ...prev,
                              vps: {
                                ...prev.vps,
                                port: Number.parseInt(e.target.value, 10) || 0,
                              },
                            }))
                          }
                        />
                      </Grid>
                      <Grid size={{ xs: 4, sm: 2 }}>
                        <TextField
                          size="small"
                          fullWidth
                          label={biLocal('用户', 'User')}
                          value={editingProfile.vps.username ?? ''}
                          onChange={(e) =>
                            handleUpdateExtra(editingProfile.id, (prev) => ({
                              ...prev,
                              vps: { ...prev.vps, username: e.target.value },
                            }))
                          }
                        />
                      </Grid>
                      <Grid size={{ xs: 4, sm: 2 }}>
                        <TextField
                          size="small"
                          fullWidth
                          type="password"
                          label={biLocal('密码', 'Password')}
                          value={editingProfile.vps.password ?? ''}
                          onChange={(e) =>
                            handleUpdateExtra(editingProfile.id, (prev) => ({
                              ...prev,
                              vps: { ...prev.vps, password: e.target.value },
                            }))
                          }
                        />
                      </Grid>
                    </Grid>
                  </Stack>
                )}

                <Grid container spacing={1.25}>
                  <Grid size={{ xs: 4, sm: 2 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={biLocal('住宅协议', 'Protocol')}
                      value={editingProfile.residential.proxyType}
                      onChange={(e) =>
                        handleUpdateExtra(editingProfile.id, (prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            proxyType: e.target.value as HopProxyType,
                          },
                        }))
                      }
                    >
                      <MenuItem value="socks5">SOCKS5</MenuItem>
                      <MenuItem value="http">HTTP</MenuItem>
                    </TextField>
                  </Grid>
                  <Grid size={{ xs: 8, sm: 4 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label={biLocal('静态住宅 IP', 'Residential Host')}
                      value={editingProfile.residential.server}
                      onChange={(e) =>
                        handleUpdateExtra(editingProfile.id, (prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            server: e.target.value,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 4, sm: 2 }}>
                    <TextField
                      size="small"
                      fullWidth
                      type="number"
                      label={biLocal('住宅端口', 'Port')}
                      value={editingProfile.residential.port || ''}
                      onChange={(e) =>
                        handleUpdateExtra(editingProfile.id, (prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            port: Number.parseInt(e.target.value, 10) || 0,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 4, sm: 2 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label={biLocal('住宅用户', 'User')}
                      value={editingProfile.residential.username ?? ''}
                      onChange={(e) =>
                        handleUpdateExtra(editingProfile.id, (prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            username: e.target.value,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 4, sm: 2 }}>
                    <TextField
                      size="small"
                      fullWidth
                      type="password"
                      label={biLocal('住宅密码', 'Password')}
                      value={editingProfile.residential.password ?? ''}
                      onChange={(e) =>
                        handleUpdateExtra(editingProfile.id, (prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            password: e.target.value,
                          },
                        }))
                      }
                    />
                  </Grid>
                </Grid>
                  </>
                )}

                {editTab === 'port' && (
                  <>
                <LocalPortField
                  profileId={editingProfile.id}
                  port={editingProfile.localPort}
                  allowLan={editingProfile.localPortAllowLan}
                  username={editingProfile.localPortUsername ?? ''}
                  password={editingProfile.localPortPassword ?? ''}
                  onChange={(localPort) =>
                    handleUpdateExtra(editingProfile.id, (prev) => ({
                      ...prev,
                      localPort,
                    }))
                  }
                  onChangeSettings={(patch) =>
                    handleUpdateExtra(editingProfile.id, (prev) => ({
                      ...prev,
                      ...patch,
                    }))
                  }
                  onOpenCliGuard={() => onOpenCliGuard(editingProfile)}
                />

                <ProtectionChoice
                  line={editingProfile}
                  profiles={config.extraProfiles}
                  view={view}
                  safeGroups={safeGroups}
                  onChange={(patch) =>
                    handleUpdateExtra(editingProfile.id, (prev) => ({
                      ...prev,
                      ...patch,
                    }))
                  }
                />
                  </>
                )}

                {editTab === 'binding' && (
                  <>
                <Autocomplete
                  multiple
                  size="small"
                  disableCloseOnSelect
                  options={[...sites.keys()]}
                  value={editingProfile.presetIds}
                  groupBy={(id) => sites.get(id)?.category ?? ''}
                  getOptionLabel={(id) => sites.get(id)?.name ?? id}
                  onChange={(_, presetIds) =>
                    handleUpdateExtra(editingProfile.id, (prev) => ({
                      ...prev,
                      presetIds,
                    }))
                  }
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label={biLocal('使用此出口的网站服务', 'Website Presets')}
                      placeholder={biLocal('搜索并勾选网站…', 'Search and select sites…')}
                    />
                  )}
                />

                <ListField
                  label={biLocal('附加自定义域名（逗号或换行分隔）', 'Custom Domains (comma or newline separated)')}
                  placeholder={biLocal('例如：shop.uk.tiktok.com, amazon.co.uk', 'e.g. shop.uk.tiktok.com, amazon.co.uk')}
                  values={editingProfile.customDomains}
                  update={(customDomains) =>
                    handleUpdateExtra(editingProfile.id, (prev) => ({
                      ...prev,
                      customDomains,
                    }))
                  }
                />

                <TextField
                  select
                  size="small"
                  value=""
                  label={biLocal('快捷绑定进程', 'Quick-Add Process')}
                  onChange={(event) =>
                    updateProcesses(editingProfile.id, [
                      ...editingProfile.processNames,
                      event.target.value,
                    ])
                  }
                >
                  {processPresets.map((name) => (
                    <MenuItem
                      key={name}
                      value={name}
                      disabled={editingProfile.processNames.some(
                        (p) => processKey(p) === processKey(name),
                      )}
                    >
                      {name}
                    </MenuItem>
                  ))}
                </TextField>

                <ListField
                  label={biLocal('绑定进程 / 指纹浏览器（逗号分隔）', 'Bound Processes / Browsers (comma-separated)')}
                  placeholder={
                    getSystem() === 'windows'
                      ? biLocal('例如：BitBrowser.exe, AdsPower Global.exe', 'e.g. BitBrowser.exe, AdsPower Global.exe')
                      : biLocal('例如：BitBrowser, AdsPower Global, Google Chrome', 'e.g. BitBrowser, AdsPower Global, Google Chrome')
                  }
                  values={editingProfile.processNames}
                  update={(names) =>
                    updateProcesses(editingProfile.id, names, true)
                  }
                  commit={() =>
                    updateProcesses(
                      editingProfile.id,
                      editingProfile.processNames,
                    )
                  }
                />
                  </>
                )}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button color="inherit" onClick={() => setEditingId(null)}>
                {biLocal('仅暂存', 'Keep Draft')}
              </Button>
              {onSaveAndApply ? (
                <Button
                  variant="contained"
                  disabled={!canApply}
                  onClick={() => {
                    setEditingId(null)
                    onSaveAndApply()
                  }}
                >
                  {biLocal('完成并应用', 'Done & Apply')}
                </Button>
              ) : (
                <Button variant="contained" onClick={() => setEditingId(null)}>
                  {biLocal('完成', 'Done')}
                </Button>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>

      <ExitSwapResumeDialog
        open={Boolean(swapResumeLineId)}
        line={allLines.find((l) => l.id === swapResumeLineId)}
        lockPause={
          swapResumeLineId
            ? (lockPauses.get(swapResumeLineId) ?? null)
            : null
        }
        onClose={() => setSwapResumeLineId(null)}
        onResumed={() => {
          setSwapResumeLineId(null)
          void mutateLockPauses()
        }}
      />
    </Stack>
  )
}
