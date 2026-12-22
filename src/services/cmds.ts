import { Channel } from '@tauri-apps/api/core'
import dayjs from 'dayjs'

import { showNotice } from '@/services/notice-service'
import { debugLog } from '@/utils/debug'

import { commands } from './bindings'
import type {
  DownloadEvent,
  FixedIpConfig_Deserialize,
  FixedIpConfig_Serialize,
  JsonValue,
  ListenerProbe,
  ProxyPortSettings,
  ConfirmFixedIpExitSwapRequest_Deserialize,
  ConfirmFixedIpExitSwapResult_Serialize,
  RouteQuery_Deserialize,
  TrafficLedgerDelta_Deserialize,
  UnlockItem,
  VpsDeployRequest_Deserialize,
  VpsMaintainRequest_Deserialize,
  ProxyViewV1_Serialize as ProxyViewV1,
  ProfileSelection,
  ProfilePatch,
  ProfileCreate,
} from './bindings'

export type {
  AiSocialProbeResult,
  BucketBytes,
  ConfirmFixedIpExitSwapRequest_Deserialize as ConfirmFixedIpExitSwapRequest,
  ConfirmFixedIpExitSwapResult_Serialize as ConfirmFixedIpExitSwapResult,
  ExpectedSwapRoute_Deserialize as ExpectedSwapRoute,
  ExitIpIntelligence,
  ExitLockMode,
  ExitRoutes,
  FixedIpChainReport,
  FixedIpConfig_Serialize as FixedIpConfig,
  FixedIpDiagnostics,
  FixedIpExitCheckResult,
  FixedIpLockPause,
  FixedIpRouteProfile_Serialize as FixedIpRouteProfile,
  HopDiagnosticStage,
  HopEndpoint_Serialize as HopEndpoint,
  HopProxyType,
  LocalApiPairing,
  PresetCatalogResponse,
  PresetCategory,
  PresetItem,
  ProbeStatus,
  ProcessTreeEntry_Serialize as ProcessTreeEntry,
  ProtectedRouteImpact_Serialize as ProtectedRouteImpact,
  PurityGrade,
  ResourceCampaign_Serialize as ResourceCampaign,
  ResourceCatalogResponse_Serialize as ResourceCatalogResponse,
  ResourceCatalog_Serialize as ResourceCatalog,
  ResourceCategory_Serialize as ResourceCategory,
  ResourceProvider_Serialize as ResourceProvider,
  ResourceSource,
  RouteConflict_Serialize as RouteConflict,
  RouteQuery_Deserialize as RouteQuery,
  RouteSimulationResult_Serialize as RouteSimulationResult,
  RunningMode,
  RunStateView_Serialize as RunState,
  FailedOperation,
  PendingFailure,
  SidecarFailureSnapshot,
  ServiceInstallOutcome,
  StageStatus,
  TelemetryStatus,
  TrafficBuckets_Serialize as TrafficBuckets,
  TrafficLedgerDelta_Deserialize as TrafficLedgerDelta,
  TrafficLedgerSnapshot_Serialize as TrafficLedgerSnapshot,
  ProxyPortSettings,
  ListenerTransport,
  ListenerProbe,
  UnlockItem,
  VpsAuthMethod,
  VpsDeployLogEvent_Serialize as VpsDeployLogEvent,
  VpsDeployRequest_Deserialize as VpsDeployRequest,
  VpsDeployResult,
  VpsMaintainAction,
  VpsMaintainRequest_Deserialize as VpsMaintainRequest,
  VpsMaintainResult,
} from './bindings'

export async function copyClashEnv() {
  return commands.copyClashEnv()
}

export async function getProfiles(): Promise<IProfilesConfig> {
  return commands.getProfiles()
}

export async function enhanceProfiles() {
  return (await commands.enhanceProfiles()).status === 'valid'
}

export async function patchProfilesConfig(profiles: ProfileSelection) {
  return commands.patchProfilesConfig({ current: profiles.current })
}

export async function createProfile(
  item: ProfileCreate,
  fileData?: string | null,
) {
  return commands.createProfile(
    {
      type: item.type,
      name: item.name,
      desc: item.desc,
      ...(item.type === 'remote' ? { url: item.url } : {}),
      option: item.option,
    },
    fileData ?? null,
  )
}

