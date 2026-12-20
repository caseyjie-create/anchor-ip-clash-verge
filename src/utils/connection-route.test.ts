import { expect, it } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import {
  connectionOutbound,
  indexLines,
  recordedEntry,
  routeForConnection,
} from './connection-route'

it('keeps a shared Tokyo dialer separate from each application exit', () => {
  const line = {
    id: 'main',
    name: 'Main',
    enabled: true,
    useThreeHop: true,
    processNames: ['browser.exe'],
    vps: { server: '192.0.2.1', port: 443 },
    residential: { server: '198.51.100.1', port: 1080 },
  } as FixedIpRouteProfile
  const second = {
    ...line,
    id: 'us',
    name: 'USA',
    residential: { ...line.residential, server: '198.51.100.2' },
  }
  const lines = indexLines([line, second])
  const resolve = (leaf: string, type = 'HTTPS', closed = false) =>
    routeForConnection(
      {
        chains: [leaf, '固定住宅IP'],
        metadata: {
          type,
          process: 'browser.exe',
          destinationIP: line.vps.server,
          destinationPort: '443',
        } as IConnectionsItem['metadata'],
      },
      lines,
      closed,
    )
  expect(resolve('Residential_ISP').matched).toBe(line)
  expect(resolve('AnchorIP_ISP_us').matched).toBe(second)
  expect(resolve('Tokyo-01', 'Inner').configured).toBeUndefined()
  for (const leaf of ['Tokyo-01', 'DIRECT', 'REJECT'])
    expect(resolve(leaf).matched).toBeUndefined()
  const closed = resolve('Residential_ISP', 'HTTPS', true)
  expect(closed.matched).toBeUndefined()
  expect(closed.historical).toBe(line)
  expect(resolve('Tokyo-01').configured).toBe(line)
  const record = {
    chains: ['Tokyo-01', 'US_VPS_Jump', 'Residential_ISP', '固定住宅IP'],
    metadata: { type: 'HTTP' } as IConnectionsItem['metadata'],
  }
  expect(routeForConnection(record, lines, false).matched).toBe(line)
  expect(connectionOutbound(record.chains)).toBe('Residential_ISP')
  expect(recordedEntry(record.chains)).toBe('Tokyo-01')
  expect(recordedEntry(['Residential_ISP', '固定住宅IP'])).toBeUndefined()
  expect(
    recordedEntry(['Tokyo-01', 'US_VPS_Jump', 'AnchorIP_ISP_us']),
  ).toBeUndefined()
  record.chains.unshift('REJECT')
  expect(recordedEntry(record.chains)).toBeUndefined()
  expect(connectionOutbound(record.chains)).toBe('REJECT')
  expect(routeForConnection(record, lines, false).matched).toBeUndefined()
})
