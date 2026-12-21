import type {
  FixedIpChainReport,
  FixedIpDiagnostics,
  FixedIpLockPause,
} from '@/services/cmds'

export interface DiagnosticLayer {
  id: string
  label: string
  status: 'ok' | 'warn' | 'failed' | 'skipped'
  detail: string
}

export interface PlainLanguageDiagnosis {
  headline: string
  conclusion: string
  severity: 'success' | 'warning' | 'error'
  layers: DiagnosticLayer[]
  suggestions: string[]
}

const PEM_BLOCK_RE =
  /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g
const PAIRING_CODE_RE = /\banchor-v1:\d{1,5}:[A-Za-z0-9_-]{8,}\b/gi
const SCHEME_URL_RE =
  /\b(?:https?|socks5h?|socks4a?|socks|ssh|ssr?|trojan|vless|vmess|hysteria2?|tuic|wireguard|ftp):\/\/[^\s"'<>]+/gi
const AUTH_HEADER_RE =
  /\b((?:proxy-)?authorization)\s*:\s*(?:bearer|basic)\s+[^\s,;'"`]+/gi
const BEARER_OR_BASIC_RE = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi
const CREDENTIAL_KV_RE =
  /(["']?(?:password|passwd|pass|token|secret|api[_-]?key|private[_-]?key|access[_-]?key|key|auth|username|user)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi
const WIN_USER_DIR_RE = /\b[A-Za-z]:\\Users\\[^\\\s"'<>]+/gi
const UNIX_USER_DIR_RE = /(?:\/Users\/|\/home\/)[^/\s"'<>]+/g
const IPV6_RE =
  /(?<![0-9a-fA-F:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:|:(?::[0-9a-f]{1,4}){1,7}|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?:(?::[0-9a-f]{1,4}){1,6})|::(?:ffff(?::0{1,4})?:)?(?:\d{1,3}\.){3}\d{1,3}|::[0-9a-f]{1,4})(?![0-9a-fA-F:])/gi
const IPV4_GLOBAL_RE = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g

/**
 * Strips full IP addresses, URLs/subscription links, credentials, PEM keys,
 * pairing tokens, and local OS user directories before generating a GitHub Issue report.
 */
export function sanitizeDiagnosticText(input: string): string {
  return input
    .replace(PEM_BLOCK_RE, '<redacted-key-block>')
    .replace(PAIRING_CODE_RE, '<redacted-pairing>')
    .replace(SCHEME_URL_RE, '<redacted-url>')
    .replace(AUTH_HEADER_RE, '$1: <redacted>')
    .replace(BEARER_OR_BASIC_RE, '$1 <redacted>')
    .replace(CREDENTIAL_KV_RE, '$1<redacted>')
    .replace(WIN_USER_DIR_RE, '<redacted-user-dir>')
    .replace(UNIX_USER_DIR_RE, '<redacted-user-dir>')
    .replace(IPV6_RE, '<redacted-ipv6>')
    .replace(IPV4_GLOBAL_RE, (_m, a, b) => `${a}.${b}.x.x`)
}

export function buildPlainLanguageDiagnosis(
  report: FixedIpChainReport,
  diagnostics?: FixedIpDiagnostics,
  lockPause?: FixedIpLockPause,
): PlainLanguageDiagnosis {
  const layers: DiagnosticLayer[] = []

  layers.push({
    id: 'core',
    label: 'AnchorIP 内核与本地代理',
    status: diagnostics ? 'ok' : 'skipped',
    detail: diagnostics
      ? `内核运行中 · 混合端口 :${diagnostics.mixedPort} · 当前模式 ${diagnostics.currentMode.toUpperCase()}`
      : '已通过内核执行链路体检',
  })

  if (diagnostics) {
    layers.push({
      id: 'mode',
      label: '分流模式与防泄漏设置',
      status: diagnostics.ruleMode && diagnostics.ipv6Disabled ? 'ok' : 'warn',
      detail: diagnostics.ruleMode
        ? diagnostics.ipv6Disabled
          ? '规则模式已开启，IPv6 已关闭'
          : '规则模式已开启，建议关闭 IPv6 防止双栈泄露'
        : `当前为 ${diagnostics.currentMode.toUpperCase()} 模式，固定 IP 规则不会逐条生效`,
    })
  }

  for (const stage of report.stages) {
    layers.push({
      id: stage.id,
      label: stage.title,
      status:
        stage.status === 'failed'
          ? 'failed'
          : stage.status === 'warning'
            ? 'warn'
            : stage.status === 'skipped'
              ? 'skipped'
              : 'ok',
      detail:
        stage.detail +
        (typeof stage.latencyMs === 'number' ? `（${stage.latencyMs}ms）` : ''),
    })
  }

  if (lockPause) {
    return {
      headline: '该专线因出口 IP 偏离锁定基准已被自动暂停',
      conclusion: lockPause.reason,
      severity: 'error',
      layers,
      suggestions: [
        '点击「重新检测」确认供应商出口是否已恢复原 IP；',
        '若确认为供应商正常更换出口，请确认更新锁定基准后再恢复放行；',
        '若持续飘移，建议联系住宅代理服务商核查静态 IP 套餐。',
      ],
    }
  }

  const failed = report.stages.find((s) => s.status === 'failed')
  if (failed) {
    const idLower = failed.id.toLowerCase()
    const detailLower = failed.detail.toLowerCase()
    let headline = `故障定位：${failed.title}异常`
    const suggestions: string[] = []

    if (
      detailLower.includes('auth') ||
      detailLower.includes('407') ||
      detailLower.includes('认证') ||
      detailLower.includes('密码')
    ) {
      headline = '住宅代理账号或密码可能已失效'
      suggestions.push('检查住宅代理套餐是否到期，或后台是否重置了连接账密；')
      suggestions.push('确认代理协议类型（SOCKS5 / HTTP）与端口填写正确。')
    } else if (idLower.includes('entry') || idLower.includes('airport') || idLower.includes('first')) {
      headline = '前置中转节点不可用，请切换地区或中转节点'
      suggestions.push('刷新机场订阅或更换延迟更低的日本 / 新加坡 / 香港中转节点；')
      suggestions.push('中转节点只负责加速到达住宅代理，更换中转不会改变固定住宅出口 IP。')
    } else if (idLower.includes('vps') || idLower.includes('jump')) {
      headline = '跳板 VPS 无法连通或端口未放行'
      suggestions.push('检查跳板 VPS 是否到期停机、防火墙是否放行 gost 端口；')
      suggestions.push('也可尝试切换为「免 VPS 极简两跳」直接连通账密住宅代理。')
    } else {
      suggestions.push(failed.hint || '请检查住宅代理地址、端口与网络连通性后重试。')
    }

    return {
      headline,
      conclusion: failed.detail,
      severity: 'error',
      layers,
      suggestions,
    }
  }

  if (diagnostics && !diagnostics.ruleMode) {
    return {
      headline: '专线本身可达，但当前不是规则模式（Rule）',
      conclusion: `当前内核模式为 ${diagnostics.currentMode.toUpperCase()}，应用分流规则可能未按预期生效。`,
      severity: 'warning',
      layers,
      suggestions: ['切回「规则模式（Rule）」后再验证目标网站或应用。'],
    }
  }

  const intel = report.exitIntel
  if (intel && !intel.confirmed) {
    return {
      headline: '已取得出口，但双源交叉核验未完全一致',
      conclusion: report.summary,
      severity: 'warning',
      layers,
      suggestions: [
        '建议关闭浏览器代理扩展并重试，或通过 anchor-ip.cc/check 核对真实出口。',
      ],
    }
  }

  return {
    headline: '链路全段检测通过，固定出口正常可用',
    conclusion: report.summary,
    severity: 'success',
    layers,
    suggestions: [
      '如浏览器访问仍慢，可进一步对比不同中转节点的响应速度，或使用规则页「查询怎么走」核对具体域名命中结果。',
    ],
  }
}

export function buildSanitizedDiagnosticMarkdown(params: {
  appVersion?: string
  osLabel: string
  lineName?: string
  report: FixedIpChainReport
  diagnostics?: FixedIpDiagnostics
  lockPause?: FixedIpLockPause
}): string {
  const diagnosis = buildPlainLanguageDiagnosis(
    params.report,
    params.diagnostics,
    params.lockPause,
  )
  const intel = params.report.exitIntel
  const lines: string[] = [
    '## AnchorIP 脱敏故障诊断报告',
    '',
    '> 本报告已自动剔除订阅链接、代理账号密码、SSH 密钥、完整公网 IP 及私人访问记录，可直接用于提交 GitHub Issue。',
    '',
    `- **版本**：AnchorIP ${params.appVersion || 'unknown'}`,
    `- **系统**：${params.osLabel}`,
    `- **检查时间**：${new Date().toISOString()}`,
    `- **专线名称**：${sanitizeDiagnosticText(params.lineName || '主专线')}`,
    `- **诊断结论**：${sanitizeDiagnosticText(diagnosis.headline)}`,
  ]

  if (params.diagnostics) {
    lines.push(
      `- **运行状态**：mode=${params.diagnostics.currentMode}, tun=${params.diagnostics.tunEnabled}, ipv6Disabled=${params.diagnostics.ipv6Disabled}, failClosed=${params.diagnostics.failClosed}`,
    )
  }

  if (intel) {
    lines.push(
      `- **出口体检摘要**：grade=${intel.purityGrade}, score=${intel.purityScore}, dualConfirmed=${intel.confirmed}, country=${intel.country || 'unknown'}, ispType=${intel.asnType || 'unknown'}`,
    )
  }

  if (params.lockPause) {
    lines.push(
      `- **锁定保护状态**：paused=true (${sanitizeDiagnosticText(params.lockPause.reason)})`,
    )
  }

  lines.push('', '### 逐层检查结果', '')
  for (const layer of diagnosis.layers) {
    const icon =
      layer.status === 'ok'
        ? '[OK]'
        : layer.status === 'failed'
          ? '[FAIL]'
          : layer.status === 'warn'
            ? '[WARN]'
            : '[SKIP]'
    lines.push(
      `- ${icon} **${layer.label}**：${sanitizeDiagnosticText(layer.detail)}`,
    )
  }

  return lines.join('\n')
}