export async function viewProfile(index: string) {
  return commands.viewProfile(index)
}

export async function readProfileFile(index: string) {
  return commands.readProfileFile(index)
}

export async function saveProfileFile(index: string, fileData: string) {
  return (await commands.saveProfileFile(index, fileData)).status === 'valid'
}

export async function migrateVergeProfiles() {
  return commands.migrateVergeProfiles()
}

export async function importProfile(url: string, option?: IProfileOption) {
  return commands.importProfile(url, option ?? null)
}

export async function reorderProfile(activeId: string, overId: string) {
  return commands.reorderProfile(activeId, overId)
}

export async function updateProfile(index: string, option?: IProfileOption) {
  return commands.updateProfile(index, option ?? null)
}

export async function deleteProfile(index: string) {
  return commands.deleteProfile(index)
}

export async function patchProfile(index: string, profile: ProfilePatch) {
  const { type, name, desc, file, url, selected, extra, updated, option } =
    profile
  return commands.patchProfile(index, {
    type,
    name,
    desc,
    file,
    url,
    selected,
    extra,
    updated,
    option,
  })
}

export async function getClashInfo() {
  return commands.getClashInfo()
}

// Fallback mode read independent of strict mihomo `/configs` deserialization.
export async function getClashMode() {
  return commands.getClashMode()
}

export async function getRuntimeConfig() {
  return (await commands.getRuntimeConfig()) as IConfigData | null
}

export async function getRuntimeYaml() {
  return commands.getRuntimeYaml()
}

export async function getRuntimeLogs() {
  return commands.getRuntimeLogs()
}

export async function getRuntimeProxyChainConfig(proxyChainExitNode: string) {
  return commands.getRuntimeProxyChainConfig(proxyChainExitNode)
}

export async function updateProxyChainConfigInRuntime(
  proxyChainConfig: unknown,
) {
  const outcome = await commands.updateProxyChainConfigInRuntime(
    proxyChainConfig == null ? null : (proxyChainConfig as JsonValue),
  )
  if (outcome.status === 'invalid') throw new Error(outcome.message)
  if (outcome.status === 'skipped') {
    throw new Error(`Proxy chain validation skipped: ${outcome.reason}`)
  }
  return outcome
}

export async function patchClashConfig(payload: Partial<IConfigData>) {
  return commands.patchClashConfig(payload as Record<string, JsonValue>)
}

export async function patchClashMode(payload: string) {
  return commands.patchClashMode(payload)
}

/** Sends one selection pair so the backend can merge against current profile state. */
export async function recordSelectedNode(groupName: string, node: string) {
  return commands.recordSelectedNode(groupName, node)
}

export async function switchProxyNode(
  groupName: string,
  proxyName: string,
  unfix: boolean,
) {
  return commands.switchProxyNode(groupName, proxyName, unfix)
}

export async function getProxyView(): Promise<ProxyViewV1> {
  const view = await commands.getProxyView()
  if (view.schemaVersion !== 1) {
    throw new Error('Unsupported proxy view schema: ' + view.schemaVersion)
  }
  return view
}

// getClashLogs matches both patterns against every log line.
const CLASH_LOG_REGEX = /time="(.+?)"\s+level=(.+?)\s+msg="(.+?)"/
const CLASH_LOG_NEW_REGEX = /(.+?)\s+(.+?)\s+(.+)/

export async function getClashLogs() {
  const logs = await commands.getClashLogs()

  return logs.reduce<ILogItem[]>((acc, log) => {
    const result = log.match(CLASH_LOG_REGEX)
    if (result) {
      const [_, _time, type, payload] = result
      const time = dayjs(_time).format('MM-DD HH:mm:ss')
      acc.push({ time, type, payload })
      return acc
    }

    const result2 = log.match(CLASH_LOG_NEW_REGEX)
    if (result2) {
      const [_, time, type, payload] = result2
      acc.push({ time, type, payload })
    }
    return acc
  }, [])
}

export async function getVergeConfig(): Promise<IVergeConfig> {
  return commands.getVergeConfig()
}

export async function patchVergeConfig(payload: IVergeConfig) {
  return commands.patchVergeConfig(payload)
}

