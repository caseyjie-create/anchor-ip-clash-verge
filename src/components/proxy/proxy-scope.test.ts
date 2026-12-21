import { expect, it } from 'vitest'

import { demoProxyView } from '@/components/home/route-demo'
import type { FixedIpConfig } from '@/services/cmds'

import { dailyView, switchImpact } from './proxy-scope'

it('omits subscription notices from daily groups even without a configured line', () => {
  const entry = demoProxyView.groups[0]
  const node = { kind: 'node' as const, name: '🇭🇰 香港 01', recordId: 'a' }
  const info = { ...node, name: '🇭🇰 套餐到期日期：2030-01-01', recordId: 'b' }
  const group = { ...entry, members: [info, node] }
  const view = dailyView({ ...demoProxyView, groups: [group], global: group })
  expect(view.groups[0].members).toEqual([node])
  expect(view.global?.members).toEqual([node])
  expect(group.members).toHaveLength(2)
})

function configuredEntry(firstHopTarget: string): FixedIpConfig {
  return {
    enabled: true,
    localPortAllowLan: false,
    skipVpsHop: false,
    blockQuic: true,
    blockAnthropicIpv6: true,
    vps: { server: 'v.example', port: 443, proxyType: 'socks5', udp: true },
    residential: {
      server: 'r.example',
      port: 1080,
      proxyType: 'socks5',
      udp: true,
    },
    presetIds: [],
    customDomains: [],
    excludedDomains: [],
    failClosed: true,
    exitLockMode: 'alertOnly',
    useThreeHop: true,
    firstHopTarget,
    processNames: ['browser.exe'],
    extraProfiles: [],
  }
}

it.each(['LoadBalance', 'Fallback', 'URLTest', 'Selector'])(
  'protects every automatic candidate but only the active manual path through %s',
  (type) => {
    const [nested, other, current, inactive] = demoProxyView.groups
    const ref = (name: string) => ({ kind: 'group' as const, name })
    const entry = {
      ...other,
      name: 'Entry',
      type,
      now: type === 'LoadBalance' ? undefined : other.name,
      members: [ref(nested.name), ref(other.name)],
    }
    const branch = {
      ...nested,
      now: current.name,
      members: [ref(current.name), ref(inactive.name)],
    }
    const view = {
      ...demoProxyView,
      groups: [entry, branch, other, current, inactive],
    }
    const config = configuredEntry(entry.name)
    for (const group of [branch, current])
      expect(!!switchImpact(view, group, config)).toBe(type !== 'Selector')
    expect(switchImpact(view, inactive, config)).toBeUndefined()
  },
)

it('keeps line selectors out of daily choices and warns about both the entry and exit', () => {
  const [entry, unrelated] = demoProxyView.groups
  const managed = {
    ...entry,
    name: '固定住宅IP',
    members: [
      { kind: 'node' as const, name: 'Residential_ISP', recordId: 'out' },
    ],
  }
  const view = { ...demoProxyView, groups: [managed, entry, unrelated] }
  const config = configuredEntry(entry.name)
  expect(dailyView(view).groups).toEqual([entry, unrelated])
  expect(switchImpact(view, unrelated, config)).toBeUndefined()
  for (const group of [entry, managed])
    expect(switchImpact(view, group, config)?.[0].processNames).toEqual([
      'browser.exe',
    ])
})
