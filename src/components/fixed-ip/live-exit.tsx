import { Button } from '@mui/material'
import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { useProxiesData } from '@/providers/app-data-context'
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
  const { entry, blocked } = useLinePath(line)
  if (blocked && !recorded) return <>当前入口不可用 · 连接记录仍保留</>
  if (masked)
    return (
      <>
        {entry ? '订阅中转 → ' : ''}
        {line.skipVpsHop ? '住宅出口' : 'VPS → 住宅出口'}
      </>
    )
  return (
    <>
      {[
        recorded
          ? '连接记录 ' + recorded
          : entry
            ? '当前策略 ' + entry
            : undefined,
        line.skipVpsHop ? undefined : 'VPS ' + endpointAddress(line.vps),
        '住宅 ' + endpointAddress(line.residential),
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
    return <span className="flight-warning">旧连接 · 出口未核实</span>
  if (blocked) return <span className="flight-warning">已阻止直连</span>
  if (!line && (!outbound || /^REJECT(-DROP)?$/i.test(outbound)))
    return <span>{outbound ? '无出口' : '路径未知'}</span>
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
            ? '本次探测的公网 IP · ' + time
            : error
              ? '检测失败，请检查规则模式和线路可用性'
              : '仅通过所选路径访问外部 IP 查询服务'
        }
      >
        {isValidating
          ? '正在检测…'
          : error
            ? '检测失败'
            : sample
              ? (expired
                  ? '历史检测 '
                  : !sample.confirmed
                    ? '单源待核 '
                    : '线路实测 ') + (masked ? '••••••' : sample.exitIp)
              : available
                ? '公网 IP 未测'
                : '暂不可测'}
        {sample && <small> · {time}</small>}
      </span>
      {action && available && (
        <Button
          size="small"
          disabled={isValidating}
          onClick={() => void mutate().catch(() => {})}
        >
          {sample ? '重新检测' : '实测出口 IP'}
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
          failed + ' 条出口检测失败，请检查规则模式和线路可用性',
        )
      else
        showNotice.success(
          '已实测 ' + requests.length + ' 条出口，结果按线路共享',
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
      title="通过各条活动路径访问外部 IP 查询服务，结果仅代表本次探测"
      onClick={() => void verify()}
    >
      实测 {requests.length} 个出口
    </Button>
  )
}
