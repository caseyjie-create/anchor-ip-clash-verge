import { bi } from '@/services/anchor-i18n'

import type { ExitLockEvaluation } from './exit-lock'
import type { ExitTruthState } from './exit-truth'
import type { linePolicy } from './line-evidence'
import type { protectedApps } from './protection-scope'

type ProtectionInput = {
  enabled: boolean
  blocked: boolean
  policy: ReturnType<typeof linePolicy>['state']
  business: ReturnType<typeof protectedApps>['business']
  sample?: {
    confirmed: boolean
    matched: boolean
    expectedIp: string
    exitIp: string
  }
  pinned?: string | null
  fresh: boolean
  checking: boolean
  failed: boolean
  ready: boolean
  waiting: number
  strict: boolean
  lockPause?: { reason: string } | null
  lockEval?: ExitLockEvaluation | null
  enforcementError?: { reason: string } | null
}
export function protectionStatus(input: ProtectionInput) {
  const { business: b, policy, sample, pinned } = input
  const status = (
    tone: 'ok' | 'neutral' | 'warn' | 'bad',
    label: string,
    reason = '',
    canonicalState: ExitTruthState = tone === 'ok'
      ? 'verified'
      : tone === 'bad'
        ? 'anomaly'
        : tone === 'warn'
          ? 'unverified'
          : 'waiting',
  ) => ({ tone, label, reason, canonicalState })
  if (!input.enabled)
    return status('neutral', bi('专线未启用', 'Line Disabled'), '', 'waiting')
  if (input.lockPause)
    return status(
      'bad',
      bi('出口锁定已暂停', 'Lock Paused'),
      input.lockPause.reason,
      'blocked',
    )
  if (input.enforcementError)
    return status(
      'bad',
      bi('阻断未生效', 'Block Failed'),
      input.enforcementError.reason,
      'anomaly',
    )
  if (
    policy === 'blocked' ||
    (input.blocked && policy !== 'backup' && policy !== 'ordinary')
  )
    return status('bad', bi('专线已阻断', 'Line Blocked'), '', 'blocked')
  if (policy === 'direct')
    return status('bad', bi('规则出站为直连', 'Group Set to Direct'), '', 'missed')
  if (policy === 'inactive')
    return status('bad', bi('规则分流未生效', 'Rule Mode Inactive'), '', 'missed')
  if (b.misses)
    return status(
      'bad',
      bi(`${b.misses} 条业务连接未命中`, `${b.misses} connection(s) missed`),
      bi(
        '部分受保护连接走了其他出口，请在应用调度核对目标和规则。',
        'Some protected connections used another outbound. Inspect targets and rules in App Dispatch.',
      ),
      'missed',
    )
  if (policy === 'backup')
    return status('warn', bi('已切至备用专线', 'Using Backup Line'), '', 'verified')
  if (policy === 'ordinary')
    return status('bad', bi('已切至普通代理', 'Switched to General Proxy'), '', 'missed')
  if (policy === 'pending' || !input.ready)
    return status('neutral', bi('等待路径确认', 'Awaiting Route'), '', 'waiting')
  if (input.checking)
    return status('neutral', bi('正在核对出口', 'Probing Exit…'), '', 'unverified')
  if (input.failed)
    return status('warn', bi('出口暂未核实', 'Exit not verified'), '', 'unverified')
  if (!sample)
    return status('neutral', bi('待实测出口', 'Unprobed'), '', 'unverified')
  if (!input.fresh)
    return status('neutral', bi('出口检测已过期', 'Probe Expired'), '', 'unverified')
  if (!sample.confirmed)
    return status(
      'warn',
      bi('仅单一来源', 'Single Source'),
      bi(
        '仅有一家查询服务返回结果，暂不能交叉验证。',
        'Only one probe source responded; cannot cross-verify yet.',
      ),
      'unverified',
    )
  if (pinned ? pinned !== sample.exitIp : !sample.matched) {
    if (pinned)
      return status(
        'bad',
        bi('出口偏离固定基准', 'Exit Drifted'),
        bi(
          '双源实测结果与已确认的固定公网 IP 不同，请核对服务商的分配。',
          'Dual-source exit IP differs from the pinned baseline. Check with your provider.',
        ),
        'anomaly',
      )
    if (/^(?:\d{1,3}\.){3}\d{1,3}$|:/.test(sample.expectedIp))
      return status(
        'warn',
        bi('出口待确认', 'Exit Unconfirmed'),
        bi(
          '双源实测一致但与配置的代理地址不同，可能是网关转发；请核对公网出口归属后确认基准。',
          'Dual-source exit is consistent but differs from the configured proxy IP (possible gateway). Confirm ownership and pin the baseline.',
        ),
        'unconfirmed',
      )
    return status(
      'warn',
      bi('出口待确认', 'Exit Unconfirmed'),
      bi(
        '当前代理使用域名且尚未确认基准，请核对服务商分配的固定公网 IP 后确认基准。',
        'Proxy uses a domain hostname with no pinned baseline yet. Confirm the assigned static public IP baseline.',
      ),
      'unconfirmed',
    )
  }
  if (input.lockEval?.status === 'violated')
    return status(
      'bad',
      bi('出口偏离锁定条件', 'Exit Lock Violated'),
      input.lockEval.reason ||
        bi(
          '双源实测结果与当前出口锁定策略不一致。',
          'Dual-source probe disagrees with the active exit lock policy.',
        ),
      'anomaly',
    )
  if (input.lockEval?.status === 'unknown')
    return status(
      'warn',
      bi('地区未知，待核实', 'Region Unknown'),
      input.lockEval.reason ||
        bi(
          '本次探测未返回出口地区信息，无法确认是否符合地区锁定。',
          'This probe did not return region metadata; cannot confirm Region Lock.',
        ),
      'unverified',
    )
  if (b.previous)
    return status(
      'warn',
      bi('仍有业务连接走旧入口', 'Connections on Old Entry'),
      bi(
        '本次检测只核对当前线路。请让目标应用重新连接，再核对出口。',
        'Probe reflects the current route only. Reconnect the app to verify.',
      ),
      'unverified',
    )
  if (b.blocked)
    return status('warn', bi('有业务请求被拦截', 'Requests Blocked'), '', 'blocked')
  if (b.backup)
    return status('warn', bi('仍有连接走备用专线', 'Connections on Backup'), '', 'verified')
  if (b.unknown || b.total !== b.hits)
    return status('warn', bi('部分连接待核对', 'Needs Verification'), '', 'unverified')
  if (!b.hits || input.waiting)
    return status(
      'neutral',
      bi('出口一致，等待业务连接', 'Exit Verified · Waiting'),
      '',
      'waiting',
    )
  if (!input.strict)
    return status(
      'warn',
      bi('出口一致，允许回退', 'Exit Verified · Fallback Allowed'),
      '',
      'verified',
    )
  return status('ok', bi('保护正常', 'Protected'), '', 'verified')
}
