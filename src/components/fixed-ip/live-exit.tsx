import { Button } from '@mui/material'
import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { useProxiesData } from '@/providers/app-data-context'
import { useBi } from '@/services/anchor-i18n'
import { type FixedIpConfig, type FixedIpRouteProfile } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { endpointAddress } from '@/utils/connection-route'

import {
  blockedRoute,
  entryMatchesTarget,
  exitSampleKey,
  probeFor,
  sampleExit,
  sampleEntry,
  useSampleExpired,
  useExitRoutes,
  useExitSample,
  useLinePath,
} from './line-status'
import { useExitReference } from './use-exit-reference'

export function LivePath({
  line,
  recorded,
}: {
  line: FixedIpRouteProfile
  recorded?: string
}) {
  const { masked } = useRoutePrivacy()
  const bi = useBi()
  const { entry, blocked } = useLinePath(line)
  if (blocked && !recorded)
    return (
      <>
        {bi(
          '当前入口不可用 · 连接记录仍保留',
          'Current transit unavailable · Connection record kept',
        )}
      </>
    )
  if (masked)
    return (
      <>
        {entry ? bi('订阅中转 → ', 'Transit → ') : ''}
        {line.skipVpsHop
          ? bi('住宅出口', 'Residential exit')
          : bi('VPS → 住宅出口', 'VPS → Residential exit')}
      </>
    )
  return (
    <>
      {[
        recorded
          ? bi(`连接记录 ${recorded}`, `Recorded ${recorded}`)
          : entry
            ? bi(`当前策略 ${entry}`, `Active ${entry}`)
            : undefined,
        line.skipVpsHop ? undefined : 'VPS ' + endpointAddress(line.vps),
        bi('住宅 ', 'Residential ') + endpointAddress(line.residential),
      ]
        .filter(Boolean)
        .join(' → ')}
    </>
  )
}

export function ExitLabel({
  line,
  outbound,
  action = false,
  recorded,
}: {
  line?: FixedIpRouteProfile
  outbound?: string
  action?: boolean
  recorded?: string
}) {
  const bi = useBi()
  const reference = useExitReference(line)
  const {
    data,
    error,
    available,
    blocked,
    isValidating,
    mutate,
    sampledTarget,
  } = useExitSample(probeFor(line, outbound))
  const sample =
    !line || data?.expectedIp === line.residential.server.trim()
      ? data
      : undefined
  const time = sample && new Date(sample.checkedAt).toLocaleTimeString()
  const expired = useSampleExpired(sample?.checkedAt)
  const { proxyView } = useProxiesData()
  const { masked } = useRoutePrivacy()
  if (recorded && !entryMatchesTarget(recorded, sampledTarget, proxyView))
    return (
      <span className="flight-warning">
        {bi('旧连接 · 出口未核实', 'Previous connection · Unverified exit')}
      </span>
    )
  if (blocked)
    return (
      <span className="flight-warning">
        {bi('已阻止直连', 'Direct blocked')}
      </span>
    )
  if (!line && (!outbound || /^REJECT(-DROP)?$/i.test(outbound)))
    return (
      <span>
        {outbound ? bi('无出口', 'No exit') : bi('路径未知', 'Unknown path')}
      </span>
    )
  return (
    <>
      <span
        className="exit-reading"
        data-verified={
          !!sample?.confirmed &&
          !expired &&
          !isValidating &&
          (!line ||
            (reference.ready &&
              (reference.ip ? reference.ip === sample.exitIp : sample.matched)))
        }
        title={
          sample
            ? bi(`本次探测的公网 IP · ${time}`, `Probed public IP · ${time}`)
            : error
              ? bi(
                  '检测失败，请检查规则模式和线路可用性',
                  'Probe failed; check Rule mode and line connectivity',
                )
              : bi(
                  '仅通过所选路径访问外部 IP 查询服务',
                  'Queries external IP endpoints only through the selected path',
                )
        }
      >
        {isValidating
          ? bi('正在检测…', 'Probing…')
          : error
            ? bi('检测失败', 'Probe failed')
            : sample
              ? (expired
                  ? bi('历史检测 ', 'Stale ')
                  : !sample.confirmed
                    ? bi('单源待核 ', 'Single-source ')
                    : bi('线路实测 ', 'Probed ')) +
                (masked ? '••••••' : sample.exitIp)
              : available
                ? bi('公网 IP 未测', 'Exit IP unprobed')
                : bi('暂不可测', 'Unavailable')}
        {sample && <small> · {time}</small>}
      </span>
      {action && available && (
        <Button
          size="small"
          disabled={isValidating}
          onClick={() => void mutate().catch(() => {})}
        >
          {sample ? bi('重新检测', 'Re-probe') : bi('实测出口 IP', 'Probe Exit IP')}
        </Button>
      )}
    </>
  )
}

export function VerifyExits({
  targets,
}: {
  targets: Map<string, FixedIpRouteProfile | undefined>
}) {
  const bi = useBi()
  const { data: config } = useSWR<FixedIpConfig>('getFixedIpConfig', null)
  const { data: routes } = useExitRoutes()
  const { proxyView } = useProxiesData()
  const { mutate } = useSWRConfig()
  const [running, setRunning] = useState(false)
  const requests = [...targets].flatMap(([outbound, line]) => {
    if (blockedRoute(routes, outbound, proxyView)) return []
    if (!line?.localPort && !routes?.targets.includes(outbound)) return []
    const probe = { ...probeFor(line, outbound), outbound }
    const key = exitSampleKey(
      config,
      probe,
      routes?.revision,
      sampleEntry(outbound, routes, proxyView),
    )
    return key ? [{ key, probe }] : []
  })
  const verify = async () => {
    setRunning(true)
    let failed = 0
    try {
      const queue = [...requests]
      const run = async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const result = await mutate(
            job.key,
            sampleExit(
              job.probe.port,
              job.probe.outbound,
              routes?.revision,
              undefined,
              job.key[6],
            ),
            { revalidate: false },
          )
          if (!result || 'error' in result) failed++
        }
      }
      await Promise.all([run(), run(), run()])
      if (failed)
        showNotice.warning(
          bi(
            `${failed} 条出口检测失败，请检查规则模式和线路可用性`,
            `${failed} exit probe(s) failed; check Rule mode and line health`,
          ),
        )
      else
        showNotice.success(
          bi(
            `已实测 ${requests.length} 条出口，结果按线路共享`,
            `Probed ${requests.length} exit(s); results are shared per line`,
          ),
        )
    } finally {
      setRunning(false)
    }
  }
  if (!requests.length && !running) return null
  return (
    <Button
      size="small"
      loading={running}
      title={bi(
        '通过各条活动路径访问外部 IP 查询服务，结果仅代表本次探测',
        'Queries external IP endpoints via each active path for this probe only',
      )}
      onClick={() => void verify()}
    >
      {bi(`实测 ${requests.length} 个出口`, `Probe ${requests.length} Exits`)}
    </Button>
  )
}
