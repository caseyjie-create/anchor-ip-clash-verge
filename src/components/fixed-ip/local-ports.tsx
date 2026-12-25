import {
  ContentCopyRounded,
  KeyRounded,
  LanRounded,
  TerminalRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import useSWR, { unstable_serialize, useSWRConfig } from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { bi, useBi } from '@/services/anchor-i18n'
import {
  getFixedIpConfig,
  getLocalLanIps,
  type ExitLockMode,
  type FixedIpConfig,
  type FixedIpRouteProfile,
  type HopEndpoint,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import {
  useGuardProbes,
  usePublishGuardBaseline,
  usePublishGuardProbe,
} from '@/store/guard-probes'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'

import { recordExitIpObservation } from './exit-drift-history'
import {
  canAutoResumeLock,
  evaluateExitLock,
  lockModeShortLabel,
  regionDisplayName,
} from './exit-lock'
import { ExitSwapResumeDialog } from './exit-swap-resume-dialog'
import { recordLineHealthSample } from './line-health-history'
import {
  sampleExit,
  useExitRoutes,
  useExitSample,
  useSampleExpired,
  useExitTarget,
} from './line-status'
import { formatCopiedEndpointNotice } from './port-pool-report'
import { readExitReferenceIp } from './use-exit-reference'
import {
  clearLockEnforcementFailure,
  LOCK_PAUSES_SWR_KEY,
  reportLockEnforcementFailure,
  updateFixedIpLockPause,
  useFixedIpLockPauses,
  useLockEnforcementFailures,
} from './use-lock-pauses'

type Line = { port?: number; profileId?: string }

const monitorKey = (profileId?: string) =>
  'anchor_ip_monitor_line_' + JSON.stringify(profileId ?? 'main')

const baselineKey = (
  profileId?: string,
  port?: number,
  residential?: Pick<HopEndpoint, 'server' | 'port' | 'username'>,
) =>
  'anchor_ip_monitor_base_' +
  JSON.stringify([
    profileId ?? null,
    port ?? null,
    residential?.server.trim() ?? '',
    residential?.port ?? 0,
    residential?.username?.trim() ?? '',
  ])

const randomSecret = (len = 12) => {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'
  const bytes = new Uint8Array(len)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

const readMonitorEnabled = (profileId?: string) => {
  try {
    const saved = localStorage.getItem(monitorKey(profileId))
    if (saved !== null) return saved === 'on'
    // An opt-out from a previous port still applies to the same line.
    const prefix = 'anchor_ip_monitor_[' + JSON.stringify(profileId ?? null) + ','
    return !Object.keys(localStorage).some(
      (key) => key.startsWith(prefix) && localStorage.getItem(key) === 'off',
    )
  } catch {
    return false
  }
}

const useMonitor = (profileId?: string) =>
  useSWR(monitorKey(profileId), () => readMonitorEnabled(profileId), {
    revalidateOnFocus: false,
  })

const readMonitorBaseline = (savedKey: string) => {
  try {
    return localStorage.getItem(savedKey)
  } catch {
    return null
  }
}

const isLineActivelyMonitored = (
  profileId: string | undefined,
  exitLockMode?: ExitLockMode,
) => (exitLockMode ?? 'alertOnly') !== 'alertOnly' || readMonitorEnabled(profileId)

type UnverifiedBannerInfo = {
  lineId: string
  name: string
  port?: number
  stamp: string
}

type MonitorProps = {
  line: FixedIpRouteProfile
  onUnverifiedChange: (lineId: string, info: UnverifiedBannerInfo | null) => void
  suppressInlineUnverified: boolean
}

type SampleKey = ReturnType<typeof useExitTarget>['key']

// SWR applies revalidateOnMount only on the initial mount. A new path gets a
// new poller so transient keys during a transit switch never start a request.
const ExitProbePoller = ({
  sampleKey,
  interval,
}: {
  sampleKey: NonNullable<SampleKey>
  interval: number
}) => {
  useSWR(
    sampleKey,
    ([, , port, , outbound, revision, entry]) =>
      sampleExit(port, outbound, revision, undefined, entry),
    {
      refreshInterval: interval,
      refreshWhenHidden: true,
      revalidateOnMount: false,
      revalidateOnReconnect: false,
      revalidateOnFocus: false,
    },
  )
  return null
}

const ExitMonitor = ({
  line,
  networkChangeAt,
  onUnverifiedChange,
  suppressInlineUnverified,
}: MonitorProps & { networkChangeAt: number }) => {
  const { id: lineId, localPort: port, residential, exitLockMode } = line
  const profileId = lineId === 'main' ? undefined : lineId
  const { data: enabled } = useMonitor(profileId)
  const { key: sampleKey } = useExitTarget({ port, profileId })
  const savedKey = baselineKey(profileId, port, residential)
  const lockActive = (exitLockMode ?? 'alertOnly') !== 'alertOnly'
  const active = Boolean(enabled || lockActive)
  useEffect(() => {
    if (!lockActive) clearLockEnforcementFailure(lineId)
  }, [lineId, lockActive])
  const pollKey = active ? sampleKey : null
  const path = unstable_serialize(pollKey)
  const activatedAt = useMemo(() => (path ? Date.now() : 0), [path])
  const [manualCheckAt, setManualCheckAt] = useState(0)
  const recheckAt = Math.max(activatedAt, networkChangeAt, manualCheckAt)
  const probe = usePublishGuardProbe(lineId, sampleKey, active, recheckAt)
  const retryDelay =
    probe.failures === 1 ? 15_000 : probe.failures === 2 ? 30_000 : 300_000

  return active ? (
    <>
      {pollKey && (
        <ExitProbePoller
          key={path}
          sampleKey={pollKey}
          interval={recheckAt > (probe.result?.startedAt ?? 0) ? 500 : retryDelay}
        />
      )}
      <ActiveMonitor
        key={savedKey}
        savedKey={savedKey}
        line={line}
        sampleKey={sampleKey}
        probe={probe}
        recheck={() => setManualCheckAt(Date.now())}
        onUnverifiedChange={onUnverifiedChange}
        suppressInlineUnverified={suppressInlineUnverified}
      />
    </>
  ) : null
}

const ActiveMonitor = ({
  savedKey,
  line,
  sampleKey,
  probe,
  recheck,
  onUnverifiedChange,
  suppressInlineUnverified,
}: MonitorProps & {
  savedKey: string
  sampleKey: SampleKey
  probe: ReturnType<typeof usePublishGuardProbe>
  recheck: () => void
}) => {
  const {
    id: lineId,
    name,
    exitLockMode,
    lockedExitIp,
    lockedExitRegion,
  } = line
  const biLocal = useBi()
  const { masked } = useRoutePrivacy()
  const { mutate: globalMutate } = useSWRConfig()
  const { byLineId: pausesByLine } = useFixedIpLockPauses()
  const sharedEnforcementFailures = useLockEnforcementFailures()
  const activePause = pausesByLine.get(lineId)
  const sharedEnforcementError = sharedEnforcementFailures[lineId] ?? null
  const [acceptedBaseline, setAcceptedBaseline] = useState<string>()
  const [confirmingNewExit, setConfirmingNewExit] = useState(false)
  const [retryingPause, setRetryingPause] = useState(false)
  const lastSucceededSigRef = useRef<string>('')
  const inFlightSigRef = useRef<string>('')
  const mountedRef = useRef(true)
  const retryTimerRef = useRef<number | undefined>(undefined)
  const prevObservedHealthIpRef = useRef<string | null>(null)
  const lastRecordedObsRef = useRef<string>('')

  // A late rejected IPC call must not queue another pause after recovery.
  const cancelPauseRetry = useCallback(() => {
    if (inFlightSigRef.current.startsWith('pause:')) inFlightSigRef.current = ''
    if (retryTimerRef.current !== undefined) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = undefined
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cancelPauseRetry()
    }
  }, [cancelPauseRetry, exitLockMode, lockedExitIp, lockedExitRegion])

  const { result, checking: isValidating, failures } = probe
  const error = result && 'error' in result ? result.error : undefined
  const data = result && 'exitIp' in result ? result : undefined
  const pinnedIp = lockedExitIp?.trim() || readExitReferenceIp(line)?.trim()
  const observedBaseline = acceptedBaseline || readMonitorBaseline(savedKey)
  const effectiveBaseline = pinnedIp || observedBaseline
  usePublishGuardBaseline(
    lineId,
    pinnedIp ? null : observedBaseline || (data?.confirmed ? data.exitIp : null),
  )
  const change =
    data?.confirmed && effectiveBaseline && effectiveBaseline !== data.exitIp
      ? { from: effectiveBaseline, to: data.exitIp }
      : undefined
  const changeId = change ? `${change.from}->${change.to}` : undefined

  const lastRecordedHealthRef = useRef<string>('')
  useEffect(() => {
    if (!result) return
    const probeId =
      'probeId' in result && typeof result.probeId === 'string'
        ? result.probeId
        : 'error' in result
          ? `mon:err:${lineId}:${result.checkedAt ?? 0}`
          : `mon:ok:${lineId}:${result.checkedAt ?? 0}:${result.exitIp}`
    if (lastRecordedHealthRef.current === probeId) return
    lastRecordedHealthRef.current = probeId

    if ('error' in result) {
      recordLineHealthSample(lineId, {
        probeId,
        ts: result.checkedAt,
        ok: false,
        kind: 'fail',
        note: errorDetail(result.error),
      })
      return
    }
    if (!result.confirmed) return
    const lockEval = evaluateExitLock(
      { exitLockMode, lockedExitIp, lockedExitRegion },
      result,
      effectiveBaseline,
    )
    const alreadyPausedForViolation =
      lockEval.violated &&
      activePause?.observedIp === lockEval.observedIp &&
      (activePause?.observedRegion ?? undefined) === lockEval.observedRegion
    const drifted = Boolean(
      effectiveBaseline && effectiveBaseline !== result.exitIp,
    )
    const ipActuallyChanged =
      drifted && prevObservedHealthIpRef.current !== result.exitIp
    prevObservedHealthIpRef.current = result.exitIp
    recordLineHealthSample(lineId, {
      probeId,
      ts: result.checkedAt,
      ok: !lockEval.violated,
      // Only mark `lock_pause` when kernel pause is already confirmed; otherwise record `drift` until enforcement resolves.
      kind: alreadyPausedForViolation
        ? 'lock_pause'
        : lockEval.violated || ipActuallyChanged
          ? 'drift'
          : 'ok',
      latencyMs: result.latencyMs,
      exitIp: result.exitIp,
      note: lockEval.violated
        ? alreadyPausedForViolation
          ? lockEval.reason
          : bi(
              `${lockEval.reason}（正在等待内核确认暂停）`,
              `${lockEval.reason} (waiting for core pause confirmation)`,
            )
        : ipActuallyChanged
          ? bi('检测到公网出口变化', 'Public exit IP drift detected')
          : undefined,
    })
  }, [
    activePause?.observedIp,
    activePause?.observedRegion,
    result,
    lineId,
    exitLockMode,
    lockedExitIp,
    lockedExitRegion,
    effectiveBaseline,
  ])

  useEffect(() => {
    if (!activePause && lastSucceededSigRef.current.startsWith('pause:')) {
      lastSucceededSigRef.current = ''
    }
    if (error || !data?.confirmed) return
    const obsStamp = `${data.checkedAt ?? 0}:${data.exitIp}`
    // Dedicated line diagnostics already record the observation before publishing.
    if (!data.probeId?.startsWith('diag:') && lastRecordedObsRef.current !== obsStamp) {
      lastRecordedObsRef.current = obsStamp
      recordExitIpObservation(
        lineId,
        data.exitIp,
        data.location ?? undefined,
      )
    }
    if (!effectiveBaseline) {
      try {
        localStorage.setItem(savedKey, data.exitIp)
      } catch {
        // Ignore storage write errors.
      }
    }

    const evaluation = evaluateExitLock(
      { exitLockMode, lockedExitIp, lockedExitRegion },
      data,
      effectiveBaseline,
    )

    if (evaluation.violated) {
      const sampleStamp = data.checkedAt ?? 0
      const sig = `pause:${lineId}:${evaluation.observedIp}:${evaluation.observedRegion ?? ''}`
      const alreadyPausedSame =
        activePause?.observedIp === evaluation.observedIp &&
        (activePause?.observedRegion ?? undefined) === evaluation.observedRegion
      if (alreadyPausedSame) {
        cancelPauseRetry()
        return
      }
      const attemptKey = `${sig}:${sampleStamp}`
      const probeId =
        'probeId' in data && typeof data.probeId === 'string'
          ? data.probeId
          : `mon:ok:${lineId}:${sampleStamp}:${data.exitIp}`
      if (
        lastSucceededSigRef.current !== sig &&
        inFlightSigRef.current !== attemptKey
      ) {
        cancelPauseRetry()
        const executePause = (attempt: number) => {
          if (!mountedRef.current) return
          inFlightSigRef.current = attemptKey
          void updateFixedIpLockPause({
            profileId: lineId,
            paused: true,
            reason: evaluation.reason,
            expectedIp: evaluation.expectedIp,
            observedIp: evaluation.observedIp,
            expectedRegion: evaluation.expectedRegion,
            observedRegion: evaluation.observedRegion,
          })
            .then(() => {
              if (!mountedRef.current) return
              lastSucceededSigRef.current = sig
              if (inFlightSigRef.current === attemptKey) {
                inFlightSigRef.current = ''
              }
              recordLineHealthSample(lineId, {
                probeId,
                ts: data.checkedAt,
                ok: false,
                kind: 'lock_pause',
                latencyMs: data.latencyMs,
                exitIp: data.exitIp,
                note: evaluation.reason,
              })
              showNotice.error(
                bi(
                  `「${name}」触发${lockModeShortLabel(exitLockMode)}保护，已自动暂停该专线联网`,
                  `"${name}" triggered ${lockModeShortLabel(exitLockMode)} and paused line traffic`,
                ),
              )
            })
            .catch((err) => {
              if (!mountedRef.current || inFlightSigRef.current !== attemptKey)
                return
              if (lastSucceededSigRef.current === sig) {
                lastSucceededSigRef.current = ''
              }
              inFlightSigRef.current = ''
              const msg = errorDetail(err)
              reportLockEnforcementFailure({
                profileId: lineId,
                reason: msg,
                evalKey: sig,
                retryCount: attempt,
                failedAt: Date.now(),
                expectedIp: evaluation.expectedIp,
                observedIp: evaluation.observedIp,
                expectedRegion: evaluation.expectedRegion,
                observedRegion: evaluation.observedRegion,
              })
              recordLineHealthSample(lineId, {
                probeId,
                ts: data.checkedAt,
                ok: false,
                kind: 'lock_pause_failed',
                latencyMs: data.latencyMs,
                exitIp: data.exitIp,
                note: bi(`阻断未生效：${msg}`, `Pause not applied: ${msg}`),
              })
              if (attempt < 2) {
                const delay = attempt === 0 ? 2000 : 5000
                if (retryTimerRef.current !== undefined) {
                  window.clearTimeout(retryTimerRef.current)
                }
                retryTimerRef.current = window.setTimeout(
                  () => executePause(attempt + 1),
                  delay,
                )
              } else {
                showNotice.error(
                  bi(
                    `「${name}」阻断未生效：${msg}`,
                    `"${name}" pause failed to take effect: ${msg}`,
                  ),
                )
              }
            })
        }
        executePause(0)
      }
    } else if (evaluation.status === 'compliant') {
      cancelPauseRetry()
      if (activePause && canAutoResumeLock(evaluation, data, activePause)) {
        const sig = `resume:${lineId}:${activePause.pausedAt}:${data.checkedAt}:${data.exitIp}`
        if (lastSucceededSigRef.current !== sig && inFlightSigRef.current !== sig) {
          inFlightSigRef.current = sig
          void updateFixedIpLockPause({
            profileId: lineId,
            paused: false,
            expectedPausedAt: activePause.pausedAt,
          })
            .then(() => {
              if (!mountedRef.current) return
              lastSucceededSigRef.current = sig
              if (inFlightSigRef.current === sig) {
                inFlightSigRef.current = ''
              }
              showNotice.success(
                bi(
                  `「${name}」实测出口已恢复一致，专线已自动解除暂停`,
                  `"${name}" probed exit matches baseline again; line resumed automatically`,
                ),
              )
            })
            .catch(() => {
              if (!mountedRef.current) return
              if (inFlightSigRef.current === sig) {
                inFlightSigRef.current = ''
              }
            })
        }
      }
    }
  }, [
    activePause,
    cancelPauseRetry,
    effectiveBaseline,
    data,
    error,
    exitLockMode,
    lineId,
    lockedExitIp,
    lockedExitRegion,
    name,
    savedKey,
  ])

  const [swapResumeOpen, setSwapResumeOpen] = useState(false)
  const [swapLineConfig, setSwapLineConfig] = useState<
    FixedIpRouteProfile | undefined
  >()

  const acceptNewBaseline = async () => {
    if (activePause) {
      setConfirmingNewExit(true)
      try {
        const cfg: FixedIpConfig = await getFixedIpConfig()
        const resolved = configuredLines(cfg).find((l) => l.id === lineId)
        if (!resolved) {
          showNotice.warning(
            bi(
              '未找到对应专线配置，请刷新后重试',
              'Matching line configuration not found; refresh and try again',
            ),
          )
          return
        }
        setSwapLineConfig(resolved)
        setSwapResumeOpen(true)
      } catch (err) {
        showNotice.error(
          bi(
            `读取专线配置失败：${errorDetail(err)}`,
            `Failed to load line configuration: ${errorDetail(err)}`,
          ),
        )
      } finally {
        setConfirmingNewExit(false)
      }
      return
    }

    const newIp = data?.exitIp || change?.to
    if (!newIp) return

    try {
      localStorage.setItem(savedKey, newIp)
    } catch {
      // Ignore storage write errors.
    }
    setAcceptedBaseline(newIp)
  }

  const handleRetryPause = async () => {
    if (!data?.confirmed) return
    const evaluation = evaluateExitLock(
      { exitLockMode, lockedExitIp, lockedExitRegion },
      data,
      effectiveBaseline,
    )
    if (!evaluation.violated || inFlightSigRef.current) return
    const probeId =
      'probeId' in data && typeof data.probeId === 'string'
        ? data.probeId
        : `mon:ok:${lineId}:${data.checkedAt ?? 0}:${data.exitIp}`
    const sig = `pause:${lineId}:${evaluation.observedIp}:${evaluation.observedRegion ?? ''}`
    const attemptKey = `${sig}:manual:${data.checkedAt}`
    cancelPauseRetry()
    inFlightSigRef.current = attemptKey
    setRetryingPause(true)
    try {
      await updateFixedIpLockPause({
        profileId: lineId,
        paused: true,
        reason: evaluation.reason,
        expectedIp: evaluation.expectedIp,
        observedIp: evaluation.observedIp,
        expectedRegion: evaluation.expectedRegion,
        observedRegion: evaluation.observedRegion,
      })
      lastSucceededSigRef.current = sig
      recordLineHealthSample(lineId, {
        probeId,
        ts: data.checkedAt,
        ok: false,
        kind: 'lock_pause',
        latencyMs: data.latencyMs,
        exitIp: data.exitIp,
        note: evaluation.reason,
      })
      showNotice.error(
        bi(
          `「${name}」已强制暂停该专线联网`,
          `"${name}" traffic forcefully paused`,
        ),
      )
    } catch (err) {
      if (!mountedRef.current || inFlightSigRef.current !== attemptKey) return
      const msg = errorDetail(err)
      const nextRetry = (sharedEnforcementError?.retryCount ?? 0) + 1
      reportLockEnforcementFailure({
        profileId: lineId,
        reason: msg,
        evalKey: sig,
        retryCount: nextRetry,
        failedAt: Date.now(),
        expectedIp: evaluation.expectedIp,
        observedIp: evaluation.observedIp,
        expectedRegion: evaluation.expectedRegion,
        observedRegion: evaluation.observedRegion,
      })
      recordLineHealthSample(lineId, {
        probeId,
        ts: data.checkedAt,
        ok: false,
        kind: 'lock_pause_failed',
        latencyMs: data.latencyMs,
        exitIp: data.exitIp,
        note: bi(`阻断未生效：${msg}`, `Pause not applied: ${msg}`),
      })
      showNotice.error(
        bi(`阻断仍未生效：${msg}`, `Pause still not applied: ${msg}`),
      )
    } finally {
      if (inFlightSigRef.current === attemptKey) inFlightSigRef.current = ''
      setRetryingPause(false)
    }
  }

  const liveLockEval =
    !error && data?.confirmed
      ? evaluateExitLock(
          { exitLockMode, lockedExitIp, lockedExitRegion },
          data,
          effectiveBaseline,
        )
      : null
  const verifiedRecovery =
    !!sharedEnforcementError &&
    liveLockEval?.status === 'compliant' &&
    (data?.startedAt ?? 0) >= sharedEnforcementError.failedAt
  useEffect(() => {
    if (verifiedRecovery) clearLockEnforcementFailure(lineId)
  }, [lineId, verifiedRecovery])
  const activeEnforcementError =
    !activePause && (exitLockMode ?? 'alertOnly') !== 'alertOnly' && !verifiedRecovery
      ? sharedEnforcementError
      : null

  if (activeEnforcementError) {
    const canRetryPause =
      liveLockEval?.violated &&
      activeEnforcementError.evalKey ===
        `pause:${lineId}:${liveLockEval.observedIp}:${liveLockEval.observedRegion ?? ''}`
    return (
      <Alert
        severity="error"
        sx={{ py: 0.25 }}
        action={
          <Button
            size="small"
            color="inherit"
            variant="outlined"
            disabled={retryingPause || (!canRetryPause && (!sampleKey || isValidating))}
            onClick={canRetryPause ? () => void handleRetryPause() : recheck}
          >
            {retryingPause
              ? biLocal('正在重试…', 'Retrying…')
              : canRetryPause
                ? biLocal('立即重试阻断', 'Retry Pause Now')
                : biLocal('重新检测', 'Re-probe')}
          </Button>
        }
      >
        {biLocal(
          `「${name}」阻断未生效：出口已偏离锁定条件，但内核暂停失败（${activeEnforcementError.reason}）。请立即重试或手动关闭专线。`,
          `"${name}" pause not enforced: exit drifted from lock policy, but core pause failed (${activeEnforcementError.reason}). Retry immediately or disable the line manually.`,
        )}
      </Alert>
    )
  }

  if (activePause) {
    return (
      <>
        <Alert
          severity="error"
          sx={{ py: 0.25 }}
          action={
            <Stack direction="row" spacing={0.5}>
              <Button
                size="small"
                color="inherit"
                disabled={!sampleKey || isValidating}
                onClick={recheck}
              >
                {biLocal('重新检测', 'Re-probe')}
              </Button>
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                disabled={confirmingNewExit}
                onClick={() => void acceptNewBaseline()}
              >
                {activePause.recoveryPending
                  ? biLocal('核验并恢复保护', 'Verify & Restore')
                  : biLocal('核验并更换恢复', 'Verify & Swap Exit')}
              </Button>
            </Stack>
          }
        >
          {activePause.recoveryPending
            ? biLocal(`保护待恢复「${name}」· `, `Recovery pending "${name}" · `)
            : biLocal(`已暂停「${name}」· `, `Paused "${name}" · `)}
          {masked
            ? biLocal(
                '出口与锁定基准不一致或保护待恢复，已暂停该专线联网',
                'Exit mismatched locked baseline or recovery is pending; line traffic is paused',
              )
            : activePause.recoveryPending
              ? activePause.reason
              : activePause.expectedIp && activePause.observedIp
                ? biLocal(
                    `暂停时记录变化（${activePause.expectedIp} → ${activePause.observedIp}），恢复前将重新双源检测`,
                    `Drift recorded at pause (${activePause.expectedIp} → ${activePause.observedIp}); fresh dual-source probe required before resume`,
                  )
                : activePause.expectedRegion && activePause.observedRegion
                  ? biLocal(
                      `暂停时地区漂移（${regionDisplayName(activePause.expectedRegion)} → ${regionDisplayName(activePause.observedRegion)}），恢复前将重新双源检测`,
                      `Region drift at pause (${regionDisplayName(activePause.expectedRegion)} → ${regionDisplayName(activePause.observedRegion)}); fresh dual-source probe required before resume`,
                    )
                  : activePause.reason}
        </Alert>
        <ExitSwapResumeDialog
          open={swapResumeOpen}
          line={swapLineConfig}
          lockPause={activePause}
          masked={masked}
          onClose={() => setSwapResumeOpen(false)}
          onResumed={() => {
            void globalMutate(LOCK_PAUSES_SWR_KEY)
            recheck()
          }}
        />
      </>
    )
  }

  if (!result || (!change && (failures < 3 || data?.confirmed))) return null
  return (
    <MonitorWarning
      key={changeId ?? 'unverified'}
      line={line}
      change={change}
      onAccept={
        change && !pinnedIp && (exitLockMode ?? 'alertOnly') === 'alertOnly'
          ? acceptNewBaseline
          : undefined
      }
      onUnverifiedChange={onUnverifiedChange}
      suppressInlineUnverified={suppressInlineUnverified}
    />
  )
}

const MonitorWarning = ({
  line,
  change,
  onAccept,
  onUnverifiedChange,
  suppressInlineUnverified,
}: MonitorProps & {
  change?: { from: string; to: string }
  onAccept?: () => void
}) => {
  const biLocal = useBi()
  const { masked } = useRoutePrivacy()
  const { id: lineId, localPort: port, name } = line
  const [dismissed, setDismissed] = useState(false)
  const warningId = useId()
  const unverified = !change
  useEffect(() => {
    if (!unverified || dismissed) return
    onUnverifiedChange(lineId, { lineId, name, port, stamp: warningId })
    return () => onUnverifiedChange(lineId, null)
  }, [dismissed, lineId, name, onUnverifiedChange, port, warningId, unverified])

  if (dismissed || (unverified && suppressInlineUnverified)) return null
  return (
    <Alert
      severity="warning"
      sx={{ py: 0 }}
      action={
        onAccept ? (
          <Button size="small" color="inherit" onClick={onAccept}>
            {biLocal('更新监控对比 IP', 'Update Monitor Baseline')}
          </Button>
        ) : undefined
      }
      onClose={() => setDismissed(true)}
    >
      {name} ·{' '}
      {masked
        ? biLocal('指定线路', 'Dedicated line')
        : (port ?? biLocal('指定线路', 'Dedicated line'))}{' '}
      {unverified
        ? biLocal(
            '连续多次无法双源核实出口，请检查网络并重新实测',
            'Repeated checks could not confirm the exit with two sources. Check the network and retry.',
          )
        : masked
          ? biLocal('出口已变更', 'Exit IP changed')
          : biLocal(
              `出口已变更，${change?.from} → ${change?.to}`,
              `Exit IP changed: ${change?.from} → ${change?.to}`,
            )}
    </Alert>
  )
}

const ExitRoutesPoller = () => {
  useExitRoutes(true)
  return null
}

export const ExitMonitors = () => {
  const biLocal = useBi()
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const { masked } = useRoutePrivacy()
  const [networkChangeAt, setNetworkChangeAt] = useState(0)
  const [unverifiedMap, setUnverifiedMap] = useState<
    Record<string, UnverifiedBannerInfo>
  >({})
  const [dismissedMergedSig, setDismissedMergedSig] = useState('')
  const lastTickRef = useRef(0)
  const lastLanSigRef = useRef<string | null>(null)
  const debounceTimerRef = useRef<number | null>(null)

  const handleUnverifiedChange = useCallback(
    (lineId: string, info: UnverifiedBannerInfo | null) => {
      setUnverifiedMap((prev) => {
        const existing = prev[lineId]
        if (!info) {
          if (!existing) return prev
          const next = { ...prev }
          delete next[lineId]
          return next
        }
        if (
          existing &&
          existing.stamp === info.stamp &&
          existing.name === info.name &&
          existing.port === info.port
        ) {
          return prev
        }
        return { ...prev, [lineId]: info }
      })
    },
    [],
  )

  useEffect(() => {
    if (!data?.enabled) return
    const scheduleRecheck = (triggerLabel: string) => {
      const triggeredAt = Date.now()
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null
        let monitoredCount = 0
        if (
          isLineConfigured(data) &&
          isLineActivelyMonitored(undefined, data.exitLockMode)
        ) {
          monitoredCount++
        }
        for (const p of data.extraProfiles) {
          if (
            p.enabled &&
            isLineConfigured(p) &&
            isLineActivelyMonitored(p.id, p.exitLockMode)
          ) {
            monitoredCount++
          }
        }
        if (monitoredCount === 0) return
        setNetworkChangeAt(triggeredAt)
        showNotice.info(
          bi(
            `${triggerLabel}，正在自动复检 ${monitoredCount} 条固定专线出口`,
            `${triggerLabel}; automatically re-probing ${monitoredCount} fixed IP line(s)`,
          ),
        )
      }, 2500)
    }

    const onOnline = () =>
      scheduleRecheck(bi('网络已重新连接', 'Network reconnected'))
    window.addEventListener('online', onOnline)

    // Detect OS sleep/hibernation wake-up via monotonic wall-clock jump (>45s across 15s tick).
    lastTickRef.current = Date.now()
    const wakeTimer = window.setInterval(() => {
      const now = Date.now()
      const gap = now - lastTickRef.current
      lastTickRef.current = now
      if (gap > 45_000) {
        scheduleRecheck(bi('检测到系统唤醒', 'System wake detected'))
      }
    }, 15_000)

    // Detect Wi-Fi / hotspot / interface switching via local LAN IP changes.
    let disposed = false
    const checkLan = async () => {
      try {
        const ips = await getLocalLanIps()
        if (disposed) return
        const sig = [...ips].sort().join(',')
        if (lastLanSigRef.current !== null && lastLanSigRef.current !== sig) {
          scheduleRecheck(
            bi('检测到网络接口变化', 'Network interface change detected'),
          )
        }
        lastLanSigRef.current = sig
      } catch {
        // Ignore transient interface lookup errors.
      }
    }
    void checkLan()
    const lanTimer = window.setInterval(() => void checkLan(), 30_000)

    return () => {
      disposed = true
      window.removeEventListener('online', onOnline)
      window.clearInterval(wakeTimer)
      window.clearInterval(lanTimer)
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current)
      }
    }
  }, [data])

  if (!data?.enabled) return null
  const unverifiedList = Object.values(unverifiedMap)
  const mergeUnverified = unverifiedList.length >= 2
  const mergedSig = unverifiedList
    .map((item) => `${item.lineId}:${item.stamp}`)
    .sort()
    .join('|')
  const showMergedBanner =
    mergeUnverified && mergedSig !== dismissedMergedSig

  return (
    <>
      <ExitRoutesPoller />
      {showMergedBanner && (
        <Alert
          severity="warning"
          sx={{ py: 0 }}
          onClose={() => setDismissedMergedSig(mergedSig)}
        >
          {biLocal(
            `${unverifiedList.length} 条专线连续多次无法双源核实出口（${unverifiedList
              .slice(0, 3)
              .map((item) =>
                masked || !item.port ? item.name : `${item.name} · ${item.port}`,
              )
              .join('、')}${unverifiedList.length > 3 ? ' 等' : ''}），请检查网络后重新实测`,
            `Repeated checks could not verify ${unverifiedList.length} line(s) with two sources (${unverifiedList
              .slice(0, 3)
              .map((item) =>
                masked || !item.port ? item.name : `${item.name} · ${item.port}`,
              )
              .join(', ')}${unverifiedList.length > 3 ? ', …' : ''}). Check network connectivity and re-probe.`,
          )}
        </Alert>
      )}
      {configuredLines(data).map(
        (line) =>
          line.enabled &&
          isLineConfigured(line) && (
            <ExitMonitor
              key={line.id}
              line={line}
              networkChangeAt={networkChangeAt}
              onUnverifiedChange={handleUnverifiedChange}
              suppressInlineUnverified={mergeUnverified}
            />
          ),
      )}
    </>
  )
}

