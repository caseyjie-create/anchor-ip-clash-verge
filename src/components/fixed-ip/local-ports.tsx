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
import { useCallback, useEffect, useRef, useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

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
import {
  clearLockEnforcementFailure,
  LOCK_PAUSES_SWR_KEY,
  reportLockEnforcementFailure,
  updateFixedIpLockPause,
  useFixedIpLockPauses,
  useLockEnforcementFailures,
} from './use-lock-pauses'

type Line = { port?: number; profileId?: string }

const monitorKey = (profileId?: string, port?: number) =>
  'anchor_ip_monitor_' + JSON.stringify([profileId ?? null, port ?? null])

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

const useMonitor = (profileId?: string, port?: number) => {
  const key = monitorKey(profileId, port)
  return useSWR(key, () => localStorage.getItem(key) === 'on', {
    revalidateOnFocus: false,
  })
}

const isLineActivelyMonitored = (
  profileId: string | undefined,
  port: number | undefined,
  exitLockMode?: ExitLockMode,
) => {
  if ((exitLockMode ?? 'alertOnly') !== 'alertOnly') return true
  try {
    return localStorage.getItem(monitorKey(profileId, port)) === 'on'
  } catch {
    return false
  }
}

type UnverifiedBannerInfo = {
  lineId: string
  name: string
  port?: number
  stamp: string
}

const ExitMonitor = ({
  port,
  profileId,
  name,
  residential,
  exitLockMode,
  lockedExitIp,
  lockedExitRegion,
  recheckEpoch,
  onUnverifiedChange,
  suppressInlineUnverified,
}: Line & {
  name: string
  residential: Pick<HopEndpoint, 'server' | 'port' | 'username'>
  exitLockMode?: ExitLockMode
  lockedExitIp?: string
  lockedExitRegion?: string
  recheckEpoch: number
  onUnverifiedChange: (lineId: string, info: UnverifiedBannerInfo | null) => void
  suppressInlineUnverified: boolean
}) => {
  const { data: enabled } = useMonitor(profileId, port)
  const { key: sampleKey } = useExitTarget({ port, profileId })
  const savedKey = baselineKey(profileId, port, residential)
  const lockActive = (exitLockMode ?? 'alertOnly') !== 'alertOnly'
  const active = Boolean(enabled || lockActive)
  const lineId = profileId ?? 'main'
  useEffect(() => {
    if (!active) onUnverifiedChange(lineId, null)
  }, [active, lineId, onUnverifiedChange])
  return active ? (
    <ActiveMonitor
      key={savedKey}
      savedKey={savedKey}
      profileId={profileId}
      port={port}
      sampleKey={sampleKey}
      name={name}
      exitLockMode={exitLockMode}
      lockedExitIp={lockedExitIp}
      lockedExitRegion={lockedExitRegion}
      recheckEpoch={recheckEpoch}
      onUnverifiedChange={onUnverifiedChange}
      suppressInlineUnverified={suppressInlineUnverified}
    />
  ) : null
}

const ActiveMonitor = ({
  savedKey,
  profileId,
  port,
  sampleKey,
  name,
  exitLockMode,
  lockedExitIp,
  lockedExitRegion,
  recheckEpoch,
  onUnverifiedChange,
  suppressInlineUnverified,
}: Line & {
  savedKey: string
  name: string
  sampleKey: ReturnType<typeof useExitTarget>['key']
  exitLockMode?: ExitLockMode
  lockedExitIp?: string
  lockedExitRegion?: string
  recheckEpoch: number
  onUnverifiedChange: (lineId: string, info: UnverifiedBannerInfo | null) => void
  suppressInlineUnverified: boolean
}) => {
  const lineId = profileId ?? 'main'
  const biLocal = useBi()
  const { masked } = useRoutePrivacy()
  const { mutate: globalMutate } = useSWRConfig()
  const { byLineId: pausesByLine } = useFixedIpLockPauses()
  const sharedEnforcementFailures = useLockEnforcementFailures()
  const activePause = pausesByLine.get(lineId)
  const sharedEnforcementError = sharedEnforcementFailures[lineId] ?? null
  const [baseline, setBaseline] = useState<string | null>(() => {
    try {
      return localStorage.getItem(savedKey)
    } catch {
      return null
    }
  })
  const [dismissedChange, setDismissedChange] = useState<string>()
  const [dismissedError, setDismissedError] = useState<{
    error: unknown
    checkedAt?: number
  }>()
  const [confirmingNewExit, setConfirmingNewExit] = useState(false)
  const [enforcementError, setEnforcementError] = useState<{
    reason: string
    retryCount: number
    evalKey: string
  } | null>(null)
  const [retryingPause, setRetryingPause] = useState(false)
  const lastSucceededSigRef = useRef<string>('')
  const inFlightSigRef = useRef<string>('')
  const prevEpochRef = useRef(recheckEpoch)
  const mountedRef = useRef(true)
  const retryTimerRef = useRef<number | undefined>(undefined)
  const prevObservedHealthIpRef = useRef<string | null>(null)
  const lastRecordedObsRef = useRef<string>('')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (retryTimerRef.current !== undefined) {
        window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = undefined
      }
    }
  }, [])

  const {
    data: result,
    isValidating,
    mutate: recheck,
  } = useSWR(
    sampleKey,
    sampleKey
      ? () =>
          sampleExit(port, sampleKey[4], sampleKey[5], undefined, sampleKey[6])
      : null,
    {
      refreshInterval: 300000,
      refreshWhenHidden: true,
      errorRetryInterval: 300000,
      errorRetryCount: Infinity,
      revalidateOnReconnect: true,
      revalidateOnFocus: false,
    },
  )

  useEffect(() => {
    if (recheckEpoch === prevEpochRef.current) return
    prevEpochRef.current = recheckEpoch
    if (sampleKey) {
      void recheck()
    }
  }, [recheck, recheckEpoch, sampleKey])

  const error = result && 'error' in result ? result.error : undefined
  const data = result && 'exitIp' in result ? result : undefined
  const effectiveBaseline = lockedExitIp || baseline || (data?.confirmed ? data.exitIp : null)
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
      baseline,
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
    baseline,
    effectiveBaseline,
  ])

  useEffect(() => {
    if (!activePause && lastSucceededSigRef.current.startsWith('pause:')) {
      lastSucceededSigRef.current = ''
    }
    if (error || !data?.confirmed) return
    const obsStamp = `${data.checkedAt ?? 0}:${data.exitIp}`
    if (lastRecordedObsRef.current !== obsStamp) {
      lastRecordedObsRef.current = obsStamp
      recordExitIpObservation(
        lineId,
        data.exitIp,
        data.location ?? undefined,
      )
    }
    if (!baseline) {
      try {
        if (!localStorage.getItem(savedKey)) {
          localStorage.setItem(savedKey, data.exitIp)
        }
      } catch {
        // Ignore storage write errors.
      }
    }

    const evaluation = evaluateExitLock(
      { exitLockMode, lockedExitIp, lockedExitRegion },
      data,
      baseline,
    )

    if (evaluation.violated) {
      const sampleStamp = data.checkedAt ?? 0
      const sig = `pause:${lineId}:${evaluation.observedIp}:${evaluation.observedRegion ?? ''}`
      const alreadyPausedSame =
        activePause?.observedIp === evaluation.observedIp &&
        (activePause?.observedRegion ?? undefined) === evaluation.observedRegion
      if (alreadyPausedSame) {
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
              setEnforcementError(null)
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
              if (!mountedRef.current) return
              if (lastSucceededSigRef.current === sig) {
                lastSucceededSigRef.current = ''
              }
              if (inFlightSigRef.current === attemptKey) {
                inFlightSigRef.current = ''
              }
              const msg = errorDetail(err)
              setEnforcementError({
                reason: msg,
                retryCount: attempt,
                evalKey: sig,
              })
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
    } else {
      clearLockEnforcementFailure(lineId)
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
              setEnforcementError(null)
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

    return () => {
      if (retryTimerRef.current !== undefined) {
        window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = undefined
      }
    }
  }, [
    activePause,
    baseline,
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
    setBaseline(newIp)
    setDismissedChange(undefined)
  }

  const handleRetryPause = async () => {
    if (!data?.confirmed) return
    const evaluation = evaluateExitLock(
      { exitLockMode, lockedExitIp, lockedExitRegion },
      data,
      baseline,
    )
    if (!evaluation.violated) {
      setEnforcementError(null)
      clearLockEnforcementFailure(lineId)
      return
    }
    const probeId =
      'probeId' in data && typeof data.probeId === 'string'
        ? data.probeId
        : `mon:ok:${lineId}:${data.checkedAt ?? 0}:${data.exitIp}`
    const sig = `pause:${lineId}:${evaluation.observedIp}:${evaluation.observedRegion ?? ''}`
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
      setEnforcementError(null)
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
      const msg = errorDetail(err)
      const nextRetry = (enforcementError?.retryCount ?? 0) + 1
      setEnforcementError({
        reason: msg,
        retryCount: nextRetry,
        evalKey: sig,
      })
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
      setRetryingPause(false)
    }
  }

  const liveLockEval =
    !error && data?.confirmed
      ? evaluateExitLock(
          { exitLockMode, lockedExitIp, lockedExitRegion },
          data,
          baseline,
        )
      : null
  const combinedEnforcementError = enforcementError ?? sharedEnforcementError
  const activeEnforcementError =
    combinedEnforcementError &&
    !activePause &&
    (exitLockMode ?? 'alertOnly') !== 'alertOnly' &&
    (!liveLockEval ||
      (liveLockEval.violated &&
        combinedEnforcementError.evalKey ===
          `pause:${lineId}:${liveLockEval.observedIp}:${liveLockEval.observedRegion ?? ''}`))
      ? combinedEnforcementError
      : null

  const errorDismissed =
    !!error &&
    dismissedError?.error === error &&
    dismissedError?.checkedAt === result?.checkedAt

  useEffect(() => {
    if (!activeEnforcementError && !activePause && error && !errorDismissed) {
      onUnverifiedChange(lineId, {
        lineId,
        name,
        port,
        stamp: `${result?.checkedAt ?? 0}:${String(error)}`,
      })
    } else {
      onUnverifiedChange(lineId, null)
    }
    return () => onUnverifiedChange(lineId, null)
  }, [
    activeEnforcementError,
    activePause,
    error,
    errorDismissed,
    lineId,
    name,
    onUnverifiedChange,
    port,
    result?.checkedAt,
  ])

  if (activeEnforcementError) {
    return (
      <Alert
        severity="error"
        sx={{ py: 0.25 }}
        action={
          <Button
            size="small"
            color="inherit"
            variant="outlined"
            disabled={retryingPause}
            onClick={() => void handleRetryPause()}
          >
            {retryingPause
              ? biLocal('正在重试…', 'Retrying…')
              : biLocal('立即重试阻断', 'Retry Pause Now')}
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
                disabled={isValidating}
                onClick={() => void recheck()}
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
            setDismissedChange(undefined)
            void globalMutate(LOCK_PAUSES_SWR_KEY)
            void recheck()
          }}
        />
      </>
    )
  }

  if (error ? errorDismissed || suppressInlineUnverified : !change || dismissedChange === changeId)
    return null
  return (
    <Alert
      severity="warning"
      sx={{ py: 0 }}
      action={
        change ? (
          <Button size="small" color="inherit" onClick={() => void acceptNewBaseline()}>
            {biLocal('设为新基准', 'Set as New Baseline')}
          </Button>
        ) : undefined
      }
      onClose={() =>
        error
          ? setDismissedError({ error, checkedAt: result?.checkedAt })
          : setDismissedChange(changeId)
      }
    >
      {name} ·{' '}
      {masked
        ? biLocal('指定线路', 'Dedicated line')
        : (port ?? biLocal('指定线路', 'Dedicated line'))}{' '}
      {error
        ? biLocal(
            '本次出口无法核实，请重新实测',
            'Could not verify exit in this check; please re-probe',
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
  const [recheckEpoch, setRecheckEpoch] = useState(0)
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
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null
        let monitoredCount = 0
        if (
          isLineConfigured(data) &&
          isLineActivelyMonitored(undefined, data.localPort, data.exitLockMode)
        ) {
          monitoredCount++
        }
        for (const p of data.extraProfiles) {
          if (
            p.enabled &&
            isLineConfigured(p) &&
            isLineActivelyMonitored(p.id, p.localPort, p.exitLockMode)
          ) {
            monitoredCount++
          }
        }
        if (monitoredCount === 0) return
        setRecheckEpoch((n) => n + 1)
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
            `${unverifiedList.length} 条专线本次出口无法核实（${unverifiedList
              .slice(0, 3)
              .map((item) =>
                masked || !item.port ? item.name : `${item.name} · ${item.port}`,
              )
              .join('、')}${unverifiedList.length > 3 ? ' 等' : ''}），请检查网络后重新实测`,
            `${unverifiedList.length} line(s) could not be verified (${unverifiedList
              .slice(0, 3)
              .map((item) =>
                masked || !item.port ? item.name : `${item.name} · ${item.port}`,
              )
              .join(', ')}${unverifiedList.length > 3 ? ', …' : ''}). Check network connectivity and re-probe.`,
          )}
        </Alert>
      )}
      {isLineConfigured(data) && (
        <ExitMonitor
          port={data.localPort}
          name={biLocal('主专线', 'Primary Line')}
          residential={data.residential}
          exitLockMode={data.exitLockMode}
          lockedExitIp={data.lockedExitIp}
          lockedExitRegion={data.lockedExitRegion}
          recheckEpoch={recheckEpoch}
          onUnverifiedChange={handleUnverifiedChange}
          suppressInlineUnverified={mergeUnverified}
          key={monitorKey(undefined, data.localPort)}
        />
      )}
      {data.extraProfiles.map(
        (p) =>
          p.enabled &&
          isLineConfigured(p) && (
            <ExitMonitor
              key={monitorKey(p.id, p.localPort)}
              profileId={p.id}
              port={p.localPort}
              name={p.name}
              residential={p.residential}
              exitLockMode={p.exitLockMode}
              lockedExitIp={p.lockedExitIp}
              lockedExitRegion={p.lockedExitRegion}
              recheckEpoch={recheckEpoch}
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
  const { data: enabled, mutate: toggle } = useMonitor(profileId, port)
  const { blocked } = useExitTarget({ port, profileId })
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const line = profileId
    ? config?.extraProfiles.find((p) => p.id === profileId)
    : config
  const residential = line?.residential
  const lockActive = (line?.exitLockMode ?? 'alertOnly') !== 'alertOnly'
  return (
    <FormControlLabel
      control={
        <Checkbox
          size="small"
          checked={lockActive || !!enabled}
          disabled={lockActive || (blocked && !enabled)}
          onChange={(_, checked) => {
            if (lockActive) return
            try {
              localStorage.setItem(
                monitorKey(profileId, port),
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
        lockActive
          ? biLocal(
              '已开启出口锁定（精确 IP / 地区锁定），系统会在每 5 分钟及网络恢复/唤醒时自动核对出口。切回「仅提醒」后可关闭自动检测。',
              'Exit lock (Exact IP / Region Lock) is active. Automatically verifies exits every 5 minutes and on network recovery or wake. Switch back to Alert Only to disable.',
            )
          : biLocal(
              '开启后立即、切换中转后及每 5 分钟通过多个查询服务核对公网 IP。本机仅保留上次 IP 用于比较，关闭监控后清除。',
              'Verifies public IP via multiple sources immediately, after transit changes, and every 5 minutes. Only the previous IP is kept locally for comparison and cleared when disabled.',
            )
      }
      label={
        blocked
          ? biLocal('入口受阻，监控暂停', 'Transit blocked, monitoring paused')
          : lockActive
            ? compact
              ? biLocal('锁定期间自动检测', 'Auto-probe while locked')
              : biLocal(
                  '锁定期间自动每 5 分钟及切网核对公网 IP',
                  'Auto-verify exit every 5 min and on network change while locked',
                )
            : compact
              ? biLocal('每 5 分钟自动检测', 'Auto-probe every 5 min')
              : biLocal(
                  '每 5 分钟通过此专线查询公网 IP，变化时提醒',
                  'Probe public IP via this line every 5 min and alert on drift',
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

  const lastExitCtrlObsRef = useRef<string>('')
  useEffect(() => {
    if (data?.confirmed) {
      const obsKey = `${data.checkedAt ?? 0}:${data.exitIp}`
      if (lastExitCtrlObsRef.current === obsKey) return
      lastExitCtrlObsRef.current = obsKey
      recordExitIpObservation(
        profileId ?? 'main',
        data.exitIp,
        data.location ?? undefined,
      )
    }
  }, [data, profileId])

  return (
    <>
      <Button
        size="small"
        disabled={!available}
        loading={isValidating}
        onClick={() => void check().catch(() => {})}
      >
        {biLocal('检测已保存专线', 'Probe Saved Line')}
      </Button>
      <MonitorToggle port={port} profileId={profileId} />
      <Typography variant="caption" color={error ? 'error' : 'text.secondary'}>
        {blocked
          ? biLocal('请先重选订阅中转入口', 'Select a valid transit node first')
          : error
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
                    )}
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
            key={monitorKey(profileId, port)}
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
