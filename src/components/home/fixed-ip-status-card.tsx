import { Button, Switch } from '@mui/material'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import {
  configuredPath,
  useExitSample,
} from '@/components/fixed-ip/line-status'
import { MonitorToggle } from '@/components/fixed-ip/local-ports'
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
import parseTraffic from '@/utils/parse-traffic'

import { RouteTrack } from './route-track'

function ExitSample({
  port,
  profileId,
}: {
  port?: number
  profileId?: string
}) {
  const {
    data,
    error,
    isValidating,
    mutate: check,
  } = useExitSample({ port, profileId })
  return (
    <div className="workspace-heading">
      <div>
        <small>{port ? '专线实测出口' : '按默认规则检测出口'}</small>
        <h2 className="anchor-address">
          {error ? '检测失败' : (data?.exitIp ?? '尚未检测')}
        </h2>
        <small>
          {error
            ? '请检查代理端口及线路'
            : data
              ? new Date(data.checkedAt).toLocaleTimeString() +
                ' · ' +
                data.latencyMs +
                ' ms'
              : '检测将访问外部 IP 查询服务'}
        </small>
      </div>
      <MonitorToggle port={port} profileId={profileId} />
      <Button
        size="small"
        variant="contained"
        loading={isValidating}
        onClick={() => void check().catch(() => {})}
      >
        {data ? '复测出口' : '检测出口'}
      </Button>
    </div>
  )
}

export const FixedIpStatusCard = ({
  selected,
  select,
}: {
  selected: string
  select: (id: string) => void
}) => {
  const navigate = useNavigate()
  const [toggling, setToggling] = useState(false)

  const { data: config, mutate: mutateConfig } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    getFixedIpConfig,
    { revalidateOnFocus: true },
  )
  const { data: diagnostics, mutate: mutateDiagnostics } =
    useSWR<FixedIpDiagnostics>('getFixedIpDiagnostics', getFixedIpDiagnostics, {
      revalidateOnFocus: true,
    })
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
    ? [{ ...config, id: 'main', name: '主专线' }, ...config.extraProfiles]
    : []
  const line = lines.find((l) => l.id === selected) ?? lines[0]
  const primary = line?.id === 'main'
  const hasEndpoints = !!(line?.vps.server && line.residential.server)
  const handleQuickToggle = async (nextEnabled: boolean) => {
    if (!config) return
    if (
      nextEnabled &&
      (!config.vps.server.trim() || !config.residential.server.trim())
    ) {
      showNotice.info('请先配置主专线的跳板 VPS 与静态住宅 IP')
      void navigate('/fixed-ip')
      return
    }
    setToggling(true)
    try {
      const result = await mutate(
        () => saveFixedIpConfig({ ...config, enabled: nextEnabled }),
        { id: 'save-fixed-ip', errorNotice: false },
      )
      if (!result.ok) return
      const saved = result.value
      await Promise.all([mutateConfig(saved, false), mutateDiagnostics()])
      showNotice.success(
        nextEnabled
          ? 'AnchorIP 固定住宅专线已开启'
          : 'AnchorIP 固定住宅专线已暂停',
      )
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(`切换专线状态失败：${detail}`)
    } finally {
      setToggling(false)
    }
  }

  return (
    <section className="station-panel">
      <div className="workspace-heading">
        <b>
          {line?.name || '固定专线'} ·{' '}
          {enabled ? lines.filter((l) => l.enabled).length : 0}/{lines.length}{' '}
          已启用
        </b>
        <span>
          专线总开关
          <Switch
            sx={{ transform: 'scale(.84)' }}
            slotProps={{ input: { 'aria-label': '专线总开关' } }}
            checked={enabled}
            disabled={toggling || !config}
            onChange={(_, v) => void handleQuickToggle(v)}
          />
        </span>
        <Button
          size="small"
          onClick={() => void navigate('/fixed-ip?step=review&diag=1')}
        >
          主专线诊断
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            void navigate(primary ? '/fixed-ip' : '/fixed-ip?tab=multi')
          }
        >
          {hasEndpoints ? '编辑线路' : '设置固定 IP'}
        </Button>
      </div>
      {line && (
        <>
          {enabled &&
          line.enabled &&
          (line.localPort ||
            (primary && line.presetIds.includes('ipcheck'))) ? (
            <ExitSample
              key={line.id}
              port={line.localPort}
              profileId={primary ? undefined : line.id}
            />
          ) : (
            <p>
              {!hasEndpoints
                ? '请先设置跳板 VPS 和住宅出口。'
                : !enabled || !line.enabled
                  ? '专线已暂停，以下是配置路径。'
                  : '请配置独立端口后检测这条线路。'}
            </p>
          )}
          <RouteTrack steps={configuredPath(line)} />
          <div className="guide-strip">
            <b>保护策略</b>
            <span>{line.failClosed ? '断线阻止回退' : '允许回退'}</span>
            {diagnostics && (
              <>
                <span>
                  IPv6 {diagnostics.ipv6Disabled ? '已关闭' : '已开启'}
                </span>
                <span>{diagnostics.tunEnabled ? 'TUN 开启' : 'TUN 关闭'}</span>
              </>
            )}
            <Button size="small" onClick={() => void navigate('/resources')}>
              服务商推荐
            </Button>
          </div>
          <div className="workspace-heading">
            <h3>我的专线</h3>
            <Button
              size="small"
              onClick={() => void navigate('/fixed-ip?tab=multi')}
            >
              添加地区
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
              <span>{l.localPort ? '端口 ' + l.localPort : '规则分流'}</span>
              <span>{l.processNames.length} 个进程</span>
              <span>
                {!l.vps.server || !l.residential.server
                  ? '待配置'
                  : enabled && l.enabled
                    ? '配置已启用'
                    : '暂停'}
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
        今日流量 住宅 {resVal}
        {resUnit} · 订阅 {airVal}
        {airUnit} · 直连 {dirVal}
        {dirUnit}
      </Button>
    </section>
  )
}
