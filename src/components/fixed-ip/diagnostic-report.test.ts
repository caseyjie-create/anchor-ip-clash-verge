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

  it('produces plain-language auth diagnosis and sanitized GitHub Issue markdown', () => {
    const report: FixedIpChainReport = {
      overallOk: false,
      summary: '住宅代理认证失败 (407 Proxy Authentication Required) 203.0.113.25',
      stages: [
        {
          id: 'entry',
          title: '中转节点',
          status: 'ok',
          detail: '连接正常',
          latencyMs: 68,
          hint: null,
        },
        {
          id: 'residential',
          title: '住宅代理',
          status: 'failed',
          detail: 'HTTP 407 Proxy Authentication Required on 203.0.113.25 password=topsecret',
          latencyMs: 186,
          hint: '检查账密',
        },
      ],
      exitIntel: null,
    }

    const diag = buildPlainLanguageDiagnosis(report)
    expect(diag.severity).toBe('error')
    expect(diag.headline).toContain('账号或密码')

    const md = buildSanitizedDiagnosticMarkdown({
      appVersion: '2.3.0',
      osLabel: 'Windows x64',
      lineName: '美国住宅01',
      report,
    })
    expect(md).toContain('AnchorIP 脱敏故障诊断报告')
    expect(md).not.toContain('203.0.113.25')
    expect(md).not.toContain('topsecret')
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
})
