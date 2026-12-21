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
import type { useExitReference } from './use-exit-reference'
import { LOCK_PAUSES_SWR_KEY } from './use-lock-pauses'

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
  const { mutate: swrMutate } = useSWRConfig()
  const { data: config } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [selectedMode, setSelectedMode] = useState<ExitLockMode>('alertOnly')

  const lineId = line?.id ?? 'main'
  const currentMode: ExitLockMode = line?.exitLockMode ?? 'alertOnly'
  const savedPin = line?.lockedExitIp || reference.ip || null
  const savedRegion = line?.lockedExitRegion || null
  const detectedRegion = extractExitRegion(sampleLocation)

  if (!reference.key || masked || !reference.ready || (!savedPin && !sampleIp && currentMode === 'alertOnly')) {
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
            ? `已保存固定出口基准（${opts.ip}）`
            : '已清除出口基准并恢复仅提醒模式'
          : `已启用${lockModeShortLabel(opts.mode)}保护`,
      )
      setOpen(false)
    } catch (err) {
      showNotice.error(`保存出口锁定设置失败：${errorDetail(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const targetIp = sampleIp || savedPin
  const targetRegion = detectedRegion || savedRegion
  const canConfirmLock =
    selectedMode === 'alertOnly' ||
    (selectedMode === 'exactIpLock' && !!targetIp) ||
    (selectedMode === 'regionLock' && !!targetRegion)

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
            ? '出口基准与锁定'
            : '确认基准 / 锁定'}
      </Button>
      <Dialog
        open={open}
        maxWidth="xs"
        fullWidth
        onClose={() => !saving && setOpen(false)}
      >
        <DialogTitle>固定出口基准与锁定保护</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            <Stack spacing={0.5}>
              {savedPin && (
                <Typography variant="body2">
                  当前基准 IP：<strong>{savedPin}</strong>
                  {savedRegion ? `（${regionDisplayName(savedRegion)}）` : ''}
                </Typography>
              )}
              {sampleIp && (
                <Typography variant="body2">
                  本次实测出口：<strong>{sampleIp}</strong>
                  {detectedRegion
                    ? `（${regionDisplayName(detectedRegion)}）`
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
                      普通保护（仅提醒）
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      记录出口变化并提醒，不自动暂停联网。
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
                      地区锁定（国家变化即阻断）
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      实测出口国家/地区偏离{' '}
                      {targetRegion ? regionDisplayName(targetRegion) : '已锁定地区'}
                      {' '}时自动暂停该专线与独立端口并断开存量连接。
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
                      精确 IP 锁定（变化即阻断）
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      实测公网 IP 与已确认基准（{targetIp || '需先实测'}）不一致时自动暂停该专线与独立端口。
                    </Typography>
                  </Stack>
                }
              />
            </RadioGroup>

            <Alert severity="info" sx={{ py: 0.25 }}>
              定时检测与网络变化复检存在探测间隔，无法保证间隔内的单次请求绝对不经过变化后的出口；建议同时保持严格防串与启动前检查。开启锁定后将自动启用该专线的后台巡检。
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
                在浏览器打开 anchor-ip.cc/check 核对真实出口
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
              解除锁定
            </Button>
          )}
          <Button disabled={saving} onClick={() => setOpen(false)}>
            取消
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
            保存设置
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
