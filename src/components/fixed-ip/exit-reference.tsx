import { LockOutlined, OpenInNewRounded } from '@mui/icons-material'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { useBi } from '@/services/anchor-i18n'
import {
  getFixedIpConfig,
  saveFixedIpConfig,
  type ExitLockMode,
  type FixedIpConfig,
  type FixedIpRouteProfile,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

import {
  buildBrowserCheckUrl,
  extractExitRegion,
  lockModeShortLabel,
  regionDisplayName,
} from './exit-lock'
import { ExitSwapResumeDialog } from './exit-swap-resume-dialog'
import type { useExitReference } from './use-exit-reference'
import { LOCK_PAUSES_SWR_KEY, useFixedIpLockPauses } from './use-lock-pauses'

export function ReferenceControl({
  line,
  reference,
  sampleIp,
  sampleLocation,
}: {
  line?: FixedIpRouteProfile
  reference: ReturnType<typeof useExitReference>
  sampleIp?: string
  sampleLocation?: string | null
}) {
  const { masked } = useRoutePrivacy()
  const bi = useBi()
  const { mutate: swrMutate } = useSWRConfig()
  const { data: config } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const [open, setOpen] = useState(false)
  const [swapResumeOpen, setSwapResumeOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [selectedMode, setSelectedMode] = useState<ExitLockMode>('alertOnly')
  const { byLineId: lockPauses, mutate: mutateLockPauses } =
    useFixedIpLockPauses()

  const lineId = line?.id ?? 'main'
  const activePause = lockPauses.get(lineId) ?? null
  const currentMode: ExitLockMode = line?.exitLockMode ?? 'alertOnly'
  const savedPin = line?.lockedExitIp || reference.ip || null
  const savedRegion = line?.lockedExitRegion || null
  const detectedRegion = extractExitRegion(sampleLocation)

  if (
    !reference.key ||
    masked ||
    !reference.ready ||
    (!savedPin && !sampleIp && currentMode === 'alertOnly' && !activePause)
  ) {
    return null
  }

  const handleOpen = () => {
    setSelectedMode(currentMode)
    setOpen(true)
  }

  const persistLock = async (opts: {
    mode: ExitLockMode
    ip: string | null
    region: string | null
  }) => {
    if (!config) return
    setSaving(true)
    try {
      const next: FixedIpConfig =
        lineId === 'main'
          ? {
              ...config,
              exitLockMode: opts.mode,
              lockedExitIp: opts.ip ?? undefined,
              lockedExitRegion: opts.region ?? undefined,
            }
          : {
              ...config,
              extraProfiles: config.extraProfiles.map((p) =>
                p.id === lineId
                  ? {
                      ...p,
                      exitLockMode: opts.mode,
                      lockedExitIp: opts.ip ?? undefined,
                      lockedExitRegion: opts.region ?? undefined,
                    }
                  : p,
              ),
            }
      const saved = await saveFixedIpConfig(next)
      reference.save(opts.ip)
      await swrMutate('getFixedIpConfig', saved, { revalidate: false })
      await swrMutate(LOCK_PAUSES_SWR_KEY)
      showNotice.success(
        opts.mode === 'alertOnly'
          ? opts.ip
            ? bi(
                `已保存固定出口基准（${opts.ip}）`,
                `Saved fixed exit baseline (${opts.ip})`,
              )
            : bi(
                '已清除出口基准并恢复仅提醒模式',
                'Cleared exit baseline and restored alert-only mode',
              )
          : bi(
              `已启用${lockModeShortLabel(opts.mode)}保护`,
              `Enabled ${lockModeShortLabel(opts.mode)} protection`,
            ),
      )
      setOpen(false)
    } catch (err) {
      showNotice.error(
        bi(
          `保存出口锁定设置失败：${errorDetail(err)}`,
          `Failed to save exit lock settings: ${errorDetail(err)}`,
        ),
      )
    } finally {
      setSaving(false)
    }
  }

  const targetIp = sampleIp || savedPin
  const targetRegion = detectedRegion || savedRegion
  // While lock-paused, modifying locked baselines directly here is disallowed;
  // users must either go through fresh dual-source verification (ExitSwapResumeDialog)
  // or explicitly downgrade to alertOnly.
  const lockEditBlockedByPause = Boolean(
    activePause && selectedMode !== 'alertOnly',
  )
  const canConfirmLock =
    !lockEditBlockedByPause &&
    (selectedMode === 'alertOnly' ||
      (selectedMode === 'exactIpLock' && !!targetIp) ||
      (selectedMode === 'regionLock' && !!targetRegion))

  return (
    <>
      <Button
        size="small"
        startIcon={
          currentMode !== 'alertOnly' ? (
            <LockOutlined sx={{ fontSize: 14 }} />
          ) : undefined
        }
        color={currentMode !== 'alertOnly' ? 'primary' : 'inherit'}
        onClick={handleOpen}
      >
        {currentMode !== 'alertOnly'
          ? lockModeShortLabel(currentMode)
          : savedPin
            ? bi('出口基准与锁定', 'Exit Baseline & Lock')
            : bi('确认基准 / 锁定', 'Pin Baseline / Lock')}
      </Button>
      <Dialog
        open={open}
        maxWidth="xs"
        fullWidth
        onClose={() => !saving && setOpen(false)}
      >
        <DialogTitle>
          {bi('固定出口基准与锁定保护', 'Fixed Exit Baseline & Lock Protection')}
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            {activePause && (
              <Alert severity="warning" sx={{ py: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                  {bi(
                    '当前专线正处于锁定暂停状态',
                    'This line is currently lock-paused',
                  )}
                </Typography>
                <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>
                  {bi(
                    '为防止绕过双源实测核验直接放行未确认的新出口，暂停期间无法在此直接改写精确 IP / 地区锁定基准。请通过「重新核验并更换出口」完成实时双源复测后再恢复，或显式切回「普通保护（仅提醒）」解除锁定。',
                    'To prevent bypassing live dual-source verification, locked baselines cannot be overwritten here while paused. Use "Re-verify & Swap Exit" to probe live and resume, or explicitly switch to Standard (Alert Only) to disable locking.',
                  )}
                </Typography>
                {line && (
                  <Button
                    size="small"
                    variant="contained"
                    color="warning"
                    onClick={() => {
                      setOpen(false)
                      setSwapResumeOpen(true)
                    }}
                  >
                    {bi(
                      '重新核验并确认更换出口',
                      'Re-verify & Confirm Exit Swap',
                    )}
                  </Button>
                )}
              </Alert>
            )}
            <Stack spacing={0.5}>
              {savedPin && (
                <Typography variant="body2">
                  {bi('当前基准 IP：', 'Current baseline IP: ')}
                  <strong>{savedPin}</strong>
                  {savedRegion
                    ? bi(
                        `（${regionDisplayName(savedRegion)}）`,
                        ` (${regionDisplayName(savedRegion)})`,
                      )
                    : ''}
                </Typography>
              )}
              {sampleIp && (
                <Typography variant="body2">
                  {bi('本次实测出口：', 'Latest probed exit: ')}
                  <strong>{sampleIp}</strong>
                  {detectedRegion
                    ? bi(
                        `（${regionDisplayName(detectedRegion)}）`,
                        ` (${regionDisplayName(detectedRegion)})`,
                      )
                    : ''}
                </Typography>
              )}
            </Stack>

            <RadioGroup
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value as ExitLockMode)}
            >
              <FormControlLabel
                value="alertOnly"
                control={<Radio size="small" />}
                label={
                  <Stack>
                    <Typography variant="body2" sx={{ fontWeight: 650 }}>
                      {bi('普通保护（仅提醒）', 'Standard (Alert Only)')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {bi(
                        '记录出口变化并提醒，不自动暂停联网。',
                        'Records exit changes and alerts without automatically pausing traffic.',
                      )}
                    </Typography>
                  </Stack>
                }
              />
              <FormControlLabel
                value="regionLock"
                control={<Radio size="small" />}
                label={
                  <Stack>
                    <Typography variant="body2" sx={{ fontWeight: 650 }}>
                      {bi(
                        '地区锁定（国家变化即阻断）',
                        'Region Lock (Block on Country Drift)',
                      )}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {bi(
                        `实测出口国家/地区偏离 ${targetRegion ? regionDisplayName(targetRegion) : '已锁定地区'} 时自动暂停该专线与独立端口并断开存量连接。`,
                        `Automatically pauses this line and its dedicated port (closing active connections) when the probed country/region drifts from ${targetRegion ? regionDisplayName(targetRegion) : 'the locked region'}.`,
                      )}
                    </Typography>
                  </Stack>
                }
              />
              <FormControlLabel
                value="exactIpLock"
                control={<Radio size="small" />}
                label={
                  <Stack>
                    <Typography variant="body2" sx={{ fontWeight: 650 }}>
                      {bi(
                        '精确 IP 锁定（变化即阻断）',
                        'Exact IP Lock (Block on Drift)',
                      )}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {bi(
                        `实测公网 IP 与已确认基准（${targetIp || '需先实测'}）不一致时自动暂停该专线与独立端口。`,
                        `Automatically pauses this line and its dedicated port when the probed public IP differs from the pinned baseline (${targetIp || 'probe required first'}).`,
                      )}
                    </Typography>
                  </Stack>
                }
              />
            </RadioGroup>

            <Alert severity="info" sx={{ py: 0.25 }}>
              {bi(
                '定时检测与网络变化复检存在探测间隔，无法保证间隔内的单次请求绝对不经过变化后的出口；建议同时保持严格防串与启动前检查。开启锁定后将自动启用该专线的后台巡检。',
                'Scheduled probes and network-change rechecks have polling intervals and cannot guarantee a single in-between request never hits a changed exit. Keep fail-closed and pre-launch checks enabled. Enabling a lock also turns on background monitoring for this line.',
              )}
            </Alert>

            {targetIp && (
              <Button
                size="small"
                variant="outlined"
                endIcon={<OpenInNewRounded fontSize="inherit" />}
                onClick={() =>
                  void openExternalUrl(
                    buildBrowserCheckUrl(targetIp, line?.name),
                  )
                }
              >
                {bi(
                  '在浏览器打开 anchor-ip.cc/check 核对真实出口',
                  'Verify live browser exit on anchor-ip.cc/check',
                )}
              </Button>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          {(savedPin || currentMode !== 'alertOnly') && (
            <Button
              color="warning"
              disabled={saving}
              onClick={() =>
                void persistLock({ mode: 'alertOnly', ip: null, region: null })
              }
            >
              {bi('解除锁定', 'Unlock')}
            </Button>
          )}
          <Button disabled={saving} onClick={() => setOpen(false)}>
            {bi('取消', 'Cancel')}
          </Button>
          <Button
            variant="contained"
            loading={saving}
            disabled={!canConfirmLock}
            onClick={() =>
              void persistLock({
                mode: selectedMode,
                ip: targetIp,
                region: targetRegion,
              })
            }
          >
            {bi('保存设置', 'Save')}
          </Button>
        </DialogActions>
      </Dialog>
      <ExitSwapResumeDialog
        open={swapResumeOpen}
        line={line}
        lockPause={activePause}
        masked={masked}
        onClose={() => setSwapResumeOpen(false)}
        onResumed={() => {
          void mutateLockPauses()
          void swrMutate('getFixedIpConfig')
        }}
      />
    </>
  )
}
