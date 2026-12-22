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
import { ListField } from './extra-profiles-panel'
import { recordLineHealthSample } from './line-health-history'
import {
  nextProbeId,
  reportExitLatencyMs,
  useExitRoutes,
} from './line-status'
import {
  analyzePortPool,
  exportPortPoolAcceptancePng,
  type PoolLineAuditState,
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
  while (usedNames.has(`住宅端口 #${num}`)) num++
  const usedPorts = new Set<number>([
    config.localPort ?? 18100,
    ...config.extraProfiles.map((p) => p.localPort ?? 0),
  ])
  let port = Math.max(18101, ...usedPorts) + 1
  while (usedPorts.has(port) && port < 65535) port++
  return {
    id: `region-${Date.now().toString(36).slice(-4)}-${num}`,
    name: `住宅端口 #${num}`,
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
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'lock_issue' | PoolLineAuditState
  >('all')
  const [exportVerifiedOnly, setExportVerifiedOnly] = useState(false)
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
  const { byLineId: lockPauses } = useFixedIpLockPauses()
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

  const exportableLines = useMemo(
    () =>
      allLines.filter((line) => {
        if (!line.localPort || !isLineConfigured(line)) return false
        if (exportVerifiedOnly) {
          return (
            config.enabled &&
            line.enabled &&
            auditSummary.byLineId[line.id]?.state === 'independent'
          )
        }
        return config.enabled ? line.enabled : true
      }),
    [allLines, auditSummary.byLineId, config.enabled, exportVerifiedOnly],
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
      '实测出口偏离锁定基准，手动重试暂停该专线'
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
      showNotice.error(`「${line.name}」已强制暂停该专线联网`)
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
        note: `阻断未生效：${msg}`,
      })
      showNotice.error(`「${line.name}」阻断仍未生效：${msg}`)
    } finally {
      setRetryingLockLineId(null)
    }
  }

  const handleBatchAuditPool = async () => {
    if (dirty) {
      showNotice.warning('请先点击右上角「保存并应用」后再批量体检端口池')
      return
    }
    if (!config.enabled) {
      showNotice.warning('请先开启并保存固定专线总控，再批量体检端口池')
      return
    }
    const targets = allLines.filter((l) => l.enabled && isLineConfigured(l))
    if (!targets.length) {
      showNotice.warning('暂无已启用且配置完整的专线可检测')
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
                  ? `${lockEval.reason}（正在等待内核确认暂停）`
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
            const reason = report.summary || '未能获取出口 IP'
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
              note: `阻断未生效：${msg}`,
            })
          }
        }
      }
    }

    setFailedErrors(nextErrors)
    setBatchProgress(null)
    if (enforcementFailedCount > 0) {
      showNotice.error(
        `批量体检发现 ${enforcementFailedCount} 条专线出口偏离但阻断未生效，已移出已验清单，请立即点击重试阻断`,
      )
    } else if (failedCount > 0 || lockPausedCount > 0 || lockUnverifiedCount > 0) {
      const issues = [
        lockPausedCount > 0 ? `${lockPausedCount} 条锁定暂停` : '',
        lockUnverifiedCount > 0 ? `${lockUnverifiedCount} 条地区待核实` : '',
        failedCount > 0 ? `${failedCount} 条不可用` : '',
      ]
        .filter(Boolean)
        .join('、')
      showNotice.warning(
        `批量体检完成：${issues}，异常线路已移出已验清单`,
      )
    } else {
      showNotice.success(`已完成全部 ${targets.length} 条端口的出口纯净度与重复检测`)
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
        showNotice.success('已保存脱敏端口池购买验收单 PNG')
      }
    } catch (err) {
      showNotice.error(`导出验收单失败：${errorDetail(err)}`)
    } finally {
      setExportingReport(false)
    }
  }

  const quickFingerprintRaw = useMemo(() => {
    return exportableLines
      .map((line) => {
        const user = line.localPortUsername?.trim() ?? ''
        const pass = line.localPortPassword ?? ''
        return user && pass
          ? `127.0.0.1:${line.localPort}:${user}:${pass}`
          : `127.0.0.1:${line.localPort}`
      })
      .join('\n')
  }, [exportableLines])

  const quickFingerprintPreview = useMemo(() => {
    if (showExportPasswords) return quickFingerprintRaw
    return exportableLines
      .map((line) => {
        const user = line.localPortUsername?.trim() ?? ''
        const pass = line.localPortPassword ?? ''
        return user && pass
          ? `127.0.0.1:${line.localPort}:${user}:••••••`
          : `127.0.0.1:${line.localPort}`
      })
      .join('\n')
  }, [exportableLines, quickFingerprintRaw, showExportPasswords])

  const hasExportPasswords = useMemo(
    () =>
      exportableLines.some(
        (line) =>
          Boolean(line.localPortUsername?.trim()) &&
          Boolean(line.localPortPassword),
      ),
    [exportableLines],
  )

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
    const auth =
      line.localPortUsername?.trim() && line.localPortPassword
        ? `${encodeURIComponent(line.localPortUsername.trim())}:${encodeURIComponent(line.localPortPassword)}@`
        : ''
    if (line.localPort) {
      const host =
        line.localPortAllowLan && primaryLanIp ? primaryLanIp : '127.0.0.1'
      const uri = `socks5://${auth}${host}:${line.localPort}`
      void writeText(uri).then(() => showNotice.success(`已复制 ${uri}`))
      return
    }
    if (line.residential.server.trim()) {
      const resAuth = line.residential.username?.trim()
        ? `${encodeURIComponent(line.residential.username.trim())}:${encodeURIComponent(line.residential.password ?? '')}@`
        : ''
      const uri = `${line.residential.proxyType}://${resAuth}${line.residential.server.trim()}:${line.residential.port}`
      void writeText(uri).then(() => showNotice.success('已复制住宅代理地址'))
    }
  }

  const handleQuickCsvExport = async () => {
    if (!exportableLines.length) {
      showNotice.warning('暂无可导出的独立端口')
      return
    }
    const header =
      'name,protocol,host,port,username,password,residential_server'
    const esc = (v: string) =>
      /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
    const csv = [
      header,
      ...exportableLines.map((line) =>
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
    try {
      const path = await saveDialog({
        defaultPath: 'anchor-ip-port-pool.csv',
        filters: [{ name: 'CSV File', extensions: ['csv'] }],
      })
      if (path) {
        await writeTextFile(path, csv)
        showNotice.success(`已导出 ${exportableLines.length} 条端口到 CSV`)
      }
    } catch (err) {
      showNotice.error(`导出 CSV 失败：${errorDetail(err)}`)
    }
  }

  const handlePasteExtraResidential = async (id: string) => {
    try {
      const text = await readText()
      const parsed = parseProxyEndpointString(text)
      if (!parsed) {
        showNotice.error('未能识别剪贴板内容，支持 IP:端口:用户:密码 或 socks5:// 链接')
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
      showNotice.success(`已解析并填充住宅代理：${parsed.server}:${parsed.port}`)
    } catch {
      showNotice.error('读取剪贴板失败')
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
      : '尚未配置代理地址'
  }, [primaryLanIp, selectedLine])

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
          <span className="v2-badge v2-badge-amber">总控已关 · 0 监听</span>
        ) : totalIssueCount > 0 ? (
          <span className="v2-badge v2-badge-rose">
            {totalIssueCount} 项异常/暂停
          </span>
        ) : (
          <span className="v2-badge v2-badge-emerald">
            {auditSummary.uniqueExitCount} 独立出口
          </span>
        )}
        <span>{activePortsCount} 端口运行</span>
        {primaryLanIp && <span>LAN {primaryLanIp}</span>}
      </div>

      {/* Top 3-Card V2 KPI Strip (desktop / regular viewports) */}
      <div className="v2-kpi-grid port-pool-kpi-grid">
        <div className="v2-kpi-card">
          <div className="v2-kpi-label">
            <span>运行中独立端口</span>
            <span
              className={
                activePortsCount > 0
                  ? 'v2-badge v2-badge-emerald'
                  : 'v2-badge v2-badge-amber'
              }
            >
              {config.enabled ? '总控已启' : '总控已关 · 未监听'}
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
                showNotice.success(`已复制本机局域网 IP：${primaryLanIp}`),
              )
            }
          }}
        >
          <div className="v2-kpi-label">
            <span>局域网共享（ProxyCat）</span>
            <span className="v2-badge v2-badge-cyan">
              <LanRounded sx={{ fontSize: 12 }} />
              {primaryLanIp ? '点击复制 IP' : '本机仅回环'}
            </span>
          </div>
          <div className="v2-kpi-value" style={{ fontSize: 18 }}>
            {lanPortsCount} 端口{primaryLanIp ? ` · ${primaryLanIp}` : ''}
          </div>
        </div>

        <div className="v2-kpi-card">
          <div className="v2-kpi-label">
            <span>独立出口与稳定度</span>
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
                ? '总控关闭 · 未监听'
                : auditSummary.lockIssueCount > 0
                  ? `${auditSummary.lockIssueCount} 条锁定异常`
                  : auditSummary.duplicateGroupCount > 0
                    ? `${auditSummary.duplicateGroupCount} 组重复出口`
                    : auditSummary.lockPausedCount > 0
                      ? `${auditSummary.lockPausedCount} 条锁定暂停`
                      : auditSummary.failedCount > 0
                        ? `${auditSummary.failedCount} 条不可用`
                        : auditSummary.driftedCount > 0
                          ? `${auditSummary.driftedCount} 条有变化`
                          : auditSummary.tested === 0
                            ? '尚未检测'
                            : auditSummary.stableCount === auditSummary.tested
                              ? '观察期内稳定'
                              : `${auditSummary.observingCount} 条观察中`}
            </span>
          </div>
          <div className="v2-kpi-value" style={{ fontSize: 18 }}>
            {auditSummary.uniqueExitCount} 独立出口 · {auditSummary.stableCount} 稳定 / {auditSummary.total}
          </div>
        </div>
      </div>

      {!config.enabled && (
        <Alert severity="warning" sx={{ py: 0.4, borderRadius: 2 }}>
          全部专线总控当前已关闭，本地独立端口均处于「未监听」状态（仅展示已保存配置与历史检测）。开启右上角「全部专线」并保存后即可恢复监听与扫码接入。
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
                {retryingLockLineId ? '正在重试…' : '立即重试阻断'}
              </Button>
            ) : undefined
          }
        >
          检测到 {lockIssueLines.length} 条专线存在锁定异常（
          {lockIssueLines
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
            .join('；')}
          ），已自动移出「仅独立已验」导出清单。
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
          为 AdsPower / 比特浏览器 / 手机局域网分配一账号一端口，支持一键批量验重、五项纯净度与脱敏验收单导出。
        </Typography>
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant="contained"
            startIcon={<PlaylistAddRounded />}
            onClick={onOpenBatchImport}
          >
            + 批量粘贴住宅 IP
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
              ? `批量体检 ${batchProgress.done}/${batchProgress.total}`
              : '一键体检全部端口'}
          </Button>
          <Button
            size="small"
            variant="outlined"
            loading={exportingReport}
            startIcon={<ImageOutlined fontSize="small" />}
            onClick={() => void handleExportAcceptancePng()}
          >
            验收单 PNG
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<DownloadRounded fontSize="small" />}
            onClick={() =>
              onOpenBatchExport({
                verifiedOnly: exportVerifiedOnly,
                allowedLineIds: exportVerifiedOnly
                  ? exportableLines.map((l) => l.id)
                  : undefined,
              })
            }
          >
            导出清单
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<AddRounded />}
            onClick={handleAddSingle}
          >
            单条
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
                    ? `总控已关闭 · 0 条监听中（共 ${auditSummary.total} 条配置）`
                    : `${auditSummary.total} 条专线 · ${auditSummary.available} 条可用 · ${auditSummary.uniqueExitCount} 个独立出口`}
                  {config.enabled && auditSummary.duplicateGroupCount > 0
                    ? ` · ${auditSummary.duplicateGroupCount} 组重复`
                    : ''}
                  {config.enabled &&
                  auditSummary.failedCount +
                    auditSummary.lockPausedCount +
                    auditSummary.lockIssueCount >
                    0
                    ? ` · ${auditSummary.failedCount + auditSummary.lockPausedCount + auditSummary.lockIssueCount} 条异常`
                    : ''}
                </Typography>
                <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {(
                    [
                      ['all', `全部 (${auditSummary.total})`],
                      [
                        'independent',
                        `独立可用 (${auditSummary.available - auditSummary.duplicateLineCount})`,
                      ],
                      ['duplicate', `重复出口 (${auditSummary.duplicateLineCount})`],
                      ...(auditSummary.lockIssueCount > 0
                        ? ([
                            [
                              'lock_issue',
                              `锁定异常 (${auditSummary.lockIssueCount})`,
                            ],
                          ] as const)
                        : []),
                      ...(auditSummary.lockPausedCount > 0
                        ? ([
                            [
                              'lock_paused',
                              `锁定暂停 (${auditSummary.lockPausedCount})`,
                            ],
                          ] as const)
                        : []),
                      ['failed', `不可用 (${auditSummary.failedCount})`],
                      ['untested', `未检测 (${auditSummary.untestedCount})`],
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
                placeholder="搜索端口、专线名称、地区或出口 IP…"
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
                    <TableCell sx={{ fontWeight: 700, px: 1, width: 58, whiteSpace: 'nowrap' }}>
                      启用
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      专线
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      端口
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}>
                      实测出口
                    </TableCell>
                    <TableCell
                      className="port-pool-col-hide-narrow"
                      sx={{ fontWeight: 700, px: 1, whiteSpace: 'nowrap' }}
                    >
                      稳定度
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{ fontWeight: 700, px: 1, width: 96, whiteSpace: 'nowrap' }}
                    >
                      操作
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
                          onClick={(e) => e.stopPropagation()}
                          sx={{ py: 0.9, px: 1 }}
                        >
                          {isMain ? (
                            <Tooltip title="主专线跟随顶栏总开关；点击右侧编辑可修改主专线">
                              <Chip
                                size="small"
                                label={
                                  config.enabled && isLineConfigured(line)
                                    ? '总控开'
                                    : isLineConfigured(line)
                                      ? '总控关'
                                      : '未配置'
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
                                ? '免VPS'
                                : line.useThreeHop
                                  ? '三跳'
                                  : '直连VPS'}
                            </span>
                            {isMain && (
                              <span className="v2-badge v2-badge-amber">
                                主专线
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
                                  label={line.localPortAllowLan ? 'LAN' : '本机'}
                                  sx={{ height: 17, fontSize: 10 }}
                                />
                                {hasAuth && (
                                  <Tooltip title="已启用端口账密认证">
                                    <LockOutlined
                                      sx={{ fontSize: 13, color: 'text.secondary' }}
                                    />
                                  </Tooltip>
                                )}
                              </Stack>
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              仅规则
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell sx={{ py: 0.9, px: 1, minWidth: 140 }}>
                          {auditRow?.state === 'failed' ? (
                            <Stack spacing={0.25}>
                              <Tooltip title={auditRow.error || '连接检测失败'}>
                                <Chip
                                  size="small"
                                  color="error"
                                  label="不可用"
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
                                    label="未监听"
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : auditRow?.state ===
                                  'lock_enforcement_failed' ? (
                                  <Tooltip title={auditRow.error || '内核暂停失败，请重试'}>
                                    <Chip
                                      size="small"
                                      color="error"
                                      label="阻断未生效"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleRetryPauseForLine(line)
                                      }}
                                      sx={{ height: 18, fontSize: 10, cursor: 'pointer' }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_mismatch' ? (
                                  <Tooltip title={auditRow.error || '实测出口与锁定条件不符'}>
                                    <Chip
                                      size="small"
                                      color="error"
                                      label="出口不符"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleRetryPauseForLine(line)
                                      }}
                                      sx={{ height: 18, fontSize: 10, cursor: 'pointer' }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_unverified' ? (
                                  <Tooltip title={auditRow.error || '本次探测未返回地区，待核实'}>
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      color="warning"
                                      label="地区待核实"
                                      sx={{ height: 18, fontSize: 10 }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'lock_paused' ? (
                                  <Chip
                                    size="small"
                                    color="error"
                                    label="锁定暂停"
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : auditRow?.state === 'duplicate' ? (
                                  <Tooltip
                                    title={`与 ${auditRow.duplicatePeerNames.join('、')} 共用同一公网出口`}
                                  >
                                    <Chip
                                      size="small"
                                      color="error"
                                      label={`与 ${auditRow.duplicatePeerNames[0]} 重复`}
                                      sx={{ height: 18, fontSize: 10 }}
                                    />
                                  </Tooltip>
                                ) : auditRow?.state === 'independent' ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    color="success"
                                    label="独立"
                                    sx={{ height: 18, fontSize: 10 }}
                                  />
                                ) : !purity.confirmed ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    color="warning"
                                    label="单源待验"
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
                                label="待实测"
                                sx={{ height: 18, fontSize: 10, alignSelf: 'flex-start' }}
                              />
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="warning.main">
                              待配置住宅 IP
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell
                          className="port-pool-col-hide-narrow"
                          sx={{ py: 0.9, px: 1, whiteSpace: 'nowrap' }}
                        >
                          <Tooltip title={stability?.label ?? '尚未检测'}>
                            <Chip
                              size="small"
                              variant={
                                stability?.state === 'lock_violated'
                                  ? 'filled'
                                  : 'outlined'
                              }
                              color={stability?.color ?? 'default'}
                              label={stability?.shortLabel ?? '尚未检测'}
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
                                  ? '实测出口 IP 与五项纯净度'
                                  : '保存并启用后可实测'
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
                          <Tooltip title="编辑专线详情">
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
                          <Tooltip title="更多操作">
                            <IconButton
                              size="small"
                              aria-label="更多操作"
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
                    <ListItemText>复制代理地址</ListItemText>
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
                    <ListItemText>浏览器验证真实出口</ListItemText>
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
                    <ListItemText>终端 / Claude 防封套件</ListItemText>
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
                    <ListItemText>多设备扫码与覆写导出</ListItemText>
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
                          <ListItemText>删除此附加专线</ListItemText>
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
                    快捷接入 · {selectedLine.name}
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
                    label="同 Wi-Fi 局域网端口"
                    onClick={() => setQrMode('lan')}
                    sx={{ flex: 1 }}
                  />
                  <Chip
                    size="small"
                    color={effectiveQrMode === 'residential' ? 'primary' : 'default'}
                    variant={
                      effectiveQrMode === 'residential' ? 'filled' : 'outlined'
                    }
                    label="直连住宅节点"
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
                        ? '总控已关闭，本地端口未监听，暂不提供即时局域网扫码接入'
                        : '当前专线未启用，启用并保存后可扫码接入'}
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
                          iPhone 小火箭扫码即可接入同出口（二维码含连接凭据）
                        </Typography>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => setQrExpanded(false)}
                          sx={{ mt: 0.25, fontSize: 11.5 }}
                        >
                          收起二维码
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
                          展开小火箭扫码二维码
                        </Button>
                        <Typography variant="caption" color="text.secondary">
                          默认收起，避免演示或截图时带出连接凭据
                        </Typography>
                      </Stack>
                    )
                  ) : (
                    <Typography variant="caption" color="text.secondary" sx={{ py: 3 }}>
                      填写住宅代理地址后自动生成扫码二维码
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
                      ? `${selectedEndpointText}（未监听）`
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
                        ? '预配置清单（端口未监听）'
                        : '指纹浏览器批量导出（AdsPower / 比特）'}
                    </Typography>
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                      {hasExportPasswords && (
                        <Tooltip
                          title={
                            showExportPasswords
                              ? '隐藏预览中的密码'
                              : '临时显示完整密码（15 秒后自动遮挡）'
                          }
                        >
                          <IconButton
                            size="small"
                            aria-label={
                              showExportPasswords ? '隐藏预览密码' : '显示预览密码'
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
                            仅独立已验
                          </Typography>
                        }
                      />
                    </Stack>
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
                      (exportVerifiedOnly
                        ? !config.enabled
                          ? '总控已关闭，暂无正在监听且已验通过的独立出口。'
                          : '暂无已实测通过且无重复的独立出口，请先点击「一键体检全部端口」。'
                        : '暂无已配置独立端口的专线，请先在上方点击「+ 批量粘贴住宅 IP」。')}
                  </Box>
                  {hasExportPasswords && (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', mt: 0.4, fontSize: 10.5 }}
                    >
                      预览默认遮挡密码；点击「复制」或「导出 .CSV」将输出完整账号密码。
                    </Typography>
                  )}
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
                          `已复制 ${exportableLines.length} 条${!config.enabled ? '预配置' : ''}代理${hasExportPasswords ? '（含明文密码）' : ''}`,
                        ),
                      )
                    }
                  >
                    复制 {exportableLines.length} 条
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={!exportableLines.length}
                    onClick={() => void handleQuickCsvExport()}
                  >
                    导出 .CSV
                  </Button>
                </Stack>
                <Button
                  size="small"
                  variant="text"
                  endIcon={<OpenInNewRounded fontSize="inherit" />}
                  onClick={() => void navigate('/resources?cat=fingerprint')}
                  sx={{ justifyContent: 'space-between', px: 0.75, fontSize: 12 }}
                >
                  需要指纹浏览器？查看 AdsPower 推荐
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
                  编辑附加专线 · {editingProfile.name}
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
                <Tab value="chain" label="1. 链路与代理" />
                <Tab value="port" label="2. 端口与安全" />
                <Tab value="binding" label="3. 网站与进程绑定" />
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
                    label="专线名称"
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
                    label="链路模式"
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
                    <MenuItem value="novps">免 VPS 极简两跳（订阅 → 住宅 IP）</MenuItem>
                    <MenuItem value="three">三跳白名单（订阅 → VPS → 住宅 IP）</MenuItem>
                    <MenuItem value="direct_vps">直连跳板两跳（本机 → VPS → 住宅 IP）</MenuItem>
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
                    粘贴解析住宅 IP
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
                        跳板 VPS
                      </Typography>
                      <Button
                        size="small"
                        onClick={() => onOpenVps(editingProfile.id, 'deploy')}
                      >
                        一键部署 VPS
                      </Button>
                      <Button
                        size="small"
                        onClick={() => onOpenVps(editingProfile.id, 'maintain')}
                      >
                        VPS 运维
                      </Button>
                    </Stack>
                    <Grid container spacing={1.25}>
                      <Grid size={{ xs: 4, sm: 2 }}>
                        <TextField
                          select
                          size="small"
                          fullWidth
                          label="协议"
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
                          label="跳板地址"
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
                          label="端口"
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
                          label="用户"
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
                          label="密码"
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
                      label="住宅协议"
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
                      label="静态住宅 IP"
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
                      label="住宅端口"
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
                      label="住宅用户"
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
                      label="住宅密码"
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
                      label="使用此出口的网站服务"
                      placeholder="搜索并勾选网站…"
                    />
                  )}
                />

                <ListField
                  label="附加自定义域名（逗号或换行分隔）"
                  placeholder="例如：shop.uk.tiktok.com, amazon.co.uk"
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
                  label="快捷绑定进程"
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
                  label="绑定进程 / 指纹浏览器（逗号分隔）"
                  placeholder={
                    getSystem() === 'windows'
                      ? '例如：BitBrowser.exe, AdsPower Global.exe'
                      : '例如：BitBrowser, AdsPower Global, Google Chrome'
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
                仅暂存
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
                  完成并应用
                </Button>
              ) : (
                <Button variant="contained" onClick={() => setEditingId(null)}>
                  完成
                </Button>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>
    </Stack>
  )
}