export async function setDnsOverride(
  profileUid: string,
  enabled: boolean,
  confirmation?: string,
) {
  return commands.setDnsOverride(profileUid, enabled, confirmation ?? null)
}

export async function getDnsConfigContent() {
  return commands.getDnsConfigContent()
}

export async function saveDnsConfig(dnsConfig: Record<string, unknown>) {
  return commands.saveDnsConfig(dnsConfig as Record<string, JsonValue>)
}

export async function validateDnsConfig() {
  return commands.validateDnsConfig()
}

export async function applyDnsConfig(apply: boolean) {
  return commands.applyDnsConfig(apply)
}

export async function takeDnsOverrideNotice() {
  return commands.takeDnsOverrideNotice()
}

export async function takeServiceFallbackNotice() {
  return commands.takeServiceFallbackNotice()
}

export async function getCoreStartupError() {
  return commands.getCoreStartupError()
}

export async function takeServiceRepairNotice() {
  return commands.takeServiceRepairNotice()
}

export async function takeServiceOwnerNotice() {
  return commands.takeServiceOwnerNotice()
}

export async function takeDiscardedKeysNotice() {
  return commands.takeDiscardedKeysNotice()
}

export async function getProxyConflictPorts() {
  return commands.getProxyConflictPorts()
}

export async function getSystemProxy() {
  return commands.getSysProxy()
}

export async function getAutoProxy() {
  try {
    debugLog('[API] 开始调用 get_auto_proxy')
    const result = await commands.getAutoProxy()
    debugLog('[API] get_auto_proxy 调用成功:', result)
    return result
  } catch (error) {
    console.error('[API] get_auto_proxy 调用失败:', error)
    return {
      enable: false,
      url: '',
    }
  }
}

export async function getEmbeddedServerPort() {
  return commands.getEmbeddedServerPort()
}

export async function changeClashCore(clashCore: string) {
  return commands.changeClashCore(clashCore)
}

export async function restartCore() {
  return commands.restartCore()
}

export async function upgradeClashCore(force = false) {
  return commands.upgradeClashCore(force)
}

export async function restartApp() {
  return commands.restartApp()
}

export async function installUpdate(
  version: string,
  onEvent: (event: DownloadEvent) => void,
) {
  const channel = new Channel<DownloadEvent>()
  channel.onmessage = onEvent
  return commands.installUpdate(version, channel)
}

export async function cancelUpdateDownload() {
  return commands.cancelUpdateDownload()
}

export async function getAppDir() {
  return commands.getAppDir()
}

export async function openAppDir() {
  return commands.openAppDir().catch((err) => showNotice.error(err))
}

export async function openCoreDir() {
  return commands.openCoreDir().catch((err) => showNotice.error(err))
}

export async function openLogsDir() {
  return commands.openLogsDir().catch((err) => showNotice.error(err))
}

export async function syncRuntimeProviders() {
  return commands.syncRuntimeProviders().catch((err) => {
    console.warn('failed to queue the provider cache sync', err)
  })
}

export async function cmdTestDelay(url: string) {
  return commands.testDelay(url)
}

export async function invoke_uwp_tool() {
  return commands.invokeUwpTool().catch((err) => showNotice.error(err, 1500))
}

export async function openDevTools() {
  return commands.openDevtools()
}

export async function exitApp() {
  return commands.exitApp()
}

export async function exportDiagnosticInfo() {
  return commands.exportDiagnosticInfo()
}

export async function getSystemInfo() {
  return commands.getSystemInfo()
}

export async function copyIconFile(
  path: string,
  name: 'common' | 'sysproxy' | 'tun',
) {
  const key = `icon_${name}_update_time`
  const previousTime = localStorage.getItem(key) || ''

  const currentTime = String(Date.now())
  localStorage.setItem(key, currentTime)

  const iconInfo = {
    name,
    previous_t: previousTime,
    current_t: currentTime,
  }

  return commands.copyIconFile(path, iconInfo)
}

export async function downloadIconCache(url: string, name: string) {
  return commands.downloadIconCache(url, name)
}

export async function getNetworkInterfaces() {
  return commands.getNetworkInterfaces()
}

export async function getSystemHostname() {
  return commands.getSystemHostname()
}

