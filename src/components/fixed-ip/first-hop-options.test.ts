import { expect, it } from 'vitest'

import { demoProxyView } from '@/components/home/route-demo'

import {
  duplicateEntryNames,
  entryFromRegions,
  entryRegions,
  firstHopIssue,
  poolMatches,
} from './first-hop-options'

it('keeps explicit names restricted after subscription refresh and never expands an empty choice', () => {
  const selected = [
    { region: 'JP', nodes: ['日本 01'] },
    { region: 'US', nodes: [] },
  ]
  const selection = entryFromRegions(selected)
  const pool = entryRegions(selection)
  expect(poolMatches(pool, '日本 01')).toBe(true)
  expect(poolMatches(pool, '日本 010')).toBe(false)
  expect(poolMatches(pool, '🇺🇲 美国 07')).toBe(true)
  expect(poolMatches(pool, '韩国 03')).toBe(false)
  expect(
    firstHopIssue({ ...selection, useThreeHop: true }, demoProxyView, []),
  ).toBeUndefined()
  const missing = entryFromRegions([selected[0]])
  expect(
    firstHopIssue({ ...missing, useThreeHop: true }, demoProxyView, []),
  ).toBeTruthy()
  const restored = entryFromRegions([selected[1]])
  expect(restored.firstHopPool).toBeUndefined()
  expect(restored.firstHopRegion).toBe('US')
  expect(
    firstHopIssue(
      { ...entryFromRegions([]), useThreeHop: true },
      demoProxyView,
      [],
    ),
  ).toBeTruthy()
})

const group = demoProxyView.groups[0]
const node = demoProxyView.records[group.now!]
const line = { useThreeHop: true, firstHopTarget: group.name }
const allowed = [group.name]

it('requires a validated group even if the selected member is currently a proxy', () => {
  expect(firstHopIssue(line, demoProxyView, allowed)).toBeUndefined()
  expect(firstHopIssue(line, demoProxyView, [])).toBeTruthy()
  expect(firstHopIssue(line, demoProxyView, undefined)).toBeTruthy()
  for (const bad of [{ now: 'DIRECT' }, { members: [] }]) {
    expect(
      firstHopIssue(
        line,
        { ...demoProxyView, groups: [{ ...group, ...bad }] },
        allowed,
      ),
    ).toBeTruthy()
  }
})

it('blocks direct, aliases and disappeared nodes unless two hops are explicit', () => {
  expect(
    firstHopIssue({ ...line, firstHopTarget: node.name }, demoProxyView, []),
  ).toBeUndefined()
  for (const firstHopTarget of ['DIRECT', 'PROXY', 'absent', '']) {
    expect(
      firstHopIssue({ ...line, firstHopTarget }, demoProxyView, allowed),
    ).toBeTruthy()
  }
  const direct = {
    ...demoProxyView,
    records: { alias: { ...node, type: 'Direct' } },
  }
  expect(
    firstHopIssue({ ...line, firstHopTarget: node.name }, direct, allowed),
  ).toBeTruthy()
  expect(
    firstHopIssue({ ...line, useThreeHop: false }, undefined, undefined),
  ).toBeUndefined()
})

it('allows provider nodes only via matching region and never substitutes another country', () => {
  const provider = {
    ...node,
    name: '东京 01',
    source: {
      kind: 'provider' as const,
      providerName: 'Airport',
      proxyName: '东京 01',
    },
  }
  const view = { ...demoProxyView, records: { provider } }
  const other = {
    ...provider,
    source: { ...provider.source, providerName: 'Other' },
  }
  expect(
    duplicateEntryNames({ ...view, records: { provider, other } }).get(
      provider.name,
    ),
  ).toBe(2)
  expect(
    firstHopIssue({ ...line, firstHopRegion: 'JP' }, view, []),
  ).toBeUndefined()
  expect(
    firstHopIssue({ ...line, firstHopRegion: 'US' }, view, []),
  ).toBeTruthy()
  expect(
    firstHopIssue({ ...line, firstHopTarget: provider.name }, view, []),
  ).toBeTruthy()
})
