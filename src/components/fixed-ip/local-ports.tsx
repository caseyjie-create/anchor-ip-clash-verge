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

import { getFixedIpConfig } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

import { sampleExit, useExitSample, useSampleKey } from './line-status'
type Line = { port?: number; profileId?: string }
const monitorKey = (profileId?: string, port?: number) =>
  'anchor_ip_monitor_' + JSON.stringify([profileId ?? null, port ?? null])

const useMonitor = (profileId?: string, port?: number) => {
  const key = monitorKey(profileId, port)
  return useSWR(key, () => localStorage.getItem(key) === 'on', {
    revalidateOnFocus: false,
  })
}

const ExitMonitor = ({ port, profileId, name }: Line & { name: string }) => {
  const { data: enabled } = useMonitor(profileId, port)
  const sampleKey = useSampleKey({ port, profileId })
  return enabled && sampleKey ? (
    <ActiveMonitor
      key={sampleKey[3]}
      port={port}
      sampleKey={sampleKey}
      name={name}
    />
  ) : null
}

const ActiveMonitor = ({
  port,
  sampleKey,
  name,
}: Line & {
  name: string
  sampleKey: NonNullable<ReturnType<typeof useSampleKey>>
}) => {
  const previousRef = useRef<string | null>(null)
  const [change, setChange] = useState<string>()
  const { data: result } = useSWR(sampleKey, () => sampleExit(port), {
    refreshInterval: 300000,
    refreshWhenHidden: true,
    errorRetryInterval: 300000,
    errorRetryCount: Infinity,
    revalidateOnReconnect: true,
    revalidateOnFocus: true,
  })
  const error = result && 'error' in result ? result.error : undefined
  const data = result && 'exitIp' in result ? result : undefined
  useEffect(() => {
    if (error) {
      return
    }
    if (!data) return
    if (previousRef.current && previousRef.current !== data.exitIp) {
      setChange(`${previousRef.current} → ${data.exitIp}`)
    }
    previousRef.current = data.exitIp
  }, [data, error])
  const [dismissedError, setDismissedError] = useState<unknown>()
  if (error ? dismissedError === error : !change) return null
  return (
    <Alert
      severity="warning"
      sx={{ py: 0 }}
      onClose={() => (error ? setDismissedError(error) : setChange(undefined))}
    >
      {name} · {port ?? '默认分流'}{' '}
      {error ? '出口检测失败，请检查专线' : `出口已变更，${change}`}
    </Alert>
  )
}

export const ExitMonitors = () => {
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  if (!data?.enabled) return null
  return (
    <>
      {(data.localPort || data.presetIds.includes('ipcheck')) && (
        <ExitMonitor port={data.localPort} name="主专线" key={data.localPort} />
      )}
      {data.extraProfiles.map(
        (p) =>
          p.enabled &&
          p.localPort && (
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

export function MonitorToggle({ port, profileId }: Line) {
  const { data: enabled, mutate: toggle } = useMonitor(profileId, port)
  return (
    <FormControlLabel
      control={
        <Checkbox
          size="small"
          checked={!!enabled}
          onChange={(_, checked) => {
            try {
              localStorage.setItem(
                monitorKey(profileId, port),
                checked ? 'on' : 'off',
              )
              void toggle(checked, false)
            } catch {
              showNotice.error('未能保存监控设置')
            }
          }}
        />
      }
      sx={{ '.MuiFormControlLabel-label': { fontSize: 13 } }}
      label={port ? '每 5 分钟检测出口变化' : '每 5 分钟检查默认分流出口'}
    />
  )
}

const ExitControls = ({ port, profileId }: Line) => {
  const {
    data,
    isValidating,
    mutate: check,
    error,
  } = useExitSample({ port, profileId })
  return (
    <>
      <Button
        size="small"
        loading={isValidating}
        onClick={() => void check().catch(() => {})}
      >
        检测出口
      </Button>
      <MonitorToggle port={port} profileId={profileId} />
      <Typography variant="caption" color={error ? 'error' : 'text.secondary'}>
        {error
          ? '检测失败，请检查端口及线路'
          : data
            ? `${data.exitIp} · ${data.latencyMs} ms${data.matched ? ' · 与配置一致' : ''}`
            : port
              ? '检测将通过此端口访问外部 IP 查询服务'
              : '按当前分流规则访问外部 IP 查询服务，建议使用独立端口核对专线'}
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
      ? port &&
        data.extraProfiles.some(
          (p) => p.id === profileId && p.enabled && p.localPort === port,
        )
      : data.localPort === port && (port || data.presetIds.includes('ipcheck')))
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
      {profileId === undefined &&
        data?.enabled &&
        !port &&
        !data.localPort &&
        !data.presetIds.includes('ipcheck') && (
          <Typography variant="caption">
            分配独立端口或启用 IP 出口检测网站规则后可监控出口
          </Typography>
        )}
    </Stack>
  )
}
