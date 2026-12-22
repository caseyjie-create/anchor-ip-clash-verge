import {
  CheckCircleOutlineRounded,
  LockOutlined,
  RefreshRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR, { mutate as swrMutate } from 'swr'

import { useProxiesData } from '@/providers/app-data-context'
import { useBi } from '@/services/anchor-i18n'
import {
  type FixedIpConfig,
  type FixedIpLockPause,
  type FixedIpRouteProfile,
  getExitRoutes,
  getFixedIpConfig,
  getFixedIpLockPauses,
  getProxyView,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { setCacheData } from '@/services/query-client'
import { configuredLines, indexLines } from '@/utils/connection-route'

import {
  extractExitRegion,
  lineSwapPathFingerprint,
  loadBalanceMembersList,
  loadBalanceMembersSignature,
  lockModeShortLabel,
  regionDisplayName,
  validateManualSwapCandidate,
} from './exit-lock'
import { recordLineHealthSample } from './line-health-history'
import {
  blockedRoute,
  entryDialerTarget,
  nextProbeId,
  probeFor,
  sampleEntry,
  sampleExit,
  useExitRoutes,
} from './line-status'
import { invalidateCachedPurity } from './purity-cache'
import { exitReferenceStorageKey, readExitReferenceIp } from './use-exit-reference'
import {
  LOCK_PAUSES_SWR_KEY,
  confirmExitSwapAndResume,
} from './use-lock-pauses'

type ExitSample = Exclude<
  Awaited<ReturnType<typeof sampleExit>>,
  { error: string }
>

const errorDetail = (err: unknown) =>
  typeof err === 'object' && err !== null && 'detail' in err
    ? String((err as { detail: unknown }).detail)
    : err instanceof Error
      ? err.message
      : String(err)

const formatClock = (ts?: number) => {
  if (!ts || !Number.isFinite(ts)) return ''
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return ''
  }
}

export interface ExitSwapResumeDialogProps {
  open: boolean
  line?: FixedIpRouteProfile
  lockPause?: FixedIpLockPause | null
  masked?: boolean
  onClose: () => void
  onResumed?: () => void
}

export function ExitSwapResumeDialog({
  open,
  line,
  lockPause,
  masked = false,
  onClose,
  onResumed,
}: ExitSwapResumeDialogProps) {
  if (!open || !line || !lockPause) return null
  return (
    <ExitSwapResumeDialogBody
      key={`${line.id}:${lockPause.pausedAt}`}
      line={line}
      lockPause={lockPause}
      masked={masked}
      onClose={onClose}
      onResumed={onResumed}
    />
  )
}

interface ExitSwapResumeDialogBodyProps {
  line: FixedIpRouteProfile
  lockPause: FixedIpLockPause
  masked: boolean
  onClose: () => void
  onResumed?: () => void
}

interface ProbedSwapContext {
  lineFingerprint: string
  outbound: string
  revision: string
  dialerTarget?: string
  sampledEntry?: string
  loadBalanceMembersSig: string | null
  loadBalanceMembers: string[] | null
  pausedAt: number
  lineSnapshot: FixedIpRouteProfile
}

const errorCodeOf = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : undefined

function ExitSwapResumeDialogBody({
  line,
  lockPause,
  masked,
  onClose,
  onResumed,
}: ExitSwapResumeDialogBodyProps) {
  const bi = useBi()
  const navigate = useNavigate()
  const { data: liveConfig } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const { data: exitRoutes } = useExitRoutes()
  const { proxyView: liveProxyView } = useProxiesData()
  const [probing, setProbing] = useState(true)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [freshSample, setFreshSample] = useState<ExitSample | undefined>()
  const [probedContext, setProbedContext] = useState<ProbedSwapContext | null>(
    null,
  )
  const [submitting, setSubmitting] = useState(false)
  const [resumeFailure, setResumeFailure] = useState<string | null>(null)
  const [rollbackIncomplete, setRollbackIncomplete] = useState(false)
  const seqRef = useRef(0)

  const activeLine = useMemo(() => {
    if (!liveConfig) return line
    return configuredLines(liveConfig).find((l) => l.id === line.id) ?? line
  }, [line, liveConfig])

  const activeOutbound = useMemo(() => {
    if (!liveConfig) return probedContext?.outbound
    const byLeaf = indexLines(configuredLines(liveConfig))
    for (const [leaf, item] of byLeaf) {
      if (item.id === line.id) return leaf
    }
    return undefined
  }, [line.id, liveConfig, probedContext?.outbound])

  const currentFingerprint = useMemo(
    () => lineSwapPathFingerprint(activeLine),
    [activeLine],
  )

  const currentDialerTarget = useMemo(
    () =>
      activeOutbound && exitRoutes
        ? entryDialerTarget(activeOutbound, exitRoutes)
        : probedContext?.dialerTarget,
    [activeOutbound, exitRoutes, probedContext?.dialerTarget],
  )

  const currentEntry = useMemo(
    () =>
      activeLine.useThreeHop && activeOutbound && exitRoutes && liveProxyView
        ? sampleEntry(activeOutbound, exitRoutes, liveProxyView)
        : undefined,
    [activeLine.useThreeHop, activeOutbound, exitRoutes, liveProxyView],
  )

  const currentEntryBlocked = useMemo(
    () =>
      Boolean(
        activeLine.useThreeHop &&
          activeOutbound &&
          exitRoutes &&
          blockedRoute(exitRoutes, activeOutbound, liveProxyView),
      ),
    [activeLine.useThreeHop, activeOutbound, exitRoutes, liveProxyView],
  )

  const currentLbSig = useMemo(
    () =>
      activeLine.useThreeHop
        ? loadBalanceMembersSignature(liveProxyView, currentEntry)
        : null,
    [activeLine.useThreeHop, liveProxyView, currentEntry],
  )

  const fetchFreshProbe = useCallback(
    async (
      lineId: string,
      fallbackPausedAt: number,
    ): Promise<
      | { ok: true; sample: ExitSample; ctx: ProbedSwapContext }
      | { ok: false; error: string }
    > => {
      const [cfg, pauses, freshRoutes, freshView] = await Promise.all([
        getFixedIpConfig(),
        getFixedIpLockPauses(),
        getExitRoutes(),
        getProxyView().catch(() => undefined),
      ])
      // Sync live caches with the freshly fetched snapshots so in-dialog Re-probe
      // never compares a fresh sample against a stale cached proxyView/config/routes.
      void swrMutate('getFixedIpConfig', cfg, { revalidate: false })
      void swrMutate(LOCK_PAUSES_SWR_KEY, pauses, { revalidate: false })
      void swrMutate('getExitRoutes', freshRoutes, { revalidate: false })
      if (freshView) {
        void setCacheData(['getProxyView'], freshView)
      }
      const allLines = configuredLines(cfg)
      const freshLine = allLines.find((l) => l.id === lineId)
      const byLeaf = indexLines(allLines)
      let outbound: string | undefined
      for (const [leaf, item] of byLeaf) {
        if (item.id === lineId) {
          outbound = leaf
          break
        }
      }
      if (!freshLine || !outbound) {
        return {
          ok: false,
          error: bi(
            '未找到该专线的有效出站，请确认专线已启用且已保存',
            'Active outbound not found for this line; confirm it is enabled and saved',
          ),
        }
      }
      if (freshLine.useThreeHop && !freshView) {
        return {
          ok: false,
          error: bi(
            '当前无法读取实时中转节点状态，请稍后重新检测',
            'Unable to read live transit node state; re-probe in a moment',
          ),
        }
      }
      if (
        freshLine.useThreeHop &&
        blockedRoute(freshRoutes, outbound, freshView)
      ) {
        return {
          ok: false,
          error: bi(
            '当前中转入口不可用或指向直连/拦截，请先切换中转后再检测',
            'Current transit entry is blocked or points to DIRECT/REJECT; switch transit first',
          ),
        }
      }
      const probe = probeFor(freshLine, outbound)
      const revision = freshRoutes.revision
      const dialerTarget = entryDialerTarget(outbound, freshRoutes)
      const expectedEntry = freshLine.useThreeHop
        ? sampleEntry(outbound, freshRoutes, freshView)
        : undefined
      if (freshLine.useThreeHop && !expectedEntry) {
        return {
          ok: false,
          error: bi(
            '未解析到有效的订阅中转节点，请检查中转选择后再检测',
            'No active subscription transit node resolved; check transit selection and re-probe',
          ),
        }
      }
      const res = await sampleExit(
        probe.port,
        outbound,
        revision,
        undefined,
        expectedEntry,
      )
      if ('error' in res && res.error) {
        return { ok: false, error: res.error }
      }
      const sample = res as ExitSample
      const resolvedEntry = freshLine.useThreeHop
        ? sample.sampledEntry?.trim() || expectedEntry
        : undefined
      const activePause = pauses.find((p) => p.profileId === lineId)
      return {
        ok: true,
        sample,
        ctx: {
          lineFingerprint: lineSwapPathFingerprint(freshLine),
          outbound,
          revision,
          dialerTarget,
          sampledEntry: resolvedEntry,
          loadBalanceMembersSig: freshLine.useThreeHop
            ? loadBalanceMembersSignature(freshView, resolvedEntry)
            : null,
          loadBalanceMembers: freshLine.useThreeHop
            ? loadBalanceMembersList(freshView, resolvedEntry)
            : null,
          pausedAt: activePause?.pausedAt ?? fallbackPausedAt,
          lineSnapshot: freshLine,
        },
      }
    },
    [bi],
  )

  const runFreshProbe = useCallback(async () => {
    const seq = ++seqRef.current
    setProbing(true)
    setProbeError(null)
    setResumeFailure(null)
    setRollbackIncomplete(false)
    try {
      const res = await fetchFreshProbe(line.id, lockPause.pausedAt)
      if (seqRef.current !== seq) return
      if (!res.ok) {
        setFreshSample(undefined)
        setProbedContext(null)
        setProbeError(res.error)
      } else {
        setFreshSample(res.sample)
        setProbedContext(res.ctx)
      }
    } catch (err) {
      if (seqRef.current !== seq) return
      setFreshSample(undefined)
      setProbedContext(null)
      setProbeError(errorDetail(err))
    } finally {
      if (seqRef.current === seq) setProbing(false)
    }
  }, [fetchFreshProbe, line.id, lockPause.pausedAt])

  useEffect(() => {
    const seq = ++seqRef.current
    void fetchFreshProbe(line.id, lockPause.pausedAt)
      .then((res) => {
        if (seqRef.current !== seq) return
        if (!res.ok) {
          setFreshSample(undefined)
          setProbedContext(null)
          setProbeError(res.error)
        } else {
          setFreshSample(res.sample)
          setProbedContext(res.ctx)
        }
      })
      .catch((err) => {
        if (seqRef.current !== seq) return
        setFreshSample(undefined)
        setProbedContext(null)
        setProbeError(errorDetail(err))
      })
      .finally(() => {
        if (seqRef.current === seq) setProbing(false)
      })
    return () => {
      seqRef.current += 1
    }
  }, [fetchFreshProbe, line.id, lockPause.pausedAt])

  const legacyRefIp = useMemo(() => readExitReferenceIp(activeLine), [activeLine])

  const candidate = useMemo(
    () =>
      validateManualSwapCandidate(activeLine, freshSample, lockPause, {
        initialFingerprint: probedContext?.lineFingerprint,
        currentFingerprint,
        initialRevision: probedContext?.revision,
        currentRevision: exitRoutes?.revision ?? probedContext?.revision,
        initialDialerTarget: probedContext?.dialerTarget,
        currentDialerTarget,
        probedEntry: probedContext?.sampledEntry,
        currentEntry:
          activeLine.useThreeHop && liveProxyView
            ? currentEntry
            : probedContext?.sampledEntry,
        useThreeHop: activeLine.useThreeHop,
        entryBlocked: currentEntryBlocked,
        initialLoadBalanceMembers: probedContext?.loadBalanceMembersSig ?? null,
        currentLoadBalanceMembers:
          activeLine.useThreeHop && liveProxyView
            ? currentLbSig
            : (probedContext?.loadBalanceMembersSig ?? null),
        initialPausedAt: probedContext?.pausedAt ?? lockPause.pausedAt,
        legacyReferenceIp: legacyRefIp,
      }),
    [
      activeLine,
      currentDialerTarget,
      currentEntry,
      currentEntryBlocked,
      currentFingerprint,
      currentLbSig,
      exitRoutes?.revision,
      freshSample,
      legacyRefIp,
      liveProxyView,
      lockPause,
      probedContext,
    ],
  )

  const handleConfirmResume = async () => {
    if (!candidate.ok || !probedContext) return
    setSubmitting(true)
    setResumeFailure(null)
    try {
      // Re-verify latest config, pause state, runtime routes, and active transit node before mutating anything.
      const [latestCfg, latestPauses, latestRoutes] = await Promise.all([
        getFixedIpConfig(),
        getFixedIpLockPauses(),
        getExitRoutes(),
      ])
      const latestLines = configuredLines(latestCfg)
      const latestLine = latestLines.find((l) => l.id === line.id)
      const latestView = latestLine?.useThreeHop
        ? await getProxyView()
        : await getProxyView().catch(() => undefined)
      void swrMutate('getFixedIpConfig', latestCfg, { revalidate: false })
      void swrMutate(LOCK_PAUSES_SWR_KEY, latestPauses, { revalidate: false })
      void swrMutate('getExitRoutes', latestRoutes, { revalidate: false })
      if (latestView) {
        void setCacheData(['getProxyView'], latestView)
      }
      const byLeaf = indexLines(latestLines)
      let latestOutbound: string | undefined
      for (const [leaf, item] of byLeaf) {
        if (item.id === line.id) {
          latestOutbound = leaf
          break
        }
      }
      const latestPause = latestPauses.find((p) => p.profileId === line.id)
      const latestDialer = latestOutbound
        ? entryDialerTarget(latestOutbound, latestRoutes)
        : undefined
      const latestEntry =
        latestLine?.useThreeHop && latestOutbound
          ? sampleEntry(latestOutbound, latestRoutes, latestView)
          : undefined
      const latestEntryBlocked = Boolean(
        latestLine?.useThreeHop &&
          (!latestOutbound ||
            blockedRoute(latestRoutes, latestOutbound, latestView)),
      )
      const latestLbSig = latestLine?.useThreeHop
        ? loadBalanceMembersSignature(latestView, latestEntry)
        : null
      const recheck = validateManualSwapCandidate(
        latestLine,
        freshSample,
        latestPause,
        {
          initialFingerprint: probedContext.lineFingerprint,
          currentFingerprint: latestLine
            ? lineSwapPathFingerprint(latestLine)
            : undefined,
          initialRevision: probedContext.revision,
          currentRevision: latestRoutes.revision,
          initialDialerTarget: probedContext.dialerTarget,
          currentDialerTarget: latestDialer,
          probedEntry: probedContext.sampledEntry,
          currentEntry: latestEntry,
          useThreeHop: latestLine?.useThreeHop,
          entryBlocked: latestEntryBlocked,
          initialLoadBalanceMembers: probedContext.loadBalanceMembersSig,
          currentLoadBalanceMembers: latestLbSig,
          initialPausedAt: probedContext.pausedAt,
          legacyReferenceIp: readExitReferenceIp(latestLine),
        },
      )
      if (!recheck.ok) {
        if (
          recheck.code === 'config_changed' ||
          recheck.code === 'route_changed' ||
          recheck.code === 'pause_changed'
        ) {
          setFreshSample(undefined)
          setProbedContext(null)
        }
        setResumeFailure(recheck.reason)
        return
      }

      const nextRegion =
        recheck.action === 'confirm_new_exit'
          ? (recheck.nextRegion ?? latestLine?.lockedExitRegion ?? null)
          : null

      // Atomically update baseline (if swapping) and clear lock pause in a single backend transaction.
      await confirmExitSwapAndResume({
        profileId: line.id,
        expectedPausedAt: latestPause?.pausedAt ?? lockPause.pausedAt,
        newLockedExitIp:
          recheck.action === 'confirm_new_exit' ? recheck.nextIp : null,
        newLockedExitRegion: nextRegion,
        expectedRoute: {
          revision: probedContext.revision,
          outbound: probedContext.outbound,
          useThreeHop: probedContext.lineSnapshot.useThreeHop,
          skipVpsHop: probedContext.lineSnapshot.skipVpsHop,
          localPort: probedContext.lineSnapshot.localPort ?? null,
          firstHopTarget: probedContext.lineSnapshot.firstHopTarget,
          firstHopRegion: probedContext.lineSnapshot.firstHopRegion ?? null,
          firstHopPool: probedContext.lineSnapshot.firstHopPool ?? null,
          vps: probedContext.lineSnapshot.vps,
          residential: probedContext.lineSnapshot.residential,
          dialerTarget: probedContext.dialerTarget ?? null,
          sampledEntry: probedContext.sampledEntry ?? null,
          loadBalanceMembers: probedContext.loadBalanceMembers,
        },
      })

      if (recheck.action === 'confirm_new_exit') {
        const refKey = exitReferenceStorageKey(latestLine)
        if (refKey) {
          try {
            localStorage.setItem(refKey, recheck.nextIp)
          } catch {
            // Ignore local storage errors.
          }
        }
        invalidateCachedPurity(line.id)
      }

      recordLineHealthSample(line.id, {
        ts: Date.now(),
        ok: true,
        exitIp: recheck.nextIp,
        kind: 'ok',
        probeId: nextProbeId(line.id),
        note:
          recheck.action === 'resume_original'
            ? '出口重新双源核验与原基准一致，内核已确认恢复'
            : `已重新双源核验并确认新出口基准（${masked ? '••••••' : recheck.nextIp}），内核已恢复`,
      })

      showNotice.success(
        recheck.action === 'resume_original'
          ? bi(
              `「${activeLine.name}」已核验与原基准一致，专线已恢复`,
              `"${activeLine.name}" verified against original baseline and resumed`,
            )
          : bi(
              `已确认最新实测出口并恢复「${activeLine.name}」`,
              `Confirmed latest verified exit and resumed "${activeLine.name}"`,
            ),
      )
      onResumed?.()
      onClose()
    } catch (err) {
      const code = errorCodeOf(err)
      const detail = errorDetail(err)
      if (code === 'FIXED_IP_LOCK_ROLLBACK_INCOMPLETE') {
        setRollbackIncomplete(true)
        setFreshSample(undefined)
        setProbedContext(null)
        setResumeFailure(detail)
        void Promise.allSettled([
          getFixedIpConfig().then((cfg) =>
            swrMutate('getFixedIpConfig', cfg, false),
          ),
          getFixedIpLockPauses().then((pauses) =>
            swrMutate(LOCK_PAUSES_SWR_KEY, pauses, false),
          ),
        ])
        showNotice.error(
          bi(
            detail.includes('配置恢复未完成')
              ? detail
              : `配置恢复未完成，请暂时停止使用该专线：${detail}`,
            `Rollback incomplete — stop using this line temporarily: ${detail}`,
          ),
        )
      } else {
        setRollbackIncomplete(false)
        if (
          code === 'EXIT_ROUTE_CHANGED' ||
          code === 'EXIT_ENTRY_BLOCKED' ||
          code === 'FIXED_IP_LOCK_STALE_RESUME'
        ) {
          setFreshSample(undefined)
          setProbedContext(null)
        }
        const msg = bi(
          `出口已核验，恢复失败：${detail}`,
          `Exit verified, but resume failed: ${detail}`,
        )
        setResumeFailure(msg)
        showNotice.error(msg)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const maskIp = (ip?: string | null) =>
    !ip ? bi('未记录', 'Not recorded') : masked ? '••••••' : ip

  const origBase =
    line.exitLockMode === 'regionLock'
      ? regionDisplayName(lockPause.expectedRegion || line.lockedExitRegion)
      : maskIp(lockPause.expectedIp || line.lockedExitIp || legacyRefIp)
  const pausedObserved =
    line.exitLockMode === 'regionLock'
      ? lockPause.observedRegion
        ? regionDisplayName(lockPause.observedRegion)
        : bi('未记录', 'Not recorded')
      : maskIp(lockPause.observedIp)
  const freshRegion = extractExitRegion(freshSample?.location)

  return (
    <Dialog open onClose={submitting ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <LockOutlined fontSize="small" color="error" />
        {bi(
          `核验最新出口并恢复「${line.name}」`,
          `Verify Latest Exit & Resume "${line.name}"`,
        )}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {lockPause.recoveryPending && (
            <Alert severity="warning">
              {bi(
                '本地暂停记录在重启读取时异常，该专线当前处于「保护待恢复」状态。重新双源核验并由内核确认后才会放行受保护流量。',
                'Persisted pause state was unreadable on startup; this line is held in Recovery Pending mode until a fresh dual-source probe and core confirmation succeed.',
              )}
            </Alert>
          )}
          {lockPause.persistError && !lockPause.recoveryPending && (
            <Alert severity="warning">
              {bi(
                `内核已暂停保护，但写入本地暂停文件失败（${lockPause.persistError}）。`,
                `Core lock pause is active, but persisting the local pause file failed (${lockPause.persistError}).`,
              )}
            </Alert>
          )}

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 1,
            }}
          >
            <Box
              sx={{
                p: 1.25,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {bi(
                  `原锁定基准（${lockModeShortLabel(line.exitLockMode)}）`,
                  `Original Baseline (${lockModeShortLabel(line.exitLockMode)})`,
                )}
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25 }}>
                {origBase}
              </Typography>
            </Box>
            <Box
              sx={{
                p: 1.25,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {bi(
                  `暂停时记录（${formatClock(lockPause.pausedAt) || '已记录'}）`,
                  `At Pause (${formatClock(lockPause.pausedAt) || 'logged'})`,
                )}
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25 }}>
                {pausedObserved}
              </Typography>
            </Box>
            <Box
              sx={{
                p: 1.25,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: candidate.ok ? 'success.main' : 'warning.main',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {bi('最新双源实测', 'Fresh Dual-Source Probe')}
                {freshSample?.checkedAt
                  ? ` (${formatClock(freshSample.checkedAt)})`
                  : ''}
              </Typography>
              {probing ? (
                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mt: 0.5 }}>
                  <CircularProgress size={14} />
                  <Typography variant="body2">
                    {bi('正在双源重测…', 'Probing…')}
                  </Typography>
                </Stack>
              ) : freshSample ? (
                <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25 }}>
                  {line.exitLockMode === 'regionLock'
                    ? `${freshRegion ? regionDisplayName(freshRegion) : bi('地区未知', 'Unknown region')} · ${maskIp(freshSample.exitIp)}`
                    : maskIp(freshSample.exitIp)}
                  {!freshSample.confirmed ? bi('（单源）', ' (single-source)') : ''}
                </Typography>
              ) : (
                <Typography variant="body2" color="error" sx={{ mt: 0.25 }}>
                  {bi('未取得结果', 'No result')}
                </Typography>
              )}
            </Box>
          </Box>

          {probeError && (
            <Alert severity="error">
              {bi(
                `重新检测失败：${probeError}。保护仍保持生效，请检查链路后重试。`,
                `Re-probe failed: ${probeError}. Protection remains active; inspect the line and retry.`,
              )}
            </Alert>
          )}

          {!probing && !probeError && !candidate.ok && (
            <Alert severity="warning" icon={<WarningAmberRounded />}>
              {candidate.reason}
            </Alert>
          )}

          {!probing && candidate.ok && candidate.action === 'resume_original' && (
            <Alert severity="success" icon={<CheckCircleOutlineRounded />}>
              {bi(
                '最新双源实测与原锁定基准一致，确认后将直接通知内核解除暂停（不修改基准）。',
                'Fresh dual-source probe matches the original baseline. Confirming will resume the line in the core without changing the baseline.',
              )}
            </Alert>
          )}

          {!probing && candidate.ok && candidate.action === 'confirm_new_exit' && (
            <Alert
              severity={candidate.driftedAgainFromPause ? 'warning' : 'info'}
            >
              {candidate.driftedAgainFromPause
                ? bi(
                    `注意：最新双源实测出口（${maskIp(candidate.nextIp)}）与暂停时记录（${pausedObserved}）再次不同！确认后将以最新实测结果作为新锁定基准并恢复专线，绝不静默沿用旧记录。`,
                    `Warning: the fresh dual-source exit (${maskIp(candidate.nextIp)}) changed again since pause (${pausedObserved}). Confirming adopts this fresh exit as the new baseline and resumes the line.`,
                  )
                : bi(
                    `确认后将以最新双源实测出口（${
                      line.exitLockMode === 'regionLock'
                        ? regionDisplayName(candidate.nextRegion)
                        : maskIp(candidate.nextIp)
                    }）更新基准，并在内核确认恢复后解除暂停。`,
                    `Confirming updates the locked baseline to the fresh dual-source exit (${
                      line.exitLockMode === 'regionLock'
                        ? regionDisplayName(candidate.nextRegion)
                        : maskIp(candidate.nextIp)
                    }) and resumes after core confirmation.`,
                  )}
            </Alert>
          )}

          {rollbackIncomplete ? (
            <Alert severity="error">
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                {bi(
                  '配置恢复未完成，请暂时停止使用该专线。',
                  'Configuration recovery incomplete — please stop using this line temporarily.',
                )}
              </Typography>
              <Typography variant="body2" sx={{ mb: 0.75 }}>
                {bi(
                  '部分配置未能恢复，正在重新核对内核和本地记录。请先重新检查确认内核与本地状态一致，或通过加密备份恢复。',
                  'Some configuration state could not be rolled back. Re-check to reconcile core and local records, or restore from an encrypted backup.',
                )}
              </Typography>
              {resumeFailure && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mb: 1, overflowWrap: 'anywhere' }}
                >
                  {resumeFailure}
                </Typography>
              )}
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant="contained"
                  color="error"
                  disabled={probing || submitting}
                  onClick={() => void runFreshProbe()}
                >
                  {bi('重新检查', 'Re-check')}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  disabled={submitting}
                  onClick={() => {
                    onClose()
                    void navigate('/fixed-ip?restore=1')
                  }}
                >
                  {bi('恢复备份', 'Restore Backup')}
                </Button>
              </Stack>
            </Alert>
          ) : (
            resumeFailure && (
              <Alert
                severity="error"
                action={
                  <Button
                    size="small"
                    color="inherit"
                    variant="outlined"
                    disabled={submitting || !candidate.ok}
                    onClick={() => void handleConfirmResume()}
                  >
                    {bi('重试恢复', 'Retry Resume')}
                  </Button>
                }
              >
                {resumeFailure}
              </Alert>
            )
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button
          size="small"
          startIcon={<RefreshRounded />}
          disabled={probing || submitting}
          onClick={() => void runFreshProbe()}
        >
          {rollbackIncomplete
            ? bi('重新检查', 'Re-check')
            : bi('重新检测', 'Re-probe')}
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button disabled={submitting} onClick={onClose}>
          {bi('取消（保持暂停）', 'Cancel (Keep Paused)')}
        </Button>
        <Button
          variant="contained"
          color={candidate.ok && candidate.action === 'resume_original' ? 'success' : 'primary'}
          disabled={probing || submitting || rollbackIncomplete || !candidate.ok}
          onClick={() => void handleConfirmResume()}
        >
          {submitting
            ? bi('正在等待内核确认…', 'Waiting for core…')
            : resumeFailure
              ? bi('重试恢复', 'Retry Resume')
              : candidate.ok && candidate.action === 'resume_original'
                ? bi('确认并恢复专线', 'Confirm & Resume')
                : bi('确认最新出口并恢复', 'Confirm New Exit & Resume')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
