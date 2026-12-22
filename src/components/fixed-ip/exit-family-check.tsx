import { Button, Stack, Typography } from '@mui/material'
import useSWR from 'swr'
import useSWRMutation from 'swr/mutation'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { useBi } from '@/services/anchor-i18n'
import { getFixedIpConfig, getFixedIpDiagnostics } from '@/services/cmds'

import { sampleExit, useExitTarget, useSampleExpired } from './line-status'

function useFamilyCheck(
  target: ReturnType<typeof useExitTarget>,
  family: 4 | 6,
) {
  const { key, outbound, routes } = target
  const familyKey = key ? [...key, family] : null
  const { data } = useSWR<Awaited<ReturnType<typeof sampleExit>>>(
    familyKey,
    null,
  )
  const { trigger, isMutating } = useSWRMutation(
    familyKey,
    () => sampleExit(key?.[2], outbound, routes?.revision, family, key?.[6]),
    { populateCache: true, revalidate: false },
  )
  return { data, trigger, isMutating }
}

function FamilyReading({
  family,
  check,
}: {
  family: 4 | 6
  check: ReturnType<typeof useFamilyCheck>
}) {
  const biLocal = useBi()
  const { data, isMutating } = check
  const { masked } = useRoutePrivacy()
  const expired = useSampleExpired(data?.checkedAt)
  const failed = data && 'error' in data
  return (
    <Typography
      component="div"
      variant="body2"
      color={failed ? 'warning.main' : 'text.primary'}
      sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}
    >
      <b>IPv{family}</b>
      {expired && !isMutating ? biLocal(' 历史检测', ' Stale') : ''}{' '}
      {isMutating
        ? biLocal('检测中…', 'Probing…')
        : !data
          ? biLocal('未测', 'Untested')
          : failed
            ? biLocal('未取得地址', 'Unavailable')
            : masked
              ? '••••••'
              : data.exitIp}
      {data && !isMutating && (
        <Typography component="span" variant="caption" color="text.secondary">
          {' · '}
          {new Date(data.checkedAt).toLocaleTimeString()}
        </Typography>
      )}
    </Typography>
  )
}

export function ExitFamilyCheck({ profileId }: { profileId?: string }) {
  const biLocal = useBi()
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const { data: diagnostics } = useSWR(
    'getFixedIpDiagnostics',
    getFixedIpDiagnostics,
    { refreshInterval: 15000 },
  )
  const line = profileId
    ? config?.extraProfiles.find((p) => p.id === profileId)
    : config
  const target = useExitTarget({ profileId, port: line?.localPort })
  const ipv4 = useFamilyCheck(target, 4)
  const ipv6 = useFamilyCheck(target, 6)
  const checking = ipv4.isMutating || ipv6.isMutating
  const hasResults = !!(ipv4.data || ipv6.data || checking)
  const verify = () => {
    if (!target.key || checking) return
    void Promise.allSettled([ipv4.trigger(), ipv6.trigger()])
  }
  if (!config?.enabled || !line?.enabled) return null
  const v6 = diagnostics && !diagnostics.ipv6Disabled
  const unknown = v6 && (!ipv6.data || 'error' in ipv6.data)
  return (
    <div aria-live="polite">
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        useFlexGap
      >
        <Typography
          variant="body2"
          color={unknown ? 'warning.main' : 'text.secondary'}
        >
          {!diagnostics
            ? biLocal('读取 IPv6 状态…', 'Checking IPv6 status…')
            : v6
              ? unknown
                ? biLocal('IPv6 已开 · 出口待核对', 'IPv6 On · Exit unverified')
                : biLocal('IPv6 已开', 'IPv6 On')
              : biLocal('内核 IPv6 已关', 'Core IPv6 Off')}
        </Typography>
        <Button
          variant="text"
          size="small"
          loading={checking}
          disabled={!target.key}
          title={biLocal(
            '沿这条专线分别访问 ipify 的 IPv4、IPv6 查询服务',
            'Probes ipify IPv4 and IPv6 endpoints separately through this line',
          )}
          onClick={verify}
        >
          {hasResults
            ? biLocal('重测双栈', 'Re-probe Dual-Stack')
            : biLocal('实测 IPv4 / IPv6', 'Probe IPv4 / IPv6')}
        </Button>
      </Stack>
      {hasResults && (
        <Stack spacing={0.5} sx={{ pt: 0.5 }}>
          <FamilyReading family={4} check={ipv4} />
          <FamilyReading family={6} check={ipv6} />
          <Typography variant="caption" color="text.secondary">
            {biLocal(
              '仅反映该专线访问 ipify 时的出口。未取得地址可能是线路或服务不可用，不能据此判定有无泄漏。',
              'Reflects only the exit seen by ipify on this line. Missing results may mean an unreachable endpoint and do not prove zero leaks.',
            )}
          </Typography>
        </Stack>
      )}
    </div>
  )
}
