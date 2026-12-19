import { expect, it } from 'vitest'

import type { FixedIpRouteProfile } from '@/services/cmds'

import { indexLines, routeForConnection } from './connection-route'

it('keeps a shared Tokyo dialer separate from each application exit', () => {
  const line = {
    id: 'main',
    enabled: true,
    useThreeHop: true,
    processNames: ['browser.exe'],
    vps: { server: '192.0.2.1', port: 443 },
    residential: { server: '198.51.100.1', port: 1080 },
  } as FixedIpRouteProfile
  const second = {
    ...line,
    id: 'us',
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
  expect(resolve('Residential_ISP', 'HTTPS', true).matched).toBeUndefined()
})
