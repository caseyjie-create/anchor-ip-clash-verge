import type { ExitLockEvaluation } from './exit-lock'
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
  ) => ({ tone, label, reason })
  if (!input.enabled) return status('neutral', '专线未启用')
  if (input.lockPause)
    return status('bad', '出口锁定已暂停', input.lockPause.reason)
  if (input.enforcementError)
    return status('bad', '阻断未生效', input.enforcementError.reason)
  if (
    policy === 'blocked' ||
    (input.blocked && policy !== 'backup' && policy !== 'ordinary')
  )
    return status('bad', '专线已阻断')
  if (policy === 'direct') return status('bad', '规则出站为直连')
  if (policy === 'inactive') return status('bad', '规则分流未生效')
  if (b.misses)
    return status(
      'bad',
      b.misses + ' 条业务连接未命中',
      '部分受保护连接走了其他出口，请在应用调度核对目标和规则。',
    )
  if (policy === 'backup') return status('warn', '已切至备用专线')
  if (policy === 'ordinary') return status('bad', '已切至普通代理')
  if (policy === 'pending' || !input.ready)
    return status('neutral', '等待路径确认')
  if (input.checking) return status('neutral', '正在核对出口')
  if (input.failed) return status('bad', '出口验证失败')
  if (!sample) return status('neutral', '待实测出口')
  if (!input.fresh) return status('neutral', '出口检测已过期')
  if (!sample.confirmed)
    return status(
      'warn',
      '仅单一来源',
      '仅有一家查询服务返回结果，暂不能交叉验证。',
    )
  if (pinned ? pinned !== sample.exitIp : !sample.matched) {
    if (pinned)
      return status(
        'bad',
        '出口偏离固定基准',
        '双源实测结果与已确认的固定公网 IP 不同，请核对服务商的分配。',
      )
    if (/^(?:\d{1,3}\.){3}\d{1,3}$|:/.test(sample.expectedIp))
      return status(
        'bad',
        '出口与代理地址不同',
        '代理地址可能是网关，请向服务商核对实际分配的公网 IP 后确认基准。',
      )
    return status(
      'warn',
      '待确认出口基准',
      '当前代理使用域名，请核对服务商分配的固定公网 IP。',
    )
  }
  if (input.lockEval?.status === 'violated')
    return status(
      'bad',
      '出口偏离锁定条件',
      input.lockEval.reason || '双源实测结果与当前出口锁定策略不一致。',
    )
  if (input.lockEval?.status === 'unknown')
    return status(
      'warn',
      '地区未知，待核实',
      input.lockEval.reason || '本次探测未返回出口地区信息，无法确认是否符合地区锁定。',
    )
  if (b.previous)
    return status(
      'warn',
      '仍有业务连接走旧入口',
      '本次检测只核对当前线路。请让目标应用重新连接，再核对出口。',
    )
  if (b.blocked) return status('warn', '有业务请求被拦截')
  if (b.backup) return status('warn', '仍有连接走备用专线')
  if (b.unknown || b.total !== b.hits) return status('warn', '部分连接待核对')
  if (!b.hits || input.waiting)
    return status('neutral', '出口一致，等待业务连接')
  if (!input.strict) return status('warn', '出口一致，允许回退')
  return status('ok', '保护正常')
}
