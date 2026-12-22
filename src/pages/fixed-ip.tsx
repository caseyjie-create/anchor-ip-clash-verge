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
  buildPlainLanguageDiagnosis,
  hasIpQualityRisk,
  type DiagnosticRepairActionId,
} from '@/components/fixed-ip/diagnostic-report'
import {
  recordExitIpObservation,
  useExitDriftSummary,
} from '@/components/fixed-ip/exit-drift-history'
import { ExitFamilyCheck } from '@/components/fixed-ip/exit-family-check'
import {
  buildBrowserCheckUrl,
  evaluateExitLock,
} from '@/components/fixed-ip/exit-lock'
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
  invalidateCachedPurity,
  isPuritySnapshotValidForLine,
  lineEndpointFingerprint,
  saveCachedPurity,
  useCachedPurity,
} from '@/components/fixed-ip/purity-cache'
import { RouteChangeAuditDialog } from '@/components/fixed-ip/route-change-audit-dialog'
import { RoutingScenes } from '@/components/fixed-ip/routing-scenes'
import { RuleCatalog } from '@/components/fixed-ip/rule-catalog'
import { readExitReferenceIp } from '@/components/fixed-ip/use-exit-reference'
import { useFixedIpLockPauses } from '@/components/fixed-ip/use-lock-pauses'
import { VpsDeployModal } from '@/components/fixed-ip/vps-deploy-modal'
import { VpsMaintainModal } from '@/components/fixed-ip/vps-maintain-modal'
import { RouteLocationEditor } from '@/components/home/route-locations'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { bi, useBi } from '@/services/anchor-i18n'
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
  patchClashMode,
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
import { setCacheData } from '@/services/query-client'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'
import getSystem from '@/utils/get-system'
import { openExternalUrl } from '@/utils/open-external-url'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'
import {
  editProcessBindings,
  processKey,
  resolveProcessBindings,
} from '@/utils/process-bindings'
import { poolLabel, regionLabel } from '@/utils/proxy-region'

import ResourcesPage from './resources'
import '@/components/fixed-ip/line-guide.scss'

