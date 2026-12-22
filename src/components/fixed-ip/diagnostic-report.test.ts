import { describe, expect, it } from 'vitest'

import type { FixedIpChainReport } from '@/services/cmds'

import {
  buildPlainLanguageDiagnosis,
  buildSanitizedDiagnosticMarkdown,
  sanitizeDiagnosticText,
} from './diagnostic-report'

describe('diagnostic-report', () => {
  it('redacts URLs, full IPv4/IPv6 addresses, and password/token values', () => {
    const raw =
      'Failed via https://sub.example.com/api?token=abc123 exit=203.0.113.25 password=mysecret ipv6=2001:db8:85a3::8a2e:370:7334'
    const clean = sanitizeDiagnosticText(raw)
    expect(clean).not.toContain('sub.example.com')
    expect(clean).not.toContain('203.0.113.25')
    expect(clean).not.toContain('mysecret')
    expect(clean).not.toContain('8a2e:370:7334')
    expect(clean).toContain('203.0.x.x')
    expect(clean).toContain('<redacted-url>')
    expect(clean).toContain('password=<redacted>')
  })

  it('produces plain-language auth diagnosis only with explicit auth evidence and sanitized markdown', () => {
    const report: FixedIpChainReport = {
      overallOk: false,
      summary: '住宅代理认证失败 (407 Proxy Authentication Required) 203.0.113.25',
      stages: [
        {
          id: 'entry_hop',
          title: '中转节点',
          status: 'ok',
          detail: '连接正常',
          latencyMs: 68,
          hint: null,
        },
        {
          id: 'exit_purity',
          title: '住宅代理',
          status: 'failed',
          detail:
            'HTTP 407 Proxy Authentication Required on 203.0.113.25 password=topsecret',
          latencyMs: 186,
          hint: '检查账密',
        },
      ],
      exitIntel: null,
    }

    const diag = buildPlainLanguageDiagnosis(report, undefined, undefined, {
      useThreeHop: true,
      skipVpsHop: true,
    })
    expect(diag.severity).toBe('error')
    expect(diag.headline).toContain('认证失败')
    expect(diag.repairActions.some((a) => a.id === 'edit_residential')).toBe(true)
    expect(diag.repairActions.some((a) => a.id === 'edit_vps')).toBe(false)

    const md = buildSanitizedDiagnosticMarkdown({
      appVersion: '2.3.2',
      osLabel: 'Windows x64',
      lineName: '美国住宅01',
      report,
      topology: { useThreeHop: true, skipVpsHop: true },
    })
    expect(md).toContain('AnchorIP 脱敏故障诊断报告')
    expect(md).toContain('免 VPS 极简两跳')
    expect(md).not.toContain('203.0.113.25')
    expect(md).not.toContain('topsecret')
  })

  it('reports unlocated on generic timeout without blaming provider credentials or VPS in no-VPS mode', () => {
    const report: FixedIpChainReport = {
      overallOk: false,
      summary: '无法通过免 VPS 极简两跳专线获取出口 IP：request timed out',
      stages: [
        {
          id: 'local_proxy',
          title: '本地代理',
          status: 'ok',
          detail: '已监听',
          latencyMs: 2,
          hint: null,
        },
        {
          id: 'entry_hop',
          title: '订阅中转',
          status: 'ok',
          detail: '香港 01',
          latencyMs: null,
          hint: null,
        },
        {
          id: 'vps_jump',
          title: '跳板 VPS',
          status: 'skipped',
          detail: '免 VPS 跳过',
          latencyMs: null,
          hint: null,
        },
        {
          id: 'exit_purity',
          title: '出口检测',
          status: 'failed',
          detail: '无法通过免 VPS 极简两跳专线获取出口 IP：operation timed out',
          latencyMs: null,
          hint: null,
        },
      ],
      exitIntel: null,
    }

    const diag = buildPlainLanguageDiagnosis(report, undefined, undefined, {
      useThreeHop: true,
      skipVpsHop: true,
    })
    expect(diag.headline).toContain('未定位')
    expect(diag.headline).not.toContain('账号或密码')
    expect(diag.suggestions.join(' ')).not.toContain('跳板 VPS')
    expect(diag.repairActions.some((a) => a.id === 'edit_vps')).toBe(false)
    expect(diag.repairActions.some((a) => a.id === 'retest')).toBe(true)
  })

  it('classifies port-not-listening, no-candidate-entry, skipped-by-design, and dual-source mismatch accurately', () => {
    const portDown = buildPlainLanguageDiagnosis({
      overallOk: false,
      summary: '本地端口未就绪',
      stages: [
        {
          id: 'local_proxy',
          title: '本地代理',
          status: 'failed',
          detail: '127.0.0.1:17897 connection refused',
          latencyMs: null,
          hint: null,
        },
      ],
      exitIntel: null,
    })
    expect(portDown.headline).toContain('端口未监听')
    expect(portDown.repairActions.some((a) => a.id === 'restart_core')).toBe(true)

    const noCandidate = buildPlainLanguageDiagnosis(
      {
        overallOk: false,
        summary: 'EXIT_ENTRY_BLOCKED: 中转入口不可用，无候选节点',
        stages: [],
        exitIntel: null,
      },
      undefined,
      undefined,
      { useThreeHop: true, skipVpsHop: true },
    )
    expect(noCandidate.headline).toContain('中转节点不可用')
    expect(noCandidate.repairActions.some((a) => a.id === 'switch_entry')).toBe(true)

    const directNoTransitOk = buildPlainLanguageDiagnosis(
      {
        overallOk: true,
        summary: '已通过免 VPS 直连住宅专线测得出口 IP',
        stages: [
          {
            id: 'local_proxy',
            title: '本地代理',
            status: 'ok',
            detail: 'ok',
            latencyMs: 1,
            hint: null,
          },
          {
            id: 'entry_hop',
            title: '订阅中转',
            status: 'skipped',
            detail: '无订阅中转',
            latencyMs: null,
            hint: null,
          },
          {
            id: 'vps_jump',
            title: '跳板 VPS',
            status: 'skipped',
            detail: '免 VPS',
            latencyMs: null,
            hint: null,
          },
          {
            id: 'exit_purity',
            title: '出口检测',
            status: 'ok',
            detail: '203.0.113.25',
            latencyMs: 150,
            hint: null,
          },
        ],
        exitIntel: null,
      },
      undefined,
      undefined,
      { useThreeHop: false, skipVpsHop: true },
    )
    expect(directNoTransitOk.severity).toBe('success')

    const mismatch = buildPlainLanguageDiagnosis({
      overallOk: false,
      summary: '仅一家服务返回公网 IP，暂未交叉验证',
      stages: [
        {
          id: 'exit_purity',
          title: '出口检测',
          status: 'warning',
          detail: '203.0.113.25',
          latencyMs: 180,
          hint: '仅一家服务返回公网 IP，暂未交叉验证',
        },
      ],
      exitIntel: null,
    })
    expect(mismatch.severity).toBe('warning')
    expect(mismatch.headline).toContain('双源一致')
    expect(mismatch.repairActions.some((a) => a.id === 'retest')).toBe(true)
  })

  it('redacts non-HTTP proxy URLs, Bearer headers, JSON secrets, PEM blocks, pairing codes, user paths, and compressed IPv6', () => {
    const raw = [
      'proxy=socks5h://alice:s3cr3t@198.51.100.7:1080',
      'tunnel=ssh://root:hunter2@198.51.100.8:22',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      '{"password": "json-secret", "token": "tok_999"}',
      'pair=anchor-v1:18432:AbCdEfGh12345678',
      'home=C:\\Users\\alice\\AppData\\Roaming\\anchor',
      'unix=/Users/bob/Library/Application Support/anchor',
      'v6=2606:4700:: mapped=::ffff:203.0.113.25',
      '-----BEGIN PRIVATE KEY-----\nMIIBVQIBADANBg\n-----END PRIVATE KEY-----',
    ].join('\n')
    const clean = sanitizeDiagnosticText(raw)
    expect(clean).not.toContain('s3cr3t')
    expect(clean).not.toContain('hunter2')
    expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(clean).not.toContain('json-secret')
    expect(clean).not.toContain('tok_999')
    expect(clean).not.toContain('AbCdEfGh12345678')
    expect(clean).not.toContain('alice')
    expect(clean).not.toContain('/Users/bob')
    expect(clean).not.toContain('2606:4700::')
    expect(clean).not.toContain('203.0.113.25')
    expect(clean).not.toContain('MIIBVQIBADANBg')
    expect(clean).toContain('<redacted-key-block>')
    expect(clean).toContain('<redacted-pairing>')
    expect(clean).toContain('<redacted-ipv6>')
  })

  it('never reports green success when probed exit IP mismatches configured IP or overallOk is false', () => {
    const mismatchReport: FixedIpChainReport = {
      overallOk: false,
      summary: '实测公网出口 203.0.113.89 与配置地址 203.0.113.25 不一致',
      stages: [
        {
          id: 'local_proxy',
          title: '本地代理',
          status: 'ok',
          detail: '正常',
          latencyMs: 2,
          hint: null,
        },
        {
          id: 'exit_purity',
          title: '出口检测',
          status: 'warning',
          detail: '203.0.113.89 与配置 203.0.113.25 不一致',
          latencyMs: 160,
          hint: null,
        },
      ],
      exitIntel: {
        exitIp: '203.0.113.89',
        expectedIp: '203.0.113.25',
        ipMatched: false,
        confirmed: true,
        country: 'United States',
        city: 'Los Angeles',
        timezone: 'America/Los_Angeles',
        localTimezoneOffset: '+08:00',
        timezoneMismatch: true,
        asn: 'AS7922',
        org: 'Comcast',
        asnType: 'isp',
        companyType: 'isp',
        isDatacenter: false,
        isDualIsp: true,
        isProxy: false,
        isVpn: false,
        isTor: false,
        isAbuser: false,
        purityScore: 95,
        purityLetter: 'A',
        purityGrade: 'residentialClean',
        latencyMs: 160,
        provider: 'ipapi.is',
      },
    }
    const diag = buildPlainLanguageDiagnosis(mismatchReport)
    expect(diag.severity).toBe('warning')
    expect(diag.headline).not.toContain('全部通过')
    expect(diag.headline).not.toContain('All chain checks passed')
    expect(diag.repairActions.some((a) => a.id === 'edit_residential')).toBe(true)

    // Once user explicitly confirms/pins the gateway's real egress IP, diagnostics aligns as success.
    const pinnedDiag = buildPlainLanguageDiagnosis(
      mismatchReport,
      undefined,
      undefined,
      { useThreeHop: true, skipVpsHop: true, pinnedIp: '203.0.113.89' },
    )
    expect(pinnedDiag.severity).toBe('success')
    expect(pinnedDiag.dimensions?.fixedIpConsistent).toBe(true)
    expect(pinnedDiag.dimensions?.qualityOk).toBe(true)

    // Gateway numeric mismatch returns purityGrade='mismatch'/score=20/F from chain_diag;
    // when pinned and no datacenter/risk flags exist, clean residential gateway still passes.
    const gatewayCleanDiag = buildPlainLanguageDiagnosis(
      {
        ...mismatchReport,
        exitIntel: {
          ...mismatchReport.exitIntel!,
          purityGrade: 'mismatch',
          purityScore: 20,
          purityLetter: 'F',
        },
      },
      undefined,
      undefined,
      { useThreeHop: true, skipVpsHop: true, pinnedIp: '203.0.113.89' },
    )
    expect(gatewayCleanDiag.severity).toBe('success')
    expect(gatewayCleanDiag.dimensions?.fixedIpConsistent).toBe(true)
    expect(gatewayCleanDiag.dimensions?.qualityOk).toBe(true)

    // BUG 21: Locked/pinned IP matching baseline with datacenter / Grade-D risk MUST NOT show green pass.
    const highRiskPinnedReport: FixedIpChainReport = {
      overallOk: false,
      summary: '出口 203.0.113.25 为机房 IP',
      stages: [
        {
          id: 'local_proxy',
          title: '本地代理',
          status: 'ok',
          detail: '正常',
          latencyMs: 2,
          hint: null,
        },
        {
          id: 'exit_purity',
          title: '出口检测',
          status: 'warning',
          detail: '检测到机房风险 (D 32/100)',
          latencyMs: 140,
          hint: null,
        },
      ],
      exitIntel: {
        ...mismatchReport.exitIntel!,
        exitIp: '203.0.113.25',
        expectedIp: '203.0.113.25',
        ipMatched: true,
        isDatacenter: true,
        isDualIsp: false,
        asnType: 'hosting',
        companyType: 'hosting',
        purityScore: 32,
        purityLetter: 'D',
        purityGrade: 'datacenterWarning',
      },
    }
    const riskDiag = buildPlainLanguageDiagnosis(
      highRiskPinnedReport,
      undefined,
      undefined,
      { useThreeHop: true, skipVpsHop: true, pinnedIp: '203.0.113.25' },
    )
    expect(riskDiag.severity).toBe('warning')
    expect(riskDiag.headline).not.toContain('全段检测通过')
    expect(riskDiag.headline).not.toContain('All chain checks passed')
    expect(riskDiag.dimensions?.fixedIpConsistent).toBe(true)
    expect(riskDiag.dimensions?.qualityOk).toBe(false)
    expect(riskDiag.dimensions?.qualityLabel).toContain('32/100')

    const failedNoStages = buildPlainLanguageDiagnosis({
      overallOk: false,
      summary: 'network error',
      stages: [],
      exitIntel: null,
    })
    expect(failedNoStages.severity).toBe('error')
  })
})
