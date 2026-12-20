import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { getFixedIpConfig } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

import {
  sampleExit,
  useExitRoutes,
  useExitSample,
  useSampleExpired,
  useExitTarget,
} from './line-status'
type Line = { port?: number; profileId?: string }
const monitorKey = (profileId?: string, port?: number) =>
  'anchor_ip_monitor_' + JSON.stringify([profileId ?? null, port ?? null])
const baselineKey = (profileId?: string, port?: number) =>
  monitorKey(profileId, port) + '_last_ip'

const useMonitor = (profileId?: string, port?: number) => {
  const key = monitorKey(profileId, port)
  return useSWR(key, () => localStorage.getItem(key) === 'on', {
    revalidateOnFocus: false,
  })
}

const ExitMonitor = ({ port, profileId, name }: Line & { name: string }) => {
  const { data: enabled } = useMonitor(profileId, port)
  const { key: sampleKey } = useExitTarget({ port, profileId })
  return enabled ? (
    <ActiveMonitor
      profileId={profileId}
      port={port}
      sampleKey={sampleKey}
      name={name}
    />
  ) : null
}

const ActiveMonitor = ({
  profileId,
  port,
  sampleKey,
  name,
}: Line & {
  name: string
  sampleKey: ReturnType<typeof useExitTarget>['key']
}) => {
  const savedKey = baselineKey(profileId, port)
  const { masked } = useRoutePrivacy()
  const previousRef = useRef<string | null>(null)
  const [change, setChange] = useState<string>()
  const { data: result } = useSWR(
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
      revalidateOnFocus: true,
    },
  )
  const error = result && 'error' in result ? result.error : undefined
  const data = result && 'exitIp' in result ? result : undefined
  useEffect(() => {
    if (error) {
      return
    }
    if (!data?.confirmed) return
    let previous = previousRef.current
    try {
      previous ??= localStorage.getItem(savedKey)
      localStorage.setItem(savedKey, data.exitIp)
    } catch {
      // Keep comparing within this session if WebView storage is unavailable.
    }
    if (previous && previous !== data.exitIp) {
      setChange(`${previous} → ${data.exitIp}`)
    }
    previousRef.current = data.exitIp
  }, [data, error, savedKey])
  const [dismissedError, setDismissedError] = useState<unknown>()
  if (error ? dismissedError === error : !change) return null
  return (
    <Alert
      severity="warning"
      sx={{ py: 0 }}
      onClose={() => (error ? setDismissedError(error) : setChange(undefined))}
    >
      {name} · {masked ? '指定线路' : (port ?? '指定线路')}{' '}
      {error
        ? '本次出口无法核实，请重新实测'
        : masked
          ? '出口已变更'
          : `出口已变更，${change}`}
    </Alert>
  )
}

export const ExitMonitors = () => {
  useExitRoutes(true)
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  if (!data?.enabled) return null
  return (
    <>
      {data.vps.server && data.residential.server && (
        <ExitMonitor port={data.localPort} name="主专线" key={data.localPort} />
      )}
      {data.extraProfiles.map(
        (p) =>
          p.enabled &&
          p.vps.server &&
          p.residential.server && (
            <ExitMonitor
              key={monitorKey(p.id, p.localPort)}
              profileId={p.id}
              port={p.localPort}
              name={p.name}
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
  const { data: enabled, mutate: toggle } = useMonitor(profileId, port)
  const { blocked } = useExitTarget({ port, profileId })
  return (
    <FormControlLabel
      control={
        <Checkbox
          size="small"
          checked={!!enabled}
          disabled={blocked && !enabled}
          onChange={(_, checked) => {
            try {
              localStorage.setItem(
                monitorKey(profileId, port),
                checked ? 'on' : 'off',
              )
              if (!checked)
                localStorage.removeItem(baselineKey(profileId, port))
              void toggle(checked, false)
            } catch {
              showNotice.error('未能保存监控设置')
            }
          }}
        />
      }
      sx={{ '.MuiFormControlLabel-label': { fontSize: 13 } }}
      title="开启后立即、切换中转后及每 5 分钟通过多个查询服务核对公网 IP。本机仅保留上次 IP 用于比较，关闭监控后清除。"
      label={
        blocked
          ? '入口受阻，监控暂停'
          : compact
            ? '每 5 分钟自动检测'
            : '每 5 分钟通过此专线查询公网 IP，变化时提醒'
      }
    />
  )
}

const ExitControls = ({ port, profileId }: Line) => {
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
  return (
    <>
      <Button
        size="small"
        disabled={!available}
        loading={isValidating}
        onClick={() => void check().catch(() => {})}
      >
        检测已保存专线
      </Button>
      <MonitorToggle port={port} profileId={profileId} />
      <Typography variant="caption" color={error ? 'error' : 'text.secondary'}>
        {blocked
          ? '请先重选订阅中转入口'
          : error
            ? '检测失败，请检查规则模式和线路可用性'
            : !available
              ? '线路正在更新，暂不可测'
              : data
                ? `${expired ? '历史检测 ' : ''}${masked ? '••••••' : data.exitIp} · ${data.latencyMs} ms${!data.confirmed ? ' · 仅单一来源' : data.matched ? ' · 双源与代理地址一致' : ' · 双源一致'}`
                : port
                  ? '检测将通过此端口访问外部 IP 查询服务'
                  : '通过已保存的专线查询公网 IP，无需设置独立端口'}
      </Typography>
    </>
  )
}

export const LocalPortField = ({
  port,
  profileId,
  onChange,
}: {
  port?: number
  profileId?: string
  onChange: (value?: number) => void
}) => {
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const saved =
    data?.enabled &&
    (profileId
      ? data.extraProfiles.some(
          (p) =>
            p.id === profileId &&
            p.enabled &&
            p.localPort === port &&
            p.vps.server &&
            p.residential.server,
        )
      : data.localPort === port && data.vps.server && data.residential.server)
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      sx={{ flexWrap: 'wrap', alignItems: 'center' }}
    >
      <TextField
        size="small"
        label="独立端口"
        placeholder="例如 18101"
        value={port ?? ''}
        onChange={(e) => {
          const value = e.target.value
          if (/^\d{0,5}$/.test(value))
            onChange(value ? Number(value) : undefined)
        }}
        error={port !== undefined && (port < 1024 || port > 65535)}
        helperText={
          port ? `127.0.0.1:${port} · HTTP / SOCKS5` : '仅本机可用，留空关闭'
        }
      />
      {saved ? (
        <ExitControls
          key={monitorKey(profileId, port)}
          profileId={profileId}
          port={port}
        />
      ) : null}
    </Stack>
  )
}
