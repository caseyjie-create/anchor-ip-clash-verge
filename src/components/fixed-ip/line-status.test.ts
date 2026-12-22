import { expect, it, vi } from 'vitest'

import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'
import type { ProxyViewV1 } from '@/types/proxy-view'

import { lineEvidence, linePolicy } from './line-evidence'
import {
  blockedRoute,
  exitSampleKey,
  probeFor,
  reportExitLatencyMs,
  resolveEntry,
  sampleEntry,
} from './line-status'
import { protectedApps } from './protection-scope'

vi.mock('@/services/cmds', () => ({}))

it('checks the live rule selector separately from residential reachability', () => {
  const leaf = 'Residential_ISP'
  const view = {
    groups: [{ name: '固定住宅IP', now: 'REJECT', members: [{ name: leaf }] }],
  } as ProxyViewV1
  const state = () => linePolicy(view, leaf, true).state
  expect(state()).toBe('blocked')
  view.groups[0].now = 'AnchorIP_ISP_backup'
  expect(state()).toBe('backup')
  view.groups[0].now = 'Tokyo'
  expect(state()).toBe('ordinary')
  view.groups[0].now = leaf
  expect(state()).toBe('primary')
  expect(linePolicy(view, leaf, false).state).toBe('inactive')
  expect(linePolicy(undefined, leaf, true).state).toBe('pending')
})

it('never treats a probe, another process, or an internal hop as a bound application', () => {
  const line = {
    processNames: ['Code.exe', 'Chrome.exe'],
  } as FixedIpRouteProfile
  const row = (
    process: string,
    chain: string,
    inboundName = '',
    type = 'Tun',
  ) =>
    ({
      metadata: { process, inboundName, type },
      chains: [chain],
    }) as IConnectionsItem
  const leaf = 'Residential_ISP'
  const evidence = lineEvidence(line, leaf, [
    row('other.exe', leaf),
    row('Code.exe', leaf, 'AnchorIP_Check_a'),
    row('Code.exe', leaf, '', 'Inner'),
    row('CHROME.EXE', leaf),
    row('chrome.exe', 'DIRECT'),
  ])
  expect(evidence).toMatchObject({ hits: 1, misses: 1, waiting: 1 })
  const probe = row('AnchorIP.exe', leaf, 'AnchorIP_In_18001')
  probe.metadata.host = 'api.ipify.org'
  expect(lineEvidence({ ...line, processNames: [] }, leaf, [probe]).hits).toBe(
    0,
  )
})

it('follows the rendered dialer through nested selectors as their active node changes', () => {
  const line = { useThreeHop: true, firstHopTarget: 'Airport' } as FixedIpConfig
  const runtime = {
    revision: 'a',
    targets: ['Residential_ISP'],
    safeGroups: ['Airport', 'Auto'],
    dialers: { Residential_ISP: 'US_VPS_Jump', US_VPS_Jump: 'Airport' },
  }
  const view = {
    groups: [
      { name: 'Airport', now: 'Auto' },
      { name: 'Auto', now: 'Tokyo' },
    ],
  } as ProxyViewV1
  expect(resolveEntry(line, 'Residential_ISP', runtime, view)).toBe('Tokyo')
  expect(sampleEntry('Residential_ISP', runtime, view)).toBe('Tokyo')
  view.groups[1].now = 'Osaka'
  expect(resolveEntry(line, 'Residential_ISP', runtime, view)).toBe('Osaka')
  expect(sampleEntry('Residential_ISP', runtime, view)).toBe('Osaka')
  view.groups[1].now = 'DIRECT'
  expect(resolveEntry(line, 'Residential_ISP', runtime, view)).toBe(
    '已阻止直连',
  )
  expect(blockedRoute(runtime, 'Residential_ISP', view)).toBe(true)
  view.groups[1].now = 'REJECT'
  expect(blockedRoute(runtime, 'Residential_ISP', view)).toBe(true)
  runtime.dialers.US_VPS_Jump = 'REJECT'
  expect(blockedRoute(runtime, 'Residential_ISP')).toBe(true)
  expect(blockedRoute(runtime, 'DIRECT')).toBe(false)
})

