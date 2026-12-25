import {
  CheckCircleOutlineRounded,
  ErrorOutlineRounded,
  ExpandMoreRounded,
  HistoryRounded,
  ShieldOutlined,
  WarningAmberRounded,
} from '@mui/icons-material'
import { Button, CircularProgress } from '@mui/material'

import { formatProbeClock } from '@/components/fixed-ip/exit-truth'
import type { GuardReport } from '@/components/fixed-ip/guard-report'
import { useBi } from '@/services/anchor-i18n'
import { useGuardHistory, type GuardIssue } from '@/store/guard-history'
import { connectionOutbound } from '@/utils/connection-route'

import type { AppJumpTarget } from './cockpit'

import './guard-summary.scss'

interface Props {
  guard: GuardReport
  selected: string
  select: (id: string) => void
  openApp: (target?: AppJumpTarget) => void
  check: () => void
  checking: boolean
  available: boolean
  masked: boolean
  showLines: () => void
}

export function GuardSummary({
  guard,
  selected,
  select,
  openApp,
  check,
  checking,
  available,
  masked,
  showLines,
}: Props) {
  const bi = useBi()
  const history = useGuardHistory()
  const { lines, fresh, issues, appCount } = guard
  const names = new Map(lines.map(({ line }) => [line.id, line.name]))
  const labels: Record<GuardIssue['kind'], string> = {
    miss: bi('未走指定专线', 'Wrong route'),
    drift: bi('出口偏离基准', 'Exit changed'),
    enforcement: bi('阻断未生效', 'Block failed'),
    transit: bi('专线中转已阻断', 'Transit blocked'),
    policy: bi('专线规则未生效', 'Line rules inactive'),
    pause: bi('保护待恢复', 'Protection paused'),
  }
  const statuses = {
    ...labels,
    unavailable: bi('出口暂时无法核实', 'Exit check unavailable'),
    stale: bi('需要重新核验出口', 'Exit check expired'),
    unconfirmed: bi('请核对出口基准或地区', 'Confirm exit baseline or region'),
    backup: bi('正在使用备用专线', 'Using backup line'),
    off: bi('自动守护已关闭', 'Auto-checks off'),
    checking: bi('正在核验出口', 'Checking exit'),
    pending: bi('等待线路信息', 'Waiting for route data'),
    retrying: bi('出口暂未核实，正在重试', 'Retrying exit check'),
    verified: bi('出口已核验', 'Exit verified'),
  }
  const issue = issues[0]
  const miss = guard.routes.find(({ outcome }) => outcome === 'misses')
  const appName = miss?.app.replace(/\.exe$/i, '')
  const attention = lines.find(({ state }) =>
    ['unavailable', 'unconfirmed', 'stale', 'backup'].includes(state),
  )
  const progress = lines.find(({ state }) =>
    ['checking', 'pending', 'retrying'].includes(state),
  )
  const focus =
    lines.find(({ line }) => line.id === issue?.lineId) ??
    attention ??
    progress ??
    lines.find(({ active }) => !active) ??
    lines.find(({ line }) => line.id === selected) ??
    lines[0]
  const affected = focus?.line
  const other = affected && affected.id !== selected
  const affectedLines = new Set(issues.map((item) => item.lineId)).size
  const misses = issues.filter((item) => item.kind === 'miss').length
  const pending = !!progress || checking || !fresh
  const warnings = guard.unresolved + guard.previous + guard.backups + guard.beforeBinding
  const guarded = lines.filter(({ active }) => active).length
  const tone = issue
    ? 'bad'
    : !lines.length
      ? 'quiet'
      : attention || warnings
        ? 'warn'
        : pending
          ? 'busy'
          : guarded !== lines.length
            ? 'quiet'
            : 'ok'
  const name = affected?.name ?? ''
  const stamp = formatProbeClock(focus?.reading.checkedAt)
  const ip =
    !masked && focus?.reading.freshConfirmed ? focus.reading.exitIp : undefined
  const expected = focus?.pause?.expectedIp || focus?.pin
  const observed = focus?.pause?.observedIp || ip
  const headline = () => {
    if (issue?.kind === 'miss')
      return bi(
        `${appName || '应用'} 有连接未走${name}`,
        `${appName || 'App'} missed ${name}`,
      )
    if (issue) return name + ' · ' + labels[issue.kind]
    if (!focus) return bi('未启用专线守护', 'No active fixed lines')
    if (attention) return name + ' · ' + statuses[attention.state]
    if (guard.unresolved)
      return bi('部分受保护连接路径未确认', 'Some protected routes are unknown')
    if (guard.beforeBinding)
      return bi('部分连接仍在使用变更前的规则，请重新连接', 'Some connections predate the rule change. Reconnect to verify.')
    if (guard.previous)
      return bi(
        '部分连接仍使用旧入口',
        'Some connections still use the previous transit',
      )
    if (guard.backups)
      return bi('部分连接使用备用专线', 'Some connections use a backup')
    if (!guard.rulesComplete)
      return bi('保护规则尚未加载完整', 'Waiting for all protection rules')
    if (progress) return name + ' · ' + statuses[progress.state]
    if (checking) return statuses.checking
    if (!fresh) return bi('等待实时连接数据', 'Waiting for live connections')
    if (guarded !== lines.length) return name + ' · ' + statuses.off
    if (guard.blocked)
      return bi(
        '出口已核验，部分请求已拦截',
        'Exit verified. Some requests blocked',
      )
    if (!appCount)
      return bi(
        '出口已核验，等待受保护应用连接',
        'Exit verified. Waiting for protected apps',
      )
    return bi(
      '当前已核验的出口和应用路径正常',
      'Verified exits and app routes are normal',
    )
  }
  const detail = () => {
    if (issue?.kind === 'miss' && miss) {
      const outbound = connectionOutbound(miss.conn.chains)
      const actual =
        outbound === 'DIRECT'
          ? bi('本地直连', 'Direct')
          : miss.actualLine?.name ||
            (masked ? bi('其他出口', 'Other route') : outbound)
      return bi(
        `预期走${name}，实际走${actual}。共 ${misses} 条连接未命中`,
        `Expected ${name}, used ${actual}. ${misses} missed connections`,
      )
    }
    if (issue?.kind === 'drift') {
      const change =
        !masked && expected && observed && expected !== observed
          ? `${expected} → ${observed} · `
          : ''
      return (
        change +
        (focus?.pause
          ? bi(
              '专线已暂停放行，请核验后恢复',
              'Traffic paused. Verify before resuming',
            )
          : bi('请核对实测出口与锁定条件', 'Review the exit and lock policy'))
      )
    }
    if (issue?.kind === 'enforcement')
      return bi(
        '无法确认已阻断流量，请停止使用并重试阻断',
        'Stop using this line and retry blocking',
      )
    if (issue?.kind === 'transit')
      return bi(
        '请更换可用的中转节点后重新核验',
        'Select a working transit node and check again',
      )
    if (issue?.kind === 'policy')
      return bi(
        '请检查规则模式与专线策略组选择',
        'Check Rule mode and the selected line policy',
      )
    if (!lines.length)
      return bi('请先配置并启用专线', 'Configure and enable a fixed line first')
    return [
      name,
      ip,
      stamp &&
        (focus.reading.freshConfirmed
          ? bi(`${stamp} 双源实测`, `Cross-checked at ${stamp}`)
          : bi(`上次检测 ${stamp}`, `Last check ${stamp}`)),
      fresh &&
        bi(
          `已观察 ${appCount} 个受保护应用`,
          `${appCount} protected apps observed`,
        ),
      guard.unknown > 0 &&
        bi(`${guard.unknown} 条范围未知`, `${guard.unknown} of unknown scope`),
      guarded > 0 &&
        bi(
          `${guarded}/${lines.length} 条自动守护`,
          `${guarded}/${lines.length} auto-monitored`,
        ),
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const minutes = Math.floor(history.monitoredMs / 60_000)
  const duration = bi(
    `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`,
    `${Math.floor(minutes / 60)}h ${minutes % 60}m`,
  )
  const openMiss = () =>
    miss &&
    openApp({
      processName: miss.app || undefined,
      connectionId: miss.conn.id,
      lineId: miss.expected?.id,
    })
  return (
    <section
      className="guard-summary"
      data-tone={tone}
      aria-label={bi('实时出口守护', 'Live exit protection')}
    >
      <div className="guard-now">
        {tone === 'bad' ? (
          <ErrorOutlineRounded />
        ) : tone === 'ok' ? (
          <CheckCircleOutlineRounded />
        ) : tone === 'warn' ? (
          <WarningAmberRounded />
        ) : tone === 'busy' && progress?.state === 'checking' ? (
          <CircularProgress size={22} color="inherit" />
        ) : (
          <ShieldOutlined />
        )}
        <div className="guard-verdict" role="status">
          <strong>
            {headline()}
            {affectedLines > 1 &&
              bi(
                ` · 共 ${affectedLines} 条专线受影响`,
                ` · ${affectedLines} lines affected`,
              )}
          </strong>
          <span>{detail()}</span>
        </div>
        {miss && (
          <Button size="small" color="error" onClick={openMiss}>
            {bi('查看未命中', 'Inspect miss')}
          </Button>
        )}
        {other && issue?.kind !== 'miss' ? (
          <Button size="small" onClick={() => select(affected.id)}>
            {bi('查看该专线', 'View line')}
          </Button>
        ) : (
          !miss &&
          (available ? (
            <Button size="small" disabled={checking} onClick={check}>
              {bi('重新检测', 'Check again')}
            </Button>
          ) : (
            <Button size="small" onClick={showLines}>
              {bi('检查专线', 'Review line')}
            </Button>
          ))
        )}
      </div>
      <details>
        <summary>
          <HistoryRounded fontSize="small" />
          <b>{bi('今日守护', 'Today')}</b>
          <span>
            {history.incidentCount
              ? bi(
                  `${history.incidentCount} 次异常，${history.recoveredCount} 次已恢复`,
                  `${history.incidentCount} incidents, ${history.recoveredCount} recovered`,
                )
              : bi('暂无异常记录', 'No recorded incidents')}
          </span>
          <span>
            {bi(
              `监测 ${duration} · 核验 ${history.checkCount} 次`,
              `Observed ${duration} · ${history.checkCount} checks`,
            )}
          </span>
          <ExpandMoreRounded fontSize="small" />
        </summary>
        <div className="guard-log">
          <strong>
            {bi(
              `出口偏离 ${history.driftCount} 次 · 应用未命中 ${history.missCount} 次`,
              `${history.driftCount} exit changes · ${history.missCount} app route incidents`,
            )}
          </strong>
          {history.incidents.map((event) => (
            <div
              key={JSON.stringify([
                event.lineId,
                event.app,
                event.kind,
                event.startedAt,
              ])}
            >
              <time>{formatProbeClock(event.startedAt)}</time>
              <span>
                {[
                  names.get(event.lineId) ?? bi('历史专线', 'Past line'),
                  !masked && event.app,
                  labels[event.kind],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span>
                {event.recoveredAt
                  ? bi(
                      `${formatProbeClock(event.recoveredAt)} 已恢复`,
                      `Recovered ${formatProbeClock(event.recoveredAt)}`,
                    )
                  : bi('尚未确认恢复', 'Recovery unconfirmed')}
              </span>
            </div>
          ))}
          <small>
            {bi(
              '按本机时间统计可观测时段。未命中按应用和专线合并，需看到相同目标的新连接走对专线才确认恢复。',
              'Local time, observed periods only. Misses are grouped by app and line. Recovery requires new connections to the affected destinations on the correct line.',
            )}
          </small>
        </div>
      </details>
    </section>
  )
}
