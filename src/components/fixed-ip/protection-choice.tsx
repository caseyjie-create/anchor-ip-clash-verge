import {
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

import { useBi } from '@/services/anchor-i18n'
import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'

import { FirstHopPicker } from './first-hop-picker'

interface Props {
  line: FixedIpConfig | FixedIpRouteProfile
  profiles: FixedIpRouteProfile[]
  view?: ProxyViewV1
  safeGroups?: readonly string[]
  onChange: (
    patch: Partial<
      Pick<
        FixedIpConfig,
        | 'failClosed'
        | 'backupProfileId'
        | 'firstHopTarget'
        | 'firstHopRegion'
        | 'firstHopPool'
      >
    >,
  ) => void
}

export function ProtectionChoice({
  line,
  profiles,
  view,
  safeGroups,
  onChange,
}: Props) {
  const biLocal = useBi()
  const id = 'id' in line ? line.id : 'main'
  const backups = [
    { id: 'main', name: biLocal('主专线', 'Primary Line'), enabled: true },
    ...profiles,
  ].filter((p) => p.id !== id && p.enabled)
  const mode = line.backupProfileId
    ? 'backup'
    : line.failClosed
      ? 'strict'
      : 'ordinary'
  const backup = backups.find((p) => p.id === line.backupProfileId)
  return (
    <Stack spacing={0.75}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {biLocal('专线断开时', 'On Line Outage')}
      </Typography>
      <RadioGroup
        row
        aria-label={biLocal('专线断开时', 'On line outage')}
        value={mode}
        onChange={(_, value) =>
          onChange({
            failClosed: value !== 'ordinary',
            backupProfileId: value === 'backup' ? backups[0]?.id : undefined,
          })
        }
      >
        <FormControlLabel
          value="strict"
          control={<Radio size="small" />}
          label={biLocal('严格保护（推荐）', 'Fail-Closed (Recommended)')}
        />
        <FormControlLabel
          value="backup"
          control={<Radio size="small" />}
          disabled={!backups.length}
          label={biLocal('切到备用专线', 'Switch to Backup Line')}
        />
        <FormControlLabel
          value="ordinary"
          control={<Radio size="small" />}
          label={biLocal('允许普通代理', 'Fallback to General Proxy')}
        />
      </RadioGroup>
      {mode === 'backup' && (
        <TextField
          select
          size="small"
          label={biLocal('备用专线', 'Backup Line')}
          value={backup?.id ?? ''}
          error={!backup}
          helperText={
            !backup &&
            biLocal(
              '原备用专线已停用或删除，请重新选择或改用严格保护。',
              'Previous backup line is disabled or removed; select another or use Fail-Closed.',
            )
          }
          onChange={(e) => onChange({ backupProfileId: e.target.value })}
        >
          {backups.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name || p.id}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Typography
        variant="body2"
        color={mode === 'ordinary' ? 'warning.main' : 'text.secondary'}
      >
        {mode === 'strict'
          ? biLocal(
              '匹配的连接会中断，避免使用其他出口。',
              'Matching traffic is blocked instead of leaking to another exit.',
            )
          : mode === 'backup'
            ? biLocal(
                '仅在这两条专线之间切换，均不可用时中断连接。',
                'Fails over only between these two lines; blocks if both fail.',
              )
            : biLocal(
                '专线故障时改用订阅代理，公网 IP 将发生变化。没有可用代理时中断连接。',
                'Falls back to subscription proxies on outage (public IP will change); blocks if none available.',
              )}
        {mode === 'strict' &&
          !backups.length &&
          biLocal(
            '启用第二条专线后可设置备用。',
            ' Enable a second line to configure backup failover.',
          )}
        {mode !== 'strict' &&
          biLocal(
            '每分钟检测，恢复后新连接优先走原专线。',
            ' Checked every minute; new connections return to primary once recovered.',
          )}
        {mode !== 'strict' &&
          line.localPort &&
          biLocal(
            '独立端口始终固定原出口。',
            ' Dedicated ports always stay pinned to the original exit.',
          )}
      </Typography>
      {mode === 'ordinary' && !line.useThreeHop && (
        <>
          <Typography variant="body2">
            {biLocal(
              '选择仅在故障时使用的订阅代理',
              'Select fallback transit used only during outages',
            )}
          </Typography>
          <FirstHopPicker
            view={view}
            safeGroups={safeGroups}
            selection={line}
            onChange={onChange}
          />
        </>
      )}
    </Stack>
  )
}
