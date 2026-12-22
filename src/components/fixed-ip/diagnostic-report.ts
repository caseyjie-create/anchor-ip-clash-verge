import { bi, isEnglishUi } from '@/services/anchor-i18n'
import type {
  FixedIpChainReport,
  FixedIpDiagnostics,
  FixedIpLockPause,
} from '@/services/cmds'

export interface DiagnosticTopology {
  useThreeHop: boolean
  skipVpsHop: boolean
  localPort?: number | null
  pinnedIp?: string | null
}

export type DiagnosticRepairActionId =
  | 'restart_core'
  | 'switch_entry'
  | 'edit_vps'
  | 'edit_residential'
  | 'switch_rule_mode'
  | 'open_browser_check'
  | 'retest'

export interface DiagnosticRepairAction {
  id: DiagnosticRepairActionId
  label: string
  primary?: boolean
}

export interface DiagnosticLayer {
  id: string
  label: string
  status: 'ok' | 'warn' | 'failed' | 'skipped'
  detail: string
}

export interface DiagnosticDimensions {
  fixedIpConsistent: boolean
  fixedIpLabel: string
  qualityOk: boolean
  qualityLabel: string
}

export interface PlainLanguageDiagnosis {
  headline: string
  conclusion: string
  severity: 'success' | 'warning' | 'error'
  topologyLabel?: string
  dimensions?: DiagnosticDimensions
  layers: DiagnosticLayer[]
  suggestions: string[]
  repairActions: DiagnosticRepairAction[]
}

export function collectIpQualityRisks(
  intel?: FixedIpChainReport['exitIntel'] | null,
): string[] {
  if (!intel) return []
  const risks: string[] = []
  if (intel.isDatacenter) {
    risks.push(bi('机房/数据中心 IP', 'Datacenter / Hosting IP'))
  }
  if (intel.isAbuser) {
    risks.push(bi('滥用记录标记', 'Abuser Flagged'))
  }
  if (intel.isTor) {
    risks.push(bi('Tor 出口节点', 'Tor Exit Node'))
  }
  if (intel.isProxy) {
    risks.push(bi('公开代理标记', 'Public Proxy Flagged'))
  }
  if (intel.isVpn) {
    risks.push(bi('VPN 出口标记', 'VPN Exit Flagged'))
  }
  const hostingAsn =
    intel.asnType?.toLowerCase() === 'hosting' ||
    intel.companyType?.toLowerCase() === 'hosting'
  if (hostingAsn && !intel.isDatacenter) {
    risks.push(bi('托管机房 ASN', 'Hosting ASN'))
  }
  if (risks.length === 0 && intel.purityGrade === 'datacenterWarning') {
    risks.push(bi('机房或高风险标记', 'Datacenter / High-Risk Flag'))
  }
  const lowScoreGrade =
    intel.purityGrade !== 'mismatch' &&
    (intel.purityScore < 60 ||
      intel.purityLetter.toUpperCase() === 'D' ||
      intel.purityLetter.toUpperCase() === 'F')
  if (risks.length === 0 && lowScoreGrade) {
    risks.push(
      bi(
        `纯净度评分偏低（${intel.purityLetter} 级 · ${intel.purityScore}/100）`,
        `Low Purity Score (Grade ${intel.purityLetter} · ${intel.purityScore}/100)`,
      ),
    )
  }
  return risks
}

