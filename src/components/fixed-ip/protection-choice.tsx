import {
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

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
  const id = 'id' in line ? line.id : 'main'
  const backups = [
    { id: 'main', name: '主专线', enabled: true },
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
        专线断开时
      </Typography>
      <RadioGroup
        row
        aria-label="专线断开时"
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
          label="严格保护（推荐）"
        />
        <FormControlLabel
          value="backup"
          control={<Radio size="small" />}
          disabled={!backups.length}
          label="切到备用专线"
        />
        <FormControlLabel
          value="ordinary"
          control={<Radio size="small" />}
          label="允许普通代理"
        />
      </RadioGroup>
      {mode === 'backup' && (
        <TextField
          select
          size="small"
          label="备用专线"
          value={backup?.id ?? ''}
          error={!backup}
          helperText={
            !backup && '原备用专线已停用或删除，请重新选择或改用严格保护。'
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
          ? '匹配的连接会中断，避免使用其他出口。'
          : mode === 'backup'
            ? '仅在这两条专线之间切换，均不可用时中断连接。'
            : '专线故障时改用订阅代理，公网 IP 将发生变化。没有可用代理时中断连接。'}
        {mode === 'strict' && !backups.length && '启用第二条专线后可设置备用。'}
        {mode !== 'strict' && '每分钟检测，恢复后新连接优先走原专线。'}
        {mode !== 'strict' && line.localPort && '独立端口始终固定原出口。'}
      </Typography>
      {mode === 'ordinary' && !line.useThreeHop && (
        <>
          <Typography variant="body2">选择仅在故障时使用的订阅代理</Typography>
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
