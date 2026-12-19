import { Box, Button, Stack, Typography } from '@mui/material'
import { useState } from 'react'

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
          添加机场订阅
        </Typography>
        <Typography sx={{ color: 'var(--subtle)', fontSize: 13, mt: 0.5 }}>
          粘贴订阅链接，或从本机 Clash Verge
          迁移。已有本地配置文件也可以直接拖到此处。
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
        <b>机场总览</b> · {remote.length} 个订阅
        {known && ` · 已知剩余 ${volume(total)}`}
        <Box component="span" sx={{ color: 'warning.main' }}>
          {urgent > 0 && ` · ${urgent} 个到期或余量提醒`}
          {failed.length > 0 && ` · ${failed.length} 个更新失败`}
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
          更新前自动预检，校验失败保留原配置，启用失败时尝试回滚。
        </Box>
      </Typography>
      {failed.length > 0 && (
        <Button
          size="small"
          disabled={failed.every((uid) => loading.has(uid))}
          onClick={() => refresh(failed)}
        >
          重试失败订阅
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
                  {left === null ? '余量未知' : `剩余 ${volume(left)}`} ·{' '}
                  {expiry
                    ? expiry <= now
                      ? '已过期'
                      : new Date(expiry * 1000).toLocaleDateString() + ' 到期'
                    : '未提供到期日'}
                  {state !== undefined && (state ? ' · 已更新' : ' · 更新失败')}
                </Typography>
              </Box>
              <Button
                size="small"
                loading={loading.has(uid)}
                onClick={() => refresh([uid])}
              >
                更新
              </Button>
              <Button
                size="small"
                disabled={current === uid || loading.has(uid)}
                onClick={() => select(uid, false)}
              >
                {current === uid ? '使用中' : '切换'}
              </Button>
            </Stack>
          )
        })}
    </Box>
  )
}