export function MonitorToggle({
  port,
  profileId,
  compact,
}: Line & { compact?: boolean }) {
  const biLocal = useBi()
  const { data: enabled, mutate: toggle } = useMonitor(profileId)
  const { blocked } = useExitTarget({ port, profileId })
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const line = profileId
    ? config?.extraProfiles.find((p) => p.id === profileId)
    : config
  const residential = line?.residential
  const lockActive = (line?.exitLockMode ?? 'alertOnly') !== 'alertOnly'
  const preference = enabled
    ? biLocal('开启', 'on')
    : biLocal('关闭', 'off')
  const description = biLocal(
    '启动、切换中转、网络恢复、唤醒及每 5 分钟通过此专线访问外部 IP 查询服务。未获双源确认时最多快速重试两次。',
    'Queries external IP services through this line at startup, after transit changes, on reconnect or wake, and every 5 minutes. Retries up to twice if two sources cannot confirm the result.',
  )
  return (
    <FormControlLabel
      control={
        <Checkbox
          size="small"
          checked={lockActive || !!enabled}
          disabled={lockActive || enabled === undefined}
          onChange={(_, checked) => {
            if (lockActive) return
            try {
              localStorage.setItem(
                monitorKey(profileId),
                checked ? 'on' : 'off',
              )
              if (!checked)
                localStorage.removeItem(
                  baselineKey(profileId, port, residential),
                )
              void toggle(checked, false)
            } catch {
              showNotice.error(
                biLocal('未能保存监控设置', 'Failed to save monitor setting'),
              )
            }
          }}
        />
      }
      sx={{ '.MuiFormControlLabel-label': { fontSize: 13 } }}
      title={
        description + ' ' +
        (lockActive
          ? biLocal(
              `锁定期间始终检测。切回「仅提醒」后恢复当前选择（${preference}）。`,
              `Checking is required while locked. Alert Only restores your preference (${preference}).`,
            )
          : biLocal(
              `当前选择为${preference}，仅对此专线生效。`,
              `Your preference is ${preference} for this line only.`,
            ))
      }
      label={
        blocked && (lockActive || enabled)
          ? biLocal('入口受阻，自动检测暂停', 'Transit blocked, auto-check paused')
          : lockActive
            ? compact
              ? biLocal('锁定中 · 每 5 分钟核验出口', 'Locked · IP check every 5 min')
              : biLocal(
                  '锁定期间每 5 分钟通过外部服务核对公网 IP',
                  'Check public IP with external services every 5 min while locked',
                )
            : compact
              ? biLocal('每 5 分钟自动核验出口', 'Auto-check IP every 5 min')
              : biLocal(
                  '每 5 分钟通过此专线访问外部 IP 查询服务，变化时提醒',
                  'Check public IP with external services via this line every 5 min and alert on changes',
                )
      }
    />
  )
}

