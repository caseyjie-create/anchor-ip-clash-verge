import { describe, expect, it } from 'vitest'

import {
  buildSanitizedRuleContribution,
  classifyRecordedHost,
  summarizeRecordedHosts,
} from './rule-recorder'

describe('rule-recorder', () => {
  it('classifies core, static CDN, and third-party telemetry hosts', () => {
    expect(classifyRecordedHost('api.anthropic.com')).toBe('core')
    expect(classifyRecordedHost('login.example.com')).toBe('core')
    expect(classifyRecordedHost('cdn.example.com')).toBe('static')
    expect(classifyRecordedHost('d123.cloudfront.net')).toBe('static')
    expect(classifyRecordedHost('analytics.example.net')).toBe('thirdParty')
    expect(classifyRecordedHost('o123.ingest.sentry.io')).toBe('thirdParty')
  })

  it('defaults to exact hostnames and never widens shared public suffixes', () => {
    const counts = new Map<string, number>([
      ['api.example.com', 12],
      ['login.example.com', 3],
      ['alice.github.io', 4],
      ['shop.pages.dev', 2],
      ['shop.co.nz', 2],
      ['cdn.example.com', 8],
      ['analytics.example.net', 5],
      ['203.0.113.10', 4],
    ])

    const summary = summarizeRecordedHosts(counts)
    const byDomain = new Map(summary.map((e) => [e.domain, e]))

    expect(byDomain.get('api.example.com')?.recommended).toBe(true)
    expect(byDomain.get('api.example.com')?.suggestedParentDomain).toBe('example.com')
    expect(byDomain.get('login.example.com')?.suggestedParentDomain).toBe('example.com')

    // Shared multi-tenant hosting, regional cloud suffixes, and ccTLD roots must NEVER be widened
    expect(byDomain.get('alice.github.io')?.suggestedParentDomain).toBeUndefined()
    expect(byDomain.get('shop.pages.dev')?.suggestedParentDomain).toBeUndefined()
    expect(byDomain.get('shop.co.nz')?.suggestedParentDomain).toBeUndefined()
    expect(byDomain.has('github.io')).toBe(false)
    expect(byDomain.has('pages.dev')).toBe(false)
    expect(byDomain.has('co.nz')).toBe(false)

    const cloudSummary = summarizeRecordedHosts(
      new Map([
        ['mybucket.s3.us-east-1.amazonaws.com', 5],
        ['my-svc-xyz.a.run.app', 3],
        ['acct.blob.core.windows.net', 2],
      ]),
    )
    for (const item of cloudSummary) {
      expect(item.suggestedParentDomain).toBeUndefined()
    }

    expect(byDomain.get('cdn.example.com')?.category).toBe('static')
    expect(byDomain.get('cdn.example.com')?.recommended).toBe(false)
    expect(byDomain.get('analytics.example.net')?.category).toBe('thirdParty')
    expect(byDomain.get('analytics.example.net')?.recommended).toBe(false)
  })

  it('builds sanitized rule contribution JSON without credentials or paths', () => {
    const json = buildSanitizedRuleContribution('ExampleAI', [
      'api.example.com',
      'login.example.com',
      '203.0.113.10',
    ])
    const parsed = JSON.parse(json)
    expect(parsed.schema).toBe('anchor-ip-rule-suggestion-v1')
    expect(parsed.domains).toEqual(['api.example.com', 'login.example.com'])
  })
})