const getGuide = () =>
  [
    { id: 'airport', title: bi('选择入口', 'Transit Entry') },
    { id: 'vps', title: bi('跳板 VPS', 'Jump VPS') },
    { id: 'residential', title: bi('固定出口', 'Residential Exit') },
    { id: 'scope', title: bi('选择范围', 'Scope') },
    { id: 'review', title: bi('确认启用', 'Review & Enable') },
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

const presetSourceLabel = (source: 'remote' | 'cache' | 'embedded') =>
  ({
    remote: bi('云端规则', 'Cloud Rules'),
    cache: bi('本地缓存', 'Cached Rules'),
    embedded: bi('内置规则', 'Built-in Rules'),
  })[source]

const parseCustomDomainLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

const FixedIpPage = () => {
  const biLocal = useBi()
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
  const [localDraft, setLocalDraft] = useState<FixedIpConfig | null>(() => {
    try {
      const raw = sessionStorage.getItem('anchor_ip_fixed_draft_v1')
      if (!raw) return null
      const parsed = JSON.parse(raw) as unknown
      if (!parsed || typeof parsed !== 'object') return null
      const restored = parsed as FixedIpConfig
      // Never let a stale sessionStorage draft clobber a freshly chosen transit entry from /proxies.
      return entryDraft
        ? { ...restored, ...entryDraft, useThreeHop: true }
        : restored
    } catch {
      return null
    }
  })
  const [localCustomDomainsText, setLocalCustomDomainsText] = useState<
    string | null
  >(() => {
    try {
      return sessionStorage.getItem('anchor_ip_fixed_domains_v1')
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (localDraft) {
        sessionStorage.setItem(
          'anchor_ip_fixed_draft_v1',
          JSON.stringify(localDraft),
        )
      } else {
        sessionStorage.removeItem('anchor_ip_fixed_draft_v1')
      }
    } catch {
      // Ignore sessionStorage errors.
    }
  }, [localDraft])
  useEffect(() => {
    try {
      if (localCustomDomainsText !== null) {
        sessionStorage.setItem(
          'anchor_ip_fixed_domains_v1',
          localCustomDomainsText,
        )
      } else {
        sessionStorage.removeItem('anchor_ip_fixed_domains_v1')
      }
    } catch {
      // Ignore sessionStorage errors.
    }
  }, [localCustomDomainsText])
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
    failedRun?: boolean
  } | null>(null)
  const clearPersistedDraft = useCallback(() => {
    try {
      sessionStorage.removeItem('anchor_ip_fixed_draft_v1')
      sessionStorage.removeItem('anchor_ip_fixed_domains_v1')
    } catch {
      // Ignore sessionStorage errors.
    }
    setEntryDraft(undefined)
    setLocalDraft(null)
    setLocalCustomDomainsText(null)
    setLastReport(null)
  }, [])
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
    scopeLabel?: string
  }>({})
  const [quickSubUrl, setQuickSubUrl] = useState('')
  const [importingSub, setImportingSub] = useState(false)
  const [subImportState, setSubImportState] = useState<{
    url: string
    uid: string
    failedStep: 'activate' | 'refresh'
    detail: string
  } | null>(null)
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
  const guideSteps = getGuide()
  const activeGuide = useMemo(
    () =>
      draft.skipVpsHop && requestedStep !== 'vps'
        ? guideSteps.filter((g) => g.id !== 'vps')
        : [...guideSteps],
    [draft.skipVpsHop, guideSteps, requestedStep],
  )
  const latchedStepRef = useRef<string | null>(null)
  if (requestedStep) {
    latchedStepRef.current = requestedStep
  } else if (requestedMode !== 'novps' && requestedMode !== 'three') {
    latchedStepRef.current = null
  }
  // Infer the initial missing step from saved baseline (never live-typed draft)
  // so typing the first character in residential/VPS inputs never jumps steps.
  const inferredFirstMissingStep = !hasAirportNodes
    ? 'airport'
    : !baseline.skipVpsHop && !baseline.vps.server.trim()
      ? 'vps'
      : !baseline.residential.server.trim()
        ? 'residential'
        : 'review'
  const step = requestedStep
    ? (activeGuide.find(({ id }) => id === requestedStep)?.id ?? 'all')
    : requestedMode === 'novps' || requestedMode === 'three'
      ? (latchedStepRef.current ?? inferredFirstMissingStep)
      : 'all'
  useEffect(() => {
    if (
      requestedStep ||
      (requestedMode !== 'novps' && requestedMode !== 'three') ||
      !savedConfig ||
      (proxyView === undefined && localDraft === null)
    ) {
      return
    }
    const targetStep = latchedStepRef.current ?? inferredFirstMissingStep
    latchedStepRef.current = targetStep
    const next = new URLSearchParams(searchParams)
    next.set('step', targetStep)
    setSearchParams(next, { replace: true })
  }, [
    requestedStep,
    requestedMode,
    savedConfig,
    proxyView,
    localDraft,
    inferredFirstMissingStep,
    searchParams,
    setSearchParams,
  ])
  const index = activeGuide.findIndex(({ id }) => id === step)
  const goToStep = (id: string) => {
    if (
      (requestedMode === 'novps' || requestedMode === 'three') &&
      localDraft === null
    ) {
      setLocalDraft(baseline)
    }
    latchedStepRef.current = id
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
      let latestRevision = exitRoutes?.revision ?? ''
      const startedAt = Date.now()
      const probeId = nextProbeId('diag')
      try {
        const target = configuredLines(subject).find((l) => l.id === id)
        const outbound = lineTarget(subject, id)
        if (!target || !outbound)
          throw new Error(
            bi(
              '请先保存并启用所选专线',
              'Save and enable the selected fixed IP line first',
            ),
          )
        const [routes, freshView] = await Promise.all([
          getExitRoutes(),
          mutateProxyView().catch(() => proxyView),
        ])
        latestRevision = routes.revision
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
            ? bi(
                `${lockEval.reason}（正在等待内核确认暂停）`,
                `${lockEval.reason} (waiting for core pause confirmation)`,
              )
            : report.overallOk
              ? undefined
              : report.summary,
        })
        if (intel) {
          saveCachedPurity(id, intel, lineEndpointFingerprint(target))
          if (intel.confirmed) {
            recordExitIpObservation(id, intel.exitIp, loc || undefined)
          }
        } else {
          invalidateCachedPurity(id)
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
        const targetPinnedIp =
          target.lockedExitIp?.trim() || readExitReferenceIp(target)?.trim() || null
        const diagSummary = buildPlainLanguageDiagnosis(
          report,
          diagnostics,
          lockPauses.get(id),
          {
            useThreeHop: target.useThreeHop,
            skipVpsHop: target.skipVpsHop,
            localPort: target.localPort,
            pinnedIp: targetPinnedIp,
          },
        )
        showNotice.info(target.name + ' · ' + diagSummary.headline)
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
        invalidateCachedPurity(id)
        setLastReport({
          id,
          report: {
            stages: [],
            exitIntel: null,
            overallOk: false,
            summary: detail,
          },
          checkedAt: failNow,
          generation: key?.[7] ?? 0,
          revision: latestRevision,
          failedRun: true,
        })
        showNotice.error(
          bi(`专线分段诊断失败：${detail}`, `Chain diagnostics failed: ${detail}`),
        )
      } finally {
        setDiagnosing(false)
      }
    },
    [
      publishSample,
      savedConfig,
      mutateProxyView,
      proxyView,
      exitRoutes?.revision,
      diagnostics,
      lockPauses,
    ],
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
  const checkLinePinnedIp =
    checkLine.lockedExitIp?.trim() || readExitReferenceIp(checkLine)?.trim() || null
  const checkExitPinnedMatch = Boolean(
    chainReport?.exitIntel?.confirmed &&
      checkLinePinnedIp &&
      checkLinePinnedIp === chainReport.exitIntel.exitIp.trim(),
  )
  const checkExitBaselineOk = Boolean(
    chainReport?.exitIntel?.confirmed &&
      (chainReport.exitIntel.ipMatched || checkExitPinnedMatch),
  )
  const checkExitQualityRisk = hasIpQualityRisk(chainReport?.exitIntel)
  const checkChainDiagnosis = useMemo(
    () =>
      chainReport
        ? buildPlainLanguageDiagnosis(
            chainReport,
            diagnostics,
            lockPauses.get(checkLine.id),
            {
              useThreeHop: checkLine.useThreeHop,
              skipVpsHop: checkLine.skipVpsHop,
              localPort: checkLine.localPort,
              pinnedIp: checkLinePinnedIp,
            },
          )
        : null,
    [
      chainReport,
      checkLine.id,
      checkLine.localPort,
      checkLine.skipVpsHop,
      checkLine.useThreeHop,
      checkLinePinnedIp,
      diagnostics,
      lockPauses,
    ],
  )
  const checkOutbound = lineTarget(savedConfig, checkLine.id)
  const checkEntry = checkLine.useThreeHop
    ? resolveEntry(
        checkLine,
        dirty ? undefined : checkOutbound,
        exitRoutes,
        proxyView,
      )
    : checkLine.skipVpsHop
      ? biLocal('本机直连住宅代理', 'Direct to Residential Proxy')
      : biLocal('本机直连 VPS', 'Direct to Jump VPS')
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
      clearPersistedDraft()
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
            ? biLocal(
                '配置已应用，规则对新连接生效',
                'Configuration applied; rules apply to new connections',
              )
            : biLocal(
                '配置已保存，专线未启用',
                'Configuration saved (lines disabled)',
              ),
        )
      }
    } catch (err) {
      showNotice.error(
        biLocal(`保存失败：${errorDetail(err)}`, `Save failed: ${errorDetail(err)}`),
      )
    } finally {
      setSaving(false)
    }
  }

  const handleQuickImportSub = async () => {
    const url = quickSubUrl.trim()
    if (!url) {
      showNotice.error(
        biLocal(
          '请先粘贴机场订阅链接（http:// 或 https://）',
          'Paste a subscription URL (http:// or https://) first',
        ),
      )
      return
    }
    const activateAndRefresh = async (
      uid: string,
      sourceUrl: string,
      skipActivate: boolean,
    ) => {
      if (!skipActivate) {
        try {
          const { value: outcome } = await mutate(
            () => patchProfilesConfig({ current: uid }),
            { id: 'patch-profiles-config', errorNotice: false },
          )
          if (outcome.status !== 'valid') {
            const detail =
              'detail' in outcome && outcome.detail
                ? String(outcome.detail)
                : biLocal(`校验状态：${outcome.status}`, `Status: ${outcome.status}`)
            setSubImportState({
              url: sourceUrl,
              uid,
              failedStep: 'activate',
              detail,
            })
            showNotice.warning(
              biLocal(
                '订阅已保存（不会重复导入），但激活失败，请点击「仅重试激活」。',
                'Subscription saved (will not duplicate), but activation failed. Click "Retry Activate".',
              ),
            )
            return
          }
        } catch (err) {
          const detail =
            typeof err === 'object' && err !== null && 'detail' in err
              ? String((err as { detail: unknown }).detail)
              : String(err)
          setSubImportState({
            url: sourceUrl,
            uid,
            failedStep: 'activate',
            detail,
          })
          showNotice.warning(
            biLocal(
              `订阅已保存（不会重复导入），但激活失败：${detail}`,
              `Subscription saved (will not duplicate), but activation failed: ${detail}`,
            ),
          )
          return
        }
      }

      try {
        // Fetch directly so refresh failures throw instead of being swallowed by SWR no-arg mutate().
        const [freshView, freshRoutes] = await Promise.all([
          getProxyView(),
          getExitRoutes(),
        ])
        await Promise.all([
          mutateProxyView(freshView, { revalidate: false }),
          refreshExitRoutes(freshRoutes, { revalidate: false }),
        ])
        setSubImportState(null)
        setQuickSubUrl('')
        showNotice.success(
          biLocal(
            '订阅已保存、激活并刷新节点，请确认中转地区或节点。',
            'Subscription saved, activated, and nodes refreshed. Choose your transit region or node.',
          ),
        )
      } catch (err) {
        const detail =
          typeof err === 'object' && err !== null && 'detail' in err
            ? String((err as { detail: unknown }).detail)
            : String(err)
        setSubImportState({
          url: sourceUrl,
          uid,
          failedStep: 'refresh',
          detail,
        })
        showNotice.warning(
          biLocal(
            `订阅已保存并激活，但刷新节点列表失败：${detail}，请点击「仅重试刷新」。`,
            `Subscription saved and activated, but node refresh failed: ${detail}. Click "Retry Refresh".`,
          ),
        )
      }
    }

    setImportingSub(true)
    try {
      // Only reuse a pending saved UID when retrying the exact same URL.
      const matchingPending =
        subImportState && subImportState.url === url ? subImportState : null
      let uid = matchingPending?.uid
      const skipActivate = matchingPending?.failedStep === 'refresh'
      if (!uid) {
        if (subImportState) setSubImportState(null)
        try {
          const res = await mutate(() => importProfile(url), {
            id: 'import-profile',
            errorNotice: false,
          })
          uid = res.value
        } catch (err) {
          const detail =
            typeof err === 'object' && err !== null && 'detail' in err
              ? String((err as { detail: unknown }).detail)
              : String(err)
          showNotice.error(
            biLocal(`保存订阅失败：${detail}`, `Failed to save subscription: ${detail}`),
          )
          return
        }
      }
      await activateAndRefresh(uid, url, skipActivate)
    } finally {
      setImportingSub(false)
    }
  }

  const handleRetrySubImportStep = async () => {
    if (!subImportState) return
    setImportingSub(true)
    try {
      const { url, uid, failedStep } = subImportState
      if (failedStep === 'activate') {
        try {
          const { value: outcome } = await mutate(
            () => patchProfilesConfig({ current: uid }),
            { id: 'patch-profiles-config', errorNotice: false },
          )
          if (outcome.status !== 'valid') {
            const detail =
              'detail' in outcome && outcome.detail
                ? String(outcome.detail)
                : biLocal(`校验状态：${outcome.status}`, `Status: ${outcome.status}`)
            setSubImportState({ url, uid, failedStep: 'activate', detail })
            showNotice.warning(
              biLocal(
                `重试激活仍未通过（${detail}），订阅仍已保留`,
                `Activation retry failed (${detail}); saved subscription preserved`,
              ),
            )
            return
          }
        } catch (err) {
          const detail =
            typeof err === 'object' && err !== null && 'detail' in err
              ? String((err as { detail: unknown }).detail)
              : String(err)
          setSubImportState({ url, uid, failedStep: 'activate', detail })
          showNotice.warning(
            biLocal(`重试激活失败：${detail}`, `Activation retry failed: ${detail}`),
          )
          return
        }
      }
      try {
        const [freshView, freshRoutes] = await Promise.all([
          getProxyView(),
          getExitRoutes(),
        ])
        await Promise.all([
          mutateProxyView(freshView, { revalidate: false }),
          refreshExitRoutes(freshRoutes, { revalidate: false }),
        ])
        setSubImportState(null)
        setQuickSubUrl('')
        showNotice.success(
          biLocal(
            '订阅已激活并刷新节点列表。',
            'Subscription activated and node list refreshed.',
          ),
        )
      } catch (err) {
        const detail =
          typeof err === 'object' && err !== null && 'detail' in err
            ? String((err as { detail: unknown }).detail)
            : String(err)
        setSubImportState({ url, uid, failedStep: 'refresh', detail })
        showNotice.warning(
          biLocal(`重试刷新节点失败：${detail}`, `Node refresh retry failed: ${detail}`),
        )
      }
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
        showNotice.warning(
          biLocal(
            '新规则尚未生效，已保留原版规则，将自动重试',
            'New rules not active yet; kept previous version and will retry automatically',
          ),
        )
      } else if (!fresh.checkedRemote) {
        showNotice.warning(
          biLocal(
            `未能连接云端，继续使用本机规则库 v${fresh.version}`,
            `Could not reach cloud; continuing with local rule catalog v${fresh.version}`,
          ),
        )
      } else {
        showNotice.success(
          biLocal(
            `规则库已同步至 v${fresh.version}`,
            `Rule catalog synced to v${fresh.version}`,
          ),
        )
      }
    } catch (err) {
      showNotice.error(
        biLocal(
          `同步云端规则库失败：${errorDetail(err)}`,
          `Failed to sync cloud rule catalog: ${errorDetail(err)}`,
        ),
      )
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
          ? biLocal(
              '已修复分流与防泄漏设置，正在复检专线',
              'Anti-leak and routing settings hardened; re-probing line',
            )
          : biLocal(
              '已修复分流与防泄漏设置，请在启用后验证专线。',
              'Anti-leak and routing settings hardened; verify after enabling.',
            ),
      )
      if (canVerify)
        await handleRunDiagnostics(refreshedConfig ?? savedConfig, checkLine.id)
    } catch (err) {
      showNotice.error(
        biLocal(
          `修复防泄漏配置失败：${errorDetail(err)}`,
          `Failed to harden anti-leak settings: ${errorDetail(err)}`,
        ),
      )
    } finally {
      setFixingLeak(false)
    }
  }

  const handleCopyVpsIp = async () => {
    const ip = draft.vps.server.trim()
    if (!ip) {
      showNotice.info(
        biLocal(
          '请先填写跳板地址或部署 VPS',
          'Enter a jump VPS host or deploy one first',
        ),
      )
      return
    }
    try {
      await writeText(ip)
      showNotice.success(
        biLocal(
          '已复制跳板地址。添加白名单前请核对实际出口公网 IP。',
          'Copied jump VPS address. Verify its actual outbound public IP before whitelisting.',
        ),
      )
    } catch {
      showNotice.error(biLocal('复制跳板地址失败', 'Failed to copy VPS address'))
    }
  }

  const handlePasteResidential = async () => {
    try {
      const text = await readText()
      const parsed = parseProxyEndpointString(text)
      if (!parsed) {
        showNotice.error(
          biLocal(
            '未能识别剪贴板内容，支持格式：IP:端口:用户名:密码 或 socks5://用户:密码@IP:端口',
            'Could not parse clipboard; supports IP:Port:User:Pass or socks5://user:pass@ip:port',
          ),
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
          ? biLocal(
              `已智能解析并回填住宅代理：${parsed.server}:${parsed.port}`,
              `Parsed residential proxy: ${parsed.server}:${parsed.port}`,
            )
          : biLocal(
              `已回填住宅代理：${parsed.server}:${parsed.port}（已清空旧凭据，适用白名单免密模式）`,
              `Filled residential proxy ${parsed.server}:${parsed.port} (cleared old credentials for whitelist mode)`,
            ),
      )
    } catch {
      showNotice.error(biLocal('读取剪贴板失败', 'Failed to read clipboard'))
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
      ? guideSteps[1]
      : !draft.residential.server.trim() ||
          !Number.isInteger(draft.residential.port) ||
          draft.residential.port < 1 ||
          draft.residential.port > 65535
        ? guideSteps[2]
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
    (!dirty &&
    (runningEntry === biLocal('已阻止直连', 'Direct blocked') ||
      runningEntry === biLocal('未接入订阅', 'Subscription not linked'))
      ? biLocal(
          '当前中转未接入有效的订阅节点，请重选入口并重新应用。',
          'Current transit is not linked to a valid subscription node; reselect transit and re-apply.',
        )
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
      ? biLocal('直连住宅 · 仅经住宅代理', 'Direct · Residential proxy only')
      : biLocal('两跳 · 本机直连 VPS', '2-Hop · Direct to VPS')
    : needsEntrance
      ? (draft.skipVpsHop
          ? biLocal('免 VPS 两跳', 'No-VPS 2-Hop')
          : biLocal('三跳', '3-Hop')) +
        biLocal(' · 请重选入口', ' · Reselect transit')
      : runningEntry
        ? biLocal('当前入口 · ', 'Active transit · ') + runningEntry
        : regions.length
          ? poolLabel(regions) + biLocal('自动优选', ' Auto')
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
                  {biLocal('重试', 'Retry')}
                </Button>
                <Button
                  size="small"
                  onClick={() => void navigate('/settings?recovery=1')}
                >
                  {biLocal('恢复中心', 'Recovery Center')}
                </Button>
              </>
            }
          >
            {biLocal(
              '读取专线配置失败，已暂停编辑以保护现有配置。',
              'Failed to load fixed-IP config; editing paused to protect existing settings.',
            )}
          </Alert>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {biLocal('正在读取专线配置…', 'Loading fixed-IP configuration…')}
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
              {biLocal('端口池 · 指纹浏览器', 'Port Pool · Browser Matrix')}
            </Typography>
            <span className="v2-badge v2-badge-violet">
              {biLocal('ProxyCat 独立端口矩阵', 'Dedicated Port Matrix')}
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
              {biLocal('未保存', 'Unsaved')}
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
                  {biLocal('全部专线（保存后生效）', 'All Lines (Save to apply)')}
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
            {biLocal('CLI / MCP / 助手', 'CLI / MCP / Ext')}
          </Button>
          <Button
            variant="outlined"
            size="small"
            startIcon={<ImportExportRounded fontSize="small" />}
            disabled={busy || dirty}
            onClick={() => setBackupModalOpen(true)}
          >
            {biLocal('加密备份', 'Backup')}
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
                  ? biLocal('保存并应用', 'Save & Apply')
                  : biLocal('保存并启用', 'Save & Enable')
                : savedConfig?.enabled
                  ? biLocal('保存并暂停全部专线', 'Save & Pause All')
                  : biLocal('仅保存配置', 'Save Draft')}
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
                  {biLocal('重选中转', 'Reselect Transit')}
                </Button>
              }
            >
              {biLocal('主专线', 'Primary Line')} · {entryProblem}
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
                  {biLocal('检查附加专线', 'Check Lines')}
                </Button>
              )
            }
          >
            {biLocal(
              `「${blockedExtra.name}」的中转入口不可用。请重新选择入口或暂停这条附加专线。`,
              `"${blockedExtra.name}" has an unavailable transit node. Reselect transit or disable this line.`,
            )}
          </Alert>
        )}
        {blocker.state === 'blocked' && (
          <Dialog open onClose={blocker.reset}>
            <DialogTitle>{biLocal('有未保存的更改', 'Unsaved Changes')}</DialogTitle>
            <DialogContent>
              {biLocal(
                '离开后会丢失本次修改的线路和分流规则。',
                'Leaving now will discard your unsaved line and rule changes.',
              )}
              {blocker.location.pathname === '/proxies' &&
                biLocal(
                  '只想更换主专线中转节点？可保留草稿，直接回到第一步选择入口。',
                  ' Want to change the primary transit node? Keep your draft and jump to Step 1.',
                )}
            </DialogContent>
            <DialogActions>
              <Button
                color="inherit"
                onClick={() => {
                  clearPersistedDraft()
                  blocker.proceed()
                }}
              >
                {biLocal('放弃修改并离开', 'Discard & Leave')}
              </Button>
              <Button
                variant={
                  blocker.location.pathname === '/proxies'
                    ? 'text'
                    : 'contained'
                }
                onClick={blocker.reset}
              >
                {biLocal('继续编辑', 'Keep Editing')}
              </Button>
              {blocker.location.pathname === '/proxies' && (
                <Button
                  variant="contained"
                  onClick={() => {
                    blocker.reset()
                    goToStep('airport')
                  }}
                >
                  {biLocal('保留草稿并重选入口', 'Keep Draft & Pick Transit')}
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
          <DialogTitle>
            {biLocal('要应用以下防泄漏设置吗？', 'Apply Anti-Leak Hardening?')}
          </DialogTitle>
          <DialogContent>
            <ul>
              <li>
                {biLocal(
                  '关闭内核与 DNS IPv6，防止双栈出口泄漏或 502。',
                  'Disable core & DNS IPv6 to prevent dual-stack leaks and 502 errors.',
                )}
              </li>
              <li>
                {biLocal(
                  '将代理模式切换为规则模式。',
                  'Switch proxy mode to Rule mode.',
                )}
              </li>
              <li>
                {biLocal(
                  '将全部已启用线路改为严格保护，取消备用专线和普通代理回退。',
                  'Set all enabled lines to Fail-Closed, disabling backup and general-proxy fallback.',
                )}
              </li>
              <li>
                {biLocal(
                  '开启阻断 HTTP/3 QUIC（UDP/443）与拦截 Anthropic IPv6。',
                  'Block HTTP/3 QUIC (UDP/443) and Anthropic IPv6 ranges.',
                )}
              </li>
            </ul>
            {biLocal(
              'TUN 虚拟网卡和系统代理开关保持原样。',
              'TUN and System Proxy switches remain unchanged.',
            )}
            {canVerify &&
              biLocal(
                '修复后将通过所选专线访问外部 IP 查询服务，核对实际出口。',
                ' Afterward, the selected line will be probed to verify its exit IP.',
              )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmRepair(false)}>
              {biLocal('取消', 'Cancel')}
            </Button>
            <Button
              onClick={() => {
                setConfirmRepair(false)
                void handleFixLeakSettings()
              }}
            >
              {canVerify
                ? biLocal('确认修改并复检', 'Apply & Re-probe')
                : biLocal('确认修改', 'Apply')}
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
              {biLocal('完成选择，返回向导', 'Done · Back to Wizard')}
            </Button>
            {biLocal(
              '已保留在本次草稿中，最后一步统一应用',
              'Saved in this draft; applied together in the final step',
            )}
          </div>
        )}
        {subTab === 'nodes' && (
          <div className="line-guide">
            {step === 'all' ? (
              <strong>{biLocal('主专线设置', 'Primary Fixed IP Setup')}</strong>
            ) : (
              <nav
                aria-label={
                  quick
                    ? biLocal('快速修改', 'Quick Edit')
                    : biLocal('固定 IP 设置步骤', 'Fixed IP Setup Steps')
                }
              >
                {quick && <strong>{biLocal('快速修改', 'Quick Edit')}</strong>}
                {activeGuide.map(({ id, title }, n) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={step === id ? 'step' : undefined}
                    onClick={() => goToStep(id)}
                  >
                    {!quick && <span>{n + 1}</span>}
                    {quick && id === 'review'
                      ? biLocal('预览与验证', 'Preview & Verify')
                      : title}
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
                  ? biLocal('快速修改', 'Quick Edit')
                  : biLocal('分步设置', 'Step-by-Step')
                : quick
                  ? biLocal('完整设置与总开关', 'Full Settings')
                  : biLocal('展开全部', 'Show All')}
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
              title: biLocal('免 VPS 极简两跳', 'No-VPS 2-Hop'),
              badge: biLocal('推荐 · 免另购 VPS', 'Recommended · No VPS'),
              flow: biLocal(
                '本机 → 订阅节点 → 账密静态住宅 IP',
                'Local → Transit Node → Residential Proxy',
              ),
              desc: biLocal(
                '无需购买和维护跳板 VPS，粘贴住宅代理 1 分钟可用',
                'No jump VPS required; paste a credential-based residential proxy to get started in 1 minute',
              ),
            },
            {
              key: 'three',
              tone: 'cobalt',
              badgeClass: 'v2-badge v2-badge-cobalt',
              useThreeHop: true,
              skipVpsHop: false,
              title: biLocal('三跳白名单架构', '3-Hop Whitelist'),
              badge: biLocal('高阶稳固', 'IP Whitelist'),
              flow: biLocal(
                '本机 → 订阅节点 → 跳板 VPS → 固定 IP',
                'Local → Transit → Jump VPS → Residential IP',
              ),
              desc: biLocal(
                '支持 IP 白名单免密住宅与一键 SSH 部署跳板',
                'Supports IP-whitelisted residential proxies and one-click SSH GOST deployment',
              ),
            },
            {
              key: 'direct_vps',
              tone: 'violet',
              badgeClass: 'v2-badge v2-badge-violet',
              useThreeHop: false,
              skipVpsHop: false,
              title: biLocal('直连跳板两跳', 'Direct-to-VPS 2-Hop'),
              badge: biLocal('海外直连', 'Direct'),
              flow: biLocal(
                '本机 → 跳板 VPS → 固定 IP',
                'Local → Jump VPS → Residential IP',
              ),
              desc: biLocal(
                '适合海外直连环境，跳过机场订阅节点',
                'Connects directly to your jump VPS without a subscription transit node',
              ),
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
              title: biLocal('直连静态住宅', 'Direct Residential'),
              badge: biLocal('海外直连', 'Direct'),
              flow: biLocal('本机 → 静态住宅 IP', 'Local → Static Residential IP'),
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
                    {biLocal('接入方式：', 'Topology: ')}
                    {currentArch.title}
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
                  {biLocal('更改接入方式', 'Change Topology')}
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
                    ? biLocal(
                        '选择要切换的链路架构（修改后点击右上角「保存并应用」生效）：',
                        'Choose a chain topology (click "Save & Apply" to activate):',
                      )
                    : biLocal(
                        '默认推荐「免 VPS 极简两跳」；如需 IP 白名单可切换为三跳架构：',
                        'No-VPS 2-Hop is recommended by default; switch to 3-Hop if you need IP whitelisting:',
                      )}
                </Typography>
                <Button size="small" onClick={() => setChangeArchOpen(false)}>
                  {biLocal('收起接入方式', 'Collapse')}
                </Button>
              </Stack>
              <div
                className="v2-mode-grid"
                role="group"
                aria-label={biLocal('选择固定 IP 链路架构', 'Select Fixed IP Topology')}
              >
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
            <h2>{biLocal('哪些流量使用固定 IP？', 'Which Traffic Uses Fixed IP?')}</h2>
            <p>
              {biLocal(
                '两种方式可以同时使用。整应用绑定优先于普通网站规则。省流域名优先走订阅，缺少安全入口时阻断。',
                'Both options can be combined. Process bindings take priority over domain rules. Excluded domains route through your subscription or block when no safe entry exists.',
              )}
            </p>
            <button
              className="setup-choice"
              type="button"
              onClick={() => setSearchParams({ tab: 'rules', step })}
            >
              <span>
                <b>{biLocal('按网站和服务选择', 'By Website & Service')}</b>
                <small>
                  {biLocal(
                    '例如只让浏览器访问 ChatGPT 时走专线，其他网页照常分流。',
                    'Route only selected domains (e.g. ChatGPT) through this line while other sites follow normal rules.',
                  )}
                </small>
              </span>
              <strong>{biLocal(`${activeRuleCount} 条规则 ›`, `${activeRuleCount} rules ›`)}</strong>
            </button>
            <button
              className="setup-choice"
              type="button"
              onClick={() => setSearchParams({ tab: 'apps', step })}
            >
              <span>
                <b>{biLocal('绑定整个应用', 'Bind Whole App')}</b>
                <small>
                  {biLocal(
                    '选择正在联网的进程，或从常用应用中添加。登录、同步等请求也会按进程匹配。',
                    'Bind active or common apps so login, sync, and API requests from that process use this line.',
                  )}
                </small>
              </span>
              <strong>
                {biLocal(`${draft.processNames.length} 个进程 ›`, `${draft.processNames.length} app(s) ›`)}
              </strong>
            </button>
            {scopedLines.some((l) => l.id !== 'main') && (
              <p>
                {biLocal(
                  '附加专线已分配给应用、网站或端口，可直接进入下一步。',
                  'Additional lines already have assigned scopes; you can proceed to the next step.',
                )}
              </p>
            )}
            {!scopedLines.length && (
              <Alert severity="warning">
                {biLocal(
                  '尚未选择分流范围。仅使用独立端口时，请在下一步指定端口。',
                  'No routing scope selected yet. If using a dedicated port only, assign the port in the next step.',
                )}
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
                      : ` → ${checkLine.vps.server || biLocal('跳板 VPS', 'Jump VPS')}`}{' '}
                    → {checkLine.residential.server || biLocal('住宅 IP', 'Residential IP')}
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
                        {biLocal('终端 / Claude 防封', 'Terminal / Claude Guard')}
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<DevicesRounded fontSize="small" />}
                        onClick={() => setMultiDeviceLine(checkLine)}
                      >
                        {biLocal('多设备导出', 'Multi-Device')}
                      </Button>
                    </>
                  )}
                  {step === 'all' && (
                    <Button
                      size="small"
                      onClick={() => setSearchParams({ tab: 'rules' })}
                    >
                      {biLocal(`分流规则 · ${activeRuleCount}`, `Rules · ${activeRuleCount}`)}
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
                      title={biLocal(
                        '通过这条专线访问外部 IP 查询服务并检查各跳状态',
                        'Probes external IP services and checks each hop on this line',
                      )}
                      onClick={() =>
                        void handleRunDiagnostics(savedConfig, checkLine.id)
                      }
                    >
                      {diagnosing
                        ? biLocal('分段体检中…', 'Diagnosing…')
                        : dirty
                          ? biLocal('保存后可诊断', 'Save to Diagnose')
                          : biLocal('体检所选专线', 'Diagnose Line')}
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
                    <Typography variant="body2">
                      {biLocal('体检线路', 'Target Line')}
                    </Typography>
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
                        {l.name} ·{' '}
                        {biLocal(
                          `${l.processNames.length} 个应用`,
                          `${l.processNames.length} app(s)`,
                        )}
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
                          {dirty && !rendered
                            ? biLocal('待应用中转', 'Pending Transit')
                            : biLocal('中转范围', 'Transit Pool')}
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
                              if (!nodes.length)
                                return label + biLocal('全部节点', ' (all nodes)')
                              return (
                                (nodes.every((node) => node.includes(label))
                                  ? ''
                                  : label + ' · ') + nodes.join(biLocal('、', ', '))
                              )
                            })
                            .join('  ')}
                        </span>
                        <Button
                          size="small"
                          onClick={() => goToStep('airport')}
                        >
                          {biLocal('修改中转', 'Edit Transit')}
                        </Button>
                        {!!duplicates.length && (
                          <Alert
                            severity="warning"
                            sx={{ width: '100%', overflowWrap: 'anywhere' }}
                          >
                            {duplicates
                              .map(([name, total]) => name + ' × ' + total)
                              .join(biLocal('、', ', '))}
                            {biLocal(
                              '。同名节点会一起参与优选，单独指定前请先在订阅中区分名称。',
                              '. Duplicate node names join auto-selection together; rename them in your subscription to pin individually.',
                            )}
                          </Alert>
                        )}
                      </div>
                    )}
                    {checkId ? (
                      <>
                        <div>
                          <strong>{biLocal('分流范围', 'Scope')}</strong>
                          <span>
                            {checkLine.processNames.join(biLocal('、', ', ')) ||
                              biLocal('未绑定整个应用', 'No bound apps')}{' '}
                            ·{' '}
                            {biLocal(
                              `${checkLine.presetIds.length} 项服务`,
                              `${checkLine.presetIds.length} preset(s)`,
                            )}{' '}
                            ·{' '}
                            {biLocal(
                              `${checkLine.customDomains.length} 个自定义域名`,
                              `${checkLine.customDomains.length} custom domain(s)`,
                            )}
                          </span>
                          <Button
                            size="small"
                            onClick={() => setSearchParams({ tab: 'multi' })}
                          >
                            {biLocal('管理附加专线', 'Manage Lines')}
                          </Button>
                        </div>
                        <div>
                          <strong>{biLocal('断线保护', 'Fail-Closed')}</strong>
                          <span>
                            {protectionLabel(checkLine)} ·{' '}
                            {checkLine.localPort
                              ? biLocal(
                                  `独立端口 ${checkLine.localPort}`,
                                  `Port ${checkLine.localPort}`,
                                )
                              : biLocal('规则分流', 'Rule Routing')}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <strong>{biLocal('分流范围', 'Scope')}</strong>
                          <Button
                            size="small"
                            onClick={() =>
                              setSearchParams({ tab: 'rules', step })
                            }
                          >
                            {biLocal(`网站规则 · ${activeRuleCount}`, `Domain Rules · ${activeRuleCount}`)}
                          </Button>
                          <Button
                            size="small"
                            onClick={() =>
                              setSearchParams({ tab: 'apps', step })
                            }
                          >
                            {biLocal(
                              `整应用绑定 · ${draft.processNames.length}`,
                              `Bound Apps · ${draft.processNames.length}`,
                            )}
                          </Button>
                        </div>
                        <div>
                          <strong>{biLocal('断线保护', 'Fail-Closed')}</strong>
                          <Button
                            size="small"
                            onClick={() => goToStep('residential')}
                          >
                            {protectionLabel(draft)}
                          </Button>
                          {diagnostics && (
                            <span>
                              {diagnostics.tunEnabled
                                ? biLocal('TUN 已开', 'TUN On')
                                : proxyOn
                                  ? biLocal('系统代理已开', 'System Proxy On')
                                  : biLocal('未检测到系统接管', 'System Proxy Off')}{' '}
                              ·{' '}
                              {diagnostics.ruleMode
                                ? biLocal('规则模式', 'Rule Mode')
                                : biLocal('非规则模式', 'Non-Rule Mode')}{' '}
                              ·{' '}
                              {diagnostics.ipv6Disabled
                                ? biLocal('IPv6 已关', 'IPv6 Off')
                                : biLocal('IPv6 已开，需核对双栈出口', 'IPv6 On · Verify dual-stack')}
                            </span>
                          )}
                        </div>
                        <div>
                          <strong>{biLocal('独立端口', 'Dedicated Port')}</strong>
                          {draft.localPort !== undefined ? (
                            <>
                              <span>
                                {biLocal(
                                  '通过本机独立端口核对这条专线的公网出口',
                                  'Verify this line via its dedicated local proxy port',
                                )}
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
                                {biLocal('取消独立端口', 'Remove Port')}
                              </Button>
                            </>
                          ) : (
                            <>
                              <span>
                                {biLocal(
                                  '可直接实测专线出口。需要让其他软件单独接入时再分配端口。',
                                  'You can probe this line directly, or assign a dedicated port for browsers and CLI tools.',
                                )}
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
                                {biLocal('分配独立端口', 'Assign Port')}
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
                          {biLocal('重选中转', 'Reselect Transit')}
                        </Button>
                      </Alert>
                    )}
                    {invalidPort && (
                      <Alert severity="error">
                        {biLocal(
                          '请在 1024 到 65535 之间指定未被使用的独立端口。',
                          'Specify an unused port between 1024 and 65535.',
                        )}
                      </Alert>
                    )}
                    {!scopedLines.length && (
                      <Alert severity="warning">
                        {biLocal(
                          '未选择网站或应用，也没有独立端口。请先选择使用范围。',
                          'No websites, apps, or dedicated port selected. Choose a scope first.',
                        )}
                      </Alert>
                    )}
                    {missing ? (
                      <p>
                        {biLocal(
                          `请检查${missing.title}的地址与端口。`,
                          `Check the host and port for ${missing.title}.`,
                        )}
                        <Button
                          size="small"
                          onClick={() => goToStep(missing.id)}
                        >
                          {biLocal('去填写', 'Edit')}
                        </Button>
                      </p>
                    ) : (
                      <p>
                        {dirty
                          ? biLocal('还未应用本次修改。', 'Draft not applied yet. ')
                          : savedConfig?.enabled
                            ? biLocal('专线已启用。', 'Line is enabled. ')
                            : biLocal('配置尚未启用。', 'Line is disabled. ')}
                        {biLocal(
                          `将通过「${checkLine.name}」${checkLine.localPort ? '的独立端口 ' + checkLine.localPort : ''}访问外部 IP 查询服务。应用分流对新连接生效。`,
                          `Will probe external IP endpoints via "${checkLine.name}"${checkLine.localPort ? ` (port ${checkLine.localPort})` : ''}. App rules apply to new connections.`,
                        )}
                      </p>
                    )}
                    {!savedConfig?.enabled && extraCount > 0 && (
                      <Alert severity="info">
                        {biLocal(
                          `启用主专线时，将同时恢复 ${extraCount} 条已勾选的附加专线。`,
                          `Enabling the primary line will also reactivate ${extraCount} enabled additional line(s).`,
                        )}
                      </Alert>
                    )}
                    {diagnostics &&
                      (!diagnostics.ruleMode ||
                        (!diagnostics.tunEnabled && !proxyOn)) && (
                        <Alert severity="warning">
                          {biLocal(
                            '请核对概览右上角的规则模式及系统代理或 TUN。独立端口可单独使用，启用专线不会自动更改系统接管方式。',
                            'Check Rule mode and System Proxy/TUN in the top bar. Dedicated ports work standalone; enabling a line never alters your system proxy or TUN switches.',
                          )}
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
                      {biLocal('专线体检', 'Line Diagnostics')} · {checkLine.name}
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
                        !checkExitBaselineOk ||
                        checkExitQualityRisk ||
                        checkChainDiagnosis?.severity !== 'success'
                          ? 'warning'
                          : 'success'
                      }
                    >
                      {!savedConfig?.enabled || !isLineConfigured(savedConfig)
                        ? biLocal(
                            '主专线未就绪，本次未进行检测。',
                            'Primary line is not ready; probe skipped.',
                          )
                        : !chainReport.exitIntel
                          ? biLocal(
                              '已启用，暂时无法确认公网出口。请查看下方诊断。',
                              'Line enabled, but public exit IP could not be verified. See diagnostics below.',
                            )
                          : biLocal('住宅代理检测出口 ', 'Residential probed exit ') +
                            chainReport.exitIntel.exitIp +
                            (!chainReport.exitIntel.confirmed
                              ? biLocal(' · 仅单一来源，未验证', ' · Single source, unverified')
                              : chainReport.exitIntel.ipMatched
                                ? biLocal(' · 与配置一致', ' · Matches configured host') +
                                  (checkExitQualityRisk
                                    ? biLocal(
                                        ' · 检测到 IP 质量风险（见下方诊断）',
                                        ' · IP quality risks detected (see diagnostics below)',
                                      )
                                    : '')
                                : checkExitPinnedMatch
                                  ? biLocal(
                                      ' · 与已确认固定出口基准一致',
                                      ' · Matches confirmed fixed exit baseline',
                                    ) +
                                    (checkExitQualityRisk
                                      ? biLocal(
                                          ' · 检测到 IP 质量风险（见下方诊断）',
                                          ' · IP quality risks detected (see diagnostics below)',
                                        )
                                      : '')
                                  : biLocal(
                                      ' · 与代理地址不同或使用域名，请向服务商核对。',
                                      ' · Differs from proxy host or domain; verify with provider.',
                                    ))}
                    </Alert>
                    {savedConfig?.enabled && (
                      <Box
                        sx={{
                          mt: 1.25,
                          p: 1.25,
                          borderRadius: 1.5,
                          border: '1px solid',
                          borderColor: 'divider',
                          bgcolor: 'var(--v2-surface-tint)',
                        }}
                      >
                        <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.75 }}>
                          {biLocal(
                            '三项完成验收（不擅自更改系统代理或 TUN）',
                            '3-Step Completion Checklist (System Proxy / TUN untouched)',
                          )}
                        </Typography>
                        <Stack spacing={0.5} sx={{ fontSize: 12.5 }}>
                          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                            <Chip
                              size="small"
                              color={!dirty && isLineConfigured(savedConfig) ? 'success' : 'warning'}
                              label={
                                !dirty && isLineConfigured(savedConfig)
                                  ? biLocal('1. 配置已应用', '1. Config Applied')
                                  : biLocal('1. 配置待保存应用', '1. Save & Apply Pending')
                              }
                            />
                            <Chip
                              size="small"
                              color={
                                checkExitBaselineOk && !checkExitQualityRisk
                                  ? 'success'
                                  : 'warning'
                              }
                              label={
                                chainReport.exitIntel?.confirmed
                                  ? checkExitBaselineOk && checkExitQualityRisk
                                    ? biLocal(
                                        '2. 基准一致但存在 IP 质量风险',
                                        '2. Baseline Matched · IP Quality Risk',
                                      )
                                    : chainReport.exitIntel.ipMatched
                                      ? biLocal('2. 专线出口双源一致', '2. Dual-Source Exit Verified')
                                      : checkExitPinnedMatch
                                        ? biLocal(
                                            '2. 已确认固定出口基准',
                                            '2. Confirmed Exit Baseline Verified',
                                          )
                                        : biLocal('2. 出口待确认基准', '2. Confirm Exit Baseline')
                                  : biLocal('2. 出口待双源核验', '2. Dual-Source Probe Pending')
                              }
                            />
                            <Chip
                              size="small"
                              color={
                                verdict.evidence.misses > 0
                                  ? 'error'
                                  : verdict.evidence.hits > 0
                                    ? 'success'
                                    : 'info'
                              }
                              label={
                                verdict.evidence.misses > 0
                                  ? biLocal(
                                      `3. 目标应用有 ${verdict.evidence.misses} 条未命中`,
                                      `3. ${verdict.evidence.misses} Missed Connection(s)`,
                                    )
                                  : verdict.evidence.hits > 0
                                    ? biLocal(
                                        `3. 已观测 ${verdict.evidence.hits} 条应用新连接`,
                                        `3. ${verdict.evidence.hits} New App Connection(s) Verified`,
                                      )
                                    : biLocal('3. 等待目标应用新连接', '3. Waiting for New App Traffic')
                              }
                            />
                          </Stack>
                          <Stack
                            direction="row"
                            spacing={1}
                            useFlexGap
                            sx={{ alignItems: 'center', flexWrap: 'wrap', pt: 0.5 }}
                          >
                            <Typography variant="caption" color="text.secondary">
                              {verdict.evidence.misses > 0
                                ? biLocal(
                                    '检测到受保护应用有连接未命中该专线，请直达应用调度核对规则与连接。',
                                    'Some protected app connections missed this line; open App Dispatch to inspect.',
                                  )
                                : verdict.evidence.hits > 0
                                  ? biLocal(
                                      '目标应用新连接已命中该专线，可返回总览持续观察。',
                                      'New target app traffic matched this line; return to Overview to monitor.',
                                    )
                                  : biLocal(
                                      '请打开目标应用发起新请求，再检查连接是否命中专线。',
                                      'Open your target app and make a new request to confirm it routes through this line.',
                                    )}
                            </Typography>
                            <Button
                              size="small"
                              variant={verdict.evidence.misses > 0 ? 'contained' : 'outlined'}
                              color={verdict.evidence.misses > 0 ? 'error' : 'primary'}
                              onClick={() => void navigate('/?view=apps')}
                            >
                              {verdict.evidence.misses > 0
                                ? biLocal('直达异常连接记录', 'Inspect Missed Traffic')
                                : biLocal('查看应用路径', 'View App Routing')}
                            </Button>
                            <Button size="small" onClick={() => void navigate('/')}>
                              {biLocal('返回概览', 'Back to Overview')}
                            </Button>
                          </Stack>
                        </Stack>
                      </Box>
                    )}
                    <Box sx={{ mt: 1.5 }}>
                      <ChainDiagnosticPanel
                        report={chainReport}
                        lineName={checkLine.name}
                        diagnostics={diagnostics}
                        lockPause={lockPauses.get(checkLine.id)}
                        topology={{
                          useThreeHop: checkLine.useThreeHop,
                          skipVpsHop: checkLine.skipVpsHop,
                          localPort: checkLine.localPort,
                          pinnedIp: checkLinePinnedIp,
                        }}
                        retesting={diagnosing}
                        onRetest={() =>
                          void handleRunDiagnostics(savedConfig, checkLine.id)
                        }
                        onRepairAction={(action: DiagnosticRepairActionId) => {
                          if (action === 'restart_core') {
                            void (async () => {
                              try {
                                await mutate(restartCore, {
                                  id: 'restart-core',
                                })
                                await mutateDiagnostics()
                                await handleRunDiagnostics(
                                  savedConfig,
                                  checkLine.id,
                                )
                              } catch {
                                // The command reports the restart error.
                              }
                            })()
                          } else if (action === 'switch_entry') {
                            if (checkLine.id === 'main') {
                              const next = new URLSearchParams(searchParams)
                              next.delete('tab')
                              next.set('step', 'airport')
                              setSearchParams(next, { replace: true })
                            } else {
                              void navigate('/fixed-ip?tab=multi')
                            }
                          } else if (action === 'edit_vps') {
                            if (checkLine.id === 'main') {
                              const next = new URLSearchParams(searchParams)
                              next.delete('tab')
                              next.set('step', 'vps')
                              setSearchParams(next, { replace: true })
                            } else {
                              void navigate('/fixed-ip?tab=multi')
                            }
                          } else if (action === 'edit_residential') {
                            if (checkLine.id === 'main') {
                              const next = new URLSearchParams(searchParams)
                              next.delete('tab')
                              next.set('step', 'residential')
                              setSearchParams(next, { replace: true })
                            } else {
                              void navigate('/fixed-ip?tab=multi')
                            }
                          } else if (action === 'switch_rule_mode') {
                            void (async () => {
                              try {
                                const res = await mutate(
                                  () => patchClashMode('rule'),
                                  {
                                    id: 'patch-clash-mode',
                                    onFulfilled: () => {
                                      void setCacheData(['getClashMode'], 'rule')
                                      void setCacheData<Record<string, unknown>>(
                                        ['getClashConfig'],
                                        (old) =>
                                          old ? { ...old, mode: 'rule' } : old,
                                      )
                                    },
                                  },
                                )
                                if (!res.ok) return
                                await mutateDiagnostics()
                                showNotice.success(
                                  biLocal(
                                    '已切回规则模式（Rule），原有专线与备用设置未改动',
                                    'Switched to Rule mode; existing line and backup settings were preserved',
                                  ),
                                )
                                if (savedConfig) {
                                  await handleRunDiagnostics(
                                    savedConfig,
                                    checkLine.id,
                                  )
                                }
                              } catch {
                                // mutate already reports the failed command.
                              }
                            })()
                          } else if (action === 'open_browser_check') {
                            void openExternalUrl(
                              buildBrowserCheckUrl(
                                chainReport.exitIntel?.exitIp ??
                                  checkLine.lockedExitIp,
                                checkLine.name,
                              ),
                            )
                          }
                        }}
                      />
                    </Box>
                  </>
                )}
                {!chainReport &&
                  !(lastReport?.id === checkLine.id && lastReport.failedRun) &&
                  !dirty &&
                  cachedPurity?.intel && (
                  <Box sx={{ mt: 1.5 }}>
                    <ChainDiagnosticPanel
                      report={{
                        stages: [],
                        exitIntel: cachedPurity.intel,
                        overallOk:
                          cachedPurity.confirmed &&
                          !hasIpQualityRisk(cachedPurity.intel) &&
                          (cachedPurity.intel.ipMatched !== false ||
                            Boolean(
                              checkLinePinnedIp &&
                                checkLinePinnedIp === cachedPurity.intel.exitIp.trim(),
                            )),
                        summary: biLocal(
                          '上次五项纯净度体检缓存结果',
                          'Cached result from last 5-point purity check',
                        ),
                      }}
                      lineName={checkLine.name}
                      diagnostics={diagnostics}
                      lockPause={lockPauses.get(checkLine.id)}
                      topology={{
                        useThreeHop: checkLine.useThreeHop,
                        skipVpsHop: checkLine.skipVpsHop,
                        localPort: checkLine.localPort,
                        pinnedIp:
                          checkLine.lockedExitIp ||
                          readExitReferenceIp(checkLine),
                      }}
                      retesting={diagnosing}
                      onRetest={() =>
                        void handleRunDiagnostics(savedConfig, checkLine.id)
                      }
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
                    {biLocal(
                      '本地代理未就绪，重启内核并复检（短暂断网）',
                      'Local proxy not ready — Restart Core & Re-probe (brief disconnect)',
                    )}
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
                    {biLocal(
                      '防泄漏四盾默认已开启（严格保护 · QUIC 阻断 · Anthropic IPv6）',
                      '4-Layer Anti-Leak Shields enabled by default (Fail-Closed · QUIC Block · Anthropic IPv6)',
                    )}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {biLocal(
                      '先在下方完成「选择订阅 → 粘贴住宅代理 → 保存并启用」',
                      'Complete Transit → Residential Proxy → Save & Enable below',
                    )}
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setLeakShieldsExpanded(true)}
                >
                  {biLocal('展开防泄漏参数', 'Show Anti-Leak Options')}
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
                      {biLocal('防泄漏四盾策略', '4-Layer Anti-Leak Policy')}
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
                        diagnostics?.tunEnabled
                          ? biLocal('TUN 模式已开', 'TUN Active')
                          : biLocal('TUN 未开启', 'TUN Off')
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
                          ? biLocal('IPv6 已关闭', 'IPv6 Disabled')
                          : biLocal('IPv6 已开，需核对双栈出口', 'IPv6 On · Verify dual-stack')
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
                          ? biLocal('规则模式', 'Rule Mode')
                          : biLocal(
                              `当前模式：${diagnostics?.currentMode ?? 'unknown'}`,
                              `Mode: ${diagnostics?.currentMode ?? 'unknown'}`,
                            )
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
                    {fixingLeak
                      ? biLocal('修复中…', 'Hardening…')
                      : biLocal('一键防泄漏加固', 'Harden Anti-Leak')}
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
                        <strong>
                          {biLocal('阻断 HTTP/3 QUIC (UDP/443)', 'Block HTTP/3 QUIC (UDP/443)')}
                        </strong>
                        {biLocal(
                          '（强制浏览器回退 TCP，防止绕过域名分流泄漏）',
                          ' (Forces browsers onto TCP to avoid bypassing domain rules)',
                        )}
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
                        <strong>
                          {biLocal(
                            '拦截 Anthropic IPv6 (2607:6bc0::/32)',
                            'Block Anthropic IPv6 (2607:6bc0::/32)',
                          )}
                        </strong>
                        {biLocal(
                          '（防止纯 IPv4 住宅代理访问 Claude 报 502）',
                          ' (Prevents HTTP 502 when using IPv4-only residential proxies with Claude)',
                        )}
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
                      {biLocal('收起防泄漏参数', 'Hide Anti-Leak Options')}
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
                      {draft.useThreeHop
                        ? biLocal('选择订阅入口', 'Select Transit Entry')
                        : biLocal('本机直连 VPS', 'Direct to Jump VPS')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {draft.useThreeHop
                        ? (currentProfile?.name
                            ? biLocal('当前订阅 · ', 'Active profile · ') +
                              currentProfile.name +
                              biLocal('。', '. ')
                            : '') +
                          biLocal(
                            '选中后写入草稿，应用时生效。',
                            'Saved in draft; takes effect after applying.',
                          )
                        : biLocal(
                            '已跳过订阅节点。请确认本机可直接连接跳板。',
                            'Subscription transit skipped. Confirm your machine can reach the jump VPS directly.',
                          )}
                    </Typography>
                  </Box>
                  {(draft.useThreeHop || step === 'all') && (
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('airport')}
                    >
                      {biLocal('推荐机场', 'Transit Providers')}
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
                        <summary>
                          {biLocal('测速对比并固定节点', 'Benchmark & Pin a Specific Node')}
                        </summary>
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
                          {biLocal(
                            '粘贴订阅链接，导入并设为当前订阅后即可选择节点。',
                            'Paste a subscription URL to import, activate, and select transit nodes.',
                          )}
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
                            onChange={(e) => {
                              const nextUrl = e.target.value
                              setQuickSubUrl(nextUrl)
                              if (
                                subImportState &&
                                nextUrl.trim() !== subImportState.url
                              ) {
                                setSubImportState(null)
                              }
                            }}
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
                            {importingSub
                              ? biLocal('处理中...', 'Importing…')
                              : biLocal('导入并激活订阅', 'Import & Activate')}
                          </Button>
                        </Stack>
                        {subImportState && (
                          <Alert
                            severity="warning"
                            sx={{ mt: 1 }}
                            action={
                              <Stack direction="row" spacing={0.5}>
                                <Button
                                  size="small"
                                  color="inherit"
                                  variant="outlined"
                                  disabled={importingSub}
                                  onClick={() => void handleRetrySubImportStep()}
                                >
                                  {subImportState.failedStep === 'activate'
                                    ? biLocal('仅重试激活', 'Retry Activate')
                                    : biLocal('仅重试刷新', 'Retry Refresh')}
                                </Button>
                                <Button
                                  size="small"
                                  color="inherit"
                                  disabled={importingSub}
                                  onClick={() => setSubImportState(null)}
                                >
                                  {biLocal('关闭', 'Dismiss')}
                                </Button>
                              </Stack>
                            }
                          >
                            {subImportState.failedStep === 'activate'
                              ? biLocal(
                                  `订阅已保存（不会重复创建），但激活失败：${subImportState.detail}`,
                                  `Subscription saved (will not duplicate), but activation failed: ${subImportState.detail}`,
                                )
                              : biLocal(
                                  `订阅已保存并激活，但刷新节点列表失败：${subImportState.detail}`,
                                  `Subscription saved and activated, but node refresh failed: ${subImportState.detail}`,
                                )}
                          </Alert>
                        )}
                      </Box>
                    </Grid>
                  )}
                </Grid>
              </CardContent>
            </Card>

            {/* Hop 2: VPS */}
            <Card
              hidden={step !== 'vps' && step !== 'all'}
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
                        {biLocal(
                          '跳板 VPS（当前为免 VPS 极简两跳，已跳过）',
                          'Jump VPS (Skipped in No-VPS 2-Hop Mode)',
                        )}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {biLocal(
                          '订阅节点将直接链式连接你的账密静态住宅代理，无需购买或维护 VPS。',
                          'Transit nodes chain directly to your credential-based residential proxy with no jump VPS required.',
                        )}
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
                      {biLocal('启用跳板 VPS（切换为三跳）', 'Enable Jump VPS (3-Hop)')}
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
                      {biLocal('跳板 VPS', 'Jump VPS')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {biLocal(
                        '已有代理请在下方填 SOCKS5 或 HTTP 代理端口。只有 SSH 登录信息时，先部署 VPS。',
                        'Enter your SOCKS5/HTTP jump proxy below, or deploy one over SSH first.',
                      )}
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
                      {biLocal('只有 SSH · 部署 VPS', 'SSH Deploy VPS')}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<BuildRounded fontSize="small" />}
                      onClick={() => setMaintainModalOpen(true)}
                    >
                      {biLocal('VPS 运维', 'VPS Ops')}
                    </Button>
                    <Tooltip
                      title={biLocal(
                        '如需白名单，请向服务商核对 VPS 的公网出口地址',
                        'Confirm your VPS public outbound IP before adding it to a provider whitelist',
                      )}
                    >
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ContentCopyRounded fontSize="small" />}
                        disabled={!draft.vps.server.trim()}
                        onClick={() => void handleCopyVpsIp()}
                      >
                        {biLocal('复制跳板地址', 'Copy VPS Host')}
                      </Button>
                    </Tooltip>
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('vps')}
                    >
                      {biLocal('推荐 VPS', 'VPS Providers')}
                    </Button>
                  </Stack>
                </Stack>

                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={biLocal('协议类型', 'Protocol')}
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
                      label={biLocal('跳板代理 IP / 域名', 'Jump VPS IP / Host')}
                      placeholder={biLocal('例如 vps.example.com', 'e.g. vps.example.com')}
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
                      label={biLocal('端口', 'Port')}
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
                      label={biLocal('用户名（可选）', 'Username (optional)')}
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
                      label={biLocal('密码（可选）', 'Password (optional)')}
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
                          ? biLocal('HTTP 不启用 UDP', 'No UDP on HTTP')
                          : biLocal('开启 UDP', 'Enable UDP')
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
                      {biLocal('住宅 IP', 'Residential IP')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {biLocal(
                        '填写服务商提供的地址、端口和凭据。若需白名单，请添加跳板的公网出口 IP。',
                        'Enter your provider host, port, and credentials. For IP whitelisting, whitelist your jump VPS outbound IP.',
                      )}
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
                      {biLocal('一键粘贴解析', 'Paste Proxy URI')}
                    </Button>
                    <Button
                      size="small"
                      variant="text"
                      endIcon={<OpenInNewRounded fontSize="small" />}
                      onClick={() => jumpToResource('residential')}
                    >
                      {biLocal('推荐住宅 IP', 'Residential Providers')}
                    </Button>
                  </Stack>
                </Stack>

                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 12, sm: 3 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={biLocal('协议类型', 'Protocol')}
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
                      label={biLocal('静态住宅服务器 IP / 域名', 'Residential Host / IP')}
                      placeholder={biLocal('例如 proxy.example.com', 'e.g. proxy.example.com')}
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
                      label={biLocal('端口', 'Port')}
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
                      label={biLocal('用户名（白名单可留空）', 'Username (blank if whitelisted)')}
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
                      label={biLocal('密码（白名单可留空）', 'Password (blank if whitelisted)')}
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
                          ? biLocal('HTTP 不启用 UDP', 'No UDP on HTTP')
                          : biLocal('开启 UDP', 'Enable UDP')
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
                        {biLocal('独立端口 & 局域网共享', 'Dedicated Port & LAN Sharing')}
                      </Typography>
                      <span className="v2-badge v2-badge-violet">
                        {draft.localPort
                          ? `:${draft.localPort}`
                          : biLocal('ProxyCat 模式', 'Standalone Port')}
                      </span>
                      {draft.localPortAllowLan && (
                        <span className="v2-badge v2-badge-cyan">
                          {biLocal('LAN 已开启', 'LAN On')}
                        </span>
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {biLocal(
                        '供指纹浏览器、终端 CLI、同 Wi-Fi 手机或 iPad 直连此固定住宅出口',
                        'Expose this fixed residential exit directly to antidetect browsers, CLI tools, or LAN devices',
                      )}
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
                {biLocal('上一步', 'Back')}
              </Button>
            )}
            <span>
              {hopIncomplete
                ? step === 'airport'
                  ? hasAirportNodes
                    ? biLocal('请选择有效的订阅入口', 'Select a valid transit entry')
                    : biLocal(
                        '先导入订阅，或选「本机直连 VPS」',
                        'Import a subscription first, or switch to Direct-to-VPS',
                      )
                  : biLocal('请填写有效的地址和端口', 'Enter a valid host and port')
                : step === 'airport'
                  ? draft.useThreeHop
                    ? entry
                    : biLocal('本机直连 VPS', 'Direct to Jump VPS')
                  : step === 'review'
                    ? biLocal(
                        `${scopedLines.length} 条专线已分配用途 · 体检${checkLine.name}`,
                        `${scopedLines.length} scoped line(s) · Diagnosing ${checkLine.name}`,
                      )
                    : step === 'scope'
                      ? biLocal(
                          '未选中的请求按其他规则处理',
                          'Unselected traffic follows your normal proxy rules',
                        )
                      : biLocal(
                          '已填内容暂存在本次向导中',
                          'Changes are kept in your wizard draft',
                        )}
            </span>
            {!quick &&
              step !== 'review' &&
              configured &&
              dirty &&
              !incomplete && (
                <Button size="small" onClick={() => goToStep('review')}>
                  {biLocal('直接去确认', 'Skip to Review')}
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
                    {savedConfig?.enabled
                      ? biLocal('保存并暂停全部专线', 'Save & Pause All')
                      : biLocal('仅保存配置', 'Save Draft')}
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
                    ? biLocal('验证中…', 'Verifying…')
                    : saving
                      ? biLocal('正在应用…', 'Applying…')
                      : savedConfig?.enabled
                        ? dirty
                          ? biLocal('应用修改并验证', 'Apply & Verify')
                          : biLocal('重新验证', 'Re-verify')
                        : biLocal('启用并验证专线', 'Enable & Verify')}
                </Button>
              </>
            ) : quick ? (
              <Button
                size="small"
                variant="contained"
                disabled={busy || hopIncomplete}
                onClick={() => goToStep('review')}
              >
                {dirty
                  ? biLocal('预览修改', 'Review Changes')
                  : biLocal('返回预览', 'Back to Review')}
              </Button>
            ) : (
              <Button
                size="small"
                variant="contained"
                disabled={busy || hopIncomplete}
                onClick={() => goToStep(activeGuide[index + 1].id)}
              >
                {biLocal('下一步', 'Next')} · {activeGuide[index + 1].title}
              </Button>
            )}
          </div>
        )}

        {/* TAB 2: Routing Rules (with cloud hot-reload) */}
        {subTab === 'rules' && (
          <Stack spacing={2}>
            <div className="workspace-heading">
              <b>{biLocal('主专线分流', 'Primary Line Routing')}</b>
              <span>
                {biLocal(
                  `已选 ${draft.presetIds.length} 项 · ${activeRuleCount} 条规则`,
                  `${draft.presetIds.length} preset(s) · ${activeRuleCount} rule(s)`,
                )}
              </span>
              <Button
                size="small"
                onClick={() => setSearchParams({ tab: 'multi' })}
              >
                {biLocal('其他专线绑定', 'Other Lines')}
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
                  {biLocal('推荐组合', 'Recommended')}
                </Button>
                <TextField
                  select
                  size="small"
                  sx={{ minWidth: 165 }}
                  value=""
                  label={biLocal('按分类快速选择', 'Quick Pick Category')}
                  onChange={(e) => selectCategory(e.target.value)}
                >
                  {presets.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {biLocal(`仅 ${c.title}`, `Only ${c.title}`)}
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
                  {biLocal('清空勾选', 'Clear All')}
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
                        presetSourceLabel(presetCatalog.source)
                      : undefined
                  }
                  disabled={refreshingPresets}
                  onClick={() => void handleRefreshPresets()}
                >
                  {biLocal('同步', 'Sync')}
                </Button>
              </Stack>

              <TextField
                size="small"
                placeholder={biLocal(
                  '搜索服务、域名、网段或进程…',
                  'Search services, domains, CIDRs, or apps…',
                )}
                value={presetSearch}
                onChange={(e) => setPresetSearch(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing)
                    setPresetSearch('')
                }}
                sx={{ minWidth: 218, flex: '1 0 232px' }}
                slotProps={{
                  htmlInput: {
                    'aria-label': biLocal('搜索分流规则', 'Search routing presets'),
                  },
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
                          aria-label={biLocal('清空搜索', 'Clear search')}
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
                {biLocal(
                  '专线未启用。可先保存选择，启用后对新连接生效。',
                  'Fixed IP is disabled; selections take effect for new connections once enabled.',
                )}
              </Typography>
            )}
            {presetCatalog?.pendingVersion && (
              <Alert severity="warning">
                {biLocal(
                  `v${presetCatalog.pendingVersion} 已下载，内核尚未应用。当前保留 v${presetCatalog.version}，下次同步会自动重试。`,
                  `v${presetCatalog.pendingVersion} downloaded but not yet applied. Keeping v${presetCatalog.version}; next sync will retry.`,
                )}
              </Alert>
            )}
            {presetError && !presetCatalog ? (
              <Alert severity="warning">
                {biLocal('规则读取失败，请重试同步。', 'Failed to load rule presets; try syncing again.')}
              </Alert>
            ) : !presetCatalog ? (
              <Typography>{biLocal('正在读取规则库…', 'Loading rule catalog…')}</Typography>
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
                      {biLocal(
                        '省流排除域名（优先走订阅，点击 × 恢复）',
                        'Excluded Domains (Route via subscription; click × to restore)',
                      )}
                    </Typography>
                    <span className="v2-badge v2-badge-amber">
                      {biLocal(
                        `${draft.excludedDomains.length} 条省流`,
                        `${draft.excludedDomains.length} excluded`,
                      )}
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
                    {biLocal(
                      '自定义锁定住宅 IP 域名（每行一个）',
                      'Custom Fixed-IP Domains (one per line)',
                    )}
                  </Typography>
                  <span className="v2-badge v2-badge-cobalt">
                    {biLocal(
                      `${parseCustomDomainLines(customDomainsText).length} 条自定义`,
                      `${parseCustomDomainLines(customDomainsText).length} custom`,
                    )}
                  </span>
                </Stack>
                <TextField
                  multiline
                  minRows={3}
                  maxRows={8}
                  fullWidth
                  size="small"
                  placeholder={biLocal(
                    '例如：\nhttps://stripe.com/dashboard\n*.midjourney.com\nupwork.com',
                    'e.g.\nhttps://stripe.com/dashboard\n*.midjourney.com\nupwork.com',
                  )}
                  helperText={biLocal(
                    '自动去除 https://、路径与 *. 前缀，置顶注入为 DOMAIN-SUFFIX,<域名>,固定住宅IP',
                    'Automatically strips https://, paths, and *. prefixes into top-priority DOMAIN-SUFFIX rules',
                  )}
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
                      {biLocal('主专线快捷进程绑定', 'Quick Process Bindings (Primary Line)')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {biLocal(
                        '一键勾选常用开发工具 / 指纹浏览器绑定主专线，优先于普通网站规则。',
                        'Click common dev tools or browsers to bind them to the primary line (takes priority over domain rules).',
                      )}
                    </Typography>
                  </Box>
                  <span className="v2-badge v2-badge-cobalt">
                    {biLocal(
                      `${draft.processNames.length} 个进程`,
                      `${draft.processNames.length} app(s)`,
                    )}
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
                  label={biLocal(
                    '自定义绑定进程名（逗号分隔，自动提取可执行文件名）',
                    'Custom Process Names (comma-separated, basename auto-extracted)',
                  )}
                  placeholder={
                    isWindows
                      ? biLocal(
                          '例如：Cursor.exe, AdsPower Global.exe, chrome.exe',
                          'e.g. Cursor.exe, AdsPower Global.exe, chrome.exe',
                        )
                      : biLocal(
                          '例如：Cursor, AdsPower Global, Google Chrome',
                          'e.g. Cursor, AdsPower Global, Google Chrome',
                        )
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
                    {biLocal(
                      '原生渲染注入预览（密码已脱敏）',
                      'Native Rendered YAML Preview (Passwords Redacted)',
                    )}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {biLocal(
                      '由 Rust 更新订阅或重载配置时，自动加入主专线与已启用的附加专线。',
                      'Automatically injected by the Rust engine on profile updates and config reloads.',
                    )}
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
                      showNotice.success(
                        biLocal('已复制脱敏 YAML 片段', 'Copied redacted YAML snippet'),
                      ),
                    )
                  }}
                >
                  {biLocal('复制 YAML', 'Copy YAML')}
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
                  ? biLocal(
                      '暂时无法生成预览，请稍后重试。',
                      'Unable to render YAML preview right now; please try again.',
                    )
                  : (yamlPreview ??
                    biLocal('正在生成配置预览…', 'Generating YAML preview…'))}
              </Box>
            </CardContent>
          </Card>
        )}
      </Stack>

      {dirty && !guided && (
        <div className="v2-dirty-bar" role="status">
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <span className="v2-badge v2-badge-amber">
              {biLocal('有未保存修改', 'Unsaved Changes')}
            </span>
            <Typography variant="body2" color="text.secondary">
              {draft.enabled
                ? incomplete
                  ? biLocal(
                      '请先补全必填的住宅出口或入口节点后再应用',
                      'Complete the required residential exit or transit entry before applying',
                    )
                  : biLocal(
                      '保存后将热重载内核，立即对新连接生效',
                      'Saving reloads the core immediately for new connections',
                    )
                : biLocal(
                    '当前总开关未开启，保存将仅写入草稿',
                    'Master switch is off; saving stores draft configuration only',
                  )}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              color="inherit"
              disabled={busy}
              onClick={() => {
                clearPersistedDraft()
                if (searchParams.has('mode')) {
                  const next = new URLSearchParams(searchParams)
                  next.delete('mode')
                  setSearchParams(next, { replace: true })
                }
              }}
            >
              {biLocal('放弃修改', 'Discard')}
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
                ? biLocal('正在应用…', 'Applying…')
                : draft.enabled
                  ? biLocal('保存并应用', 'Save & Apply')
                  : biLocal('仅保存草稿', 'Save Draft')}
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
          initialTab={searchParams.get('restore') === '1' ? 'import' : 'export'}
          onClose={closeBackupModal}
          onImported={(imported) => {
            clearPersistedDraft()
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
          scopeLabel={batchExportFilter.scopeLabel}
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
