import { expect, it } from 'vitest'

import { protectionStatus } from './protection-status'

const sample = {
  confirmed: true,
  matched: true,
  expectedIp: '203.0.113.42',
  exitIp: '203.0.113.42',
}
const business = {
  total: 2,
  hits: 2,
  misses: 0,
  backup: 0,
  outside: 7,
  previous: 0,
  blocked: 0,
  unknown: 0,
}
const input = {
  enabled: true,
  blocked: false,
  policy: 'primary' as const,
  business,
  sample,
  fresh: true,
  checking: false,
  failed: false,
  ready: true,
  waiting: 0,
  strict: true,
}

it('separates unrelated destinations from missing and unresolved business connections', () => {
  expect(protectionStatus(input).tone).toBe('ok')
  expect(
    protectionStatus({ ...input, business: { ...business, previous: 1 } }).tone,
  ).toBe('warn')
  expect(
    protectionStatus({
      ...input,
      business: { ...business, hits: 1, misses: 1 },
    }).tone,
  ).toBe('bad')
  expect(
    protectionStatus({ ...input, business: { ...business, unknown: 1 } }).tone,
  ).toBe('warn')
  expect(
    protectionStatus({ ...input, business: { ...business, total: 0, hits: 0 } })
      .tone,
  ).toBe('neutral')
})
it('never reports protection for stale, pending, single-source or fallback results', () => {
  for (const change of [
    { fresh: false },
    { waiting: 1 },
    { sample: { ...sample, confirmed: false } },
    { sample: undefined },
    { policy: 'backup' as const },
    { policy: 'direct' as const },
    { strict: false },
    { checking: true },
    { ready: false },
    { failed: true },
  ]) {
    expect(protectionStatus({ ...input, ...change }).tone).not.toBe('ok')
  }
})
it('checks an explicitly confirmed address ahead of the gateway and detects subsequent drift', () => {
  const gateway = { ...sample, expectedIp: 'gateway.example', matched: false }
  const domainRes = protectionStatus({ ...input, sample: gateway })
  expect(domainRes.tone).toBe('warn')
  expect(domainRes.canonicalState).toBe('unconfirmed')

  const ipGateway = { ...sample, expectedIp: '203.0.113.18', exitIp: '203.0.113.89', matched: false }
  const ipUnpinned = protectionStatus({ ...input, sample: ipGateway })
  expect(ipUnpinned.tone).toBe('warn')
  expect(ipUnpinned.canonicalState).toBe('unconfirmed')

  expect(
    protectionStatus({ ...input, sample: ipGateway, pinned: '203.0.113.89' }).tone,
  ).toBe('ok')
  expect(
    protectionStatus({ ...input, sample: gateway, pinned: sample.exitIp }).tone,
  ).toBe('ok')
  expect(protectionStatus({ ...input, pinned: '203.0.113.11' }).tone).toBe(
    'bad',
  )
})
it('surfaces region-unknown and failed lock enforcement instead of reporting healthy', () => {
  const unknownRegion = protectionStatus({
    ...input,
    lockEval: {
      status: 'unknown',
      violated: false,
      kind: 'region',
      expectedRegion: 'JP',
      observedIp: sample.exitIp,
      reason: '本次探测未返回出口地区信息，无法确认是否符合地区锁定',
    },
  })
  expect(unknownRegion.tone).toBe('warn')
  expect(unknownRegion.label).toContain('地区未知')

  const enforceFailed = protectionStatus({
    ...input,
    enforcementError: { reason: 'kernel busy' },
  })
  expect(enforceFailed.tone).toBe('bad')
  expect(enforceFailed.label).toBe('阻断未生效')
})
