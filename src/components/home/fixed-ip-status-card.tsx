import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from '@mui/material'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import { ExitFamilyCheck } from '@/components/fixed-ip/exit-family-check'
import { protectionLabel } from '@/components/fixed-ip/line-evidence'
import {
  configuredPath,
  useLinePath,
  useExitSample,
  useSampleExpired,
} from '@/components/fixed-ip/line-status'
import { MonitorToggle } from '@/components/fixed-ip/local-ports'
import { useBi } from '@/services/anchor-i18n'
import {
  getFixedIpConfig,
  getFixedIpDiagnostics,
  getTrafficLedger,
  saveFixedIpConfig,
  type FixedIpConfig,
  type FixedIpDiagnostics,
  type TrafficLedgerSnapshot,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { isLineConfigured } from '@/utils/connection-route'
import parseTraffic from '@/utils/parse-traffic'

import { RouteTrack } from './route-track'
import { useRoutePrivacy } from './use-route-privacy'

function CurrentRoute({ line }: { line: Parameters<typeof useLinePath>[0] }) {
  const t = useBi()
  const { steps, blocked } = useLinePath(line)
  const navigate = useNavigate()
  return (
    <>
      {blocked && (
        <div className="line-note" role="status">
          {t(
            '中转入口不可用，已阻止直连跳板',
            'Entry hop unavailable; direct fallback blocked',
          )}
          <Button
            size="small"
            onClick={() =>
              void navigate(
                line.id === 'main'
                  ? '/fixed-ip?step=airport'
                  : '/fixed-ip?tab=multi',
              )
            }
          >
            {t('重选中转入口', 'Change Entry Hop')}
          </Button>
        </div>
      )}
      <RouteTrack steps={steps} blocked={blocked} />
      {!blocked && (
        <ExitFamilyCheck profileId={line.id === 'main' ? undefined : line.id} />
      )}
    </>
  )
}

function ExitSample({
  port,
  profileId,
}: {
  port?: number
  profileId?: string
}) {
  const t = useBi()
  const {
    data,
    error,
    blocked,
    available,
    isValidating,
    mutate: check,
  } = useExitSample({ port, profileId })
  const expired = useSampleExpired(data?.checkedAt)
  const { masked } = useRoutePrivacy()
  return (
    <div className="workspace-heading">
      <div>
        <small>
          {expired
            ? t('上次检测 · 建议复测', 'Last check · retest recommended')
            : t('专线实测出口', 'Verified Line Exit')}
        </small>
        <h2 className="anchor-address">
          {blocked
            ? t('入口不可用', 'Entry unavailable')
            : error
              ? t('检测失败', 'Check failed')
              : masked && data
                ? '••••••'
                : (data?.exitIp ?? t('尚未检测', 'Not checked'))}
        </h2>
        <small>
          {error
            ? t(
                '请检查规则模式和线路可用性',
                'Check Rule mode and line availability',
              )
            : blocked
              ? t('请先重选入口', 'Select a valid entry hop first')
              : !available
                ? t('线路正在更新，暂不可测', 'Line updating; check temporarily unavailable')
                : data
                  ? new Date(data.checkedAt).toLocaleTimeString() +
                    ' · ' +
                    data.latencyMs +
                    ' ms'
                  : port
                    ? t('通过独立端口查询公网 IP', 'Query public IP via dedicated port')
                    : t(
                        '通过此专线查询公网 IP，无需独立端口',
                        'Query public IP via this line without a dedicated port',
                      )}
        </small>
      </div>
      <MonitorToggle port={port} profileId={profileId} />
      <Button
        size="small"
        variant="contained"
        disabled={!available}
        loading={isValidating}
        onClick={() => void check().catch(() => {})}
      >
        {t('检测专线出口', 'Verify Exit IP')}
      </Button>
    </div>
  )
}

export function LinePower() {
  const t = useBi()
  const navigate = useNavigate()
  const [toggling, setToggling] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const { data: config, mutate: mutateConfig } = useSWR(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const { mutate: mutateDiagnostics } = useSWR('getFixedIpDiagnostics', null)
  const pause = async () => {
    if (!config?.enabled) return
    setToggling(true)
    try {
      const result = await mutate(
        () => saveFixedIpConfig({ ...config, enabled: false }),
        { id: 'save-fixed-ip', errorNotice: false },
      )
      if (!result.ok) return
      const saved = result.value
      await mutateConfig(saved, false)
      void mutateDiagnostics().catch(() => {})
      showNotice.success(t('全部专线已暂停', 'All fixed lines paused'))
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(
        t(`切换专线状态失败：${detail}`, `Failed to toggle lines: ${detail}`),
      )
    } finally {
      setToggling(false)
    }
  }

  return (
    <>
      <Button
        size="small"
        disabled={!config || toggling}
        onClick={() =>
          config?.enabled
            ? setConfirm(true)
            : void navigate('/fixed-ip?step=review')
        }
      >
        {config?.enabled ? t('暂停全部专线', 'Pause All Lines') : t('启用专线', 'Enable Lines')}
      </Button>
      <Dialog open={confirm} onClose={() => setConfirm(false)}>
        <DialogTitle>{t('暂停全部固定专线？', 'Pause all fixed lines?')}</DialogTitle>
        <DialogContent>
          {t(
            '主专线和附加专线的规则及独立端口将暂停。新的连接可能使用普通订阅或直连，原有专线配置会保留。',
            'Rules and dedicated ports for primary and additional lines will pause. New connections may use regular subscriptions or direct routing while your settings remain saved.',
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)}>{t('取消', 'Cancel')}</Button>
          <Button
            color="warning"
            onClick={() => {
              setConfirm(false)
              void pause()
            }}
          >
            {t('确认暂停', 'Confirm Pause')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

export const FixedIpStatusCard = ({
  selected,
  select,
}: {
  selected: string
  select: (id: string) => void
}) => {
  const t = useBi()
  const navigate = useNavigate()

  const { data: config } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    getFixedIpConfig,
    { revalidateOnFocus: true },
  )
  const { data: diagnostics } = useSWR<FixedIpDiagnostics>(
    'getFixedIpDiagnostics',
    getFixedIpDiagnostics,
    {
      revalidateOnFocus: true,
    },
  )
  const { data: ledger } = useSWR<TrafficLedgerSnapshot>(
    'getTrafficLedger',
    getTrafficLedger,
    { refreshInterval: 10000 },
  )

  const todayResBytes =
    (ledger?.daily.residential.upload ?? 0) +
    (ledger?.daily.residential.download ?? 0)
  const todayAirportBytes =
    (ledger?.daily.airport.upload ?? 0) + (ledger?.daily.airport.download ?? 0)
  const todayDirectBytes =
    (ledger?.daily.direct.upload ?? 0) + (ledger?.daily.direct.download ?? 0)
  const [resVal, resUnit] = parseTraffic(todayResBytes)
  const [airVal, airUnit] = parseTraffic(todayAirportBytes)
  const [dirVal, dirUnit] = parseTraffic(todayDirectBytes)

  const enabled = Boolean(config?.enabled)
  const lines = config
    ? [
        { ...config, id: 'main', name: t('主专线', 'Primary Line') },
        ...config.extraProfiles,
      ]
    : []
  const line = lines.find((l) => l.id === selected) ?? lines[0]
  const primary = line?.id === 'main'
  const { masked } = useRoutePrivacy()
  const hasEndpoints = !!line && isLineConfigured(line)
  return (
    <section className="station-panel">
      <div className="workspace-heading">
        <b>
          {line?.name || t('固定专线', 'Fixed Line')} ·{' '}
          {enabled ? lines.filter((l) => l.enabled).length : 0}/{lines.length}{' '}
          {t('已启用', 'enabled')}
        </b>
        <LinePower />
        <Button
          size="small"
          disabled={!enabled || !line?.enabled || !hasEndpoints}
          onClick={() =>
            void navigate(
              '/fixed-ip?step=review&diag=1&line=' +
                encodeURIComponent(line.id),
            )
          }
        >
          {t('体检当前专线并查询公网 IP', 'Diagnose Line & Check IP')}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            void navigate(primary ? '/fixed-ip' : '/fixed-ip?tab=multi')
          }
        >
          {hasEndpoints ? t('编辑线路', 'Edit Line') : t('设置固定 IP', 'Set up Fixed IP')}
        </Button>
      </div>
      {line && (
        <>
          {enabled && line.enabled && hasEndpoints ? (
            <ExitSample
              key={line.id}
              port={line.localPort}
              profileId={primary ? undefined : line.id}
            />
          ) : (
            <p>
              {!hasEndpoints
                ? t(
                    '请先配置住宅代理出口（三跳模式需同时配置跳板 VPS）。',
                    'Configure the residential exit first (3-hop also requires a jump VPS).',
                  )
                : t(
                    '专线已暂停，以下是配置路径。',
                    'Line paused. Configured path shown below.',
                  )}
            </p>
          )}
          {enabled && line.enabled && hasEndpoints ? (
            <CurrentRoute line={line} />
          ) : (
            <RouteTrack steps={configuredPath(line)} />
          )}
          <div className="guide-strip">
            <b>{t('保护策略', 'Protection')}</b>
            <span>{protectionLabel(line)}</span>
            {diagnostics && (
              <span>
                {diagnostics.tunEnabled
                  ? t('TUN 开启', 'TUN On')
                  : t('TUN 关闭', 'TUN Off')}
              </span>
            )}
            <Button size="small" onClick={() => void navigate('/resources')}>
              {t('服务商推荐', 'Providers')}
            </Button>
          </div>
          <div className="workspace-heading">
            <h3>{t('我的专线', 'My Lines')}</h3>
            <Button
              size="small"
              onClick={() => void navigate('/fixed-ip?tab=multi')}
            >
              {t('添加地区', 'Add Region')}
            </Button>
          </div>
          {lines.map((l) => (
            <button
              type="button"
              className="anchor-row"
              key={l.id}
              aria-pressed={l === line}
              onClick={() => select(l.id)}
            >
              <strong>{l.name}</strong>
              <span>
                {l.localPort
                  ? masked
                    ? t('独立端口', 'Dedicated port')
                    : t('端口 ', 'Port ') + l.localPort
                  : t('规则分流', 'Rule routing')}
              </span>
              <span>
                {t(
                  `${l.processNames.length} 个整应用绑定`,
                  `${l.processNames.length} bound app(s)`,
                )}
              </span>
              <span>
                {!isLineConfigured(l)
                  ? t('待配置', 'Setup needed')
                  : enabled && l.enabled
                    ? t('配置已启用', 'Enabled')
                    : t('暂停', 'Paused')}
              </span>
            </button>
          ))}
        </>
      )}
      <Button
        onClick={() => void navigate('/traffic')}
        sx={{ mt: 1.5 }}
        size="small"
      >
        {t('今日流量 住宅', 'Today Residential')} {resVal}
        {resUnit} · {t('订阅', 'Sub')} {airVal}
        {airUnit} · {t('直连', 'Direct')} {dirVal}
        {dirUnit}
      </Button>
    </section>
  )
}
