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
import { useEffect, useState } from 'react'
import useSWR from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import {
  getFixedIpConfig,
  getLocalLanIps,
  type HopEndpoint,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { isLineConfigured } from '@/utils/connection-route'

import { recordExitIpObservation } from './exit-drift-history'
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

const ExitMonitor = ({
  port,
  profileId,
  name,
  residential,
}: Line & {
  name: string
  residential: Pick<HopEndpoint, 'server' | 'port' | 'username'>
}) => {
  const { data: enabled } = useMonitor(profileId, port)
  const { key: sampleKey } = useExitTarget({ port, profileId })
  const savedKey = baselineKey(profileId, port, residential)
  return enabled ? (
    <ActiveMonitor
      key={savedKey}
      savedKey={savedKey}
      profileId={profileId}
      port={port}
      sampleKey={sampleKey}
      name={name}
    />
  ) : null
}

const ActiveMonitor = ({
  savedKey,
  profileId,
  port,
  sampleKey,
  name,
}: Line & {
  savedKey: string
  name: string
  sampleKey: ReturnType<typeof useExitTarget>['key']
}) => {
  const { masked } = useRoutePrivacy()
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
      revalidateOnFocus: false,
    },
  )
  const error = result && 'error' in result ? result.error : undefined
  const data = result && 'exitIp' in result ? result : undefined
  const activeBaseline = baseline ?? (data?.confirmed ? data.exitIp : null)
  const change =
    data?.confirmed && activeBaseline && activeBaseline !== data.exitIp
      ? { from: activeBaseline, to: data.exitIp }
      : undefined
  const changeId = change ? `${change.from}->${change.to}` : undefined

  useEffect(() => {
    if (error || !data?.confirmed) return
    recordExitIpObservation(
      profileId ?? 'main',
      data.exitIp,
      data.location ?? undefined,
    )
    if (!baseline) {
      try {
        if (!localStorage.getItem(savedKey)) {
          localStorage.setItem(savedKey, data.exitIp)
        }
      } catch {
        // Ignore storage write errors.
      }
    }
  }, [baseline, data, error, profileId, savedKey])

  const acceptNewBaseline = () => {
    if (!change) return
    try {
      localStorage.setItem(savedKey, change.to)
    } catch {
      // Ignore storage write errors.
    }
    setBaseline(change.to)
    setDismissedChange(undefined)
  }

  const errorDismissed =
    !!error &&
    dismissedError?.error === error &&
    dismissedError?.checkedAt === result?.checkedAt
  if (error ? errorDismissed : !change || dismissedChange === changeId)
    return null
  return (
    <Alert
      severity="warning"
      sx={{ py: 0 }}
      action={
        change ? (
          <Button size="small" color="inherit" onClick={acceptNewBaseline}>
            设为新基准
          </Button>
        ) : undefined
      }
      onClose={() =>
        error
          ? setDismissedError({ error, checkedAt: result?.checkedAt })
          : setDismissedChange(changeId)
      }
    >
      {name} · {masked ? '指定线路' : (port ?? '指定线路')}{' '}
      {error
        ? '本次出口无法核实，请重新实测'
        : masked
          ? '出口已变更'
          : `出口已变更，${change?.from} → ${change?.to}`}
    </Alert>
  )
}

const ExitRoutesPoller = () => {
  useExitRoutes(true)
  return null
}

export const ExitMonitors = () => {
  const { data } = useSWR('getFixedIpConfig', getFixedIpConfig)
  if (!data?.enabled) return null
  return (
    <>
      <ExitRoutesPoller />
      {isLineConfigured(data) && (
        <ExitMonitor
          port={data.localPort}
          name="主专线"
          residential={data.residential}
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
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const residential = profileId
    ? config?.extraProfiles.find((p) => p.id === profileId)?.residential
    : config?.residential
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
                localStorage.removeItem(
                  baselineKey(profileId, port, residential),
                )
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

  useEffect(() => {
    if (data?.confirmed) {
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
    void writeText(uri).then(() => showNotice.success(`已复制 ${uri}`))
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
            port
              ? `${allowLan ? '0.0.0.0' : '127.0.0.1'}:${port} · HTTP / SOCKS5`
              : '留空关闭，填端口可给指纹浏览器 / 终端 / 局域网设备单独接入'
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
                <Typography variant="body2">允许局域网共享 (0.0.0.0)</Typography>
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
            终端 / Claude 防封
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
            label="端口认证用户（可选）"
            placeholder="例如 anchor"
            value={username}
            onChange={(e) =>
              onChangeSettings({ localPortUsername: e.target.value })
            }
            sx={{ width: { xs: '100%', sm: 170 } }}
          />
          <TextField
            size="small"
            label="端口认证密码（可选）"
            placeholder="留空免密"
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
            生成强密码
          </Button>
          <Button
            size="small"
            variant="text"
            startIcon={<ContentCopyRounded fontSize="small" />}
            onClick={() => copyEndpoint('socks5', hostDisplay)}
          >
            复制 SOCKS5
          </Button>
          <Button
            size="small"
            variant="text"
            startIcon={<ContentCopyRounded fontSize="small" />}
            onClick={() => copyEndpoint('http', hostDisplay)}
          >
            复制 HTTP
          </Button>
        </Stack>
      )}

      {port && allowLan && (
        <Box>
          {!hasAuth && (
            <Alert severity="warning" sx={{ py: 0.25, mb: 0.75 }}>
              已开启局域网共享但未设置账密，同 Wi-Fi 下其他设备可直接连接此端口。建议点击上方「生成强密码」。
            </Alert>
          )}
          <Stack
            direction="row"
            spacing={0.75}
            useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center' }}
          >
            <Typography variant="caption" color="text.secondary">
              局域网设备可用地址（Mac / 手机 / 云手机）：
            </Typography>
            {(lanIps?.length ? lanIps : ['本机局域网IP']).map((ip) => (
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
