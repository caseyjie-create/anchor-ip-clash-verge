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

  it('aggregates core subdomains to registrable domain and pre-recommends only core entries', () => {
    const counts = new Map<string, number>([
      ['api.example.com', 12],
      ['login.example.com', 3],
      ['cdn.example.com', 8],
      ['analytics.example.net', 5],
      ['203.0.113.10', 4],
    ])

    const summary = summarizeRecordedHosts(counts)
    expect(summary.map((e) => [e.domain, e.category, e.recommended, e.hits])).toEqual([
      ['example.com', 'core', true, 15],
      ['cdn.example.com', 'static', false, 8],
      ['analytics.example.net', 'thirdParty', false, 5],
    ])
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