export function hasIpQualityRisk(
  intel?: FixedIpChainReport['exitIntel'] | null,
): boolean {
  return collectIpQualityRisks(intel).length > 0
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

// Explicit proxy/SOCKS authentication failure markers only — never blame credentials on generic timeouts.
const EXPLICIT_AUTH_FAILURE_RE =
  /\b(?:407|proxy authentication required|authentication failed|auth(?:entication)? rejected|invalid credentials|bad credentials|unauthorized)\b|认证失败|认证被拒绝|鉴权失败|用户名或密码认证|拒绝了当前认证方式/i

const NO_CANDIDATE_ENTRY_RE =
  /\b(?:exit_entry_blocked|no candidate|no available (?:entry|node))\b|中转入口不可用|没有可用.*中转|无候选节点/i

const PORT_NOT_LISTENING_RE =
  /\b(?:econnrefused|connection refused|not listening)\b|端口未监听|端口未就绪|本地.*端口.*无法连接/i

const DUAL_SOURCE_MISMATCH_RE =
  /交叉验证|单源|双源.*不一致|仅一家服务|only one source|mismatch/i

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

export function describeDiagnosticTopology(
  topology?: DiagnosticTopology,
): string | undefined {
  if (!topology) return undefined
  if (topology.skipVpsHop) {
    return topology.useThreeHop
      ? bi('免 VPS 极简两跳', 'No-VPS Two-Hop')
      : bi('免 VPS 直连住宅', 'No-VPS Direct Residential')
  }
  return topology.useThreeHop
    ? bi('三跳含跳板 VPS', '3-Hop via Jump VPS')
    : bi('无订阅中转 · 直连跳板 VPS', 'Direct Jump VPS (No Transit)')
}

export function buildPlainLanguageDiagnosis(
  report: FixedIpChainReport,
  diagnostics?: FixedIpDiagnostics,
  lockPause?: FixedIpLockPause,
  topology?: DiagnosticTopology,
): PlainLanguageDiagnosis {
  const layers: DiagnosticLayer[] = []
  const skipVps = topology?.skipVpsHop ?? false
  const useThreeHop = topology?.useThreeHop ?? true
  const topologyLabel = describeDiagnosticTopology(topology)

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
    // Skipped stages (e.g. VPS in no-VPS mode, subscription transit in direct mode) never count as failures.
    const status: DiagnosticLayer['status'] =
      stage.status === 'skipped'
        ? 'skipped'
        : stage.status === 'failed'
          ? 'failed'
          : stage.status === 'warning'
            ? 'warn'
            : 'ok'
    layers.push({
      id: stage.id,
      label: stage.title,
      status,
      detail:
        stage.detail +
        (typeof stage.latencyMs === 'number' ? `（${stage.latencyMs}ms）` : ''),
    })
  }

  if (lockPause) {
    return {
      headline: lockPause.recoveryPending
        ? bi(
            '专线处于保护待恢复状态，暂停放行受保护流量',
            'Line is in recovery-pending lock pause; protected traffic is held',
          )
        : bi(
            '该专线因出口 IP 偏离锁定基准已被自动暂停',
            'Line auto-paused because public exit drifted from locked baseline',
          ),
      conclusion: lockPause.reason,
      severity: 'error',
      topologyLabel,
      layers,
      suggestions: [
        bi(
          '点击「重新检测」确认当前实际出口是否与基准一致；',
          'Click "Re-probe" to check whether the public exit has returned to baseline.',
        ),
        bi(
          '若确认为供应商正常更换出口，请通过「核验并确认更换出口」重新双源核验后再恢复放行。',
          'If your provider intentionally rotated the IP, use "Verify & Confirm New Exit" to dual-source verify before resuming.',
        ),
      ],
      repairActions: [
        { id: 'retest', label: bi('重新检测', 'Re-probe'), primary: true },
      ],
    }
  }

  // Only inspect non-skipped failed stages. Ignore any VPS failure if caller explicitly states skipVpsHop.
  const failed = report.stages.find(
    (s) =>
      s.status === 'failed' &&
      !(skipVps && (s.id.toLowerCase().includes('vps') || s.id.toLowerCase().includes('jump'))),
  )
  const combinedErrorText = [
    failed?.detail ?? '',
    report.summary ?? '',
  ].join(' ')

  if (failed || (!report.overallOk && report.stages.length === 0)) {
    const idLower = (failed?.id ?? '').toLowerCase()
    const detailText = failed?.detail || report.summary || '链路检测未通过'

    if (
      idLower.includes('local_proxy') ||
      PORT_NOT_LISTENING_RE.test(combinedErrorText)
    ) {
      return {
        headline: bi(
          '本地代理端口未监听或内核未就绪',
          'Local proxy port is not listening or core is not ready',
        ),
        conclusion: detailText,
        severity: 'error',
        topologyLabel,
        layers,
        suggestions: [
          bi(
            '请检查 AnchorIP 内核是否正常运行以及本地端口是否被其他程序占用；',
            'Verify the AnchorIP core is running and no other app occupies the port.',
          ),
          bi(
            '重启内核后点击「重新检测」回到本专线复测。',
            'Restart the core and re-test this line.',
          ),
        ],
        repairActions: [
          {
            id: 'restart_core',
            label: bi('重启内核并复测', 'Restart Core & Retest'),
            primary: true,
          },
          { id: 'retest', label: bi('重新检测', 'Retest') },
        ],
      }
    }

    if (
      (useThreeHop &&
        (idLower.includes('entry') ||
          idLower.includes('airport') ||
          idLower.includes('first'))) ||
      NO_CANDIDATE_ENTRY_RE.test(combinedErrorText)
    ) {
      return {
        headline: bi(
          '前置订阅中转节点不可用或无候选节点',
          'Transit entry node unavailable or no candidate nodes',
        ),
        conclusion: detailText,
        severity: 'error',
        topologyLabel,
        layers,
        suggestions: [
          bi(
            '刷新机场订阅，或在专线中转设置中重选延迟更低的可用地区 / 节点；',
            'Refresh your subscription or choose an available transit region/node.',
          ),
          bi(
            '中转节点仅负责加速到达后续代理，更换中转不会改变固定住宅出口 IP。',
            'Changing transit nodes never alters your static residential exit IP.',
          ),
        ],
        repairActions: [
          {
            id: 'switch_entry',
            label: bi('重选中转节点', 'Select Transit Node'),
            primary: true,
          },
          { id: 'retest', label: bi('重新检测', 'Retest') },
        ],
      }
    }

    if (
      !skipVps &&
      (idLower.includes('vps') || idLower.includes('jump'))
    ) {
      const explicitVpsAuth = EXPLICIT_AUTH_FAILURE_RE.test(detailText)
      return {
        headline: explicitVpsAuth
          ? bi('跳板 VPS 代理认证被拒绝', 'Jump VPS proxy authentication rejected')
          : bi(
              '跳板 VPS 无法连通或端口未放行',
              'Jump VPS unreachable or port blocked',
            ),
        conclusion: detailText,
        severity: 'error',
        topologyLabel,
        layers,
        suggestions: explicitVpsAuth
          ? [
              bi(
                '核对跳板 VPS 的 SOCKS5 用户名与密码是否与部署配置一致；',
                'Check your Jump VPS SOCKS5 username and password.',
              ),
              bi(
                '保存修正后点击「重新检测」复核本专线。',
                'Save your changes and re-test this line.',
              ),
            ]
          : [
              bi(
                '检查跳板 VPS 是否在线及防火墙是否放行代理端口；',
                'Check if the Jump VPS is online and its firewall permits the proxy port.',
              ),
              bi(
                '若不需要白名单跳板，也可改用「免 VPS 极简两跳」直接连通账密住宅代理。',
                'If IP-whitelist isn’t required, switch to No-VPS Two-Hop.',
              ),
            ],
        repairActions: [
          {
            id: 'edit_vps',
            label: bi('检查跳板 VPS 配置', 'Check Jump VPS'),
            primary: true,
          },
          { id: 'retest', label: bi('重新检测', 'Retest') },
        ],
      }
    }

    if (EXPLICIT_AUTH_FAILURE_RE.test(detailText)) {
      return {
        headline: bi(
          '住宅代理账号或密码认证失败（收到明确拒绝响应）',
          'Residential proxy authentication failed (explicit auth rejection)',
        ),
        conclusion: detailText,
        severity: 'error',
        topologyLabel,
        layers,
        suggestions: [
          bi(
            '上游代理明确返回了认证失败响应，请核对住宅代理用户名、密码与协议类型（SOCKS5 / HTTP）；',
            'The upstream proxy explicitly rejected credentials. Verify username, password, and protocol (SOCKS5 / HTTP).',
          ),
          bi(
            '修改后保存并点击「重新检测」回到本专线验证出口。',
            'Save and click Retest to verify this line.',
          ),
        ],
        repairActions: [
          {
            id: 'edit_residential',
            label: bi('检查住宅代理凭据', 'Check Proxy Credentials'),
            primary: true,
          },
          { id: 'retest', label: bi('重新检测', 'Retest') },
        ],
      }
    }

    // Insufficient evidence (e.g., generic timeout / network error): report unlocated instead of blaming credentials/provider.
    const activeHops = [
      useThreeHop ? bi('订阅中转节点', 'Transit Node') : null,
      !skipVps ? bi('跳板 VPS', 'Jump VPS') : null,
      bi('住宅代理', 'Residential Proxy'),
      bi('公网检测接口', 'Probe Endpoint'),
    ].filter(Boolean)
    const repairActions: DiagnosticRepairAction[] = []
    if (useThreeHop) {
      repairActions.push({
        id: 'switch_entry',
        label: bi('检查中转节点', 'Check Transit'),
      })
    }
    if (!skipVps) {
      repairActions.push({
        id: 'edit_vps',
        label: bi('检查跳板 VPS', 'Check Jump VPS'),
      })
    }
    repairActions.push({
      id: 'edit_residential',
      label: bi('检查住宅代理', 'Check Residential Proxy'),
    })
    repairActions.push({
      id: 'retest',
      label: bi('重新检测', 'Retest'),
      primary: true,
    })

    return {
      headline: bi(
        '故障位置未定位（当前证据不足，无法归咎单一环节）',
        'Failure location undetermined (insufficient evidence to blame one hop)',
      ),
      conclusion: detailText,
      severity: 'error',
      topologyLabel,
      layers,
      suggestions: [
        bi(
          '当前未收到明确认证拒绝或单段错误，暂无法直接归咎代理服务商或凭据；',
          'No explicit auth rejection or single-hop fault was observed, so credentials/provider are not blamed.',
        ),
        bi(
          `请按当前拓扑依次核对：${activeHops.join(' → ')}，调整后点击「重新检测」复测本专线。`,
          `Inspect segments along this topology (${activeHops.join(' → ')}) and click Retest.`,
        ),
      ],
      repairActions,
    }
  }

  if (diagnostics && !diagnostics.ruleMode) {
    return {
      headline: bi(
        '专线本身可达，但当前不是规则模式（Rule）',
        'Line is reachable, but core is not in Rule mode',
      ),
      conclusion: bi(
        `当前内核模式为 ${diagnostics.currentMode.toUpperCase()}，应用分流规则不会按预期逐条生效。`,
        `Core mode is ${diagnostics.currentMode.toUpperCase()}; per-app and domain rules will not apply as expected.`,
      ),
      severity: 'warning',
      topologyLabel,
      layers,
      suggestions: [
        bi(
          '切回「规则模式（Rule）」后再验证目标网站或应用。',
          'Switch back to Rule mode and re-verify target apps/sites.',
        ),
      ],
      repairActions: [
        {
          id: 'switch_rule_mode',
          label: bi('切回规则模式', 'Switch to Rule Mode'),
          primary: true,
        },
        { id: 'retest', label: bi('重新检测', 'Retest') },
      ],
    }
  }

  const intel = report.exitIntel
  const warnStage = report.stages.find((s) => s.status === 'warning')
  if (
    (intel && !intel.confirmed) ||
    (warnStage && DUAL_SOURCE_MISMATCH_RE.test(warnStage.detail + ' ' + (warnStage.hint ?? '')))
  ) {
    return {
      headline: bi(
        '检测源未达成双源一致（暂不视为已核验）',
        'Probe sources did not reach dual-source consensus (unverified)',
      ),
      conclusion:
        report.summary ||
        warnStage?.detail ||
        bi(
          '仅单源返回结果或双源出口不一致',
          'Only one probe source responded or sources disagreed',
        ),
      severity: 'warning',
      topologyLabel,
      layers,
      suggestions: [
        bi(
          '点击「重新检测」发起再次双源交叉核验；',
          'Click Retest to run another dual-source check.',
        ),
        bi(
          '也可通过浏览器出口验证页核对公网 IPv4、DNS 与 WebRTC 是否一致。',
          'You can also open the Browser Exit Check page to verify IPv4, DNS, and WebRTC.',
        ),
      ],
      repairActions: [
        {
          id: 'retest',
          label: bi('重新双源检测', 'Retest Dual-Source'),
          primary: true,
        },
        {
          id: 'open_browser_check',
          label: bi('浏览器出口验证', 'Browser Exit Check'),
        },
      ],
    }
  }

  const hasCjk = (s?: string | null) => !!s && /[\u4e00-\u9fff]/.test(s)
  const pinnedIp = topology?.pinnedIp?.trim() || null
  const pinnedMatchesIntel = Boolean(
    pinnedIp && intel?.confirmed && pinnedIp === intel.exitIp.trim(),
  )
  const qualityRisks = collectIpQualityRisks(intel)
  const qualityOk = qualityRisks.length === 0
  const buildQualityLabel = (): string => {
    if (!intel) {
      return bi('IP 质量：未获取', 'IP Quality: Unavailable')
    }
    if (!qualityOk) {
      return bi(
        `IP 质量风险：${intel.purityLetter} 级（${intel.purityScore}/100）· ${qualityRisks.join('、')}`,
        `IP Quality Risk: Grade ${intel.purityLetter} (${intel.purityScore}/100) · ${qualityRisks.join(', ')}`,
      )
    }
    if (intel.purityGrade === 'mismatch') {
      return bi(
        'IP 质量：未检出机房或高风险标记',
        'IP Quality: No datacenter or risk flags detected',
      )
    }
    return bi(
      `IP 质量：${intel.purityLetter} 级（${intel.purityScore}/100）${intel.isDualIsp ? ' · 双 ISP 住宅' : ''}`,
      `IP Quality: Grade ${intel.purityLetter} (${intel.purityScore}/100)${intel.isDualIsp ? ' · Dual-ISP' : ''}`,
    )
  }
  const fixedIpConsistentLabel = pinnedMatchesIntel
    ? bi(
        '固定 IP 一致性：出口符合已确认固定基准',
        'Fixed IP Consistency: Exit matches pinned baseline',
      )
    : bi(
        '固定 IP 一致性：出口与配置基准一致',
        'Fixed IP Consistency: Exit matches configured baseline',
      )

  if (intel && intel.ipMatched === false && !pinnedMatchesIntel) {
    const mismatchConclusion =
      isEnglishUi() && hasCjk(report.summary)
        ? `Probed public exit ${intel.exitIp} differs from configured address ${intel.expectedIp || 'endpoint'}. Verify whether the upstream gateway uses a separate egress IP or rotated.`
        : report.summary ||
          bi(
            `实测公网出口 ${intel.exitIp} 与配置地址 ${intel.expectedIp || '目标地址'} 不一致，请核对是否为转发出口或供应商已更换出口。`,
            `Probed public exit ${intel.exitIp} differs from configured address ${intel.expectedIp || 'endpoint'}.`,
          )
    return {
      headline: bi(
        '实测公网出口与配置地址不一致（请核对）',
        'Probed public exit differs from configured address (review required)',
      ),
      conclusion: mismatchConclusion,
      severity: 'warning',
      topologyLabel,
      dimensions: {
        fixedIpConsistent: false,
        fixedIpLabel: bi(
          '固定 IP 一致性：出口与配置地址不一致（待确认基准）',
          'Fixed IP Consistency: Differs from configured address (baseline unconfirmed)',
        ),
        qualityOk,
        qualityLabel: buildQualityLabel(),
      },
      layers,
      suggestions: [
        bi(
          '若住宅代理入口地址与公网出口本来不同（如中转入口网关），请确认实测出口归属正确后再设为固定基准；',
          'If your residential proxy uses a separate ingress host from its public egress IP, verify ownership before pinning it as your baseline.',
        ),
        bi(
          '若购买的是固定 IP 但出口发生了变更，请联系服务商核实，或在确认新出口后更新基准。',
          'If you purchased a static IP and the exit changed unexpectedly, check with your provider or re-verify before updating the baseline.',
        ),
      ],
      repairActions: [
        {
          id: 'edit_residential',
          label: bi('检查住宅代理配置', 'Check Residential Proxy'),
          primary: true,
        },
        { id: 'retest', label: bi('重新检测', 'Retest') },
        {
          id: 'open_browser_check',
          label: bi('浏览器出口验证', 'Browser Exit Check'),
        },
      ],
    }
  }

  // Only suppress an exit_purity warning for a confirmed gateway baseline when
  // no independent IP quality risks (datacenter/proxy/VPN/Tor/abuser/low score) exist.
  const suppressGatewayOnlyWarn = pinnedMatchesIntel && qualityOk
  const nonPinnedWarnStage = report.stages.find(
    (s) =>
      s.status === 'warning' &&
      !(suppressGatewayOnlyWarn && s.id === 'exit_purity'),
  )
  const otherWarnStage = report.stages.find(
    (s) => s.status === 'warning' && s.id !== 'exit_purity',
  )

  if (intel?.confirmed && !qualityOk && !failed && !otherWarnStage) {
    const riskSummary = qualityRisks.join(isEnglishUi() ? ', ' : '、')
    return {
      headline: bi(
        '固定 IP 一致，但检测到 IP 质量风险',
        'Fixed IP matches baseline, but IP quality risks were detected',
      ),
      conclusion: bi(
        `实测出口 ${intel.exitIp} 符合预期基准，但检测到质量风险：${intel.purityLetter} 级（${intel.purityScore}/100）· ${riskSummary}。该出口可能被风控系统识别为非纯净住宅 IP，暂不判定为全部通过。`,
        `Probed exit ${intel.exitIp} matches your expected baseline, but quality risks were detected: Grade ${intel.purityLetter} (${intel.purityScore}/100) · ${riskSummary}. Treat with caution for strict risk-control platforms.`,
      ),
      severity: 'warning',
      topologyLabel,
      dimensions: {
        fixedIpConsistent: true,
        fixedIpLabel: fixedIpConsistentLabel,
        qualityOk: false,
        qualityLabel: buildQualityLabel(),
      },
      layers,
      suggestions: [
        bi(
          '固定 IP 锁定一致性本身已通过，但当前出口带有数据中心/代理/高风险标记；',
          'Fixed IP consistency passed, but this exit carries datacenter, proxy, or high-risk markers.',
        ),
        bi(
          '若用于 AI 账号、支付或风控敏感业务，建议向服务商申请更换纯净双 ISP 住宅 IP，或切换其他已验证专线。',
          'For risk-sensitive AI, payment, or business accounts, consider requesting a clean Dual-ISP residential IP from your provider.',
        ),
      ],
      repairActions: [
        {
          id: 'edit_residential',
          label: bi('更换住宅代理', 'Change Residential Proxy'),
          primary: true,
        },
        { id: 'retest', label: bi('重新检测', 'Retest') },
        {
          id: 'open_browser_check',
          label: bi('浏览器出口验证', 'Browser Exit Check'),
        },
      ],
    }
  }

  const effectiveOverallOk =
    qualityOk &&
    (report.overallOk || (suppressGatewayOnlyWarn && !failed && !nonPinnedWarnStage))

  if (!effectiveOverallOk || nonPinnedWarnStage) {
    const activeWarn = nonPinnedWarnStage ?? warnStage
    const warnConclusion =
      isEnglishUi() && hasCjk(report.summary)
        ? activeWarn && !hasCjk(activeWarn.detail)
          ? activeWarn.detail
          : 'One or more chain diagnostic checks reported a warning or did not pass.'
        : report.summary ||
          activeWarn?.detail ||
          bi(
            '链路体检存在异常或待核对项，暂不能判定为全部通过。',
            'Chain diagnostics reported warnings or failed checks and cannot be treated as passed.',
          )
    const actions: DiagnosticRepairAction[] = [
      { id: 'retest', label: bi('重新检测', 'Retest'), primary: true },
    ]
    if (activeWarn?.id === 'exit_purity') {
      actions.push({
        id: 'edit_residential',
        label: bi('检查住宅代理配置', 'Check Residential Proxy'),
      })
    }
    actions.push({
      id: 'open_browser_check',
      label: bi('浏览器出口验证', 'Browser Exit Check'),
    })
    return {
      headline: bi(
        '链路体检存在异常或待核对项',
        'Chain diagnostics reported warnings or issues',
      ),
      conclusion: warnConclusion,
      severity: !effectiveOverallOk ? 'error' : 'warning',
      topologyLabel,
      dimensions: intel?.confirmed
        ? {
            fixedIpConsistent: intel.ipMatched !== false || pinnedMatchesIntel,
            fixedIpLabel: fixedIpConsistentLabel,
            qualityOk,
            qualityLabel: buildQualityLabel(),
          }
        : undefined,
      layers,
      suggestions: [
        bi(
          '请先查看上方标黄或标红的分段详情，确认无误后点击「重新检测」再次复核。',
          'Review the warning or failed stage details above, then click Retest to verify again.',
        ),
      ],
      repairActions: actions,
    }
  }

  const conclusionText =
    pinnedMatchesIntel && intel && intel.ipMatched === false
      ? bi(
          `已核验固定出口 ${intel.exitIp}，符合已确认的固定基准（入口网关地址 ${intel.expectedIp || '域名'} 与公网出口分离属正常模式）。`,
          `Verified fixed exit ${intel.exitIp} matches your confirmed baseline (separate ingress gateway ${intel.expectedIp || 'host'} is expected).`,
        )
      : isEnglishUi() && hasCjk(report.summary)
        ? intel
          ? `Verified exit ${intel.exitIp} · Grade ${intel.purityLetter} (${intel.purityScore}/100)${intel.isDualIsp ? ' · Dual-ISP Residential' : ''}.`
          : 'All active chain stages passed connectivity and purity checks.'
        : report.summary

  return {
    headline: bi(
      '链路全段检测通过，固定出口正常可用',
      'All chain checks passed — Fixed IP exit is ready',
    ),
    conclusion: conclusionText,
    severity: 'success',
    topologyLabel,
    dimensions: intel?.confirmed
      ? {
          fixedIpConsistent: true,
          fixedIpLabel: fixedIpConsistentLabel,
          qualityOk: true,
          qualityLabel: buildQualityLabel(),
        }
      : undefined,
    layers,
    suggestions: [
      bi(
        '如浏览器访问仍慢，可进一步对比不同中转节点的响应速度，或使用规则页「查询怎么走」核对具体域名命中结果。',
        'If browsing still feels slow, compare transit nodes or use Route Simulator to inspect domain matching.',
      ),
    ],
    repairActions: [{ id: 'retest', label: bi('重新检测', 'Retest') }],
  }
}

export function buildSanitizedDiagnosticMarkdown(params: {
  appVersion?: string
  osLabel: string
  lineName?: string
  report: FixedIpChainReport
  diagnostics?: FixedIpDiagnostics
  lockPause?: FixedIpLockPause
  topology?: DiagnosticTopology
}): string {
  const diagnosis = buildPlainLanguageDiagnosis(
    params.report,
    params.diagnostics,
    params.lockPause,
    params.topology,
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
    ...(diagnosis.topologyLabel
      ? [`- **当前拓扑**：${diagnosis.topologyLabel}`]
      : []),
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