const ExitControls = ({ port, profileId }: Line) => {
  const biLocal = useBi()
  const {
    data,
    available,
    blocked,
    isValidating,
    mutate: check,
    error,
  } = useExitSample({ port, profileId })
  const expired = useSampleExpired(data?.checkedAt)
  const { masked } = useRoutePrivacy()
  const lineId = profileId ?? 'main'
  const guard = useGuardProbes().get(lineId)
  const retrying = guard?.active && guard.failures > 0 && guard.failures < 3
  const checking = isValidating || (guard?.active && guard.checking)
  const progress = checking
    ? biLocal('正在核验出口…', 'Checking exit…')
    : retrying
      ? biLocal(
          '出口暂未核实，将自动重试',
          'Exit unconfirmed. Retrying automatically.',
        )
      : null

  const checkSavedLine = async () => {
    const result = await check()
    if (!guard?.active && result && 'exitIp' in result && result.confirmed) {
      recordExitIpObservation(lineId, result.exitIp, result.location ?? undefined)
    }
  }

  return (
    <>
      <Button
        size="small"
        disabled={!available}
        loading={checking}
        onClick={() => void checkSavedLine().catch(() => {})}
      >
        {biLocal('检测已保存专线', 'Probe Saved Line')}
      </Button>
      <MonitorToggle port={port} profileId={profileId} />
      <Typography
        variant="caption"
        color={error && !progress ? 'error' : 'text.secondary'}
      >
        {blocked
          ? biLocal('请先重选订阅中转入口', 'Select a valid transit node first')
          : progress ?? (error
            ? biLocal(
                '检测失败，请检查规则模式和线路可用性',
                'Probe failed; check Rule mode and line availability',
              )
            : !available
              ? biLocal('线路正在更新，暂不可测', 'Line updating; probe unavailable')
              : data
                ? `${expired ? biLocal('历史检测 ', 'Stale ') : ''}${masked ? '••••••' : data.exitIp} · ${data.latencyMs} ms${!data.confirmed ? biLocal(' · 仅单一来源', ' · Single source') : data.matched ? biLocal(' · 双源与代理地址一致', ' · Dual-source matches proxy') : biLocal(' · 双源一致', ' · Dual-source verified')}`
                : port
                  ? biLocal(
                      '检测将通过此端口访问外部 IP 查询服务',
                      'Probes external IP services through this port',
                    )
                  : biLocal(
                      '通过已保存的专线查询公网 IP，无需设置独立端口',
                      'Probes public IP through the saved line without a dedicated port',
                    ))}
      </Typography>
    </>
  )
}