it('never reuses a sample for another outlet, runtime or saved account', () => {
  const config = { enabled: true } as FixedIpConfig
  const target = { outbound: 'Residential_ISP' }
  const key = exitSampleKey(config, target, 'a')
  expect(exitSampleKey(config, target, 'a', 'Tokyo')).not.toEqual(
    exitSampleKey(config, target, 'a', 'Osaka'),
  )
  expect(key).not.toEqual(exitSampleKey(config, { outbound: 'Tokyo' }, 'a'))
  expect(key).not.toEqual(exitSampleKey(config, target, 'b'))
  expect(key).not.toEqual(exitSampleKey({ ...config }, target, 'a'))
  expect(exitSampleKey(config, target)).toBeNull()
})

it('counts rule-only mixed applications separately from backup, blocked and idle applications', () => {
  const endpoint = { server: '192.0.2.2', port: 1080 }
  const line = {
    enabled: true,
    id: 'main',
    name: 'Main',
    vps: endpoint,
    residential: endpoint,
    backupProfileId: 'second',
    processNames: ['editor.exe', 'idle.exe'],
  } as FixedIpRouteProfile
  const second = {
    ...line,
    id: 'second',
    name: 'Backup',
    processNames: [],
    backupProfileId: undefined,
  }
  const row = (process: string, ...chains: string[]) =>
    ({ metadata: { type: 'Tun', process }, chains }) as IConnectionsItem
  const rows = [
    row('Browser.exe', 'DIRECT'),
    row('browser.exe', 'Residential_ISP'),
    row('editor.exe', 'AnchorIP_ISP_second', '固定住宅IP'),
    row('editor.exe', 'REJECT'),
    row('other.exe', 'DIRECT'),
  ]
  const summary = protectedApps(line, [line, second], rows)
  expect(summary).toMatchObject({ bound: 2, mixed: 1 })
  expect(summary.rows).toMatchObject([
    { name: 'Browser.exe', total: 2, other: 1, hits: 1 },
    { name: 'editor.exe', total: 2, backup: 1, blocked: 1, other: 0 },
    { name: 'idle.exe', total: 0 },
  ])
})

it('extracts real public exit latency rather than stage 1 local proxy latency', () => {
  expect(
    reportExitLatencyMs({
      stages: [
        { id: 'local_proxy', latencyMs: 2 },
        { id: 'exit_purity', latencyMs: 128 },
      ],
      exitIntel: { latencyMs: 124 },
    }),
  ).toBe(124)
  expect(
    reportExitLatencyMs({
      stages: [
        { id: 'local_proxy', latencyMs: 2 },
        { id: 'exit_purity', latencyMs: 128 },
      ],
      exitIntel: null,
    }),
  ).toBe(128)
  expect(
    reportExitLatencyMs({
      stages: [{ id: 'local_proxy', latencyMs: 2 }],
      exitIntel: null,
    }),
  ).toBeUndefined()
})

it('preserves outbound alongside localPort in probeFor for swap/resume probes', () => {
  const mainLine = {
    id: 'main',
    localPort: 18101,
  } as FixedIpRouteProfile
  const extraLine = {
    id: 'jp-01',
    localPort: 18102,
  } as FixedIpRouteProfile
  expect(probeFor(mainLine, 'Residential_ISP')).toEqual({
    port: 18101,
    profileId: undefined,
    outbound: 'Residential_ISP',
  })
  expect(probeFor(extraLine, 'AnchorIP_ISP_jp-01')).toEqual({
    port: 18102,
    profileId: 'jp-01',
    outbound: 'AnchorIP_ISP_jp-01',
  })
})
