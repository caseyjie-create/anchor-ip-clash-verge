import { ShieldOutlined } from '@mui/icons-material'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
} from '@mui/material'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR, { useSWRConfig } from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import {
  diagnoseFixedIpChain,
  getFixedIpDiagnostics,
  type FixedIpChainReport,
  type FixedIpRouteProfile,
} from '@/services/cmds'

import { protectionLabel } from './line-evidence'
import {
  probeFor,
  useExitTarget,
  useSampleExpired,
  type useLineVerdict,
} from './line-status'
import type { protectedApps } from './protection-scope'
import './protection-check.scss'

type Tone = 'ok' | 'warn' | 'bad' | 'neutral'
interface Props {
  line: FixedIpRouteProfile
  apps: ReturnType<typeof protectedApps>
  entry?: string
  verdict: ReturnType<typeof useLineVerdict>
  openApp: (name?: string) => void
}

function CheckRow({
  title,
  detail,
  tone,
  action,
  go,
}: {
  title: string
  detail: string
  tone: Tone
  action?: string
  go?: () => void
}) {
  return (
    <div className="protect-row" data-tone={tone}>
      <strong>{title}</strong>
      <span>{detail}</span>
      {go && (
        <Button size="small" onClick={go}>
          {action}
        </Button>
      )}
    </div>
  )
}

