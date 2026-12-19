import {
  AutoFixHighRounded,
  BoltRounded,
  BuildRounded,
  CheckCircleOutlineRounded,
  CloudDownloadRounded,
  CloseRounded,
  ContentCopyRounded,
  ContentPasteGoRounded,
  ImportExportRounded,
  OpenInNewRounded,
  PlayArrowRounded,
  RefreshRounded,
  SaveRounded,
  SearchRounded,
  SecurityRounded,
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
import { useBlocker, useLocation, useSearchParams } from 'react-router'
import useSWR from 'swr'

import { BasePage } from '@/components/base'
import { BackupBundleModal } from '@/components/fixed-ip/backup-bundle-modal'
import { ChainDiagnosticPanel } from '@/components/fixed-ip/chain-diagnostic-panel'
import { ExtraProfilesPanel } from '@/components/fixed-ip/extra-profiles-panel'
import { firstHopGroup } from '@/components/fixed-ip/first-hop-options'
import { FirstHopPicker } from '@/components/fixed-ip/first-hop-picker'
import { LocalPortField } from '@/components/fixed-ip/local-ports'
import { NodeQuality } from '@/components/fixed-ip/node-quality'
import { RoutingScenes } from '@/components/fixed-ip/routing-scenes'
import { RuleCatalog } from '@/components/fixed-ip/rule-catalog'
import { VpsDeployModal } from '@/components/fixed-ip/vps-deploy-modal'
import { VpsMaintainModal } from '@/components/fixed-ip/vps-maintain-modal'
import { RouteLocationEditor } from '@/components/home/route-locations'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useProfiles } from '@/hooks/use-profiles'
import {
  diagnoseFixedIpChain,
  fixFixedIpLeakSettings,
  getFixedIpConfig,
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
  type HopProxyType,
  type PresetCatalogResponse,
  type VpsDeployResult,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'
import { regionLabel } from '@/utils/proxy-region'

import ResourcesPage from './resources'
import '@/components/fixed-ip/line-guide.scss'

const GUIDE = [
  { id: 'airport', title: '选择入口' },
  { id: 'vps', title: '跳板 VPS' },
  { id: 'residential', title: '固定出口' },
  { id: 'review', title: '分流与确认' },
] as const

const DEFAULT_CONFIG: FixedIpConfig = {
  enabled: false,
  useThreeHop: true,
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
  presetIds: [
    'openai',
    'claude',
    'gemini',
    'twitter',
    'instagram',
    'facebook',
    'tiktok',
    'cf',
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
  const [resource, setResource] = useState<'airport' | 'vps' | 'residential'>()
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const tab = searchParams.get('tab')
  const subTab =
    tab === 'rules' || tab === 'apps' || tab === 'multi' || tab === 'preview'
      ? tab
      : 'nodes'
  const [confirmRepair, setConfirmRepair] = useState(false)
  const sectionRef = useRef<HTMLDivElement>(null)
  const requestedStep = searchParams.get('step')
  useEffect(() => {
    sectionRef.current?.closest('.base-container > section')?.scrollTo(0, 0)
  }, [subTab, requestedStep])
  const [localDraft, setLocalDraft] = useState<FixedIpConfig | null>(null)
  const [localCustomDomainsText, setLocalCustomDomainsText] = useState<
    string | null
  >(null)
  const [localProcessNamesText, setLocalProcessNamesText] = useState<
    string | null
  >(null)
  const [saving, setSaving] = useState(false)
  const [fixingLeak, setFixingLeak] = useState(false)
  const [diagnosing, setDiagnosing] = useState(false)
  const [chainReport, setChainReport] = useState<FixedIpChainReport | null>(
    null,
  )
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
  const [yamlPreview, setYamlPreview] = useState('')
  const [vpsProfileId, setVpsProfileId] = useState<string>()
  const [deployModalOpen, setDeployModalOpen] = useState(false)
  const [maintainModalOpen, setMaintainModalOpen] = useState(false)
  const [backupModalOpen, setBackupModalOpen] = useState(false)
  const [quickSubUrl, setQuickSubUrl] = useState('')
  const [importingSub, setImportingSub] = useState(false)
  const autoDiagTriggeredRef = useRef(false)

  const { data: savedConfig, mutate: mutateConfig } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    getFixedIpConfig,
    { revalidateOnFocus: false },
  )

  const {
    data: presetCatalog,
    mutate: mutatePresetCatalog,
    error: presetError,
  } = useSWR<PresetCatalogResponse>(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )

  const processPresets = useMemo(() => {
    const names = new Map<string, string>()
    for (const category of presetCatalog?.categories ?? []) {
      for (const item of category.items) {
        for (const name of item.processNames ?? []) {
          if (name && !/[\\/:,|?*"<>]/.test(name))
            names.set(name.toLowerCase(), name)
        }
      }
    }
    return [...names.values()]
  }, [presetCatalog])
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
    { revalidateOnFocus: false },
  )

  const [qualityRegion, setQualityRegion] = useState('')
  const hasAirportGroups = proxyView?.groups.some(firstHopGroup)

  const draft = localDraft ?? savedConfig ?? DEFAULT_CONFIG
  const configured = !!(
    savedConfig?.vps.server && savedConfig.residential.server
  )
  const step =
    GUIDE.find(({ id }) => id === requestedStep)?.id ??
    (requestedStep === 'all' || configured ? 'all' : 'airport')
  const index = GUIDE.findIndex(({ id }) => id === step)
  const goToStep = (id: string) =>
    setSearchParams({ step: id }, { replace: true })
  const customDomainsText =
    localCustomDomainsText ?? draft.customDomains.join('\n')
  const processNamesText =
    localProcessNamesText ?? draft.processNames.join(', ')
  const dirty =
    localDraft !== null ||
    localCustomDomainsText !== null ||
    localProcessNamesText !== null

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      void previewFixedIpYaml(draft)
        .then((text) => {
          if (!cancelled) setYamlPreview(text)
        })
        .catch(() => {})
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [draft])

  const updateDraft = useCallback(
    (updater: (prev: FixedIpConfig) => FixedIpConfig) => {
      setLocalDraft((prev) => updater(prev ?? savedConfig ?? DEFAULT_CONFIG))
    },
    [savedConfig],
  )

  const jumpToResource = setResource
  const handleRunDiagnostics = useCallback(async () => {
    setDiagnosing(true)
    setChainReport(null)
    try {
      const report = await diagnoseFixedIpChain()
      setChainReport(report)
      if (report.overallOk) {
        showNotice.success(report.summary)
      } else {
        showNotice.info(report.summary)
      }
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(`专线分段诊断失败：${detail}`)
    } finally {
      setDiagnosing(false)
    }
  }, [])

  // Support deep-link `/fixed-ip?diag=1` from Home cockpit card.
  useEffect(() => {
    if (searchParams.get('diag') === '1' && !autoDiagTriggeredRef.current) {
      autoDiagTriggeredRef.current = true
      setSearchParams({ step: 'review' }, { replace: true })
      void handleRunDiagnostics()
    }
  }, [searchParams, setSearchParams, handleRunDiagnostics])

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
    for (const raw of draft.customDomains) {
      const cleaned = raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^\*\./, '')
      if (cleaned.includes('.')) domainSet.add(cleaned)
    }
    return domainSet.size
  }, [draft.presetIds, draft.customDomains, presets])

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  )

  const handleSave = async (scene?: FixedIpConfig) => {
    setSaving(true)
    try {
      const payload: FixedIpConfig = scene ?? {
        ...draft,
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
        customDomains: parseCustomDomainLines(customDomainsText),
        processNames: processNamesText
          .split(/[,，\r\n]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      }
      const { value: persisted } = await mutate(
        () => saveFixedIpConfig(payload),
        {
          id: 'save-fixed-ip',
          errorNotice: false,
        },
      )
      setLocalDraft(null)
      setLocalCustomDomainsText(null)
      setLocalProcessNamesText(null)
      setChainReport(null)
      await Promise.all([mutateConfig(persisted, false), mutateDiagnostics()])
      showNotice.success(
        persisted.enabled ? '专线与分流规则已生效' : '配置已保存，专线未启用',
      )
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(`保存失败：${detail}`)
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

      const refreshedView = await mutateProxyView()
      if (draft.firstHopRegion) {
        showNotice.success(
          `订阅已激活，保留${regionLabel(draft.firstHopRegion)}自动优选`,
        )
        return
      }
      const firstGroup = refreshedView?.groups.find(firstHopGroup)?.name
      if (firstGroup) {
        updateDraft((prev) => ({ ...prev, firstHopTarget: firstGroup }))
      }
      showNotice.success(
        firstGroup
          ? `机场订阅导入并激活成功！已自动绑定第一跳策略组：${firstGroup}`
          : '机场订阅导入并激活成功！',
      )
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
      const fresh = await getFixedIpPresetCatalog(true)
      await mutatePresetCatalog(fresh, false)
      showNotice.success(
        `规则库已同步（v${fresh.version} · ${PRESET_SOURCE_LABEL[fresh.source]}）`,
      )
    } catch (err) {
      showNotice.error(`同步云端规则库失败：${String(err)}`)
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
      await mutateConfig()
      setLocalDraft(
        (prev) =>
          prev && {
            ...prev,
            failClosed: true,
            extraProfiles: prev.extraProfiles.map((p) =>
              p.enabled ? { ...p, failClosed: true } : p,
            ),
          },
      )
      showNotice.success(
        '已修复分流模式、IPv6 和启用中专线的防串 IP 设置，正在复检',
      )
      await handleRunDiagnostics()
    } catch (err) {
      showNotice.error(`修复防泄漏配置失败：${String(err)}`)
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

  const missing =
    !draft.vps.server.trim() || draft.vps.port < 1 || draft.vps.port > 65535
      ? GUIDE[1]
      : !draft.residential.server.trim() ||
          draft.residential.port < 1 ||
          draft.residential.port > 65535
        ? GUIDE[2]
        : undefined
  const entry = draft.useThreeHop
    ? draft.firstHopRegion
      ? regionLabel(draft.firstHopRegion) + '自动优选'
      : draft.firstHopTarget.trim() || '自动选择策略组'
    : '直连跳板'
  const needsLeakFix = Boolean(
    diagnostics &&
      (!diagnostics.ipv6Disabled ||
        !diagnostics.ruleMode ||
        !diagnostics.failClosed),
  )

  return (
    <BasePage
      title={<WorkspaceTabs />}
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
          <FormControlLabel
            sx={{ m: 0 }}
            control={
              <Switch
                sx={{ transform: 'scale(.84)' }}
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
                启用专线
              </Typography>
            }
          />
          <Button
            variant="outlined"
            size="small"
            startIcon={<ImportExportRounded fontSize="small" />}
            onClick={() => setBackupModalOpen(true)}
          >
            加密备份
          </Button>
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
            disabled={saving}
            onClick={() => void handleSave()}
          >
            保存并应用
          </Button>
        </Stack>
      }
    >
      <Stack
        className="line-editor"
        ref={sectionRef}
        spacing={1.5}
        sx={{ pb: 3 }}
      >
        {blocker.state === 'blocked' && (
          <Dialog open onClose={blocker.reset}>
            <DialogTitle>有未保存的更改</DialogTitle>
            <DialogContent>
              离开后会丢失本次修改的线路和分流规则。
            </DialogContent>
            <DialogActions>
              <Button color="inherit" onClick={blocker.proceed}>
                放弃修改并离开
              </Button>
              <Button variant="contained" onClick={blocker.reset}>
                继续编辑
              </Button>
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
          <DialogTitle>确认修复范围</DialogTitle>
          <DialogContent>
            将关闭内核
            IPv6，切换为规则模式，并为所有启用的专线开启断线阻止回退。不会开启虚拟网卡。
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmRepair(false)}>取消</Button>
            <Button
              onClick={() => {
                setConfirmRepair(false)
                void handleFixLeakSettings()
              }}
            >
              修复并复检
            </Button>
          </DialogActions>
        </Dialog>
        {subTab !== 'nodes' && requestedStep === 'review' && (
          <div className="guide-return">
            <Button size="small" onClick={() => goToStep('review')}>
              返回分流与确认
            </Button>
            更改已保留在当前草稿中
          </div>
        )}
        {subTab === 'nodes' && (
          <div className="line-guide">
            {step === 'all' ? (
              <strong>主专线设置</strong>
            ) : (
              <nav aria-label="固定 IP 设置步骤">
                {GUIDE.map(({ id, title }, n) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={step === id ? 'step' : undefined}
                    onClick={() => goToStep(id)}
                  >
                    <span>{n + 1}</span>
                    {title}
                  </button>
                ))}
              </nav>
            )}
            <Button
              size="small"
              onClick={() => goToStep(step === 'all' ? 'airport' : 'all')}
            >
              {step === 'all' ? '分步设置' : '展开全部'}
            </Button>
          </div>
        )}
        {subTab === 'nodes' && (step === 'review' || step === 'all') && (
          <>
            <Card variant="outlined">
              <CardContent>
                <div className="line-actions">
                  <span>
                    {entry} → {draft.vps.server || '跳板 VPS'} →{' '}
                    {draft.residential.server || '住宅 IP'}
                  </span>
                  <RouteLocationEditor route={draft} />
                  {step === 'all' && (
                    <Button
                      size="small"
                      onClick={() => setSearchParams({ tab: 'rules' })}
                    >
                      分流规则 · {activeRuleCount}
                    </Button>
                  )}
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
                    disabled={diagnosing}
                    onClick={() => void handleRunDiagnostics()}
                  >
                    {diagnosing
                      ? '分段体检中…'
                      : dirty
                        ? '检测已保存专线'
                        : '检测主专线'}
                  </Button>
                </div>
                {step === 'review' && (
                  <div className="guide-review">
                    <div>
                      <strong>应用与网站</strong>
                      <Button
                        size="small"
                        onClick={() => setSearchParams({ tab: 'rules', step })}
                      >
                        网站规则 · {activeRuleCount}
                      </Button>
                      <Button
                        size="small"
                        onClick={() => setSearchParams({ tab: 'apps', step })}
                      >
                        应用分流 · {draft.processNames.length}
                      </Button>
                    </div>
                    <div>
                      <strong>独立端口</strong>
                      <Button size="small" onClick={() => goToStep('airport')}>
                        {draft.localPort
                          ? `127.0.0.1:${draft.localPort}`
                          : '未设置'}
                      </Button>
                      <Button
                        size="small"
                        onClick={() => setSearchParams({ tab: 'multi', step })}
                      >
                        附加专线 · {draft.extraProfiles.length}
                      </Button>
                    </div>
                    <div>
                      <strong>断线保护</strong>
                      <Button
                        size="small"
                        onClick={() => goToStep('residential')}
                      >
                        {draft.failClosed ? '阻止回退' : '允许回退'}
                      </Button>
                    </div>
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
                        {draft.enabled
                          ? dirty
                            ? '保存并应用后，可在这里分段检测主专线。'
                            : '专线已启用，可分段检测实际连接。'
                          : '顶部「启用专线」已关闭。开启并保存后，分流规则才会生效。'}
                      </p>
                    )}
                  </div>
                )}
                {chainReport && <ChainDiagnosticPanel report={chainReport} />}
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
                        await handleRunDiagnostics()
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

            <details className="network-details">
              <summary>运行环境与断线保护</summary>
              <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
                <CardContent
                  sx={{ py: 1.25, px: 2, '&:last-child': { pb: 1.25 } }}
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
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>
                        防泄漏体检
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
                            ? 'TUN 模式已开'
                            : 'TUN 未开启（推荐在设置开启）'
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
                        color={
                          diagnostics?.ipv6Disabled ? 'success' : 'warning'
                        }
                        variant="outlined"
                        label={
                          diagnostics?.ipv6Disabled
                            ? 'IPv6 已关闭'
                            : 'IPv6 未关闭'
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
                            ? 'Rule 分流模式'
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
                        label={
                          draft.failClosed
                            ? '严防串 IP (Fail-Closed)'
                            : '允许回退机房 IP'
                        }
                      />
                    </Stack>

                    <Button
                      size="small"
                      variant={needsLeakFix ? 'contained' : 'outlined'}
                      color={needsLeakFix ? 'warning' : 'primary'}
                      startIcon={<AutoFixHighRounded />}
                      disabled={fixingLeak || diagnosing || saving}
                      onClick={() => setConfirmRepair(true)}
                    >
                      {fixingLeak ? '修复中...' : '修复并复检'}
                    </Button>
                  </Stack>
                </CardContent>
              </Card>
            </details>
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
                      订阅节点
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      选国家或地区自动优选节点，也可以手动指定入口。地区按节点名称识别。
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    variant="text"
                    endIcon={<OpenInNewRounded fontSize="small" />}
                    onClick={() => jumpToResource('airport')}
                  >
                    推荐机场
                  </Button>
                </Stack>

                <Grid container spacing={2} sx={{ alignItems: 'flex-start' }}>
                  <Grid size={{ xs: 12, md: 4 }}>
                    <FormControlLabel
                      control={
                        <Switch
                          checked={draft.useThreeHop}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              useThreeHop: e.target.checked,
                            }))
                          }
                        />
                      }
                      label={
                        <Box>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            通过订阅节点中转
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            关闭后直接连接跳板
                          </Typography>
                        </Box>
                      }
                    />
                  </Grid>
                  <Grid size={{ xs: 12, md: 8 }}>
                    <FirstHopPicker
                      view={proxyView}
                      disabled={!draft.useThreeHop}
                      value={draft.firstHopTarget}
                      autoRegion={draft.firstHopRegion}
                      onAutoRegionChange={(firstHopRegion) =>
                        updateDraft((prev) => ({ ...prev, firstHopRegion }))
                      }
                      onRegionChange={setQualityRegion}
                      onChange={(firstHopTarget) =>
                        updateDraft((prev) => ({ ...prev, firstHopTarget }))
                      }
                    />
                  </Grid>

                  <Grid size={{ xs: 12 }}>
                    <LocalPortField
                      port={draft.localPort}
                      onChange={(localPort) =>
                        updateDraft((prev) => ({ ...prev, localPort }))
                      }
                    />
                  </Grid>
                  {draft.useThreeHop &&
                    !draft.firstHopRegion &&
                    proxyView &&
                    (hasAirportGroups || currentProfile) && (
                      <Grid size={{ xs: 12 }}>
                        <NodeQuality
                          region={qualityRegion}
                          view={proxyView}
                          target={draft.firstHopTarget}
                          choose={(firstHopTarget) =>
                            updateDraft((prev) => ({ ...prev, firstHopTarget }))
                          }
                        />
                      </Grid>
                    )}
                  {/* Quick inline airport subscription import when no airport groups detected */}
                  {draft.useThreeHop && !hasAirportGroups && (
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
                            disabled={importingSub}
                            onClick={() => void handleQuickImportSub()}
                            sx={{ flexShrink: 0 }}
                          >
                            {importingSub ? '导入中...' : '一键导入订阅'}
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
              hidden={step !== 'vps' && step !== 'all'}
              data-hop="vps"
              variant="outlined"
              sx={{ borderRadius: 2.5 }}
            >
              <CardContent>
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
                      已有代理可直接填写。新服务器可通过 SSH 部署。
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
                      一键部署 VPS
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
                      label="VPS 服务器 IP / 域名"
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
                          checked={draft.vps.udp}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              vps: { ...prev.vps, udp: e.target.checked },
                            }))
                          }
                        />
                      }
                      label="开启 UDP"
                    />
                  </Grid>
                </Grid>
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
                      variant="outlined"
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
                          checked={draft.residential.udp}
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
                      label="开启 UDP"
                    />
                  </Grid>

                  <Grid size={{ xs: 12 }}>
                    <Box
                      sx={(theme) => ({
                        p: 1.25,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.warning.main, 0.08),
                        border: `1px solid ${alpha(theme.palette.warning.main, 0.25)}`,
                      })}
                    >
                      <FormControlLabel
                        sx={{ m: 0 }}
                        control={
                          <Switch
                            checked={draft.failClosed}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                failClosed: e.target.checked,
                              }))
                            }
                          />
                        }
                        label={
                          <Box>
                            <Typography
                              variant="body2"
                              sx={{ fontWeight: 700 }}
                            >
                              断线时阻止回退
                            </Typography>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                            >
                              住宅代理不可用时中断匹配的连接，避免切换至其他出口。
                            </Typography>
                          </Box>
                        }
                      />
                    </Box>
                  </Grid>
                </Grid>
              </CardContent>
            </Card>
          </Stack>
        )}

        {subTab === 'nodes' && index >= 0 && (
          <div className="guide-controls">
            {index > 0 && (
              <Button
                size="small"
                onClick={() => goToStep(GUIDE[index - 1].id)}
              >
                上一步
              </Button>
            )}
            <span>
              {step === 'airport'
                ? draft.useThreeHop
                  ? '经订阅节点中转'
                  : '本机直连 VPS'
                : step === 'review'
                  ? dirty
                    ? '有未保存的更改'
                    : '当前配置'
                  : '可先查看下一步，已填内容会保留。'}
            </span>
            {step === 'review' ? (
              <Button
                size="small"
                variant="contained"
                disabled={saving || !dirty || (draft.enabled && !!missing)}
                onClick={() => void handleSave()}
              >
                {draft.enabled
                  ? '保存并应用'
                  : savedConfig?.enabled
                    ? '保存并停用专线'
                    : '仅保存配置'}
              </Button>
            ) : (
              <Button
                size="small"
                variant="contained"
                onClick={() => goToStep(GUIDE[index + 1].id)}
              >
                下一步 · {GUIDE[index + 1].title}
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
              busy={saving}
              dirty={dirty}
              edit={(next) => {
                setLocalDraft(next)
                setLocalProcessNamesText(null)
              }}
              apply={(next) => void handleSave(next)}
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
                      按进程名分流
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      选择后整个应用走主专线，优先于网站规则。
                    </Typography>
                  </Box>
                  <Chip
                    size="small"
                    color="primary"
                    variant="outlined"
                    label={`${draft.processNames.length} 个进程`}
                  />
                </Stack>

                <Stack
                  direction="row"
                  spacing={0.75}
                  useFlexGap
                  sx={{ flexWrap: 'wrap', mb: 1.5 }}
                >
                  {processPresets.map((name) => {
                    const active = draft.processNames.some(
                      (p) => p.toLowerCase() === name.toLowerCase(),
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
                                (p) => p.toLowerCase() !== name.toLowerCase(),
                              )
                            : [...draft.processNames, name]
                          setLocalProcessNamesText(nextProcs.join(', '))
                          updateDraft((prev) => ({
                            ...prev,
                            processNames: nextProcs,
                          }))
                        }}
                      />
                    )
                  })}
                </Stack>

                <TextField
                  size="small"
                  fullWidth
                  label="自定义绑定进程名（逗号分隔，自动提取可执行文件名）"
                  placeholder="例如：Cursor.exe, AdsPower Global.exe, chrome.exe"
                  value={processNamesText}
                  onChange={(e) => {
                    const raw = e.target.value
                    setLocalProcessNamesText(raw)
                    const procs = raw
                      .split(/[,，\r\n]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                    updateDraft((prev) => ({ ...prev, processNames: procs }))
                  }}
                />
              </CardContent>
            </Card>

            {/* Excluded domains (routed to airport to save residential quota) */}
            {draft.excludedDomains.length > 0 && (
              <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
                <CardContent>
                  <Typography
                    variant="subtitle2"
                    sx={{ fontWeight: 700, mb: 0.75 }}
                  >
                    已踢出住宅的省流域名（强制走机场，点击 × 恢复）
                  </Typography>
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

            {/* Custom domains */}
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
                  <Chip
                    size="small"
                    label={`${parseCustomDomainLines(customDomainsText).length} 条自定义`}
                  />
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

        {/* TAB 3: V2 Multi-Region / Per-App Fixed IP Profiles */}
        {subTab === 'multi' && (
          <ExtraProfilesPanel
            view={proxyView}
            profiles={draft.extraProfiles}
            openPrimary={
              missing || !draft.enabled
                ? () => goToStep(missing ? 'airport' : 'review')
                : undefined
            }
            openVps={(id, activity) => {
              setVpsProfileId(id)
              if (activity === 'deploy') setDeployModalOpen(true)
              else setMaintainModalOpen(true)
            }}
            presets={presets}
            processPresets={processPresets}
            defaultFirstHop={draft.firstHopTarget}
            defaultRegion={draft.useThreeHop ? draft.firstHopRegion : undefined}
            onChange={(extraProfiles) =>
              updateDraft((prev) => ({ ...prev, extraProfiles }))
            }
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
                  startIcon={<ContentCopyRounded fontSize="small" />}
                  onClick={() => {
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
                {yamlPreview}
              </Box>
            </CardContent>
          </Card>
        )}
      </Stack>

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

      {backupModalOpen && (
        <BackupBundleModal
          open={backupModalOpen}
          onClose={() => setBackupModalOpen(false)}
          onImported={(imported) => {
            setLocalDraft(null)
            setLocalCustomDomainsText(null)
            setLocalProcessNamesText(null)
            setChainReport(null)
            void mutateConfig(imported, false)
            void mutateDiagnostics()
          }}
        />
      )}
    </BasePage>
  )
}

export default FixedIpPage
