import { Box, Button, Stack, Typography } from '@mui/material'
import { useState } from 'react'

import { useBi } from '@/services/anchor-i18n'

const volume = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + ' GB'

export const SubscriptionOverview = ({
  items,
  current,
  select,
  results,
  refresh,
  loading,
}: {
  items: IProfileItem[]
  current?: string | null
  select: (uid: string, force: boolean) => void
  results: Record<string, boolean>
  refresh: (uids: string[]) => void
  loading: ReadonlySet<string>
}) => {
  const bi = useBi()
  const [now, setNow] = useState(() => Date.now() / 1000)
  const remote = items.filter((item) => item.type === 'remote' && item.uid)
  if (!remote.length)
    return (
      <Box
        sx={{
          mx: 0.5,
          mb: 2,
          p: 2,
          bgcolor: 'var(--sky)',
          borderRadius: '12px',
        }}
      >
        <Typography sx={{ color: 'var(--ink)', fontSize: 15, fontWeight: 600 }}>
          {bi('添加机场订阅', 'Add Proxy Subscription')}
        </Typography>
        <Typography sx={{ color: 'var(--subtle)', fontSize: 13, mt: 0.5 }}>
          {bi(
            '粘贴订阅链接，或从本机 Clash Verge 迁移。已有本地配置文件也可以直接拖到此处。',
            'Paste a subscription URL or import from local Clash Verge. You can also drop local YAML files here.',
          )}
        </Typography>
      </Box>
    )
  const remaining = (item: IProfileItem) => {
    const { extra } = item
    return extra?.total
      ? Math.max(0, extra.total - extra.download - extra.upload)
      : null
  }
  const total = remote.reduce((sum, item) => sum + (remaining(item) ?? 0), 0)
  const known = remote.some((item) => remaining(item) !== null)
  const failed = remote.flatMap(({ uid }) =>
    uid && results[uid] === false ? [uid] : [],
  )
  const attention = (item: IProfileItem) =>
    remaining(item) === 0 ||
    (!!item.extra?.expire && item.extra.expire <= now + 7 * 86400)
  const urgent = remote.filter(attention).length
  return (
    <Box
      component="details"
      onToggle={(e) => {
        if (e.currentTarget.open) setNow(Date.now() / 1000)
      }}
      sx={{
        mx: 0.5,
        mb: 2,
        px: 2,
        py: 1.5,
        bgcolor: 'var(--sky)',
        borderRadius: '12px',
      }}
    >
      <Typography
        component="summary"
        variant="body2"
        sx={{
          display: 'list-item',
          cursor: 'pointer',
          color: 'var(--ink)',
          '&::marker': { color: 'var(--primary-main)' },
        }}
      >
        <b>{bi('机场总览', 'Subscriptions')}</b> ·{' '}
        {bi(`${remote.length} 个订阅`, `${remote.length} remote`)}
        {known &&
          bi(` · 已知剩余 ${volume(total)}`, ` · ${volume(total)} left`)}
        <Box component="span" sx={{ color: 'warning.main' }}>
          {urgent > 0 &&
            bi(
              ` · ${urgent} 个到期或余量提醒`,
              ` · ${urgent} expiring or low quota`,
            )}
          {failed.length > 0 &&
            bi(` · ${failed.length} 个更新失败`, ` · ${failed.length} failed`)}
        </Box>
        <Box
          component="span"
          sx={{
            display: 'block',
            ml: 2,
            mt: 0.5,
            fontSize: 12,
            color: 'var(--subtle)',
          }}
        >
          {bi(
            '更新前自动预检，校验失败保留原配置，启用失败时尝试回滚。',
            'Validates before applying; keeps previous config on validation failure and rolls back if activation fails.',
          )}
        </Box>
      </Typography>
      {failed.length > 0 && (
        <Button
          size="small"
          disabled={failed.every((uid) => loading.has(uid))}
          onClick={() => refresh(failed)}
        >
          {bi('重试失败订阅', 'Retry Failed')}
        </Button>
      )}
      {remote
        .sort((a, b) => Number(attention(b)) - Number(attention(a)))
        .map((item) => {
          const uid = item.uid!
          const left = remaining(item)
          const expiry = item.extra?.expire
          const state = results[uid]
          return (
            <Stack
              direction="row"
              key={uid}
              spacing={1}
              sx={{
                mt: 1,
                pt: 1,
                borderTop: '1px solid var(--divider-color)',
                alignItems: 'center',
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap>
                  {item.name}
                </Typography>
                <Typography
                  variant="caption"
                  color={
                    attention(item) || state === false
                      ? 'warning.main'
                      : 'text.secondary'
                  }
                >
                  {left === null
                    ? bi('余量未知', 'Quota unknown')
                    : bi(`剩余 ${volume(left)}`, `${volume(left)} left`)}{' '}
                  ·{' '}
                  {expiry
                    ? expiry <= now
                      ? bi('已过期', 'Expired')
                      : bi(
                          `${new Date(expiry * 1000).toLocaleDateString()} 到期`,
                          `Expires ${new Date(expiry * 1000).toLocaleDateString()}`,
                        )
                    : bi('未提供到期日', 'No expiry date')}
                  {state !== undefined &&
                    (state
                      ? bi(' · 已更新', ' · Updated')
                      : bi(' · 更新失败', ' · Update failed'))}
                </Typography>
              </Box>
              <Button
                size="small"
                loading={loading.has(uid)}
                onClick={() => refresh([uid])}
              >
                {bi('更新', 'Update')}
              </Button>
              <Button
                size="small"
                disabled={current === uid || loading.has(uid)}
                onClick={() => select(uid, false)}
              >
                {current === uid ? bi('使用中', 'Active') : bi('切换', 'Use')}
              </Button>
            </Stack>
          )
        })}
    </Box>
  )
}