export function ProtectionCheck({
  line,
  apps,
  entry,
  verdict,
  openApp,
}: Props) {
  const navigate = useNavigate()
  const { mutate } = useSWRConfig()
  const { masked } = useRoutePrivacy()
  const { key, routes, blocked } = useExitTarget(probeFor(line))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<{
    id: string
    report?: FixedIpChainReport
    time: number
  }>()
  const {
    data: environment,
    error,
    mutate: refresh,
  } = useSWR(open ? 'getFixedIpDiagnostics' : null, getFixedIpDiagnostics, {
    revalidateOnFocus: true,
  })
  const id = JSON.stringify([line.id, key, entry])
  const current = last?.id === id ? last : undefined
  const expired = useSampleExpired(current?.time)
  const report = current?.report
  const jump = report?.stages.find((s) => s.id === 'vps_jump')
  const intel = report?.exitIntel
  const failed = !!current && !report
  const changed = !!last && !current
  const unavailable =
    blocked ||
    !key ||
    !routes ||
    (line.useThreeHop &&
      !routes.dialers[routes.dialers[verdict.outbound ?? '']])
  const run = async () => {
    if (busy) return
    if (open) void refresh().catch(() => {})
    setOpen(true)
    setLast(undefined)
    if (unavailable || !key || !routes) return
    setBusy(true)
    try {
      const result = await diagnoseFixedIpChain(line.id, routes.revision)
      const exit = result.exitIntel
      const checkedAt = Date.now()
      setLast({ id, report: result, time: checkedAt })
      await mutate(
        key,
        exit
          ? {
              exitIp: exit.exitIp,
              expectedIp: exit.expectedIp,
              matched: exit.ipMatched,
              latencyMs: exit.latencyMs,
              endpoint: exit.provider,
              location: [exit.country, exit.city].filter(Boolean).join(' · '),
              checkedAt,
            }
          : { error: result.summary, checkedAt },
        { revalidate: false },
      )
    } catch {
      setLast({ id, time: Date.now() })
      await mutate(
        key,
        { error: '专线检测失败', checkedAt: Date.now() },
        { revalidate: false },
      )
    } finally {
      setBusy(false)
    }
  }
  const setup = (step: string) =>
    void navigate(
      line.id === 'main' ? '/fixed-ip?step=' + step : '/fixed-ip?tab=multi',
    )
  const settings = () => void navigate('/settings')
  const pending = busy
    ? '正在核对…'
    : changed
      ? '线路已变更，请重新检查'
      : unavailable
        ? '当前路径不可测'
        : failed
          ? '检测失败，请检查规则模式和线路设置'
          : '等待验证'
  const hasDns = environment?.dnsEnabled && environment.dnsIntercept
  const env = error ? undefined : environment
  const strict = line.failClosed && !line.backupProfileId
  const warning = report?.stages.find(
    (stage) => stage.id === 'exit_purity',
  )?.hint
  return (
    <>
      <Button
        size="small"
        startIcon={<ShieldOutlined />}
        variant="outlined"
        onClick={() => void run()}
        disabled={busy && !open}
        title="核对活动连接与 DNS、IPv6 配置，并通过此专线访问外部 IP 查询服务"
      >
        固定 IP 保护检查
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="protect-title"
      >
        <DialogTitle id="protect-title">
          固定 IP 保护检查 · {line.name}
        </DialogTitle>
        {busy && <LinearProgress />}
        <DialogContent dividers>
          <div className="protect-report">
            <p role="status">
              {busy
                ? '正在通过所选专线验证公网出口…'
                : changed
                  ? pending
                  : current
                    ? '检测于 ' +
                      new Date(current.time).toLocaleTimeString() +
                      (expired ? ' · 建议复测' : '')
                    : '本次只检查本机状态，未发起出口查询。'}
            </p>
            <CheckRow
              title="订阅入口"
              tone={
                blocked
                  ? 'bad'
                  : !line.useThreeHop
                    ? 'neutral'
                    : unavailable
                      ? 'warn'
                      : intel
                        ? 'ok'
                        : 'neutral'
              }
              detail={
                !line.useThreeHop
                  ? '两跳 · 本机直连 VPS'
                  : blocked
                    ? '入口已阻断'
                    : unavailable
                      ? '缺少可验证的中转路径'
                      : masked
                        ? '已配置订阅中转'
                        : entry || '等待节点状态'
              }
              action="选择入口"
              go={() =>
                line.id === 'main'
                  ? void navigate('/proxies?purpose=entry')
                  : setup('airport')
              }
            />
            <CheckRow
              title="跳板 VPS"
              tone={
                jump?.status === 'failed'
                  ? 'bad'
                  : jump?.status === 'ok' || (line.useThreeHop && intel)
                    ? 'ok'
                    : 'neutral'
              }
              detail={
                line.useThreeHop && intel
                  ? '整条专线可达，未单独直连跳板'
                  : jump?.status === 'ok'
                    ? '连接成功'
                    : jump?.status === 'failed'
                      ? '未能连接跳板'
                      : report
                        ? '未能验证整条路径'
                        : pending
              }
              action="检查配置"
              go={() => setup('vps')}
            />
            <CheckRow
              title="住宅出口"
              tone={
                expired || warning
                  ? 'warn'
                  : intel?.ipMatched
                    ? 'ok'
                    : intel
                      ? 'warn'
                      : report || failed
                        ? 'bad'
                        : 'neutral'
              }
              detail={
                intel
                  ? (masked ? '已隐藏 IP' : intel.exitIp) +
                    ' · ' +
                    (warning ||
                      (intel.ipMatched ? '与配置一致' : '需核对服务商出口'))
                  : report
                    ? '未取得公网 IP'
                    : pending
              }
              action="出口设置"
              go={() => setup('residential')}
            />
            <CheckRow
              title="规则出站"
              tone={
                verdict.issue || (blocked && !verdict.fallback)
                  ? 'bad'
                  : verdict.policy.state === 'primary'
                    ? 'ok'
                    : 'warn'
              }
              detail={
                (blocked && !verdict.fallback
                  ? '中转已阻断，无法使用本线'
                  : verdict.policyText) +
                (verdict.fallback ? ' · 上方实测仅验证原专线' : '')
              }
              action="查看策略"
              go={() => void navigate('/proxies')}
            />
            <CheckRow
              title="断线保护"
              tone={strict ? 'ok' : 'warn'}
              detail={
                protectionLabel(line) +
                (strict ? ' · 断线阻断，未模拟断网' : ' · 断线时出口可能变化')
              }
              action="修改策略"
              go={() => setup('residential')}
            />
            <CheckRow
              title="DNS 接管"
              tone={!env ? 'neutral' : hasDns ? 'ok' : 'warn'}
              detail={
                !env || env.dnsEnabled == null
                  ? '未取得运行配置'
                  : hasDns
                    ? '内核 DNS 已开，已配置 TUN 接管'
                    : env.dnsEnabled
                      ? '内核 DNS 已开，未确认 TUN 接管'
                      : '内核 DNS 未启用'
              }
              action="系统设置"
              go={settings}
            />
            <CheckRow
              title="IPv6"
              tone={!env ? 'neutral' : env.ipv6Disabled ? 'ok' : 'warn'}
              detail={
                !env
                  ? '尚未取得配置'
                  : env.ipv6Disabled
                    ? '内核 IPv6 已关闭'
                    : '内核 IPv6 已开启，建议核对双栈出口'
              }
              action="系统设置"
              go={settings}
            />
            <h4>应用连接 · {apps.bound} 个整应用绑定</h4>
            {!apps.rows.length && (
              <CheckRow
                title="暂无记录"
                tone="neutral"
                detail="打开目标应用并建立新连接后再核对"
                go={() => openApp()}
                action="应用调度"
              />
            )}
            {apps.rows.map((app) => (
              <CheckRow
                key={app.name}
                title={app.name}
                tone={
                  app.other || app.backup || app.blocked || app.unknown
                    ? 'warn'
                    : app.total
                      ? 'ok'
                      : 'neutral'
                }
                detail={
                  app.total
                    ? [
                        app.hits + '/' + app.total + ' 命中本线',
                        app.backup && app.backup + ' 条按配置走备用',
                        app.other && app.other + ' 条走其他出口',
                        app.blocked && app.blocked + ' 条已拦截',
                        app.unknown && app.unknown + ' 条未确认',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : '已绑定，等待连接'
                }
                action="查看分流"
                go={() => openApp(app.name)}
              />
            ))}
            <p>
              应用按当前连接统计，出口 IP 由专线单独实测。DNS 与 IPv6
              只核对配置，不能据此排除泄漏。
            </p>
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>关闭</Button>
          <Button loading={busy} variant="contained" onClick={() => void run()}>
            重新检查
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
