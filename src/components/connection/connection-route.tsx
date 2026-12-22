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
import { bi, useBi } from '@/services/anchor-i18n'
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
  const biLocal = useBi()
  const { steps, sample, error, available, isValidating, mutate, blocked } =
    useLinePath(line)
  const expired = useSampleExpired(sample?.checkedAt)
  const { masked } = useRoutePrivacy()
  if (blocked)
    return (
      <>
        <RouteTrack
          blocked
          steps={[
            [biLocal('应用', 'App'), source || biLocal('应用连接', 'App connection')],
            ...steps.slice(1),
          ]}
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
            {biLocal(
              '当前入口无法安全中转，新连接已阻止。',
              'Current transit cannot relay safely; new connections are blocked.',
            )}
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
            {biLocal('重新选择入口', 'Reselect Transit')}
          </Button>
        </Box>
      </>
    )
  const detail = sample
    ? [
        new Date(sample.checkedAt).toLocaleTimeString(),
        !sample.confirmed
          ? biLocal('单一来源，尚未交叉确认', 'Single source, not cross-verified')
          : sample.matched
            ? biLocal('与配置 IP 一致', 'Matches configured IP')
            : sample.expectedIp.includes(':') ||
                /^\d+(\.\d+){3}$/.test(sample.expectedIp)
              ? biLocal(
                  '与代理地址不同，请核对服务商出口',
                  'Differs from proxy host; verify provider exit',
                )
              : biLocal(
                  '代理域名与公网 IP 无法直接比较',
                  'Proxy domain cannot be directly compared to public IP',
                ),
      ].join(' · ')
    : error
      ? biLocal(
          '检测失败，请检查规则模式和专线',
          'Probe failed; check Rule mode and line',
        )
      : available
        ? biLocal(
            '将通过这条专线访问外部 IP 查询服务',
            'Probes external IP endpoints through this line',
          )
        : biLocal('线路正在更新，暂不可测', 'Line updating; probe unavailable')
  return (
    <>
      <RouteTrack
        steps={[
          [biLocal('应用', 'App'), source || biLocal('应用连接', 'App connection')],
          ...steps.slice(1),
        ]}
      />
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
                  ? biLocal('上次线路检测 · ', 'Last probe · ')
                  : sample.confirmed
                    ? biLocal('当前专线实测 IP · ', 'Probed exit IP · ')
                    : biLocal('待核对 IP · ', 'Unconfirmed IP · ')) +
                (masked ? '••••••' : sample.exitIp)
              : biLocal('公网 IP 未确认', 'Public IP unverified')}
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
          {sample ? biLocal('重新检测', 'Re-probe') : biLocal('实测专线 IP', 'Probe Line IP')}
        </Button>
      </Box>
    </>
  )
}

const explainRule = ({ metadata, rule, rulePayload }: IConnectionsItem) => {
  const port = connectionPort(metadata)
  if (port)
    return bi(`通过独立端口 ${port} 接入`, `Entered via dedicated port ${port}`)
  if (!rule) return bi('内核未返回匹配规则', 'Core did not return a matched rule')
  const details = rulePayload ? ' · ' + rulePayload : ''
  switch (rule.toLowerCase()) {
    case 'match':
      return bi(
        '未命中更具体的规则，使用默认策略',
        'No specific rule matched; using default policy',
      )
    case 'domainsuffix':
      return bi('命中域名后缀', 'Matched domain suffix') + details
    case 'domain':
      return bi('命中域名规则', 'Matched domain rule') + details
    case 'processname':
      return bi('命中进程规则', 'Matched process rule') + details
    default:
      return bi('命中 ', 'Matched ') + rule + details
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
  const biLocal = useBi()
  const outbound = connectionOutbound(row.chains)
  if (!outbound)
    return (
      <Typography variant="body2">
        {biLocal('内核未提供出站路径', 'Core provided no outbound path')}
      </Typography>
    )
  const inner = row.metadata.type === 'Inner'
  const direct = outbound.toUpperCase() === 'DIRECT'
  const rejected = /^REJECT(-DROP)?$/i.test(outbound)
  const policies = row.chains.filter((hop) => hop !== outbound).reverse()
  const steps = [
    [
      inner ? biLocal('来源', 'Source') : biLocal('应用', 'App'),
      source || biLocal('本机', 'Local'),
    ],
    ...policies.map((hop, index) => [
      biLocal(`策略 ${index + 1}`, `Policy ${index + 1}`),
      hop.replace(
        /^AnchorIP_Auto_([A-Z]{2})$/,
        (_, code: string) =>
          regionLabel(code) + biLocal('自动优选', ' Auto'),
      ),
    ]),
    [
      inner
        ? biLocal('中转节点', 'Transit')
        : rejected
          ? biLocal('拦截', 'Blocked')
          : biLocal('出站', 'Outbound'),
      direct ? biLocal('本地直连', 'Direct') : outbound,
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
  const biLocal = useBi()
  const { matched, configured, historical, note } = route
  const { masked } = useRoutePrivacy()
  const line = matched ?? historical ?? configured
  const entry = recordedEntry(row.chains)
  const steps = line ? configuredPath(line) : []
  if (line && !configured)
    steps[0] = [
      biLocal('应用', 'App'),
      source || biLocal('应用连接', 'App connection'),
    ]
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
        {masked
          ? biLocal('匹配规则 · ', 'Matched rule · ') +
            (row.rule || biLocal('未知', 'Unknown'))
          : explainRule(row)}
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
              ? biLocal('已命中 · ', 'Matched · ')
              : historical
                ? biLocal('历史住宅代理记录 · ', 'Historical residential record · ')
                : biLocal('配置参考 · ', 'Configured binding · ')}
            {line.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {entry
              ? biLocal(
                  `连接建立时入口 · ${masked ? '••••••' : entry}。`,
                  `Entry at connect time · ${masked ? '••••••' : entry}. `,
                )
              : line.useThreeHop && !configured
                ? biLocal(
                    '内核未记录此连接建立时的入口。',
                    'Core did not record the entry node for this connection. ',
                  )
                : ''}
            {historical
              ? biLocal(
                  '连接已关闭。下方仅保留当时命中的同名专线配置，后续新检测不会覆盖此历史连接。',
                  'Connection closed. Only the line config matched at that time is shown; later probes will not overwrite this history.',
                )
              : matched
                ? biLocal(
                    '下方为当前配置，专线实测仅代表该次采样时的路径。',
                    'Current line config shown below; exit probes reflect the path at probe time.',
                  )
                : biLocal(
                    '以下是当前绑定配置，无法确认此连接使用了该出口。',
                    'Configured binding shown below; cannot confirm this connection used that exit.',
                  )}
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
