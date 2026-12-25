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
import { useBi } from '@/services/anchor-i18n'
import {
  diagnoseFixedIpChain,
  getFixedIpDiagnostics,
  type FixedIpChainReport,
  type FixedIpRouteProfile,
} from '@/services/cmds'

import { protectionLabel } from './line-evidence'
import {
  entryDialerTarget,
  probeFor,
  useExitTarget,
  useSampleExpired,
  type useLineVerdict,
} from './line-status'
import { businessLabel, type protectedApps } from './protection-scope'
import { useExitReference } from './use-exit-reference'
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
  const bi = useBi()
  const { mutate } = useSWRConfig()
  const { masked } = useRoutePrivacy()
  const reference = useExitReference(line)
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
  const aligned =
    reference.ready &&
    (reference.ip ? reference.ip === intel?.exitIp : intel?.ipMatched)
  const failed = !!current && !report
  const changed = !!last && !current
  const unavailable =
    blocked ||
    !key ||
    !routes ||
    (line.useThreeHop && !entryDialerTarget(verdict.outbound, routes))
  const run = async () => {
    if (busy) return
    if (open) void refresh().catch(() => {})
    setOpen(true)
    setLast(undefined)
    if (unavailable || !key || !routes) return
    setBusy(true)
    const startedAt = Date.now()
    try {
      const result = await diagnoseFixedIpChain(line.id, routes.revision)
      const exit = result.exitIntel
      if (exit && (exit.sampledEntry ?? undefined) !== key[6])
        throw new Error('Entry changed')
      const checkedAt = Date.now()
      setLast({ id, report: result, time: checkedAt })
      await mutate(
        key,
        exit
          ? {
              exitIp: exit.exitIp,
              expectedIp: exit.expectedIp,
              matched: exit.ipMatched,
              confirmed: exit.confirmed,
              sampledEntry: exit.sampledEntry,
              latencyMs: exit.latencyMs,
              endpoint: exit.provider,
              location: [exit.country, exit.city].filter(Boolean).join(' · '),
              startedAt,
              checkedAt,
            }
          : { error: result.summary, startedAt, checkedAt },
        { revalidate: false },
      )
    } catch {
      setLast({ id, time: Date.now() })
      await mutate(
        key,
        { error: bi('专线检测失败', 'Line check failed'), startedAt, checkedAt: Date.now() },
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
    ? bi('正在核对…', 'Checking…')
    : changed
      ? bi('线路已变更，请重新检查', 'Route changed; run check again')
      : unavailable
        ? bi('当前路径不可测', 'Current path cannot be probed')
        : failed
          ? bi(
              '检测失败，请检查规则模式和线路设置',
              'Check failed; verify Rule mode and line settings',
            )
          : bi('等待验证', 'Waiting for check')
  const hasDns = environment?.dnsEnabled && environment.dnsIntercept
  const env = error ? undefined : environment
  const strict = line.failClosed && !line.backupProfileId
  const warning =
    !intel?.confirmed || (reference.ip && intel.purityGrade === 'mismatch')
      ? undefined
      : report?.stages.find((stage) => stage.id === 'exit_purity')?.hint
  return (
    <>
      <Button
        size="small"
        startIcon={<ShieldOutlined />}
        variant="outlined"
        onClick={() => void run()}
        disabled={busy && !open}
        title={bi(
          '核对活动连接与 DNS、IPv6 配置，并通过此专线访问外部 IP 查询服务',
          'Checks active connections, DNS/IPv6 settings, and probes external IP endpoints through this line',
        )}
      >
        {bi('固定 IP 保护检查', 'Protection Check')}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        fullWidth
        maxWidth="sm"
        aria-labelledby="protect-title"
      >
        <DialogTitle id="protect-title">
          {bi('固定 IP 保护检查', 'Fixed IP Protection Check')} · {line.name}
        </DialogTitle>
        {busy && <LinearProgress />}
        <DialogContent dividers>
          <div className="protect-report">
            <p role="status">
              {busy
                ? bi(
                    '正在通过所选专线验证公网出口…',
                    'Probing public exit through the selected line…',
                  )
                : changed
                  ? pending
                  : current
                    ? bi('检测于 ', 'Checked at ') +
                      new Date(current.time).toLocaleTimeString() +
                      (expired ? bi(' · 建议复测', ' · Re-probe recommended') : '')
                    : bi(
                        '本次只检查本机状态，未发起出口查询。',
                        'Only checked local status; no external exit probe was run.',
                      )}
            </p>
            <CheckRow
              title={bi('订阅入口', 'Transit Entry')}
              tone={
                blocked
                  ? 'bad'
                  : !line.useThreeHop
                    ? 'neutral'
                    : unavailable
                      ? 'warn'
                      : intel && !expired
                        ? 'ok'
                        : 'neutral'
              }
              detail={
                !line.useThreeHop
                  ? bi('两跳 · 本机直连 VPS', '2-hop · Direct to VPS')
                  : blocked
                    ? bi('入口已阻断', 'Transit blocked')
                    : unavailable
                      ? bi('缺少可验证的中转路径', 'No verifiable transit path')
                      : masked
                        ? bi('已配置订阅中转', 'Subscription transit configured')
                        : entry || bi('等待节点状态', 'Waiting for node status')
              }
              action={bi('选择入口', 'Select Transit')}
              go={() =>
                line.id === 'main'
                  ? void navigate('/proxies?purpose=entry')
                  : setup('airport')
              }
            />
            <CheckRow
              title={bi('跳板 VPS', 'Jump VPS')}
              tone={
                line.skipVpsHop
                  ? 'neutral'
                  : jump?.status === 'failed'
                    ? 'bad'
                    : !expired &&
                        (jump?.status === 'ok' || (line.useThreeHop && intel))
                      ? 'ok'
                      : 'neutral'
              }
              detail={
                line.skipVpsHop
                  ? bi('已跳过（免 VPS 极简两跳）', 'Skipped (No-VPS 2-hop mode)')
                  : line.useThreeHop && intel
                    ? bi(
                        '整条专线可达，未单独直连跳板',
                        'Full chain reachable; jump VPS not probed directly',
                      )
                    : jump?.status === 'ok'
                      ? bi('连接成功', 'Connected')
                      : jump?.status === 'failed'
                        ? bi('未能连接跳板', 'Failed to connect to jump VPS')
                        : report
                          ? bi('未能验证整条路径', 'Could not verify full path')
                          : pending
              }
              action={
                line.skipVpsHop
                  ? bi('切回三跳', 'Switch to 3-Hop')
                  : bi('检查配置', 'Check Setup')
              }
              go={() => setup(line.skipVpsHop ? 'airport' : 'vps')}
            />
            <CheckRow
              title={bi('住宅出口', 'Residential Exit')}
              tone={
                expired
                  ? 'neutral'
                  : !intel
                    ? report || failed
                      ? 'bad'
                      : 'neutral'
                    : !intel.confirmed
                      ? 'warn'
                      : reference.ip && !aligned
                        ? 'bad'
                        : aligned && !warning
                          ? 'ok'
                          : 'warn'
              }
              detail={
                intel
                  ? [
                      masked ? bi('已隐藏 IP', 'IP masked') : intel.exitIp,
                      expired
                        ? bi('历史结果，需复测', 'Stale result; re-probe needed')
                        : !intel.confirmed
                          ? bi('仅单一来源，未核实', 'Single source only; unverified')
                          : !reference.ready
                            ? bi('基准未读取', 'Baseline loading')
                            : reference.ip
                              ? aligned
                                ? bi(
                                    '双源与固定基准一致',
                                    'Dual-source matches pinned baseline',
                                  )
                                : bi(
                                    '双源与固定基准不符',
                                    'Dual-source differs from pinned baseline',
                                  )
                              : aligned
                                ? bi(
                                    '双源与代理地址一致',
                                    'Dual-source matches proxy host',
                                  )
                                : bi(
                                    '双源一致，需核对服务商出口',
                                    'Dual-source consistent; verify provider exit',
                                  ),
                      warning,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : report
                    ? report.summary.includes('不同的公网 IP')
                      ? bi(
                          '两个来源的公网 IP 不同，无法确认出口',
                          'Dual sources returned different public IPs; cannot confirm exit',
                        )
                      : bi('未取得公网 IP', 'No public IP returned')
                    : pending
              }
              action={bi('出口设置', 'Exit Setup')}
              go={() => setup('residential')}
            />
            <CheckRow
              title={bi('规则出站', 'Rule Outbound')}
              tone={
                verdict.issue || (blocked && !verdict.fallback)
                  ? 'bad'
                  : verdict.policy.state === 'primary'
                    ? 'ok'
                    : 'warn'
              }
              detail={
                (blocked && !verdict.fallback
                  ? bi(
                      '中转已阻断，无法使用本线',
                      'Transit blocked; line unavailable',
                    )
                  : verdict.policyText) +
                (verdict.fallback
                  ? bi(
                      ' · 上方实测仅验证原专线',
                      ' · Probe above only checks original line',
                    )
                  : '')
              }
              action={bi('查看策略', 'View Policy')}
              go={() => void navigate('/proxies')}
            />
            <CheckRow
              title={bi('断线保护', 'Fail-Closed')}
              tone={strict ? 'ok' : 'warn'}
              detail={
                protectionLabel(line) +
                (strict
                  ? bi(
                      ' · 断线阻断，未模拟断网',
                      ' · Fail-closed enabled (not live fault-injected)',
                    )
                  : bi(
                      ' · 断线时出口可能变化',
                      ' · Exit may change during outage',
                    ))
              }
              action={bi('修改策略', 'Edit Policy')}
              go={() => setup('residential')}
            />
            <CheckRow
              title={bi('DNS 接管', 'DNS Intercept')}
              tone={!env ? 'neutral' : hasDns ? 'ok' : 'warn'}
              detail={
                !env || env.dnsEnabled == null
                  ? bi('未取得运行配置', 'Runtime config unavailable')
                  : hasDns
                    ? bi(
                        '内核 DNS 已开，已配置 TUN 接管',
                        'Core DNS enabled with TUN hijack',
                      )
                    : env.dnsEnabled
                      ? bi(
                          '内核 DNS 已开，未确认 TUN 接管',
                          'Core DNS enabled; TUN hijack unconfirmed',
                        )
                      : bi('内核 DNS 未启用', 'Core DNS disabled')
              }
              action={bi('系统设置', 'Settings')}
              go={settings}
            />
            <CheckRow
              title="IPv6"
              tone={!env ? 'neutral' : env.ipv6Disabled ? 'ok' : 'warn'}
              detail={
                !env
                  ? bi('尚未取得配置', 'Config not loaded')
                  : env.ipv6Disabled
                    ? bi('内核 IPv6 已关闭', 'Core IPv6 disabled')
                    : bi(
                        '内核 IPv6 已开启，建议核对双栈出口',
                        'Core IPv6 enabled; verify dual-stack exit',
                      )
              }
              action={bi('系统设置', 'Settings')}
              go={settings}
            />
            <h4>
              {bi(
                `应用连接 · ${apps.bound} 个整应用绑定`,
                `App Connections · ${apps.bound} app(s) bound`,
              )}
            </h4>
            {!apps.rows.length && (
              <CheckRow
                title={bi('暂无记录', 'No records yet')}
                tone="neutral"
                detail={bi(
                  '打开目标应用并建立新连接后再核对',
                  'Open a target app and establish new connections to verify',
                )}
                go={() => openApp()}
                action={bi('应用调度', 'App Dispatch')}
              />
            )}
            {apps.rows.map((app) => (
              <CheckRow
                key={app.name}
                title={
                  masked && /^(独立端口 |Dedicated port )/.test(app.name)
                    ? bi('独立端口', 'Dedicated port')
                    : app.name
                }
                tone={
                  app.business.misses
                    ? 'bad'
                    : app.business.previous ||
                        app.business.backup ||
                        app.business.blocked ||
                        app.business.unknown
                      ? 'warn'
                      : app.business.hits
                        ? 'ok'
                        : 'neutral'
                }
                detail={
                  app.total
                    ? businessLabel(app.business)
                    : bi('已绑定，等待连接', 'Bound, waiting for traffic')
                }
                action={bi('查看分流', 'Inspect')}
                go={() => openApp(app.name)}
              />
            ))}
            <p>
              {bi(
                '业务连接按网站、应用和端口规则统计。出口 IP 是专线探测结果，无法代表每条已有连接。DNS 与 IPv6 只核对配置，不能据此排除泄漏。',
                'App connections reflect website, process, and port rules. Probed exit IP represents the line probe, not every pre-existing socket. DNS and IPv6 checks verify configuration only and do not prove zero leaks.',
              )}
            </p>
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{bi('关闭', 'Close')}</Button>
          <Button loading={busy} variant="contained" onClick={() => void run()}>
            {bi('重新检查', 'Re-check')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