export interface LocalPortSettings {
  localPort?: number
  localPortAllowLan?: boolean
  localPortUsername?: string
  localPortPassword?: string
}

export const LocalPortField = ({
  port,
  allowLan = false,
  username = '',
  password = '',
  profileId,
  onChange,
  onChangeSettings,
  onOpenCliGuard,
}: {
  port?: number
  allowLan?: boolean
  username?: string
  password?: string
  profileId?: string
  onChange: (value?: number) => void
  onChangeSettings?: (patch: Partial<LocalPortSettings>) => void
  onOpenCliGuard?: () => void
}) => {
  const biLocal = useBi()
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const { data: lanIps } = useSWR(
    port && allowLan ? 'getLocalLanIps' : null,
    getLocalLanIps,
    { revalidateOnFocus: false },
  )
  const saved =
    data?.enabled &&
    (profileId
      ? data.extraProfiles.some(
          (p) =>
            p.id === profileId &&
            p.enabled &&
            p.localPort === port &&
            isLineConfigured(p),
        )
      : data.localPort === port && isLineConfigured(data))

  const hasAuth = !!username.trim() && !!password
  const authPrefix = hasAuth
    ? `${encodeURIComponent(username.trim())}:${encodeURIComponent(password)}@`
    : ''
  const hostDisplay = allowLan ? (lanIps?.[0] ?? '0.0.0.0') : '127.0.0.1'

  const copyEndpoint = (scheme: 'http' | 'socks5', host: string) => {
    if (!port) return
    const uri = `${scheme}://${authPrefix}${host}:${port}`
    void writeText(uri).then(() =>
      showNotice.success(
        formatCopiedEndpointNotice({
          scheme,
          host,
          port,
          hasAuth,
        }),
      ),
    )
  }

  return (
    <Stack spacing={1}>
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ flexWrap: 'wrap', alignItems: 'center' }}
      >
        <TextField
          size="small"
          label={biLocal('独立端口', 'Dedicated Port')}
          placeholder={biLocal('例如 18101', 'e.g. 18101')}
          value={port ?? ''}
          onChange={(e) => {
            const value = e.target.value
            if (/^\d{0,5}$/.test(value))
              onChange(value ? Number(value) : undefined)
          }}
          error={port !== undefined && (port < 1024 || port > 65535)}
          helperText={
            port
              ? `${allowLan ? '0.0.0.0' : '127.0.0.1'}:${port} · HTTP / SOCKS5`
              : biLocal(
                  '留空关闭，填端口可给指纹浏览器 / 终端 / 局域网设备单独接入',
                  'Leave blank to disable; assign a port for antidetect browsers, terminals, or LAN devices',
                )
          }
        />
        {port && onChangeSettings && (
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={allowLan}
                onChange={(e) => {
                  const checked = e.target.checked
                  const patch: Partial<LocalPortSettings> = {
                    localPortAllowLan: checked,
                  }
                  if (checked && !username.trim() && !password) {
                    patch.localPortUsername = 'anchor'
                    patch.localPortPassword = randomSecret(10)
                  }
                  onChangeSettings(patch)
                }}
              />
            }
            label={
              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                <LanRounded fontSize="small" color={allowLan ? 'primary' : 'action'} />
                <Typography variant="body2">
                  {biLocal('允许局域网共享 (0.0.0.0)', 'Allow LAN Sharing (0.0.0.0)')}
                </Typography>
              </Stack>
            }
          />
        )}
        {port && saved && onOpenCliGuard && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<TerminalRounded fontSize="small" />}
            onClick={onOpenCliGuard}
          >
            {biLocal('终端 / Claude 防封', 'Terminal / Claude Guard')}
          </Button>
        )}
        {saved ? (
          <ExitControls
            key={JSON.stringify([profileId, port])}
            profileId={profileId}
            port={port}
          />
        ) : null}
      </Stack>

      {port && onChangeSettings && (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          useFlexGap
          sx={{ flexWrap: 'wrap', alignItems: 'center' }}
        >
          <TextField
            size="small"
            label={biLocal('端口认证用户（可选）', 'Port Auth Username (optional)')}
            placeholder={biLocal('例如 anchor', 'e.g. anchor')}
            value={username}
            onChange={(e) =>
              onChangeSettings({ localPortUsername: e.target.value })
            }
            sx={{ width: { xs: '100%', sm: 170 } }}
          />
          <TextField
            size="small"
            label={biLocal('端口认证密码（可选）', 'Port Auth Password (optional)')}
            placeholder={biLocal('留空免密', 'Blank for none')}
            value={password}
            onChange={(e) =>
              onChangeSettings({ localPortPassword: e.target.value })
            }
            sx={{ width: { xs: '100%', sm: 190 } }}
          />
          <Button
            size="small"
            variant="text"
            startIcon={<KeyRounded fontSize="small" />}
            onClick={() =>
              onChangeSettings({
                localPortUsername: username.trim() || 'anchor',
                localPortPassword: randomSecret(12),
              })
            }
          >
            {biLocal('生成强密码', 'Generate Password')}
          </Button>
          <Button
            size="small"
            variant="text"
            startIcon={<ContentCopyRounded fontSize="small" />}
            onClick={() => copyEndpoint('socks5', hostDisplay)}
          >
            {biLocal('复制 SOCKS5', 'Copy SOCKS5')}
          </Button>
          <Button
            size="small"
            variant="text"
            startIcon={<ContentCopyRounded fontSize="small" />}
            onClick={() => copyEndpoint('http', hostDisplay)}
          >
            {biLocal('复制 HTTP', 'Copy HTTP')}
          </Button>
        </Stack>
      )}

      {port && allowLan && (
        <Box>
          {!hasAuth && (
            <Alert severity="warning" sx={{ py: 0.25, mb: 0.75 }}>
              {biLocal(
                '已开启局域网共享但未设置账密，同 Wi-Fi 下其他设备可直接连接此端口。建议点击上方「生成强密码」。',
                'LAN sharing is enabled without credentials; other devices on the same Wi-Fi can use this port directly. Click "Generate Password" above.',
              )}
            </Alert>
          )}
          <Stack
            direction="row"
            spacing={0.75}
            useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}
          >
            <Typography variant="caption" color="text.secondary">
              {biLocal(
                '局域网设备可用地址（Mac / 手机 / 云手机）：',
                'LAN endpoints (Mac / Mobile / Cloud Phone):',
              )}
            </Typography>
            {(lanIps?.length
              ? lanIps
              : [biLocal('本机局域网IP', 'Local LAN IP')]
            ).map((ip) => (
              <Chip
                key={ip}
                size="small"
                variant="outlined"
                color="primary"
                icon={<ContentCopyRounded fontSize="small" />}
                label={`${ip}:${port}`}
                onClick={() => {
                  if (lanIps?.length) copyEndpoint('socks5', ip)
                }}
              />
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  )
}
