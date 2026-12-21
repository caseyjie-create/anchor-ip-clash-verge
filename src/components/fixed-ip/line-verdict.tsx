import { Button, Stack, Typography } from '@mui/material'

import { useProxySelection } from '@/hooks/use-proxy-selection'
import { showNotice } from '@/services/notice-service'

import { evidenceLabel } from './line-evidence'
import type { useLineVerdict } from './line-status'
import { businessLabel, type protectedApps } from './protection-scope'

export function LineVerdict({
  result,
  business,
  stale,
}: {
  business?: ReturnType<typeof protectedApps>['business']
  stale?: boolean
  result: ReturnType<typeof useLineVerdict>
}) {
  const { evidence, policy, policyText, issue, fallback, outbound } = result
  const { select } = useProxySelection({
    onError: () => showNotice.error('未能恢复住宅代理，请检查策略组。'),
  })
  const group = policy.group
  const latest =
    evidence.latest &&
    evidence.latest + ' · ' + new Date(evidence.latestAt).toLocaleTimeString()
  return (
    <Stack
      direction="row"
      useFlexGap
      sx={{
        flexWrap: 'wrap',
        gap: '6px 22px',
        alignItems: 'center',
        mt: 1.5,
        pt: 1.25,
        borderTop: '1px solid var(--divider-color)',
        '& strong': { fontWeight: 600, ml: 0.5 },
      }}
    >
      <Typography variant="body2" color="text.secondary">
        规则出站{' '}
        <Typography
          component="strong"
          variant="inherit"
          color={
            issue
              ? 'error'
              : fallback || policy.state !== 'primary'
                ? 'warning.main'
                : 'text.primary'
          }
        >
          {policyText}
        </Typography>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {business ? '' : result.bound ? '已绑应用连接' : '本线应用连接'}{' '}
        <Typography
          component="strong"
          variant="inherit"
          color={
            stale
              ? 'text.secondary'
              : business?.misses
                ? 'error'
                : (
                      business
                        ? business.previous ||
                          business.unknown ||
                          business.blocked ||
                          business.backup
                        : evidence.misses
                    )
                  ? 'warning.main'
                  : 'text.primary'
          }
        >
          {stale
            ? '等待内核更新连接'
            : business
              ? businessLabel(business)
              : evidenceLabel(evidence)}
        </Typography>
      </Typography>
      {!stale && latest && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ overflowWrap: 'anywhere' }}
        >
          最近建立 {latest}
        </Typography>
      )}
      {issue && group?.type === 'Selector' && outbound && (
        <Button size="small" onClick={() => select(group.name, outbound)}>
          恢复本线住宅代理
        </Button>
      )}
    </Stack>
  )
}