export async function getNetworkInterfacesInfo() {
  return commands.getNetworkInterfacesInfo()
}

export async function createWebdavBackup() {
  return commands.createWebdavBackup()
}

export async function createLocalBackup() {
  return commands.createLocalBackup()
}

export async function deleteWebdavBackup(filename: string) {
  return commands.deleteWebdavBackup(filename)
}

export async function deleteLocalBackup(filename: string) {
  return commands.deleteLocalBackup(filename)
}

export async function restoreWebDavBackup(filename: string) {
  return commands.restoreWebdavBackup(filename)
}

export async function restoreLocalBackup(filename: string) {
  return commands.restoreLocalBackup(filename)
}

export async function importLocalBackup(source: string) {
  return commands.importLocalBackup(source)
}

export async function exportLocalBackup(filename: string, destination: string) {
  return commands.exportLocalBackup(filename, destination)
}

export async function saveWebdavConfig(
  url: string,
  username: string,
  password: string,
) {
  return commands.saveWebdavConfig(url, username, password)
}

export async function listWebDavBackup() {
  return (await commands.listWebdavBackup()).map((item) => ({
    ...item,
    filename: item.href.split('/').pop() ?? '',
  }))
}

export async function listLocalBackup() {
  return commands.listLocalBackup()
}

/** Consistent core/service snapshot with backend-derived availability flags. */

export const getRuntimeState = async () => {
  return commands.getRuntimeState()
}

export const getPendingFailures = async () => {
  return commands.getPendingFailures()
}

export const getSidecarFailure = async () => {
  return commands.getSidecarFailure()
}

export const getAppUptime = async () => {
  return commands.getAppUptime()
}

export const installService = async () => {
  return commands.installService()
}

export const uninstallService = async () => {
  return commands.uninstallService()
}

export const reinstallService = async () => {
  return commands.reinstallService()
}

export const repairService = async () => {
  return commands.repairService()
}

export const continueWithSidecar = async () => {
  return commands.continueWithSidecar()
}

export const entry_lightweight_mode = async () => {
  return commands.entryLightweightMode()
}

export async function getNextUpdateTime(uid: string) {
  return commands.getNextUpdateTime(uid)
}

export const probeListener = async (request: ListenerProbe) => {
  return commands.probeListener(request)
}

export const saveProxyPorts = async (settings: ProxyPortSettings) => {
  return commands.saveProxyPorts(settings)
}

export async function getUnlockItems() {
  return commands.getUnlockItems()
}

export async function checkMediaUnlock(onComplete: Channel<UnlockItem>) {
  return commands.checkMediaUnlock(onComplete)
}

export async function checkMediaUnlockItem(name: string) {
  return commands.checkMediaUnlockItem(name)
}

export async function getFixedIpConfig(): Promise<FixedIpConfig_Serialize> {
  return commands.getFixedIpConfig()
}

export const recoveryStatus = () => commands.recoveryStatus()
export const resetUnreadableFixedIp = () => commands.resetUnreadableFixedIp()
export const restoreFixedSnapshot = (previous: boolean, version: string) =>
  commands.restoreFixedSnapshot(previous, version)
export const restoreSubscriptionSnapshot = (uid: string, version: string) =>
  commands.restoreSubscriptionSnapshot(uid, version)
export const exportTransfer = (passphrase: string) =>
  commands.exportTransfer(passphrase)
export const restoreTransferLines = (bundle: string, passphrase: string) =>
  commands.restoreTransferLines(bundle, passphrase)
export const restoreTransferSubscriptions = (
  bundle: string,
  passphrase: string,
) => commands.restoreTransferSubscriptions(bundle, passphrase)

export async function saveFixedIpConfig(
  config: FixedIpConfig_Deserialize,
): Promise<FixedIpConfig_Serialize> {
  return commands.saveFixedIpConfig(config)
}

export async function getFixedIpPresets() {
  return commands.getFixedIpPresets()
}

export async function getFixedIpPresetCatalog(forceRefresh = false) {
  return commands.getFixedIpPresetCatalog(forceRefresh)
}

export async function previewFixedIpYaml(config: FixedIpConfig_Deserialize) {
  return commands.previewFixedIpYaml(config)
}

