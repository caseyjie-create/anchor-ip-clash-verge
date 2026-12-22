import {
  AutoFixHighRounded,
  BoltRounded,
  BuildRounded,
  CheckCircleOutlineRounded,
  CloudDownloadRounded,
  CloseRounded,
  ContentCopyRounded,
  ContentPasteGoRounded,
  DevicesRounded,
  ExtensionRounded,
  ImportExportRounded,
  OpenInNewRounded,
  PlayArrowRounded,
  RefreshRounded,
  SaveRounded,
  SearchRounded,
  SecurityRounded,
  TerminalRounded,
  VisibilityOffRounded,
  VisibilityRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
  alpha,
} from '@mui/material'
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  useBlocker,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router'
import useSWR, { useSWRConfig } from 'swr'

import { BasePage } from '@/components/base'
import { BackupBundleModal } from '@/components/fixed-ip/backup-bundle-modal'
import { BatchResidentialModal } from '@/components/fixed-ip/batch-residential-modal'
import { ChainDiagnosticPanel } from '@/components/fixed-ip/chain-diagnostic-panel'
import { CliGuardModal } from '@/components/fixed-ip/cli-guard-modal'
import {
  recordExitIpObservation,
  useExitDriftSummary,
} from '@/components/fixed-ip/exit-drift-history'
import { ExitFamilyCheck } from '@/components/fixed-ip/exit-family-check'
import { evaluateExitLock } from '@/components/fixed-ip/exit-lock'
import { ListField } from '@/components/fixed-ip/extra-profiles-panel'
import { useEntryGeneration } from '@/components/fixed-ip/first-hop-history'
import {
  autoHopNode,
  duplicateEntryNames,
  entryRegions,
  firstHopIssue,
  poolMatches,
  type EntrySelection,
} from '@/components/fixed-ip/first-hop-options'
import { FirstHopPicker } from '@/components/fixed-ip/first-hop-picker'
import { protectionLabel } from '@/components/fixed-ip/line-evidence'
import { recordLineHealthSample } from '@/components/fixed-ip/line-health-history'
import {
  exitSampleKey,
  nextProbeId,
  reportExitLatencyMs,
  sampleEntry,
  lineTarget,
  memberName,
  useLineVerdict,
  resolveEntry,
  useExitRoutes,
  useSampleExpired,
} from '@/components/fixed-ip/line-status'
import { LineVerdict } from '@/components/fixed-ip/line-verdict'
import { LocalBridgeModal } from '@/components/fixed-ip/local-bridge-modal'
import {
  LocalPortField,
  MonitorToggle,
} from '@/components/fixed-ip/local-ports'
import { MultiDeviceExportModal } from '@/components/fixed-ip/multi-device-export-modal'
import { NodeQuality } from '@/components/fixed-ip/node-quality'
import { PortPoolWorkspace } from '@/components/fixed-ip/port-pool-workspace'
import { ProtectionChoice } from '@/components/fixed-ip/protection-choice'
import {
  isPuritySnapshotValidForLine,
  lineEndpointFingerprint,
  saveCachedPurity,
  useCachedPurity,
} from '@/components/fixed-ip/purity-cache'
import { RouteChangeAuditDialog } from '@/components/fixed-ip/route-change-audit-dialog'
import { RoutingScenes } from '@/components/fixed-ip/routing-scenes'
import { RuleCatalog } from '@/components/fixed-ip/rule-catalog'
import { useFixedIpLockPauses } from '@/components/fixed-ip/use-lock-pauses'
import { VpsDeployModal } from '@/components/fixed-ip/vps-deploy-modal'
import { VpsMaintainModal } from '@/components/fixed-ip/vps-maintain-modal'
import { RouteLocationEditor } from '@/components/home/route-locations'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import {
  auditFixedIpChange,
  diagnoseFixedIpChain,
  fixFixedIpLeakSettings,
  getFixedIpConfig,
  getExitRoutes,
  getFixedIpDiagnostics,
  getFixedIpPresetCatalog,
  getProxyView,
  importProfile,
  patchProfilesConfig,
  previewFixedIpYaml,
  restartCore,
  saveFixedIpConfig,
  type FixedIpChainReport,
  type FixedIpConfig,
  type FixedIpDiagnostics,
  type FixedIpRouteProfile,
  type HopProxyType,
  type PresetCatalogResponse,
  type ProtectedRouteImpact,
  type VpsDeployResult,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'
import getSystem from '@/utils/get-system'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'
import {
  editProcessBindings,
  processKey,
  resolveProcessBindings,
} from '@/utils/process-bindings'
import { poolLabel, regionLabel } from '@/utils/proxy-region'

import ResourcesPage from './resources'
import '@/components/fixed-ip/line-guide.scss'

const GUIDE = [
  { id: 'airport', title: '选择入口' },
  { id: 'vps', title: '跳板 VPS' },
  { id: 'residential', title: '固定出口' },
  { id: 'scope', title: '选择范围' },
  { id: 'review', title: '确认启用' },
] as const

const DEFAULT_CONFIG: FixedIpConfig = {
  localPortAllowLan: false,
  enabled: false,
  useThreeHop: true,
  skipVpsHop: false,
  firstHopTarget: 'PROXY',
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
  blockQuic: true,
  blockAnthropicIpv6: true,
  presetIds: [
    'openai',
    'claude',
    'gemini',
    'twitter',
    'instagram',
    'facebook',
    'tiktok',
    'cf',
    'risk_guard',
    'ipcheck',
  ],
  customDomains: [],
  processNames: [],
  excludedDomains: [],
  extraProfiles: [],
}

const PRESET_SOURCE_LABEL = {
  remote: '云端规则',
  cache: '本地缓存',
  embedded: '内置规则',
} as const

const parseCustomDomainLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

const FixedIpPage = () => {
  const { current: currentProfile } = useProfiles()
  const navigate = useNavigate()
  const [resource, setResource] = useState<'airport' | 'vps' | 'residential'>()
  const [searchParams, setSearchParams] = useSearchParams()
  const { state, key: locationKey } = useLocation()
  const tab = searchParams.get('tab')
  const subTab =
    tab === 'rules' || tab === 'apps' || tab === 'multi' || tab === 'preview'
      ? tab
      : 'nodes'
  const { mutate: publishSample } = useSWRConfig()
  const { indicator: proxyOn } = useSystemProxyState()
  const [confirmRepair, setConfirmRepair] = useState(false)
  const sectionRef = useRef<HTMLDivElement>(null)
  const requestedStep = searchParams.get('step')
  const [entryDraft, setEntryDraft] = useState<EntrySelection | undefined>(
    () => {
      const candidate: EntrySelection | undefined = state?.entryDraft
      if (
        (requestedStep === 'airport' || requestedStep === 'review') &&
        typeof candidate?.firstHopTarget === 'string' &&
        (candidate.firstHopRegion === undefined ||
          typeof candidate.firstHopRegion === 'string') &&
        (candidate.firstHopPool === undefined ||
          (Array.isArray(candidate.firstHopPool) &&
            candidate.firstHopPool.length > 0 &&
            candidate.firstHopPool.every(
              (item) =>
                typeof item?.region === 'string' &&
                Array.isArray(item.nodes) &&
                item.nodes.every((name) => typeof name === 'string'),
            )))
      ) {
        return {
          firstHopTarget: candidate.firstHopTarget,
          firstHopRegion: candidate.firstHopRegion,
          firstHopPool: candidate.firstHopPool,
        }
      }
    },
  )
  useEffect(() => {
    if (entryDraft && state?.entryDraft)
      setSearchParams(searchParams, { replace: true })
  }, [entryDraft, searchParams, setSearchParams, state])
  useEffect(() => {
    sectionRef.current?.closest('.base-container > section')?.scrollTo(0, 0)
  }, [subTab, requestedStep])
  const [localDraft, setLocalDraft] = useState<FixedIpConfig | null>(null)
  const [localCustomDomainsText, setLocalCustomDomainsText] = useState<
    string | null
  >(null)
  const [saving, setSaving] = useState(false)
  const [fixingLeak, setFixingLeak] = useState(false)
  const [diagnosing, setDiagnosing] = useState(false)
  const [selectedCheck, setSelectedCheck] = useState(
    searchParams.get('line') ??
      (searchParams.get('diag') === '1' ? 'main' : null),
  )
  const resultRef = useRef<HTMLDivElement>(null)
  const [lastReport, setLastReport] = useState<{
    id: string
    report: FixedIpChainReport
    checkedAt: number
    generation: number
    revision: string
  } | null>(null)
  const [showVpsPwd, setShowVpsPwd] = useState(false)
  const [showResPwd, setShowResPwd] = useState(false)
  const presetSearch = searchParams.get('q') ?? ''
  const setPresetSearch = (query: string) => {
    const params = new URLSearchParams(searchParams)
    if (query) params.set('q', query)
    else params.delete('q')
    setSearchParams(params, { replace: true })
  }
  const [refreshingPresets, setRefreshingPresets] = useState(false)
  const [preview, setPreview] = useState<{
    draft: FixedIpConfig
    locationKey: string
    text: string | null
  }>()
  const [vpsProfileId, setVpsProfileId] = useState<string>()
  const [deployModalOpen, setDeployModalOpen] = useState(false)
  const [maintainModalOpen, setMaintainModalOpen] = useState(false)
  const [backupModalOpen, setBackupModalOpen] = useState(false)
  const [cliGuardLine, setCliGuardLine] = useState<FixedIpRouteProfile | null>(
    null,
  )
  const [multiDeviceLine, setMultiDeviceLine] =
    useState<FixedIpRouteProfile | null>(null)
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [batchInitialTab, setBatchInitialTab] = useState<'import' | 'export'>(
    'import',
  )
  const [batchExportFilter, setBatchExportFilter] = useState<{
    verifiedOnly?: boolean
    allowedLineIds?: string[]
  }>({})
  const [quickSubUrl, setQuickSubUrl] = useState('')
  const [importingSub, setImportingSub] = useState(false)
  const autoDiagTriggeredRef = useRef(false)
  const [localBridgeOpen, setLocalBridgeOpen] = useState(false)
  const [changeArchOpen, setChangeArchOpen] = useState(false)
  const [leakShieldsExpanded, setLeakShieldsExpanded] = useState(false)
  const [pendingAudit, setPendingAudit] = useState<{
    action: 'apply' | 'verify' | 'store'
    scene?: FixedIpConfig
    impacts: ProtectedRouteImpact[]
    auditError?: string
  } | null>(null)
  const effectiveBackupOpen =
    backupModalOpen || searchParams.get('restore') === '1'
  const effectiveBatchOpen = batchModalOpen || searchParams.get('batch') === '1'
  const closeBackupModal = () => {
    setBackupModalOpen(false)
    if (searchParams.has('restore')) {
      const next = new URLSearchParams(searchParams)
      next.delete('restore')
      setSearchParams(next, { replace: true })
    }
  }
  const closeBatchModal = () => {
    setBatchModalOpen(false)
    if (searchParams.has('batch')) {
      const next = new URLSearchParams(searchParams)
      next.delete('batch')
      setSearchParams(next, { replace: true })
    }
  }

  const { data: savedConfig, mutate: mutateConfig, error: configError } =
    useSWR<FixedIpConfig>('getFixedIpConfig', getFixedIpConfig, {
      revalidateOnFocus: false,
    })
  const { byLineId: lockPauses } = useFixedIpLockPauses()

  const {
    data: presetCatalog,
    mutate: mutatePresetCatalog,
    error: presetError,
  } = useSWR<PresetCatalogResponse>(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )

  const isWindows = getSystem() === 'windows'

  const processPresets = useMemo(() => {
    const names = new Map<string, string>()
    for (const category of presetCatalog?.categories ?? []) {
      for (const item of category.items) {
        for (const rawName of item.processNames ?? []) {
          const name = isWindows
            ? rawName
            : rawName.replace(/\.exe$/i, '')
          if (name && !/[\\/:,|?*"<>]/.test(name))
            names.set(name.toLowerCase(), name)
        }
      }
    }
    return [...names.values()]
  }, [isWindows, presetCatalog])
  const presets = useMemo(
    () =>
      (presetCatalog?.categories ?? [])
        .map((category) => ({
          ...category,
          items: category.items.filter(
            (item) => item.domains.length || item.cidrs?.length,
          ),
        }))
        .filter((category) => category.items.length),
    [presetCatalog],
  )

  const { data: diagnostics, mutate: mutateDiagnostics } =
    useSWR<FixedIpDiagnostics>('getFixedIpDiagnostics', getFixedIpDiagnostics, {
      revalidateOnFocus: true,
    })

  const { data: proxyView, mutate: mutateProxyView } = useSWR(
    ['getProxyView'],
    getProxyView,
    {
      revalidateOnFocus: true,
      refreshInterval: subTab === 'nodes' || subTab === 'multi' ? 15000 : 0,
    },
  )

  const { data: exitRoutes, mutate: refreshExitRoutes } = useExitRoutes(true)
  const [qualityRegion, setQualityRegion] = useState('')
  const hasAirportNodes = Object.values(proxyView?.records ?? {}).some(
    autoHopNode,
  )

  const requestedMode = searchParams.get('mode')
  const modeDiffersFromSaved = Boolean(
    (requestedMode === 'novps' || requestedMode === 'three') &&
      savedConfig &&
      (!savedConfig.useThreeHop ||
        savedConfig.skipVpsHop !== (requestedMode === 'novps')),
  )
  const baseline = useMemo(() => {
    const resolved = resolveProcessBindings(savedConfig ?? DEFAULT_CONFIG)
    const withEntry = entryDraft
      ? { ...resolved, ...entryDraft, useThreeHop: true }
      : resolved
    if (requestedMode === 'novps' || requestedMode === 'three') {
      return {
        ...withEntry,
        useThreeHop: true,
        skipVpsHop: requestedMode === 'novps',
      }
    }
    return withEntry
  }, [savedConfig, entryDraft, requestedMode])
  const draft = localDraft ?? baseline
  const configured = !!savedConfig && isLineConfigured(savedConfig)
  const activeGuide = useMemo(
    () => (draft.skipVpsHop ? GUIDE.filter((g) => g.id !== 'vps') : [...GUIDE]),
    [draft.skipVpsHop],
  )
  const step = requestedStep
    ? (activeGuide.find(({ id }) => id === requestedStep)?.id ?? 'all')
    : 'all'
  const index = activeGuide.findIndex(({ id }) => id === step)
  const goToStep = (id: string) => {
    if (
      (requestedMode === 'novps' || requestedMode === 'three') &&
      localDraft === null
    ) {
      setLocalDraft(baseline)
    }
    setSearchParams({ step: id }, { replace: true })
  }
  const customDomainsText =
    localCustomDomainsText ?? draft.customDomains.join('\n')
  const dirty =
    !!entryDraft ||
    localDraft !== null ||
    localCustomDomainsText !== null ||
    modeDiffersFromSaved
  const yamlPreview =
    preview?.draft === draft && preview.locationKey === locationKey
      ? preview.text
      : undefined

  useEffect(() => {
    if (subTab !== 'preview' || !savedConfig) return
    let cancelled = false
    void previewFixedIpYaml(draft)
      .then((text) => {
        if (!cancelled) setPreview({ draft, locationKey, text })
      })
      .catch(() => {
        if (!cancelled) setPreview({ draft, locationKey, text: null })
      })
    return () => {
      cancelled = true
    }
  }, [draft, subTab, savedConfig, locationKey])

  const guided =
    (subTab === 'nodes' && index >= 0) ||
    ['scope', 'review'].includes(requestedStep ?? '')
  const updateDraft = useCallback(
    (updater: (prev: FixedIpConfig) => FixedIpConfig) => {
      setLastReport(null)
      setLocalDraft((prev) => updater(prev ?? baseline))
    },
    [baseline],
  )

  const updateProcesses = (id: string, names: string[], editing = false) =>
    updateDraft((prev) => editProcessBindings(prev, id, names, editing))

  const jumpToResource = setResource
  const handleRunDiagnostics = useCallback(
    async (subject = savedConfig, id = 'main') => {
      setDiagnosing(true)
      setLastReport(null)
      let key: ReturnType<typeof exitSampleKey> = null
      const startedAt = Date.now()
      const probeId = nextProbeId('diag')
      try {
        const target = configuredLines(subject).find((l) => l.id === id)
        const outbound = lineTarget(subject, id)
        if (!target || !outbound) throw new Error('请先保存并启用所选专线')
        const [routes, freshView] = await Promise.all([
          getExitRoutes(),
          mutateProxyView().catch(() => proxyView),
        ])
        await publishSample('getExitRoutes', routes, { revalidate: false })
        const effectiveView = freshView ?? proxyView
        key = exitSampleKey(
          subject,
          {
            port: target.localPort,
            profileId: id === 'main' ? undefined : id,
            outbound,
          },
          routes.revision,
          sampleEntry(outbound, routes, effectiveView),
        )
        const report = await diagnoseFixedIpChain(id, routes.revision)
        const checkedNow = Date.now()
        setLastReport({
          id,
          report,
          checkedAt: checkedNow,
          generation: key?.[7] ?? 0,
          revision: routes.revision,
        })
        const intel = report.exitIntel
        const loc = intel
          ? [intel.country, intel.city].filter(Boolean).join(' · ')
          : ''
        const exitLatencyMs = reportExitLatencyMs(report)
        const lockEval = intel?.confirmed
          ? evaluateExitLock(target, {
              exitIp: intel.exitIp,
              confirmed: true,
              location: loc || undefined,
              startedAt,
              checkedAt: checkedNow,
            })
          : null
        recordLineHealthSample(id, {
          probeId,
          ts: checkedNow,
          ok: report.overallOk && !lockEval?.violated,
          kind: lockEval?.violated
            ? 'drift'
            : report.overallOk
              ? 'ok'
              : 'fail',
          latencyMs: exitLatencyMs,
          exitIp: intel?.confirmed ? intel.exitIp : undefined,
          note: lockEval?.violated
            ? `${lockEval.reason}（正在等待内核确认暂停）`
            : report.overallOk
              ? undefined
              : report.summary,
        })
        if (intel) {
          saveCachedPurity(id, intel, lineEndpointFingerprint(target))
          if (intel.confirmed) {
            recordExitIpObservation(id, intel.exitIp, loc || undefined)
          }
        }
        if (key) {
          await publishSample(
            key,
            intel
              ? {
                  exitIp: intel.exitIp,
                  expectedIp: intel.expectedIp,
                  matched: intel.ipMatched,
                  confirmed: intel.confirmed,
                  sampledEntry: intel.sampledEntry,
                  latencyMs: intel.latencyMs,
                  endpoint: intel.provider,
                  location: loc,
                  startedAt,
                  checkedAt: checkedNow,
                  probeId,
                }
              : {
                  error: report.summary,
                  startedAt,
                  checkedAt: checkedNow,
                  probeId,
                },
            { revalidate: false },
          )
        }
        showNotice.info(target.name + ' · ' + report.summary)
      } catch (err) {
        const detail = errorDetail(err)
        const failNow = Date.now()
        recordLineHealthSample(id, {
          probeId,
          ts: failNow,
          ok: false,
          kind: 'fail',
          note: detail,
        })
        if (key) {
          await publishSample(
            key,
            { error: detail, startedAt, checkedAt: failNow, probeId },
            { revalidate: false },
          )
        }
        showNotice.error(`专线分段诊断失败：${detail}`)
      } finally {
        setDiagnosing(false)
      }
    },
    [publishSample, savedConfig, mutateProxyView, proxyView],
  )

  // Support deep-link `/fixed-ip?diag=1` from Home Cockpit (repeatable while mounted).
  useEffect(() => {
    if (searchParams.get('diag') !== '1') {
      autoDiagTriggeredRef.current = false
      return
    }
    if (savedConfig && !autoDiagTriggeredRef.current) {
      autoDiagTriggeredRef.current = true
      const id = searchParams.get('line') ?? 'main'
      const next = new URLSearchParams(searchParams)
      next.delete('diag')
      next.delete('line')
      if (!next.has('step')) next.set('step', 'all')
      setSearchParams(next, { replace: true })
      setSelectedCheck(id)
      if (savedConfig.enabled) void handleRunDiagnostics(savedConfig, id)
    }
  }, [searchParams, setSearchParams, handleRunDiagnostics, savedConfig])

  const customRules = useMemo(
    () => parseCustomDomainLines(customDomainsText),
    [customDomainsText],
  )
  const activeRuleCount = useMemo(() => {
    const selectedSet = new Set(draft.presetIds)
    const domainSet = new Set<string>()
    for (const cat of presets) {
      for (const item of cat.items) {
        if (selectedSet.has(item.id)) {
          for (const domain of [...item.domains, ...(item.cidrs ?? [])]) {
            domainSet.add(domain)
          }
        }
      }
    }
    for (const raw of customRules) {
      const cleaned = raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^\*\./, '')
      if (cleaned.includes('.')) domainSet.add(cleaned)
    }
    for (const excluded of draft.excludedDomains)
      domainSet.delete(excluded.trim().toLowerCase())
    return domainSet.size
  }, [draft.presetIds, draft.excludedDomains, customRules, presets])

  const checkLines = configuredLines({ ...draft, enabled: true }).filter(
    (l) => l.enabled,
  )
  const scopedLines = checkLines.filter(
    (l) =>
      l.localPort ||
      l.processNames.some(
        (name) => name.trim() && !name.trim().startsWith('#'),
      ) ||
      (l.id === 'main'
        ? activeRuleCount
        : l.customDomains.some(
            (domain) => domain.includes('.') && !domain.trim().startsWith('#'),
          ) ||
          presets.some((c) =>
            c.items.some((item) => l.presetIds.includes(item.id)),
          )),
  )
  const checkLine =
    checkLines.find((l) => l.id === selectedCheck) ??
    scopedLines[0] ??
    checkLines[0]
  const checkId = checkLine.id === 'main' ? undefined : checkLine.id
  const { data: rawCachedPurity } = useCachedPurity(checkLine.id)
  const cachedPurity = isPuritySnapshotValidForLine(rawCachedPurity, checkLine, {
    requireConfirmed: false,
  })
    ? rawCachedPurity
    : null
  const { data: checkLineDrift } = useExitDriftSummary(checkLine.id)
  const generation = useEntryGeneration(lineTarget(savedConfig, checkLine.id))
  const reportExpired = useSampleExpired(lastReport?.checkedAt)
  const chainReport =
    !reportExpired &&
    lastReport?.id === checkLine.id &&
    lastReport.generation === generation &&
    lastReport.revision === exitRoutes?.revision
      ? lastReport.report
      : null
  useEffect(() => {
    if (chainReport) resultRef.current?.scrollIntoView({ block: 'nearest' })
  }, [chainReport])
  const checkOutbound = lineTarget(savedConfig, checkLine.id)
  const checkEntry = checkLine.useThreeHop
    ? resolveEntry(
        checkLine,
        dirty ? undefined : checkOutbound,
        exitRoutes,
        proxyView,
      )
    : checkLine.skipVpsHop
      ? '本机直连住宅代理'
      : '本机直连 VPS'
  const verdict = useLineVerdict(
    {
      ...checkLine,
      enabled:
        !!savedConfig?.enabled &&
        !dirty &&
        subTab === 'nodes' &&
        (step === 'review' || step === 'all'),
    },
    checkOutbound,
    proxyView,
    !!diagnostics?.ruleMode,
  )

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !!savedConfig &&
      dirty &&
      currentLocation.pathname !== nextLocation.pathname,
  )

  const handleSave = async (
    action: 'apply' | 'verify' | 'store' = 'apply',
    scene?: FixedIpConfig,
    skipAudit = false,
  ) => {
    setSaving(true)
    try {
      const payload: FixedIpConfig = scene ?? {
        ...draft,
        localPortUsername: draft.localPortUsername?.trim() || undefined,
        localPortPassword: draft.localPortPassword || undefined,
        enabled:
          action === 'store' ? false : action === 'verify' || draft.enabled,
        vps: {
          ...draft.vps,
          server: draft.vps.server.trim(),
          username: draft.vps.username?.trim() || undefined,
          password: draft.vps.password || undefined,
        },
        residential: {
          ...draft.residential,
          server: draft.residential.server.trim(),
          username: draft.residential.username?.trim() || undefined,
          password: draft.residential.password || undefined,
        },
        customDomains: customRules,
      }
      if (
        payload.enabled &&
        (payload.useThreeHop ||
          !payload.failClosed ||
          payload.extraProfiles.some(
            (p) => p.enabled && (p.useThreeHop || !p.failClosed),
          ))
      ) {
        const [view, routes] = await Promise.all([
          mutateProxyView(getProxyView(), false),
          refreshExitRoutes(getExitRoutes(), false),
        ])
        const mainShouldValidate =
          isLineConfigured(payload) ||
          !payload.extraProfiles.some((p) => p.enabled && isLineConfigured(p))
        const issue = mainShouldValidate
          ? firstHopIssue(
              {
                ...payload,
                useThreeHop: payload.useThreeHop || !payload.failClosed,
              },
              view,
              routes?.safeGroups,
            )
          : undefined
        if (issue) {
          showNotice.warning(issue)
          goToStep(payload.useThreeHop ? 'airport' : 'residential')
          return
        }
        for (const profile of payload.extraProfiles) {
          if (!profile.enabled) continue
          const problem = firstHopIssue(
            {
              ...profile,
              useThreeHop: profile.useThreeHop || !profile.failClosed,
            },
            view,
            routes?.safeGroups,
          )
          if (problem) {
            showNotice.warning(profile.name + ' · ' + problem)
            setSearchParams({ tab: 'multi' })
            return
          }
        }
      }
      const resolvedPayload = resolveProcessBindings(payload)
      if (!skipAudit && savedConfig?.enabled) {
        try {
          const impacts = await auditFixedIpChange(resolvedPayload)
          const risky = impacts.filter((i) => i.severity !== 'safe')
          if (risky.length > 0) {
            setPendingAudit({ action, scene, impacts })
            return
          }
        } catch (auditErr) {
          setPendingAudit({
            action,
            scene,
            impacts: [],
            auditError: errorDetail(auditErr),
          })
          return
        }
      }
      const result = await mutate(
        () => saveFixedIpConfig(resolvedPayload),
        {
          id: 'save-fixed-ip',
          errorNotice: false,
        },
      )
      if (!result.ok) return
      const persisted = result.value
      setEntryDraft(undefined)
      setLocalDraft(null)
      setLocalCustomDomainsText(null)
      setLastReport(null)
      if (searchParams.has('mode')) {
        const next = new URLSearchParams(searchParams)
        next.delete('mode')
        setSearchParams(next, { replace: true })
      }
      await mutateConfig(persisted, false)
      void mutateDiagnostics().catch(() => {})
      if (action === 'verify') {
        await mutateProxyView().catch(() => {})
        await handleRunDiagnostics(persisted, checkLine.id)
      } else {
        void mutateProxyView().catch(() => {})
        void refreshExitRoutes().catch(() => {})
        showNotice.success(
          persisted.enabled
            ? '配置已应用，规则对新连接生效'
            : '配置已保存，专线未启用',
        )
      }
    } catch (err) {
      showNotice.error(`保存失败：${errorDetail(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleQuickImportSub = async () => {
    const url = quickSubUrl.trim()
    if (!url) {
      showNotice.error('请先粘贴机场订阅链接（http:// 或 https://）')
      return
    }
    setImportingSub(true)
    try {
      const { value: uid } = await mutate(() => importProfile(url), {
        id: 'import-profile',
        errorNotice: false,
      })
      setQuickSubUrl('')
      const { value: outcome } = await mutate(
        () => patchProfilesConfig({ current: uid }),
        { id: 'patch-profiles-config', errorNotice: false },
      )
      if (outcome.status !== 'valid') {
        showNotice.warning('订阅已导入但未激活，请在订阅页检查并重试')
        return
      }

      await Promise.all([mutateProxyView(), refreshExitRoutes()])
      showNotice.success('订阅已激活，请确认中转地区或具体节点。')
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(`导入订阅失败：${detail}`)
    } finally {
      setImportingSub(false)
    }
  }

  const handleRefreshPresets = async () => {
    setRefreshingPresets(true)
    try {
      const { value: fresh } = await mutate(
        () => getFixedIpPresetCatalog(true),
        {
          id: 'sync-fixed-ip-presets',
          errorNotice: false,
        },
      )
      await mutatePresetCatalog(fresh, false)
      if (fresh.pendingVersion) {
        showNotice.warning('新规则尚未生效，已保留原版规则，将自动重试')
      } else if (!fresh.checkedRemote) {
        showNotice.warning(`未能连接云端，继续使用本机规则库 v${fresh.version}`)
      } else {
        showNotice.success(`规则库已同步至 v${fresh.version}`)
      }
    } catch (err) {
      showNotice.error(`同步云端规则库失败：${errorDetail(err)}`)
    } finally {
      setRefreshingPresets(false)
    }
  }

  const handleFixLeakSettings = async () => {
    setFixingLeak(true)
    try {
      const { value: updated } = await mutate(fixFixedIpLeakSettings, {
        id: 'save-fixed-ip',
        errorNotice: false,
      })
      await mutateDiagnostics(updated, false)
      const refreshedConfig = await mutateConfig()
      setLocalDraft(
        (prev) =>
          prev && {
            ...prev,
            failClosed: true,
            blockQuic: true,
            blockAnthropicIpv6: true,
            backupProfileId: undefined,
            extraProfiles: prev.extraProfiles.map((p) =>
              p.enabled
                ? { ...p, failClosed: true, backupProfileId: undefined }
                : p,
            ),
          },
      )
      showNotice.success(
        canVerify
          ? '已修复分流与防泄漏设置，正在复检专线'
          : '已修复分流与防泄漏设置，请在启用后验证专线。',
      )
      if (canVerify)
        await handleRunDiagnostics(refreshedConfig ?? savedConfig, checkLine.id)
    } catch (err) {
      showNotice.error(`修复防泄漏配置失败：${errorDetail(err)}`)
    } finally {
      setFixingLeak(false)
    }
  }

  const handleCopyVpsIp = async () => {
    const ip = draft.vps.server.trim()
    if (!ip) {
      showNotice.info('请先填写跳板地址或部署 VPS')
      return
    }
    try {
      await writeText(ip)
      showNotice.success('已复制跳板地址。添加白名单前请核对实际出口公网 IP。')
    } catch {
      showNotice.error('复制跳板地址失败')
    }
  }

  const handlePasteResidential = async () => {
    try {
      const text = await readText()
      const parsed = parseProxyEndpointString(text)
      if (!parsed) {
        showNotice.error(
          '未能识别剪贴板内容，支持格式：IP:端口:用户名:密码 或 socks5://用户:密码@IP:端口',
        )
        return
      }
      updateDraft((prev) => ({
        ...prev,
        residential: {
          ...prev.residential,
          proxyType: parsed.proxyType ?? prev.residential.proxyType,
          server: parsed.server,
          port: parsed.port,
          // Always overwrite credentials so switching providers never leaks previous credentials.
          username: parsed.username ?? '',
          password: parsed.password ?? '',
        },
      }))
      showNotice.success(
        parsed.username
          ? `已智能解析并回填住宅代理：${parsed.server}:${parsed.port}`
          : `已回填住宅代理：${parsed.server}:${parsed.port}（已清空旧凭据，适用白名单免密模式）`,
      )
    } catch {
      showNotice.error('读取剪贴板失败')
    }
  }

  const vpsProfile = draft.extraProfiles.find((p) => p.id === vpsProfileId)
  const vpsEndpoint = vpsProfile?.vps ?? draft.vps
  const handleVpsDeployed = (result: VpsDeployResult) => {
    const vps = {
      proxyType: result.proxyType,
      server: result.host,
      port: result.port,
      username: result.username,
      password: result.password,
      udp: result.udp,
    }
    updateDraft((prev) =>
      vpsProfileId
        ? {
            ...prev,
            extraProfiles: prev.extraProfiles.map((profile) =>
              profile.id === vpsProfileId ? { ...profile, vps } : profile,
            ),
          }
        : { ...prev, vps },
    )
  }

  const selectCategory = (id?: string) => {
    const ids = presets
      .filter((c) => !id || c.id === id)
      .flatMap((c) =>
        c.items.filter((i) => id || i.defaultChecked).map((i) => i.id),
      )
    updateDraft((prev) => ({ ...prev, presetIds: ids }))
  }
  const togglePresets = (ids: string[]) => {
    updateDraft((prev) => {
      const selected = new Set(prev.presetIds)
      const remove = ids.every((id) => selected.has(id))
      for (const id of ids) {
        if (remove) selected.delete(id)
        else selected.add(id)
      }
      return { ...prev, presetIds: [...selected] }
    })
  }

  const mainHasAnyInput =
    !!draft.residential.server.trim() ||
    (!draft.skipVpsHop && !!draft.vps.server.trim())
  const hasReadyExtra = draft.extraProfiles.some(
    (p) => p.enabled && isLineConfigured(p),
  )
  const mainRequired = mainHasAnyInput || !hasReadyExtra
  const missing = !mainRequired
    ? undefined
    : !draft.skipVpsHop &&
        (!draft.vps.server.trim() ||
          !Number.isInteger(draft.vps.port) ||
          draft.vps.port < 1 ||
          draft.vps.port > 65535)
      ? GUIDE[1]
      : !draft.residential.server.trim() ||
          !Number.isInteger(draft.residential.port) ||
          draft.residential.port < 1 ||
          draft.residential.port > 65535
        ? GUIDE[2]
        : undefined
  const rendered =
    savedConfig?.enabled &&
    configured &&
    draft.useThreeHop &&
    savedConfig.useThreeHop &&
    draft.firstHopTarget === savedConfig.firstHopTarget &&
    draft.firstHopRegion === savedConfig.firstHopRegion &&
    JSON.stringify(draft.firstHopPool) ===
      JSON.stringify(savedConfig.firstHopPool) &&
    exitRoutes?.dialers.Residential_ISP
  const runningEntry = rendered
    ? resolveEntry(draft, 'Residential_ISP', exitRoutes, proxyView)
    : undefined
  const entryProblem =
    firstHopIssue(draft, proxyView, exitRoutes?.safeGroups) ??
    (!dirty && (runningEntry === '已阻止直连' || runningEntry === '未接入订阅')
      ? '当前中转未接入有效的订阅节点，请重选入口并重新应用。'
      : undefined)
  const needsEntrance = mainRequired && !!entryProblem
  const blockedExtra = draft.extraProfiles.find(
    (p) =>
      p.enabled &&
      (!isLineConfigured(p) ||
        !!firstHopIssue(p, proxyView, exitRoutes?.safeGroups)),
  )
  const hopIncomplete =
    step === 'airport' ? needsEntrance : missing?.id === step
  const usedPorts = new Set(
    draft.extraProfiles.filter((p) => p.enabled).map((p) => p.localPort),
  )
  let suggestedPort = 17901
  while (
    usedPorts.has(suggestedPort) ||
    suggestedPort === diagnostics?.mixedPort
  )
    suggestedPort++
  const extraCount = draft.extraProfiles.filter((p) => p.enabled).length
  const invalidPort =
    draft.localPort !== undefined &&
    (!Number.isInteger(draft.localPort) ||
      draft.localPort === diagnostics?.mixedPort ||
      draft.localPort < 1024 ||
      draft.localPort > 65535 ||
      draft.extraProfiles.some(
        (p) => p.enabled && p.localPort === draft.localPort,
      ))
  const busy = saving || diagnosing || importingSub
  const incomplete =
    !!missing || invalidPort || needsEntrance || !!blockedExtra || !savedConfig
  const canVerify =
    configured && !!savedConfig?.enabled && !needsEntrance && !dirty
  const chosen = memberName(proxyView, draft.firstHopTarget)
  const regions = entryRegions(draft)
  const duplicateNames = useMemo(
    () => duplicateEntryNames(proxyView),
    [proxyView],
  )
  const duplicates = regions.length
    ? [...duplicateNames].filter(([name]) => poolMatches(regions, name))
    : []
  const quick = configured && savedConfig?.enabled
  const entry = !draft.useThreeHop
    ? draft.skipVpsHop
      ? '直连住宅 · 仅经住宅代理'
      : '两跳 · 本机直连 VPS'
    : needsEntrance
      ? (draft.skipVpsHop ? '免 VPS 两跳' : '三跳') + ' · 请重选入口'
      : runningEntry
        ? '当前入口 · ' + runningEntry
        : regions.length
          ? poolLabel(regions) + '自动优选'
          : chosen && chosen !== draft.firstHopTarget
            ? draft.firstHopTarget + ' · ' + chosen
            : draft.firstHopTarget
  const needsLeakFix = Boolean(
    diagnostics &&
      (!diagnostics.ipv6Disabled ||
        !diagnostics.ruleMode ||
        !diagnostics.failClosed ||
        !draft.blockQuic ||
        !draft.blockAnthropicIpv6),
  )

  if (!savedConfig)
    return (
      <BasePage title={<WorkspaceTabs />}>
        {configError ? (
          <Alert
            severity="error"
            action={
              <>
                <Button size="small" onClick={() => void mutateConfig()}>
                  重试
                </Button>
                <Button
                  size="small"
                  onClick={() => void navigate('/settings?recovery=1')}
                >
                  恢复中心
                </Button>
              </>
            }
          >
            读取专线配置失败，已暂停编辑以保护现有配置。
          </Alert>
        ) : (
          <Typography variant="body2" color="text.secondary">
            正在读取专线配置…
          </Typography>
        )}
      </BasePage>
    )
  return (
    <BasePage
      title={
        subTab === 'multi' ? (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography sx={{ fontSize: 16, fontWeight: 750 }}>
              端口池 · 指纹浏览器
            </Typography>
            <span className="v2-badge v2-badge-violet">
              ProxyCat 独立端口矩阵
            </span>
          </Stack>
        ) : (
          <WorkspaceTabs />
        )
      }
      header={
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          {dirty && (
            <Typography variant="caption" color="text.secondary">
              未保存
            </Typography>
          )}
          {!guided && (
            <FormControlLabel
              sx={{ m: 0 }}
              control={
                <Switch
                  sx={{ transform: 'scale(.84)' }}
                  disabled={busy}
                  checked={draft.enabled}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      enabled: e.target.checked,
                    }))
                  }
                />
              }
              label={
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  全部专线（保存后生效）
                </Typography>
              }
            />
          )}
          <Button
            variant="outlined"
            size="small"
            startIcon={<ExtensionRounded fontSize="small" />}
            disabled={busy}
            onClick={() => setLocalBridgeOpen(true)}
          >
            CLI / MCP / 助手
          </Button>
          <Button
            variant="outlined"
            size="small"
            startIcon={<ImportExportRounded fontSize="small" />}
            disabled={busy || dirty}
            onClick={() => setBackupModalOpen(true)}
          >
            加密备份
          </Button>
          {!guided && (
            <Button
              variant="contained"
              size="small"
              startIcon={
                saving ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <SaveRounded />
                )
              }
              disabled={busy || !dirty || (draft.enabled && incomplete)}
              onClick={() => void handleSave()}
            >
              {draft.enabled
                ? savedConfig?.enabled
                  ? '保存并应用'
                  : '保存并启用'
                : savedConfig?.enabled
                  ? '保存并暂停全部专线'
                  : '仅保存配置'}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack
        className="line-editor"
        inert={busy}
        aria-busy={saving}
        ref={sectionRef}
        spacing={1.5}
        sx={{ pb: 3 }}
      >
        {savedConfig &&
          entryProblem &&
          (subTab !== 'nodes' || (step !== 'airport' && step !== 'review')) &&
          (draft.enabled || configured) && (
            <Alert
              severity="warning"
              action={
                <Button size="small" onClick={() => goToStep('airport')}>
                  重选中转
                </Button>
              }
            >
              主专线 · {entryProblem}
            </Alert>
          )}
        {blockedExtra && (
          <Alert
            severity="warning"
            action={
              subTab !== 'multi' && (
                <Button
                  size="small"
                  onClick={() => setSearchParams({ tab: 'multi' })}
                >
                  检查附加专线
                </Button>
              )
            }
          >
            「{blockedExtra.name}
            」的中转入口不可用。请重新选择入口或暂停这条附加专线。
          </Alert>
        )}
        {blocker.state === 'blocked' && (
          <Dialog open onClose={blocker.reset}>
            <DialogTitle>有未保存的更改</DialogTitle>
            <DialogContent>
              离开后会丢失本次修改的线路和分流规则。
              {blocker.location.pathname === '/proxies' &&
                '只想更换主专线中转节点？可保留草稿，直接回到第一步选择入口。'}
            </DialogContent>
            <DialogActions>
              <Button color="inherit" onClick={blocker.proceed}>
                放弃修改并离开
              </Button>
              <Button
                variant={
                  blocker.location.pathname === '/proxies'
                    ? 'text'
                    : 'contained'
                }
                onClick={blocker.reset}
              >
                继续编辑
              </Button>
              {blocker.location.pathname === '/proxies' && (
                <Button
                  variant="contained"
                  onClick={() => {
                    blocker.reset()
                    goToStep('airport')
                  }}
                >
                  保留草稿并重选入口
                </Button>
              )}
            </DialogActions>
          </Dialog>
        )}
        {resource && (
          <Dialog
            open
            fullWidth
            maxWidth="md"
            onClose={() => setResource(undefined)}
            slotProps={{ paper: { sx: { height: '86vh' } } }}
          >
            <ResourcesPage
              initialCategory={resource}
              onReturn={() => {
                setResource(undefined)
                sectionRef.current
                  ?.querySelector('[data-hop="' + resource + '"]')
                  ?.scrollIntoView({ block: 'start' })
              }}
            />
          </Dialog>
        )}
        <Dialog open={confirmRepair} onClose={() => setConfirmRepair(false)}>
          <DialogTitle>要应用以下防泄漏设置吗？</DialogTitle>
          <DialogContent>
            <ul>
              <li>关闭内核与 DNS IPv6，防止双栈出口泄漏或 502。</li>
              <li>将代理模式切换为规则模式。</li>
              <li>
                将全部已启用线路改为严格保护，取消备用专线和普通代理回退。
              </li>
              <li>开启阻断 HTTP/3 QUIC（UDP/443）与拦截 Anthropic IPv6。</li>
            </ul>
            TUN 虚拟网卡和系统代理开关保持原样。
            {canVerify &&
              '修复后将通过所选专线访问外部 IP 查询服务，核对实际出口。'}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmRepair(false)}>取消</Button>
            <Button
              onClick={() => {
                setConfirmRepair(false)
                void handleFixLeakSettings()
              }}
            >
              {canVerify ? '确认修改并复检' : '确认修改'}
            </Button>
          </DialogActions>
        </Dialog>
        {subTab !== 'nodes' && guided && (
          <div className="guide-return">
            <Button
              size="small"
              variant="contained"
              onClick={() => goToStep(requestedStep!)}
            >
              完成选择，返回向导
            </Button>
            已保留在本次草稿中，最后一步统一应用
          </div>
        )}
        {subTab === 'nodes' && (
          <div className="line-guide">
            {step === 'all' ? (
              <strong>主专线设置</strong>
            ) : (
              <nav aria-label={quick ? '快速修改' : '固定 IP 设置步骤'}>
                {quick && <strong>快速修改</strong>}
                {activeGuide.map(({ id, title }, n) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={step === id ? 'step' : undefined}
                    onClick={() => goToStep(id)}
                  >
                    {!quick && <span>{n + 1}</span>}
                    {quick && id === 'review' ? '预览与验证' : title}
                  </button>
                ))}
              </nav>
            )}
            <Button
              size="small"
              onClick={() =>
                goToStep(
                  step === 'all' ? (quick ? 'review' : 'airport') : 'all',
                )
              }
            >
              {step === 'all'
                ? quick
                  ? '快速修改'
                  : '分步设置'
                : quick
                  ? '完整设置与总开关'
                  : '展开全部'}
            </Button>
          </div>
        )}
        {subTab === 'nodes' && (step === 'airport' || step === 'all') && (() => {
          const alreadyConfigured = !!savedConfig && isLineConfigured(savedConfig)
          const archOptions = [
            {
              key: 'novps',
              tone: 'emerald',
              badgeClass: 'v2-badge v2-badge-emerald',
              useThreeHop: true,
              skipVpsHop: true,
              title: '免 VPS 极简两跳',
              badge: '小白推荐 · 零成本',
              flow: '本机 → 订阅节点 → 账密静态住宅 IP',
              desc: '无需购买和维护跳板 VPS，粘贴住宅代理 1 分钟可用',
            },
            {
              key: 'three',
              tone: 'cobalt',
              badgeClass: 'v2-badge v2-badge-cobalt',
              useThreeHop: true,
              skipVpsHop: false,
              title: '三跳白名单架构',
              badge: '高阶稳固',
              flow: '本机 → 订阅节点 → 跳板 VPS → 固定 IP',
              desc: '支持 IP 白名单免密住宅与一键 SSH 部署跳板',
            },
            {
              key: 'direct_vps',
              tone: 'violet',
              badgeClass: 'v2-badge v2-badge-violet',
              useThreeHop: false,
              skipVpsHop: false,
              title: '直连跳板两跳',
              badge: '海外直连',
              flow: '本机 → 跳板 VPS → 固定 IP',
              desc: '适合海外直连环境，跳过机场订阅节点',
            },
          ] as const
          const currentArch =
            archOptions.find(
              (o) =>
                o.useThreeHop === draft.useThreeHop &&
                o.skipVpsHop === draft.skipVpsHop,
            ) ?? {
              key: 'direct_res',
              tone: 'emerald',
              badgeClass: 'v2-badge v2-badge-emerald',
              title: '直连静态住宅',
              badge: '海外直连',
              flow: '本机 → 静态住宅 IP',
            }

          if (!changeArchOpen) {
            return (
              <Box
                className="v2-surface-card"
                sx={{
                  px: 1.75,
                  py: 1.1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 1,
                }}
              >
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    接入方式：{currentArch.title}
                  </Typography>
                  <span className={currentArch.badgeClass}>
                    {currentArch.badge}
                  </span>
                  <Typography variant="caption" color="text.secondary">
                    {currentArch.flow}
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setChangeArchOpen(true)}
                >
                  更改接入方式
                </Button>
              </Box>
            )
          }

          return (
            <Stack spacing={1}>
              <Stack
                direction="row"
                sx={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <Typography variant="caption" color="text.secondary">
                  {alreadyConfigured
                    ? '选择要切换的链路架构（修改后点击右上角「保存并应用」生效）：'
                    : '默认推荐「免 VPS 极简两跳」；如需 IP 白名单可切换为三跳架构：'}
                </Typography>
                <Button size="small" onClick={() => setChangeArchOpen(false)}>
                  收起接入方式
                </Button>
              </Stack>
              <div className="v2-mode-grid" role="group" aria-label="选择固定 IP 链路架构">
                {archOptions.map((option) => {
                  const pressed =
                    draft.useThreeHop === option.useThreeHop &&
                    draft.skipVpsHop === option.skipVpsHop
                  return (
                    <button
                      type="button"
                      key={option.key}
                      className="v2-mode-card"
                      data-tone={option.tone}
                      aria-pressed={pressed}
                      onClick={() => {
                        if (!pressed)
                          updateDraft((prev) => ({
                            ...prev,
                            useThreeHop: option.useThreeHop,
                            skipVpsHop: option.skipVpsHop,
                          }))
                      }}
                    >
                      <div className="v2-mode-head">
                        <b>{option.title}</b>
                        <span className={option.badgeClass}>{option.badge}</span>
                      </div>
                      <span className="v2-mode-flow">{option.flow}</span>
                      <small>{option.desc}</small>
                    </button>
                  )
                })}
              </div>
            </Stack>
          )
        })()}
        {subTab === 'nodes' && step === 'scope' && (
          <section className="setup-brief">
            <h2>哪些流量使用固定 IP？</h2>
            <p>
              两种方式可以同时使用。整应用绑定优先于普通网站规则。省流域名优先走订阅，缺少安全入口时阻断。
            </p>
            <button
              className="setup-choice"
              type="button"
              onClick={() => setSearchParams({ tab: 'rules', step })}
            >
              <span>
                <b>按网站和服务选择</b>
                <small>
                  例如只让浏览器访问 ChatGPT 时走专线，其他网页照常分流。
                </small>
              </span>
              <strong>{activeRuleCount} 条规则 ›</strong>
            </button>
            <button
              className="setup-choice"
              type="button"
              onClick={() => setSearchParams({ tab: 'apps', step })}
            >
              <span>
                <b>绑定整个应用</b>
                <small>
                  选择正在联网的进程，或从常用应用中添加。登录、同步等请求也会按进程匹配。
                </small>
              </span>
              <strong>{draft.processNames.length} 个进程 ›</strong>
            </button>
            {scopedLines.some((l) => l.id !== 'main') && (
              <p>附加专线已分配给应用、网站或端口，可直接进入下一步。</p>
            )}
            {!scopedLines.length && (
              <Alert severity="warning">
                尚未选择分流范围。仅使用独立端口时，请在下一步指定端口。
              </Alert>
            )}
          </section>
        )}
        {subTab === 'nodes' && (step === 'review' || step === 'all') && (
          <>
            <Card variant="outlined">
              <CardContent>
                <div className="line-actions">
                  <span>
                    {checkId ? checkEntry : entry}
                    {checkLine.skipVpsHop
                      ? ''
                      : ` → ${checkLine.vps.server || '跳板 VPS'}`}{' '}
                    → {checkLine.residential.server || '住宅 IP'}
                  </span>
                  <RouteLocationEditor route={checkLine} />
                  {checkLine.residential.server.trim() && (
                    <>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<TerminalRounded fontSize="small" />}
                        onClick={() => setCliGuardLine(checkLine)}
                      >
                        终端 / Claude 防封
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<DevicesRounded fontSize="small" />}
                        onClick={() => setMultiDeviceLine(checkLine)}
                      >
                        多设备导出
                      </Button>
                    </>
                  )}
                  {step === 'all' && (
                    <Button
                      size="small"
                      onClick={() => setSearchParams({ tab: 'rules' })}
                    >
                      分流规则 · {activeRuleCount}
                    </Button>
                  )}
                  {step === 'all' && (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={
                        diagnosing ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : (
                          <PlayArrowRounded />
                        )
                      }
                      disabled={busy || !canVerify}
                      title="通过这条专线访问外部 IP 查询服务并检查各跳状态"
                      onClick={() =>
                        void handleRunDiagnostics(savedConfig, checkLine.id)
                      }
                    >
                      {diagnosing
                        ? '分段体检中…'
                        : dirty
                          ? '保存后可诊断'
                          : '体检所选专线'}
                    </Button>
                  )}
                </div>
                {checkLines.length > 1 && (
                  <Stack
                    direction="row"
                    sx={{
                      mt: 1.5,
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 1,
                    }}
                  >
                    <Typography variant="body2">体检线路</Typography>
                    {checkLines.map((l) => (
                      <Button
                        key={l.id}
                        size="small"
                        disabled={busy}
                        aria-pressed={l.id === checkLine.id}
                        variant={
                          l.id === checkLine.id ? 'contained' : 'outlined'
                        }
                        onClick={() => {
                          setSelectedCheck(l.id)
                          setLastReport(null)
                        }}
                      >
                        {l.name} · {l.processNames.length} 个应用
                        {l.localPort ? ' · ' + l.localPort : ''}
                      </Button>
                    ))}
                  </Stack>
                )}
                {step === 'review' && (
                  <div className="guide-review">
                    {!checkId && draft.useThreeHop && regions.length > 0 && (
                      <div>
                        <strong>
                          {dirty && !rendered ? '待应用中转' : '中转范围'}
                        </strong>
                        <span
                          style={{
                            overflowWrap: 'anywhere',
                            flex: '1 1 230px',
                          }}
                        >
                          {regions
                            .map(({ region, nodes }) => {
                              const label = regionLabel(region)
                              if (!nodes.length) return label + '全部节点'
                              return (
                                (nodes.every((node) => node.includes(label))
                                  ? ''
                                  : label + ' · ') + nodes.join('、')
                              )
                            })
                            .join('　')}
                        </span>
                        <Button
                          size="small"
                          onClick={() => goToStep('airport')}
                        >
                          修改中转
                        </Button>
                        {!!duplicates.length && (
                          <Alert
                            severity="warning"
                            sx={{ width: '100%', overflowWrap: 'anywhere' }}
                          >
                            {duplicates
                              .map(([name, total]) => name + ' × ' + total)
                              .join('、')}
                            。同名节点会一起参与优选，单独指定前请先在订阅中区分名称。
                          </Alert>
                        )}
                      </div>
                    )}
                    {checkId ? (
                      <>
                        <div>
                          <strong>分流范围</strong>
                          <span>
                            {checkLine.processNames.join('、') ||
                              '未绑定整个应用'}{' '}
                            · {checkLine.presetIds.length} 项服务 ·{' '}
                            {checkLine.customDomains.length} 个自定义域名
                          </span>
                          <Button
                            size="small"
                            onClick={() => setSearchParams({ tab: 'multi' })}
                          >
                            管理附加专线
                          </Button>
                        </div>
                        <div>
                          <strong>断线保护</strong>
                          <span>
                            {protectionLabel(checkLine)} ·{' '}
                            {checkLine.localPort
                              ? '独立端口 ' + checkLine.localPort
                              : '规则分流'}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <strong>分流范围</strong>
                          <Button
                            size="small"
                            onClick={() =>
                              setSearchParams({ tab: 'rules', step })
                            }
                          >
                            网站规则 · {activeRuleCount}
                          </Button>
                          <Button
                            size="small"
                            onClick={() =>
                              setSearchParams({ tab: 'apps', step })
                            }
                          >
                            整应用绑定 · {draft.processNames.length}
                          </Button>
                        </div>
                        <div>
                          <strong>断线保护</strong>
                          <Button
                            size="small"
                            onClick={() => goToStep('residential')}
                          >
                            {protectionLabel(draft)}
                          </Button>
                          {diagnostics && (
                            <span>
                              {diagnostics.tunEnabled
                                ? 'TUN 已开'
                                : proxyOn
                                  ? '系统代理已开'
                                  : '未检测到系统接管'}{' '}
                              ·{' '}
                              {diagnostics.ruleMode ? '规则模式' : '非规则模式'}{' '}
                              ·{' '}
                              {diagnostics.ipv6Disabled
                                ? 'IPv6 已关'
                                : 'IPv6 已开，需核对双栈出口'}
                            </span>
                          )}
                        </div>
                        <div>
                          <strong>独立端口</strong>
                          {draft.localPort !== undefined ? (
                            <>
                              <span>
                                通过本机独立端口核对这条专线的公网出口
                              </span>
                              <Button
                                size="small"
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    localPort: undefined,
                                  }))
                                }
                              >
                                取消独立端口
                              </Button>
                            </>
                          ) : (
                            <>
                              <span>
                                可直接实测专线出口。需要让其他软件单独接入时再分配端口。
                              </span>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() =>
                                  updateDraft((p) => ({
                                    ...p,
                                    localPort: suggestedPort,
                                  }))
                                }
                              >
                                分配独立端口
                              </Button>
                            </>
                          )}
                        </div>
                        {draft.localPort !== undefined && (
                          <LocalPortField
                            port={draft.localPort}
                            allowLan={draft.localPortAllowLan}
                            username={draft.localPortUsername ?? ''}
                            password={draft.localPortPassword ?? ''}
                            onChange={(localPort) =>
                              updateDraft((p) => ({ ...p, localPort }))
                            }
                            onChangeSettings={(patch) =>
                              updateDraft((p) => ({ ...p, ...patch }))
                            }
                            onOpenCliGuard={() => setCliGuardLine(checkLine)}
                          />
                        )}
                      </>
                    )}
                    {entryProblem && (
                      <Alert severity="warning">
                        {entryProblem}
                        <Button
                          size="small"
                          onClick={() => goToStep('airport')}
                        >
                          重选中转
                        </Button>
                      </Alert>
                    )}
                    {invalidPort && (
                      <Alert severity="error">
                        请在 1024 到 65535 之间指定未被使用的独立端口。
                      </Alert>
                    )}
                    {!scopedLines.length && (
                      <Alert severity="warning">
                        未选择网站或应用，也没有独立端口。请先选择使用范围。
                      </Alert>
                    )}
                    {missing ? (
                      <p>
                        请检查{missing.title}的地址与端口。
                        <Button
                          size="small"
                          onClick={() => goToStep(missing.id)}
                        >
                          去填写
                        </Button>
                      </p>
                    ) : (
                      <p>
                        {dirty
                          ? '还未应用本次修改。'
                          : savedConfig?.enabled
                            ? '专线已启用。'
                            : '配置尚未启用。'}
                        将通过「{checkLine.name}」
                        {checkLine.localPort
                          ? '的独立端口 ' + checkLine.localPort
                          : ''}
                        访问外部 IP 查询服务。 应用分流对新连接生效。
                      </p>
                    )}
                    {!savedConfig?.enabled && extraCount > 0 && (
                      <Alert severity="info">
                        启用主专线时，将同时恢复 {extraCount}{' '}
                        条已勾选的附加专线。
                      </Alert>
                    )}
                    {diagnostics &&
                      (!diagnostics.ruleMode ||
                        (!diagnostics.tunEnabled && !proxyOn)) && (
                        <Alert severity="warning">
                          请核对概览右上角的规则模式及系统代理或
                          TUN。独立端口可单独使用，启用专线不会自动更改系统接管方式。
                        </Alert>
                      )}
                  </div>
                )}
                {canVerify && (
                  <>
                    {step === 'review' &&
                      (checkId || draft.localPort === undefined) && (
                        <MonitorToggle
                          profileId={checkId}
                          port={checkLine.localPort}
                        />
                      )}
                    <ExitFamilyCheck profileId={checkId} />
                  </>
                )}
                {chainReport && !dirty && (
                  <>
                    <Typography
                      variant="subtitle1"
                      sx={{ mt: 2, fontWeight: 650 }}
                    >
                      专线体检 · {checkLine.name}
                    </Typography>
                    <LineVerdict result={verdict} />
                    {verdict.warning && (
                      <Alert severity={verdict.issue ? 'error' : 'warning'}>
                        {verdict.warning}
                      </Alert>
                    )}
                    <Alert
                      ref={resultRef}
                      sx={{ mt: 1.5, scrollMarginBottom: 120 }}
                      severity={
                        !savedConfig?.enabled ||
                        !isLineConfigured(savedConfig) ||
                        verdict.policy.state !== 'primary' ||
                        !verdict.evidence.hits ||
                        verdict.evidence.misses ||
                        verdict.evidence.waiting ||
                        !chainReport.overallOk ||
                        !chainReport.exitIntel?.confirmed ||
                        !chainReport.exitIntel.ipMatched
                          ? 'warning'
                          : 'success'
                      }
                    >
                      {!savedConfig?.enabled || !isLineConfigured(savedConfig)
                        ? '主专线未就绪，本次未进行检测。'
                        : !chainReport.exitIntel
                          ? '已启用，暂时无法确认公网出口。请查看下方诊断。'
                          : '住宅代理检测出口 ' +
                            chainReport.exitIntel.exitIp +
                            (!chainReport.exitIntel.confirmed
                              ? ' · 仅单一来源，未验证'
                              : chainReport.exitIntel.ipMatched
                                ? ' · 与配置一致'
                                : ' · 与代理地址不同或使用域名，请向服务商核对。')}
                    </Alert>
                    {savedConfig?.enabled && (
                      <Stack
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1 }}
                      >
                        <Typography variant="body2">
                          请让目标应用重新联网，再检查新连接是否命中专线。
                        </Typography>
                        <Button
                          size="small"
                          onClick={() => void navigate('/?view=apps')}
                        >
                          查看应用路径
                        </Button>
                        <Button size="small" onClick={() => void navigate('/')}>
                          返回概览
                        </Button>
                      </Stack>
                    )}
                    <Box sx={{ mt: 1.5 }}>
                      <ChainDiagnosticPanel
                        report={chainReport}
                        lineName={checkLine.name}
                        diagnostics={diagnostics}
                        lockPause={lockPauses.get(checkLine.id)}
                      />
                    </Box>
                  </>
                )}
                {!chainReport && !dirty && cachedPurity?.intel && (
                  <Box sx={{ mt: 1.5 }}>
                    <ChainDiagnosticPanel
                      report={{
                        stages: [],
                        exitIntel: cachedPurity.intel,
                        overallOk: cachedPurity.confirmed,
                        summary: '上次五项纯净度体检缓存结果',
                      }}
                      lineName={checkLine.name}
                      diagnostics={diagnostics}
                      lockPause={lockPauses.get(checkLine.id)}
                    />
                  </Box>
                )}
                {chainReport?.stages.some(
                  (stage) =>
                    stage.id === 'local_proxy' && stage.status === 'failed',
                ) && (
                  <Button
                    color="warning"
                    disabled={diagnosing}
                    onClick={async () => {
                      try {
                        await mutate(restartCore, { id: 'restart-core' })
                        await mutateDiagnostics()
                        await handleRunDiagnostics(savedConfig, checkLine.id)
                      } catch {
                        // The command reports the restart error.
                      }
                    }}
                  >
                    本地代理未就绪，重启内核并复检（短暂断网）
                  </Button>
                )}
              </CardContent>
            </Card>

            {!configured && !leakShieldsExpanded ? (
              <Box
                className="v2-surface-card"
                sx={{
                  px: 1.75,
                  py: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 1,
                }}
              >
                <Stack
                  direction="row"
                  spacing={0.85}
                  useFlexGap
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <SecurityRounded fontSize="small" color="primary" />
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>
                    防泄漏四盾默认已开启（严格保护 · QUIC 阻断 · Anthropic IPv6）
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    先在下方完成「选择订阅 → 粘贴住宅代理 → 保存并启用」
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setLeakShieldsExpanded(true)}
                >
                  展开防泄漏参数
                </Button>
              </Box>
            ) : (
            <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
              <CardContent
                sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}
              >
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: { xs: 'flex-start', sm: 'center' },
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <SecurityRounded fontSize="small" color="primary" />
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      防泄漏四盾策略
                    </Typography>
                    <Chip
                      size="small"
                      icon={
                        diagnostics?.tunEnabled ? (
                          <CheckCircleOutlineRounded />
                        ) : (
                          <WarningAmberRounded />
                        )
                      }
                      color={diagnostics?.tunEnabled ? 'success' : 'default'}
                      variant="outlined"
                      label={
                        diagnostics?.tunEnabled ? 'TUN 模式已开' : 'TUN 未开启'
                      }
                    />
                    <Chip
                      size="small"
                      icon={
                        diagnostics?.ipv6Disabled ? (
                          <CheckCircleOutlineRounded />
                        ) : (
                          <WarningAmberRounded />
                        )
                      }
                      color={diagnostics?.ipv6Disabled ? 'success' : 'warning'}
                      variant="outlined"
                      label={
                        diagnostics?.ipv6Disabled
                          ? 'IPv6 已关闭'
                          : 'IPv6 已开，需核对双栈出口'
                      }
                    />
                    <Chip
                      size="small"
                      icon={
                        diagnostics?.ruleMode ? (
                          <CheckCircleOutlineRounded />
                        ) : (
                          <WarningAmberRounded />
                        )
                      }
                      color={diagnostics?.ruleMode ? 'success' : 'warning'}
                      variant="outlined"
                      label={
                        diagnostics?.ruleMode
                          ? '规则模式'
                          : `当前模式：${diagnostics?.currentMode ?? 'unknown'}`
                      }
                    />
                    <Chip
                      size="small"
                      icon={
                        draft.failClosed ? (
                          <CheckCircleOutlineRounded />
                        ) : (
                          <WarningAmberRounded />
                        )
                      }
                      color={draft.failClosed ? 'success' : 'warning'}
                      variant="outlined"
                      label={protectionLabel(draft)}
                    />
                    {checkLineDrift && (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={
                          checkLineDrift.level === 'untested'
                            ? 'default'
                            : checkLineDrift.level === 'observing'
                              ? 'info'
                              : checkLineDrift.level === 'ok'
                                ? 'success'
                                : checkLineDrift.level === 'notice'
                                  ? 'warning'
                                  : checkLineDrift.level === 'warn'
                                    ? 'warning'
                                    : 'error'
                        }
                        label={checkLineDrift.label}
                        onClick={() => setCliGuardLine(checkLine)}
                      />
                    )}
                  </Stack>

                  <Button
                    size="small"
                    variant={needsLeakFix ? 'contained' : 'outlined'}
                    color={needsLeakFix ? 'warning' : 'primary'}
                    startIcon={<AutoFixHighRounded />}
                    disabled={fixingLeak || diagnosing || saving}
                    onClick={() => setConfirmRepair(true)}
                  >
                    {fixingLeak ? '修复中…' : '一键防泄漏加固'}
                  </Button>
                </Stack>

                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={2}
                  sx={{
                    mt: 1.25,
                    pt: 1,
                    borderTop: 1,
                    borderColor: 'divider',
                  }}
                >
                  <FormControlLabel
                    sx={{ m: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={draft.blockQuic}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            blockQuic: e.target.checked,
                          }))
                        }
                      />
                    }
                    label={
                      <Typography variant="caption">
                        <strong>阻断 HTTP/3 QUIC (UDP/443)</strong>
                        （强制浏览器回退 TCP，防止绕过域名分流泄漏）
                      </Typography>
                    }
                  />
                  <FormControlLabel
                    sx={{ m: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={draft.blockAnthropicIpv6}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            blockAnthropicIpv6: e.target.checked,
                          }))
                        }
                      />
                    }
                    label={
                      <Typography variant="caption">
                        <strong>拦截 Anthropic IPv6 (2607:6bc0::/32)</strong>
                        （防止纯 IPv4 住宅代理访问 Claude 报 502）
                      </Typography>
                    }
                  />
                </Stack>
                {!configured && (
                  <Box sx={{ mt: 0.75, display: 'flex', justifyContent: 'flex-end' }}>
                    <Button
                      size="small"
                      variant="text"
                      onClick={() => setLeakShieldsExpanded(false)}
                    >
                      收起防泄漏参数
                    </Button>
                  </Box>
                )}
              </CardContent>
            </Card>
            )}
          </>
        )}
        {subTab === 'nodes' && (
          <Stack spacing={2} useFlexGap>
            {/* Hop 1: Airport */}
            <Card
              hidden={step !== 'airport' && step !== 'all'}
              data-hop="airport"
              variant="outlined"
              sx={{ borderRadius: 2.5 }}
            >
              <CardContent>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    mb: 1.5,
                  }}
                >
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                      {draft.useThreeHop ? '选择订阅入口' : '本机直连 VPS'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {draft.useThreeHop
                        ? (currentProfile?.name
                            ? '当前订阅 · ' + currentProfile.name + '。'
                            : '') + '选中后写入草稿，应用时生效。'
                        : '已跳过订阅节点。请确认本机可直接连接跳板。'}
                    </Typography>
                  </Box>
                  {(draft.useThreeHop || step === 'all') && (
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('airport')}
                    >
                      推荐机场
                    </Button>
                  )}
                </Stack>

                <Grid container spacing={2} sx={{ alignItems: 'flex-start' }}>
                  {draft.useThreeHop && (hasAirportNodes || currentProfile) && (
                    <Grid size={{ xs: 12 }}>
                      <FirstHopPicker
                        view={proxyView}
                        safeGroups={exitRoutes?.safeGroups}
                        issue={entryProblem}
                        selection={draft}
                        onRegionChange={setQualityRegion}
                        onChange={(choice) =>
                          updateDraft((prev) => ({ ...prev, ...choice }))
                        }
                      />
                    </Grid>
                  )}
                  {draft.useThreeHop && proxyView && hasAirportNodes && (
                    <Grid size={{ xs: 12 }}>
                      <details className="setup-advanced">
                        <summary>测速对比并固定节点</summary>
                        <NodeQuality
                          region={
                            qualityRegion ||
                            (draft.firstHopRegion
                              ? regionLabel(draft.firstHopRegion)
                              : '')
                          }
                          view={proxyView}
                          target={regions.length ? '' : draft.firstHopTarget}
                          pool={draft.firstHopPool}
                          choose={(firstHopTarget) =>
                            updateDraft((prev) => ({
                              ...prev,
                              firstHopTarget,
                              firstHopRegion: undefined,
                              firstHopPool: undefined,
                            }))
                          }
                        />
                      </details>
                    </Grid>
                  )}
                  {draft.useThreeHop && !hasAirportNodes && (
                    <Grid size={{ xs: 12 }}>
                      <Box
                        sx={(theme) => ({
                          p: 1.5,
                          borderRadius: 2,
                          bgcolor: alpha(theme.palette.primary.main, 0.05),
                          border: `1px dashed ${alpha(theme.palette.primary.main, 0.35)}`,
                        })}
                      >
                        <Typography
                          variant="caption"
                          color="primary"
                          sx={{ display: 'block', fontWeight: 700, mb: 1 }}
                        >
                          粘贴订阅链接，导入并设为当前订阅后即可选择节点。
                        </Typography>
                        <Stack
                          direction={{ xs: 'column', sm: 'row' }}
                          spacing={1}
                        >
                          <TextField
                            size="small"
                            fullWidth
                            placeholder="https://your-airport.example/api/v1/client/subscribe?token=..."
                            value={quickSubUrl}
                            onChange={(e) => setQuickSubUrl(e.target.value)}
                            disabled={importingSub}
                          />
                          <Button
                            variant="contained"
                            size="small"
                            startIcon={
                              importingSub ? (
                                <CircularProgress size={14} color="inherit" />
                              ) : (
                                <CloudDownloadRounded fontSize="small" />
                              )
                            }
                            disabled={importingSub || !quickSubUrl.trim()}
                            onClick={() => void handleQuickImportSub()}
                            sx={{ flexShrink: 0 }}
                          >
                            {importingSub ? '导入中...' : '导入并激活订阅'}
                          </Button>
                        </Stack>
                      </Box>
                    </Grid>
                  )}
                </Grid>
              </CardContent>
            </Card>

            {/* Hop 2: VPS */}
            <Card
              hidden={(step !== 'vps' && step !== 'all') || (step === 'vps' && draft.skipVpsHop)}
              data-hop="vps"
              variant="outlined"
              sx={{ borderRadius: 2.5 }}
            >
              <CardContent>
                {draft.skipVpsHop ? (
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1}
                    sx={{
                      alignItems: { xs: 'flex-start', sm: 'center' },
                      justifyContent: 'space-between',
                    }}
                  >
                    <Box>
                      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                        跳板 VPS（当前为免 VPS 极简两跳，已跳过）
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        订阅节点将直接链式连接你的账密静态住宅代理，无需购买或维护 VPS。
                      </Typography>
                    </Box>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          useThreeHop: true,
                          skipVpsHop: false,
                        }))
                      }
                    >
                      启用跳板 VPS（切换为三跳）
                    </Button>
                  </Stack>
                ) : (
                  <>
                <Stack
                  direction={{ xs: 'column', lg: 'row' }}
                  spacing={1.5}
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: { xs: 'flex-start', lg: 'center' },
                    mb: 2.5,
                  }}
                >
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                      跳板 VPS
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      已有代理请在下方填 SOCKS5 或 HTTP 代理端口。只有 SSH
                      登录信息时，先部署 VPS。
                    </Typography>
                  </Box>
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ flexWrap: 'wrap' }}
                  >
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<BoltRounded />}
                      onClick={() => setDeployModalOpen(true)}
                    >
                      只有 SSH · 部署 VPS
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<BuildRounded fontSize="small" />}
                      onClick={() => setMaintainModalOpen(true)}
                    >
                      VPS 运维
                    </Button>
                    <Tooltip title="如需白名单，请向服务商核对 VPS 的公网出口地址">
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ContentCopyRounded fontSize="small" />}
                        disabled={!draft.vps.server.trim()}
                        onClick={() => void handleCopyVpsIp()}
                      >
                        复制跳板地址
                      </Button>
                    </Tooltip>
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('vps')}
                    >
                      推荐 VPS
                    </Button>
                  </Stack>
                </Stack>

                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label="协议类型"
                      value={draft.vps.proxyType}
                      onChange={(e) =>
                        updateDraft((prev) => ({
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
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="跳板代理 IP / 域名"
                      placeholder="例如 vps.example.com"
                      value={draft.vps.server}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          vps: { ...prev.vps, server: e.target.value },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      size="small"
                      fullWidth
                      type="number"
                      label="端口"
                      value={draft.vps.port || ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          vps: {
                            ...prev.vps,
                            port: Number.parseInt(e.target.value, 10) || 0,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 4.5 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="用户名（可选）"
                      value={draft.vps.username ?? ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          vps: { ...prev.vps, username: e.target.value },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 5 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="密码（可选）"
                      type={showVpsPwd ? 'text' : 'password'}
                      value={draft.vps.password ?? ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          vps: { ...prev.vps, password: e.target.value },
                        }))
                      }
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                size="small"
                                edge="end"
                                onClick={() => setShowVpsPwd((v) => !v)}
                              >
                                {showVpsPwd ? (
                                  <VisibilityOffRounded fontSize="small" />
                                ) : (
                                  <VisibilityRounded fontSize="small" />
                                )}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                  </Grid>
                  <Grid
                    size={{ xs: 12, sm: 2.5 }}
                    sx={{ display: 'flex', alignItems: 'center' }}
                  >
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          disabled={draft.vps.proxyType === 'http'}
                          checked={
                            draft.vps.proxyType !== 'http' && draft.vps.udp
                          }
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              vps: { ...prev.vps, udp: e.target.checked },
                            }))
                          }
                        />
                      }
                      label={
                        draft.vps.proxyType === 'http'
                          ? 'HTTP 不启用 UDP'
                          : '开启 UDP'
                      }
                    />
                  </Grid>
                </Grid>
                  </>
                )}
              </CardContent>
            </Card>

            {/* Hop 3: Residential ISP */}
            <Card
              hidden={step !== 'residential' && step !== 'all'}
              data-hop="residential"
              variant="outlined"
              sx={{ borderRadius: 2.5 }}
            >
              <CardContent>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: { xs: 'flex-start', sm: 'center' },
                    mb: 1.5,
                  }}
                >
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                      住宅 IP
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      填写服务商提供的地址、端口和凭据。若需白名单，请添加跳板的公网出口
                      IP。
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant={
                        draft.residential.server.trim()
                          ? 'outlined'
                          : 'contained'
                      }
                      startIcon={<ContentPasteGoRounded fontSize="small" />}
                      onClick={() => void handlePasteResidential()}
                    >
                      一键粘贴解析
                    </Button>
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('residential')}
                    >
                      推荐住宅 IP
                    </Button>
                  </Stack>
                </Stack>

                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label="协议类型"
                      value={draft.residential.proxyType}
                      onChange={(e) =>
                        updateDraft((prev) => ({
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
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="静态住宅服务器 IP / 域名"
                      placeholder="例如 proxy.example.com"
                      value={draft.residential.server}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            server: e.target.value,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      size="small"
                      fullWidth
                      type="number"
                      label="端口"
                      value={draft.residential.port || ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            port: Number.parseInt(e.target.value, 10) || 0,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 4.5 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="用户名（白名单可留空）"
                      value={draft.residential.username ?? ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            username: e.target.value,
                          },
                        }))
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 5 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="密码（白名单可留空）"
                      type={showResPwd ? 'text' : 'password'}
                      value={draft.residential.password ?? ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          residential: {
                            ...prev.residential,
                            password: e.target.value,
                          },
                        }))
                      }
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                size="small"
                                edge="end"
                                onClick={() => setShowResPwd((v) => !v)}
                              >
                                {showResPwd ? (
                                  <VisibilityOffRounded fontSize="small" />
                                ) : (
                                  <VisibilityRounded fontSize="small" />
                                )}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                  </Grid>
                  <Grid
                    size={{ xs: 12, sm: 2.5 }}
                    sx={{ display: 'flex', alignItems: 'center' }}
                  >
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          disabled={draft.residential.proxyType === 'http'}
                          checked={
                            draft.residential.proxyType !== 'http' &&
                            draft.residential.udp
                          }
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              residential: {
                                ...prev.residential,
                                udp: e.target.checked,
                              },
                            }))
                          }
                        />
                      }
                      label={
                        draft.residential.proxyType === 'http'
                          ? 'HTTP 不启用 UDP'
                          : '开启 UDP'
                      }
                    />
                  </Grid>

                  <Grid size={{ xs: 12 }}>
                    <ProtectionChoice
                      line={draft}
                      profiles={draft.extraProfiles}
                      view={proxyView}
                      safeGroups={exitRoutes?.safeGroups}
                      onChange={(patch) =>
                        updateDraft((prev) => ({ ...prev, ...patch }))
                      }
                    />
                  </Grid>
                </Grid>
              </CardContent>
            </Card>

            {/* Standalone Card: Dedicated Local Port & LAN Sharing (ProxyCat Mode) */}
            {(step === 'airport' || step === 'all') && (
              <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
                <CardContent>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      mb: 1.25,
                      flexWrap: 'wrap',
                    }}
                  >
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                        独立端口 & 局域网共享
                      </Typography>
                      <span className="v2-badge v2-badge-violet">
                        {draft.localPort ? `:${draft.localPort}` : 'ProxyCat 模式'}
                      </span>
                      {draft.localPortAllowLan && (
                        <span className="v2-badge v2-badge-cyan">LAN 已开启</span>
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      供指纹浏览器、终端 CLI、同 Wi-Fi 手机或 iPad 直连此固定住宅出口
                    </Typography>
                  </Stack>
                  <LocalPortField
                    port={draft.localPort}
                    allowLan={draft.localPortAllowLan}
                    username={draft.localPortUsername ?? ''}
                    password={draft.localPortPassword ?? ''}
                    onChange={(localPort) =>
                      updateDraft((prev) => ({ ...prev, localPort }))
                    }
                    onChangeSettings={(patch) =>
                      updateDraft((prev) => ({ ...prev, ...patch }))
                    }
                    onOpenCliGuard={() => setCliGuardLine(checkLine)}
                  />
                </CardContent>
              </Card>
            )}
          </Stack>
        )}

        {subTab === 'nodes' && index >= 0 && (
          <div className="guide-controls">
            {index > 0 && !quick && (
              <Button
                size="small"
                onClick={() => goToStep(activeGuide[index - 1].id)}
              >
                上一步
              </Button>
            )}
            <span>
              {hopIncomplete
                ? step === 'airport'
                  ? hasAirportNodes
                    ? '请选择有效的订阅入口'
                    : '先导入订阅，或选「本机直连 VPS」'
                  : '请填写有效的地址和端口'
                : step === 'airport'
                  ? draft.useThreeHop
                    ? entry
                    : '本机直连 VPS'
                  : step === 'review'
                    ? scopedLines.length +
                      ' 条专线已分配用途 · 体检' +
                      checkLine.name
                    : step === 'scope'
                      ? '未选中的请求按其他规则处理'
                      : '已填内容暂存在本次向导中'}
            </span>
            {!quick &&
              step !== 'review' &&
              configured &&
              dirty &&
              !incomplete && (
                <Button size="small" onClick={() => goToStep('review')}>
                  直接去确认
                </Button>
              )}
            {step === 'review' ? (
              <>
                {(!savedConfig?.enabled || !draft.enabled) && dirty && (
                  <Button
                    size="small"
                    disabled={busy || invalidPort}
                    onClick={() => void handleSave('store')}
                  >
                    {savedConfig?.enabled ? '保存并暂停全部专线' : '仅保存配置'}
                  </Button>
                )}
                <Button
                  size="medium"
                  variant="contained"
                  disabled={busy || incomplete || !scopedLines.length}
                  onClick={() => {
                    if (savedConfig?.enabled && !dirty)
                      void handleRunDiagnostics(savedConfig, checkLine.id)
                    else void handleSave('verify')
                  }}
                >
                  {diagnosing
                    ? '验证中…'
                    : saving
                      ? '正在应用…'
                      : savedConfig?.enabled
                        ? dirty
                          ? '应用修改并验证'
                          : '重新验证'
                        : '启用并验证专线'}
                </Button>
              </>
            ) : quick ? (
              <Button
                size="small"
                variant="contained"
                disabled={busy || hopIncomplete}
                onClick={() => goToStep('review')}
              >
                {dirty ? '预览修改' : '返回预览'}
              </Button>
            ) : (
              <Button
                size="small"
                variant="contained"
                disabled={busy || hopIncomplete}
                onClick={() => goToStep(activeGuide[index + 1].id)}
              >
                下一步 · {activeGuide[index + 1].title}
              </Button>
            )}
          </div>
        )}

        {/* TAB 2: Routing Rules (with cloud hot-reload) */}
        {subTab === 'rules' && (
          <Stack spacing={2}>
            <div className="workspace-heading">
              <b>主专线分流</b>
              <span>
                已选 {draft.presetIds.length} 项 · {activeRuleCount} 条规则
              </span>
              <Button
                size="small"
                onClick={() => setSearchParams({ tab: 'multi' })}
              >
                其他专线绑定
              </Button>
            </div>
            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              sx={{
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ flexWrap: 'wrap', alignItems: 'center' }}
              >
                <Button
                  size="small"
                  variant="contained"
                  disabled={!presets.length}
                  onClick={() => selectCategory()}
                >
                  推荐组合
                </Button>
                <TextField
                  select
                  size="small"
                  sx={{ minWidth: 165 }}
                  value=""
                  label="按分类快速选择"
                  onChange={(e) => selectCategory(e.target.value)}
                >
                  {presets.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      仅 {c.title}
                    </MenuItem>
                  ))}
                </TextField>
                <Button
                  size="small"
                  color="inherit"
                  onClick={() =>
                    updateDraft((prev) => ({ ...prev, presetIds: [] }))
                  }
                >
                  清空勾选
                </Button>
                <Button
                  size="small"
                  variant="text"
                  startIcon={
                    refreshingPresets ? (
                      <CircularProgress size={13} />
                    ) : (
                      <RefreshRounded fontSize="small" />
                    )
                  }
                  title={
                    presetCatalog
                      ? 'v' +
                        presetCatalog.version +
                        ' · ' +
                        PRESET_SOURCE_LABEL[presetCatalog.source]
                      : undefined
                  }
                  disabled={refreshingPresets}
                  onClick={() => void handleRefreshPresets()}
                >
                  同步
                </Button>
              </Stack>

              <TextField
                size="small"
                placeholder="搜索服务、域名、网段或进程…"
                value={presetSearch}
                onChange={(e) => setPresetSearch(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing)
                    setPresetSearch('')
                }}
                sx={{ minWidth: 218, flex: '1 0 232px' }}
                slotProps={{
                  htmlInput: { 'aria-label': '搜索分流规则' },
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchRounded fontSize="small" />
                      </InputAdornment>
                    ),
                    endAdornment: presetSearch && (
                      <InputAdornment position="end">
                        <IconButton
                          size="small"
                          edge="end"
                          aria-label="清空搜索"
                          onClick={() => setPresetSearch('')}
                        >
                          <CloseRounded fontSize="small" />
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                }}
              />
            </Stack>

            {!draft.enabled && (
              <Typography variant="caption" color="text.secondary">
                专线未启用。可先保存选择，启用后对新连接生效。
              </Typography>
            )}
            {presetCatalog?.pendingVersion && (
              <Alert severity="warning">
                v{presetCatalog.pendingVersion} 已下载，内核尚未应用。当前保留 v
                {presetCatalog.version}，下次同步会自动重试。
              </Alert>
            )}
            {presetError && !presetCatalog ? (
              <Alert severity="warning">规则读取失败，请重试同步。</Alert>
            ) : !presetCatalog ? (
              <Typography>正在读取规则库…</Typography>
            ) : (
              <RuleCatalog
                categories={presets}
                selected={draft.presetIds}
                search={presetSearch}
                toggle={togglePresets}
              />
            )}

            {/* Excluded domains (routed to airport to save residential quota) */}
            {draft.excludedDomains.length > 0 && (
              <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
                <CardContent>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', mb: 1 }}
                  >
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      省流排除域名（优先走订阅，点击 × 恢复）
                    </Typography>
                    <span className="v2-badge v2-badge-amber">
                      {draft.excludedDomains.length} 条省流
                    </span>
                  </Stack>
                  <Stack
                    direction="row"
                    spacing={0.75}
                    useFlexGap
                    sx={{ flexWrap: 'wrap' }}
                  >
                    {draft.excludedDomains.map((domain) => (
                      <Chip
                        key={domain}
                        size="small"
                        color="warning"
                        variant="outlined"
                        label={domain}
                        onDelete={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            excludedDomains: prev.excludedDomains.filter(
                              (d) => d !== domain,
                            ),
                          }))
                        }
                      />
                    ))}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {/* Custom domains (grouped with website rules) */}
            <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
              <CardContent>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    mb: 1,
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    自定义锁定住宅 IP 域名（每行一个）
                  </Typography>
                  <span className="v2-badge v2-badge-cobalt">
                    {parseCustomDomainLines(customDomainsText).length} 条自定义
                  </span>
                </Stack>
                <TextField
                  multiline
                  minRows={3}
                  maxRows={8}
                  fullWidth
                  size="small"
                  placeholder={
                    '例如：\nhttps://stripe.com/dashboard\n*.midjourney.com\nupwork.com'
                  }
                  helperText="自动去除 https://、路径与 *. 前缀，置顶注入为 DOMAIN-SUFFIX,<域名>,固定住宅IP"
                  value={customDomainsText}
                  onChange={(e) => {
                    const val = e.target.value
                    setLocalCustomDomainsText(val)
                    updateDraft((prev) => ({
                      ...prev,
                      customDomains: parseCustomDomainLines(val),
                    }))
                  }}
                />
              </CardContent>
            </Card>
          </Stack>
        )}
        {subTab === 'apps' && (
          <Stack spacing={2}>
            <RoutingScenes
              initialTarget={
                typeof state?.targetId === 'string' ? state.targetId : undefined
              }
              initialProcess={
                typeof state?.processName === 'string'
                  ? state.processName
                  : undefined
              }
              config={draft}
              savedConfig={savedConfig}
              busy={saving}
              dirty={dirty}
              updateProcesses={updateProcesses}
              apply={(next) => void handleSave('apply', next)}
            />
            {/* Process / Fingerprint Browser binding (PROCESS-NAME) */}
            <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
              <CardContent>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    mb: 1,
                  }}
                >
                  <Box>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      主专线快捷进程绑定
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      一键勾选常用开发工具 / 指纹浏览器绑定主专线，优先于普通网站规则。
                    </Typography>
                  </Box>
                  <span className="v2-badge v2-badge-cobalt">
                    {draft.processNames.length} 个进程
                  </span>
                </Stack>

                <Stack
                  direction="row"
                  spacing={0.75}
                  useFlexGap
                  sx={{ flexWrap: 'wrap', mb: 1.5 }}
                >
                  {processPresets.map((name) => {
                    const active = draft.processNames.some(
                      (p) => processKey(p) === processKey(name),
                    )
                    return (
                      <Chip
                        key={name}
                        size="small"
                        label={name}
                        color={active ? 'primary' : 'default'}
                        variant={active ? 'filled' : 'outlined'}
                        onClick={() => {
                          const nextProcs = active
                            ? draft.processNames.filter(
                                (p) => processKey(p) !== processKey(name),
                              )
                            : [...draft.processNames, name]
                          updateProcesses('main', nextProcs)
                        }}
                      />
                    )
                  })}
                </Stack>

                <ListField
                  label="自定义绑定进程名（逗号分隔，自动提取可执行文件名）"
                  placeholder={
                    isWindows
                      ? '例如：Cursor.exe, AdsPower Global.exe, chrome.exe'
                      : '例如：Cursor, AdsPower Global, Google Chrome'
                  }
                  values={draft.processNames}
                  update={(names) => updateProcesses('main', names, true)}
                  commit={() => updateProcesses('main', draft.processNames)}
                />
              </CardContent>
            </Card>
          </Stack>
        )}

        {/* TAB 3: V2 Port Pool & Fingerprint Browser Matrix (ProxyCat-style) */}
        {subTab === 'multi' && (
          <PortPoolWorkspace
            config={draft}
            view={proxyView}
            safeGroups={exitRoutes?.safeGroups}
            presets={presets}
            processPresets={processPresets}
            updateProcesses={updateProcesses}
            onUpdateConfig={updateDraft}
            onOpenVps={(id, activity) => {
              setVpsProfileId(id)
              if (activity === 'deploy') setDeployModalOpen(true)
              else setMaintainModalOpen(true)
            }}
            onOpenBatchImport={() => {
              setBatchExportFilter({})
              setBatchInitialTab('import')
              setBatchModalOpen(true)
            }}
            onOpenBatchExport={(opts) => {
              setBatchExportFilter(opts ?? {})
              setBatchInitialTab('export')
              setBatchModalOpen(true)
            }}
            onOpenCliGuard={(line) => setCliGuardLine(line)}
            onOpenMultiDevice={(line) => setMultiDeviceLine(line)}
            onEditMainLine={() => setSearchParams({}, { replace: true })}
            onTestLine={(id) => {
              setSelectedCheck(id)
              void handleRunDiagnostics(savedConfig, id)
            }}
            testingLineId={diagnosing ? selectedCheck : null}
            dirty={dirty}
            canApply={!busy && (!draft.enabled || !incomplete)}
            onSaveAndApply={() => void handleSave('apply')}
          />
        )}

        {/* TAB 4: YAML Preview */}
        {subTab === 'preview' && (
          <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
            <CardContent>
              <Stack
                direction="row"
                sx={{
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  mb: 1.5,
                }}
              >
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    原生渲染注入预览（密码已脱敏）
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    由 Rust
                    更新订阅或重载配置时，自动加入主专线与已启用的附加专线。
                  </Typography>
                </Box>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!yamlPreview}
                  startIcon={<ContentCopyRounded fontSize="small" />}
                  onClick={() => {
                    if (!yamlPreview) return
                    void writeText(yamlPreview).then(() =>
                      showNotice.success('已复制脱敏 YAML 片段'),
                    )
                  }}
                >
                  复制 YAML
                </Button>
              </Stack>

              <Box
                component="pre"
                sx={(theme) => ({
                  m: 0,
                  p: 2,
                  borderRadius: 2,
                  overflowX: 'auto',
                  maxHeight: 460,
                  fontFamily: 'monospace',
                  fontSize: 12.5,
                  lineHeight: 1.65,
                  bgcolor:
                    theme.palette.mode === 'dark'
                      ? alpha('#000000', 0.35)
                      : alpha('#0f172a', 0.04),
                  border: `1px solid ${theme.palette.divider}`,
                })}
              >
                {yamlPreview === null
                  ? '暂时无法生成预览，请稍后重试。'
                  : (yamlPreview ?? '正在生成配置预览…')}
              </Box>
            </CardContent>
          </Card>
        )}
      </Stack>

      {dirty && !guided && (
        <div className="v2-dirty-bar" role="status">
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <span className="v2-badge v2-badge-amber">有未保存修改</span>
            <Typography variant="body2" color="text.secondary">
              {draft.enabled
                ? incomplete
                  ? '请先补全必填的住宅出口或入口节点后再应用'
                  : '保存后将热重载内核，立即对新连接生效'
                : '当前总开关未开启，保存将仅写入草稿'}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              color="inherit"
              disabled={busy}
              onClick={() => {
                setEntryDraft(undefined)
                setLocalDraft(null)
                setLocalCustomDomainsText(null)
                setLastReport(null)
                if (searchParams.has('mode')) {
                  const next = new URLSearchParams(searchParams)
                  next.delete('mode')
                  setSearchParams(next, { replace: true })
                }
              }}
            >
              放弃修改
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={busy || (draft.enabled && incomplete)}
              startIcon={
                saving ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <SaveRounded fontSize="small" />
                )
              }
              onClick={() => void handleSave('apply')}
            >
              {saving
                ? '正在应用…'
                : draft.enabled
                  ? '保存并应用'
                  : '仅保存草稿'}
            </Button>
          </Stack>
        </div>
      )}

      {deployModalOpen && (
        <VpsDeployModal
          open={deployModalOpen}
          initialHost={vpsEndpoint.server}
          initialSocksPort={vpsEndpoint.port || 20880}
          mixedPort={diagnostics?.mixedPort ?? 17897}
          onClose={() => {
            setDeployModalOpen(false)
            setVpsProfileId(undefined)
          }}
          onDeployed={handleVpsDeployed}
          onJumpToVpsResources={() => jumpToResource('vps')}
        />
      )}

      {maintainModalOpen && (
        <VpsMaintainModal
          open={maintainModalOpen}
          initialHost={vpsEndpoint.server}
          currentPort={vpsEndpoint.port || 20880}
          mixedPort={diagnostics?.mixedPort ?? 17897}
          onClose={() => {
            setMaintainModalOpen(false)
            setVpsProfileId(undefined)
          }}
          onRotated={handleVpsDeployed}
        />
      )}

      {effectiveBackupOpen && (
        <BackupBundleModal
          open={effectiveBackupOpen}
          onClose={closeBackupModal}
          onImported={(imported) => {
            setEntryDraft(undefined)
            setLocalDraft(null)
            setLocalCustomDomainsText(null)
            setLastReport(null)
            void mutateConfig(imported, false)
            void mutateDiagnostics()
          }}
        />
      )}

      {cliGuardLine && (
        <CliGuardModal
          open={!!cliGuardLine}
          line={cliGuardLine}
          currentExitIp={
            chainReport && lastReport?.id === cliGuardLine.id
              ? chainReport.exitIntel?.exitIp
              : undefined
          }
          onClose={() => setCliGuardLine(null)}
        />
      )}

      {multiDeviceLine && (
        <MultiDeviceExportModal
          open={!!multiDeviceLine}
          line={multiDeviceLine}
          presets={presets}
          blockQuic={draft.blockQuic}
          blockAnthropicIpv6={draft.blockAnthropicIpv6}
          onClose={() => setMultiDeviceLine(null)}
        />
      )}

      {localBridgeOpen && (
        <LocalBridgeModal
          open={localBridgeOpen}
          onClose={() => setLocalBridgeOpen(false)}
        />
      )}

      {pendingAudit && (
        <RouteChangeAuditDialog
          open={!!pendingAudit}
          impacts={pendingAudit.impacts}
          auditError={pendingAudit.auditError}
          saving={saving}
          onCancel={() => setPendingAudit(null)}
          onConfirm={() => {
            const next = pendingAudit
            setPendingAudit(null)
            void handleSave(next.action, next.scene, true)
          }}
        />
      )}

      {effectiveBatchOpen && (
        <BatchResidentialModal
          open={effectiveBatchOpen}
          initialTab={batchInitialTab}
          config={draft}
          mixedPort={diagnostics?.mixedPort ?? 17897}
          verifiedOnly={batchExportFilter.verifiedOnly}
          allowedLineIds={batchExportFilter.allowedLineIds}
          onClose={closeBatchModal}
          onAppendProfiles={(created) =>
            updateDraft((prev) => ({
              ...prev,
              enabled: true,
              extraProfiles: [...prev.extraProfiles, ...created],
            }))
          }
        />
      )}
    </BasePage>
  )
}

export default FixedIpPage
