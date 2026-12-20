import { Box, Button, Typography } from '@mui/material'
import { useNavigate } from 'react-router'

import {
  configuredPath,
  useLinePath,
  useSampleExpired,
} from '@/components/fixed-ip/line-status'
import { ExitLabel } from '@/components/fixed-ip/live-exit'
import { RouteTrack } from '@/components/home/route-track'
import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import type { FixedIpRouteProfile } from '@/services/cmds'
import {
  connectionOutbound,
  connectionPort,
  recordedEntry,
  type routeForConnection,
} from '@/utils/connection-route'
import { regionLabel } from '@/utils/proxy-region'

function ActivePath({
  line,
  source,
}: {
  line: FixedIpRouteProfile
  source: string
}) {
  const navigate = useNavigate()
  const { steps, sample, error, available, isValidating, mutate, blocked } =
    useLinePath(line)
  const expired = useSampleExpired(sample?.checkedAt)
  const { masked } = useRoutePrivacy()
  if (blocked)
    return (
      <>
        <RouteTrack
          blocked
          steps={[['应用', source || '应用连接'], ...steps.slice(1)]}
        />
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1,
          }}
        >
          <Typography variant="body2" color="warning.main">
            当前入口无法安全中转，新连接已阻止。
          </Typography>
          <Button
            size="small"
            onClick={() =>
              void navigate(
                line.id === 'main'
                  ? '/fixed-ip?step=airport'
                  : '/fixed-ip?tab=multi',
              )
            }
          >
            重新选择入口
          </Button>
        </Box>
      </>
    )
  const detail = sample
    ? [
        new Date(sample.checkedAt).toLocaleTimeString(),
        !sample.confirmed
          ? '单一来源，尚未交叉确认'
          : sample.matched
            ? '与配置 IP 一致'
            : sample.expectedIp.includes(':') ||
                /^\d+(\.\d+){3}$/.test(sample.expectedIp)
              ? '与代理地址不同，请核对服务商出口'
              : '代理域名与公网 IP 无法直接比较',
      ].join(' · ')
    : error
      ? '检测失败，请检查规则模式和专线'
      : available
        ? '将通过这条专线访问外部 IP 查询服务'
        : '线路正在更新，暂不可测'
  return (
    <>
      <RouteTrack steps={[['应用', source || '应用连接'], ...steps.slice(1)]} />
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1,
          borderTop: '1px solid',
          borderColor: 'divider',
          pt: 1,
        }}
      >
        <Box sx={{ flex: '1 1 190px' }}>
          <Typography
            variant="body2"
            sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
            aria-live="polite"
          >
            {sample
              ? (expired
                  ? '上次线路检测 · '
                  : sample.confirmed
                    ? '当前专线实测 IP · '
                    : '待核对 IP · ') + (masked ? '••••••' : sample.exitIp)
              : '公网 IP 未确认'}
          </Typography>
          <Typography
            variant="caption"
            color={error ? 'error' : 'text.secondary'}
          >
            {detail}
          </Typography>
        </Box>
        <Button
          size="small"
          variant="outlined"
          disabled={!available}
          loading={isValidating}
          onClick={() => void mutate().catch(() => {})}
        >
          {sample ? '重新检测' : '实测专线 IP'}
        </Button>
      </Box>
    </>
  )
}

const explainRule = ({ metadata, rule, rulePayload }: IConnectionsItem) => {
  const port = connectionPort(metadata)
  if (port) return '通过独立端口 ' + port + ' 接入'
  if (!rule) return '内核未返回匹配规则'
  const details = rulePayload ? ' · ' + rulePayload : ''
  switch (rule.toLowerCase()) {
    case 'match':
      return '未命中更具体的规则，使用默认策略'
    case 'domainsuffix':
      return '命中域名后缀' + details
    case 'domain':
      return '命中域名规则' + details
    case 'processname':
      return '命中进程规则' + details
    default:
      return '命中 ' + rule + details
  }
}

function RecordedPath({
  row,
  source,
  closed,
}: {
  row: IConnectionsItem
  source: string
  closed: boolean
}) {
  const outbound = connectionOutbound(row.chains)
  if (!outbound)
    return <Typography variant="body2">内核未提供出站路径</Typography>
  const inner = row.metadata.type === 'Inner'
  const direct = outbound.toUpperCase() === 'DIRECT'
  const rejected = /^REJECT(-DROP)?$/i.test(outbound)
  const policies = row.chains.filter((hop) => hop !== outbound).reverse()
  const steps = [
    [inner ? '来源' : '应用', source || '本机'],
    ...policies.map((hop, index) => [
      '策略 ' + (index + 1),
      hop.replace(
        /^AnchorIP_Auto_([A-Z]{2})$/,
        (_, code: string) => regionLabel(code) + '自动优选',
      ),
    ]),
    [
      inner ? '中转节点' : rejected ? '拦截' : '出站',
      direct ? '本地直连' : outbound,
    ],
  ]
  return (
    <>
      <RouteTrack steps={steps} />
      {!closed && !rejected && !inner && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1,
            borderTop: '1px solid',
            borderColor: 'divider',
            pt: 1,
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          <ExitLabel outbound={outbound} action />
        </Box>
      )}
    </>
  )
}

export function ConnectionRoute({
  route,
  row,
  closed,
  source,
}: {
  route: ReturnType<typeof routeForConnection>
  row: IConnectionsItem
  closed: boolean
  source: string
}) {
  const { matched, configured, historical, note } = route
  const { masked } = useRoutePrivacy()
  const line = matched ?? historical ?? configured
  const entry = recordedEntry(row.chains)
  const steps = line ? configuredPath(line) : []
  if (line && !configured) steps[0] = ['应用', source || '应用连接']
  return (
    <Box
      sx={{
        mb: 1,
        minWidth: 0,
        overflowWrap: 'anywhere',
        color: 'text.primary',
        '& .station strong': {
          whiteSpace: 'normal',
          overflowWrap: 'anywhere',
          fontSize: 13,
        },
        '& .route-track': {
          pb: 1.5,
          flexWrap: 'nowrap',
          overflowX: 'auto',
          userSelect: 'text',
        },
        '& .station': { minWidth: 88 },
      }}
    >
      <Typography
        variant="body2"
        color="text.secondary"
        title={
          !masked && row.rulePayload
            ? row.rule + '(' + row.rulePayload + ')'
            : row.rule
        }
        sx={{ userSelect: 'text' }}
      >
        {masked ? '匹配规则 · ' + (row.rule || '未知') : explainRule(row)}
      </Typography>
      {!matched && !historical && (
        <RecordedPath row={row} source={source} closed={closed} />
      )}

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
            {entry
              ? '连接建立时入口 · ' + (masked ? '••••••' : entry) + '。'
              : line.useThreeHop && !configured
                ? '内核未记录此连接建立时的入口。'
                : ''}
            {historical
              ? '连接已关闭。下方是同名专线的当前配置，历史地址可能不同。'
              : matched
                ? '下方为当前配置，专线实测仅代表检测时的路径。'
                : '以下是当前配置，无法确认此连接使用了该出口。'}
          </Typography>
          {matched ? (
            <ActivePath line={matched} source={source} />
          ) : (
            <RouteTrack steps={steps} />
          )}
        </>
      )}
    </Box>
  )
}