export async function getFixedIpDiagnostics() {
  return commands.getFixedIpDiagnostics()
}

export async function diagnoseFixedIpChain(
  profileId?: string,
  revision?: string,
) {
  return commands.diagnoseFixedIpChain(profileId ?? null, revision ?? null)
}

export async function fixFixedIpLeakSettings() {
  return commands.fixFixedIpLeakSettings()
}

export const getExitRoutes = () => commands.getExitRoutes()

export async function verifyFixedIpExit(
  localPort?: number,
  outbound?: string,
  revision?: string,
  family?: 4 | 6,
) {
  return commands.verifyFixedIpExit(
    localPort ?? null,
    outbound ?? null,
    revision ?? null,
    family ?? null,
  )
}

export async function getFixedIpLockPauses() {
  return commands.getFixedIpLockPauses()
}

export async function setFixedIpLockPause(params: {
  profileId: string
  paused: boolean
  reason?: string | null
  expectedIp?: string | null
  observedIp?: string | null
  expectedRegion?: string | null
  observedRegion?: string | null
  expectedPausedAt?: number | null
}) {
  return commands.setFixedIpLockPause(
    params.profileId,
    params.paused,
    params.reason ?? null,
    params.expectedIp ?? null,
    params.observedIp ?? null,
    params.expectedRegion ?? null,
    params.observedRegion ?? null,
    params.expectedPausedAt ?? null,
  )
}

export async function confirmFixedIpExitSwap(
  request: ConfirmFixedIpExitSwapRequest_Deserialize,
): Promise<ConfirmFixedIpExitSwapResult_Serialize> {
  return commands.confirmFixedIpExitSwap(request)
}

export async function deployVpsGost(request: VpsDeployRequest_Deserialize) {
  return commands.deployVpsGost(request)
}

export async function maintainVpsGost(request: VpsMaintainRequest_Deserialize) {
  return commands.maintainVpsGost(request)
}

export async function getTrafficLedger() {
  return commands.getTrafficLedger()
}

export async function recordTrafficLedgerDelta(
  delta: TrafficLedgerDelta_Deserialize,
) {
  return commands.recordTrafficLedgerDelta(delta)
}

export async function setTrafficBudgetMb(limitMb: number) {
  return commands.setTrafficBudgetMb(limitMb)
}

export async function resetTrafficLedger(scope: 'daily' | 'all') {
  return commands.resetTrafficLedger(scope)
}

export async function probeAiSocialAccess() {
  return commands.probeAiSocialAccess()
}

export async function exportFixedIpBundle(passphrase: string) {
  return commands.exportFixedIpBundle(passphrase)
}

export async function importFixedIpBundle(bundle: string, passphrase: string) {
  return commands.importFixedIpBundle(bundle, passphrase)
}

export async function quickExcludeResidentialDomain(domain: string) {
  return commands.quickExcludeResidentialDomain(domain)
}

export async function quickAddResidentialDomain(domain: string) {
  return commands.quickAddResidentialDomain(domain)
}

export async function getLocalLanIps() {
  return commands.getLocalLanIps()
}

export async function launchProxyTerminal(
  port: number,
  username?: string | null,
  password?: string | null,
  label?: string | null,
) {
  return commands.launchProxyTerminal(
    port,
    username ?? null,
    password ?? null,
    label ?? null,
  )
}

export async function getResourceCatalog(forceRefresh = false) {
  return commands.getResourceCatalog(forceRefresh)
}

export async function trackResourceEvent(
  eventType: 'provider_click' | 'campaign_click' | 'coupon_copy',
  targetId: string,
  categoryId?: string,
) {
  return commands.trackResourceEvent(eventType, targetId, categoryId ?? null)
}

export async function getTelemetryStatus() {
  return commands.getTelemetryStatus()
}

export async function simulateFixedIpRoute(query: RouteQuery_Deserialize) {
  return commands.simulateFixedIpRoute(query)
}

export async function auditFixedIpChange(candidate: FixedIpConfig_Deserialize) {
  return commands.auditFixedIpChange(candidate)
}

export async function getProcessTreeSnapshot() {
  return commands.getProcessTreeSnapshot()
}

export async function getLocalApiPairing() {
  return commands.getLocalApiPairing()
}
