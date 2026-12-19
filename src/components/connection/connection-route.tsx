import { Box, Button, Typography } from '@mui/material'
import { useNavigate } from 'react-router'

import {
  configuredPath,
  useExitSample,
} from '@/components/fixed-ip/line-status'
import { RouteTrack } from '@/components/home/route-track'
import type { FixedIpRouteProfile } from '@/services/cmds'
import type { routeForConnection } from '@/utils/connection-route'

function ExitCheck({ line }: { line: FixedIpRouteProfile }) {
  const navigate = useNavigate()
  const port = line.localPort
  const primary = line.id === 'main'
  const {
    data,
    error,
    isValidating,
    mutate: check,
  } = useExitSample({ port, profileId: primary ? undefined : line.id })
  const sample =
    data?.expectedIp === line.residential.server.trim() ? data : undefined
  const canCheck = !!port || (primary && line.presetIds.includes('ipcheck'))
  const isIpAddress =
    sample &&
    (/^\d+\.\d+\.\d+\.\d+$/.test(sample.expectedIp) ||
      sample.expectedIp.includes(':'))
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 1,
        alignItems: 'center',
        justifyContent: 'space-between',
        borderTop: '1px solid',
        borderColor: 'divider',
        pt: 1,
      }}
    >
      <Box sx={{ flex: '1 1 190px', overflowWrap: 'anywhere' }}>
        <Typography
          variant="body2"
          sx={{ fontWeight: 600 }}
          color={error && canCheck ? 'error' : 'text.primary'}
          aria-live="polite"
        >
          {!canCheck
            ? '尚未检测公网出口'
            : error
              ? '检测失败，出口未确认'
              : sample
                ? (port ? '上次专线出口 ' : '上次默认分流出口 ') + sample.exitIp
                : '公网出口待检测'}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {!canCheck
            ? '为此专线设置独立端口后即可单独检测。'
            : error
              ? '请检查线路和端口后重试。'
              : sample
                ? [
                    new Date(sample.checkedAt).toLocaleString(),
                    sample.matched
                      ? '与配置 IP 一致'
                      : isIpAddress
                        ? '与代理地址不同，请核对服务商提供的出口'
                        : '代理域名与出口 IP 不能直接比较',
                  ].join(' · ')
                : port
                  ? '通过端口 ' + port + ' 查询公网 IP。'
                  : '按当前分流规则查询，可能经过其他线路。'}
        </Typography>
      </Box>
      {canCheck ? (
        <Button
          size="small"
          variant="outlined"
          loading={isValidating}
          onClick={() => void check().catch(() => {})}
        >
          {port ? '检测专线出口' : '检测默认出口'}
        </Button>
      ) : (
        <Button
          size="small"
          onClick={() =>
            void navigate(
              primary ? '/fixed-ip?step=airport' : '/fixed-ip?tab=multi',
            )
          }
        >
          设置独立端口
        </Button>
      )}
      {canCheck && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ width: '100%' }}
        >
          {port
            ? '通过独立端口访问外部 IP 查询服务，结果仅代表本次检测。'
            : '通过默认规则访问外部 IP 查询服务，结果不代表这条应用连接。'}
        </Typography>
      )}
    </Box>
  )
}

export function ConnectionRoute({
  route,
  source,
}: {
  route: ReturnType<typeof routeForConnection>
  source: string
}) {
  const { matched, configured, historical, note } = route
  const line = matched ?? historical ?? configured
  if (!line && !note) return null
  const steps = line ? configuredPath(line) : []
  if (line && !configured) steps[0] = ['应用', source || '应用连接']
  return (
    <Box sx={{ my: 1, overflowWrap: 'anywhere', color: 'text.primary' }}>
      {note && (
        <Typography
          variant="body2"
          color={configured ? 'warning.main' : 'text.secondary'}
        >
          {note}
        </Typography>
      )}
      {line && (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {matched
              ? '已命中 · '
              : historical
                ? '历史住宅代理记录 · '
                : '配置参考 · '}
            {line.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {historical
              ? '连接已关闭。下方是同名专线的当前配置，历史地址可能不同。'
              : matched
                ? '以下各跳取自当前配置，公网出口需单独检测。'
                : '以下是当前配置，无法确认此连接使用了该出口。'}
          </Typography>
          <Box
            sx={{
              '& .station strong': {
                whiteSpace: 'normal',
                overflowWrap: 'anywhere',
                fontSize: 13,
              },
              '& .route-track': { pb: 1.5, flexWrap: 'nowrap' },
            }}
          >
            <RouteTrack steps={steps} />
          </Box>
          {matched && <ExitCheck line={matched} />}
        </>
      )}
    </Box>
  )
}
