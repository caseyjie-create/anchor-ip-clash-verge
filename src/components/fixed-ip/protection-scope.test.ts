import { expect, it } from 'vitest'

import type {
  FixedIpRouteProfile,
  PresetCatalogResponse,
} from '@/services/cmds'
import { indexLines } from '@/utils/connection-route'

import { lineEvidence } from './line-evidence'
import { protectedApps, websiteCount } from './protection-scope'

const endpoint = {
  server: '192.0.2.10',
  port: 1080,
  udp: false,
  proxyType: 'socks5' as const,
}
const main: FixedIpRouteProfile = {
  id: 'main',
  name: 'Main',
  enabled: true,
  localPortAllowLan: false,
  useThreeHop: false,
  skipVpsHop: false,
  firstHopTarget: '',
  failClosed: true,
  exitLockMode: 'alertOnly' as const,
  vps: endpoint,
  residential: endpoint,
  localPort: 18101,
  processNames: [],
  presetIds: ['example'],
  customDomains: ['https://private.work.test:443/'],
  backupProfileId: 'alt',
}
const alt = {
  ...main,
  id: 'alt',
  name: 'Alt',
  localPort: 18102,
  presetIds: [],
  customDomains: ['work.test'],
  backupProfileId: undefined,
}
const catalog = {
  categories: [
    {
      items: [
        {
          id: 'example',
          domains: ['service.test'],
          cidrs: ['203.0.113.0/24', '2001:db8::/32'],
        },
      ],
    },
  ],
} as PresetCatalogResponse
function connection(
  host: string,
  chains: string[],
  process = 'App.exe',
  inboundName = '',
) {
  return {
    metadata: { host, process, inboundName, type: 'Tun' },
    chains,
  } as IConnectionsItem
}

it('counts website-only traffic on the designated backup in both summaries', () => {
  const rows = [
    connection('api.service.test', ['AnchorIP_ISP_alt', '固定住宅IP']),
    connection('api.service.test', ['AnchorIP_ISP_alt', '固定IP·Alt']),
    connection(
      'api.service.test',
      ['AnchorIP_ISP_alt', '固定住宅IP'],
      'App.exe',
      'AnchorIP_In_18101',
    ),
  ]
  const lines = [main, alt]
  expect(
    lineEvidence(main, 'Residential_ISP', rows, indexLines(lines)),
  ).toMatchObject({ hits: 0, backup: 1 })
  const apps = protectedApps(main, lines, rows, catalog)
  expect(apps.rows[0].backup).toBe(1)
  expect(apps.business).toMatchObject({ total: 3, backup: 1, misses: 2 })
})

it('reports missed protected destinations even when an app has no line hits', () => {
  const rows = [
    connection('chat.service.test', ['Residential_ISP']),
    connection('otherservice.test', ['Japan']),
    connection('cdn.service.test', ['Japan']),
    connection('private.work.test', ['DIRECT'], 'Miss.exe'),
    connection('sub.work.test', ['AnchorIP_ISP_alt'], 'Miss.exe'),
    connection('203.0.113.2', ['DIRECT'], 'Miss.exe'),
    connection('2001:db8::1', ['REJECT'], 'Miss.exe'),
    connection('api.service.test', [], 'Pending.exe'),
    connection('', ['Japan']),
  ]
  const apps = protectedApps(main, [main, alt], rows, catalog, [
    'cdn.service.test',
  ])
  expect(apps.byProcess.get('app.exe')?.business).toMatchObject({
    total: 1,
    hits: 1,
    outside: 2,
    unknown: 1,
  })
  expect(apps.byProcess.get('miss.exe')?.business).toMatchObject({
    total: 3,
    misses: 2,
    blocked: 1,
    outside: 1,
  })
  expect(apps.business.misses).toBe(2)
  expect(apps.byProcess.get('pending.exe')?.business).toMatchObject({
    total: 1,
    hits: 0,
    unknown: 1,
  })
})

it('respects dedicated ports, exclusions and application precedence over website rules', () => {
  const line = { ...main, processNames: ['App.exe'] }
  expect(websiteCount(line, catalog, ['work.test'])).toBe(4)
  expect(websiteCount(line, catalog, ['private.work.test'])).toBe(3)
  expect(websiteCount(alt, catalog, ['work.test'])).toBe(1)
  const rows = [
    connection('cdn.service.test', ['Japan']),
    connection('work.test', ['DIRECT']),
    connection(
      'cdn.service.test',
      ['Residential_ISP'],
      'App.exe',
      'AnchorIP_In_18101',
    ),
    connection(
      'service.test',
      ['AnchorIP_ISP_alt'],
      'App.exe',
      'AnchorIP_In_18102',
    ),
  ]
  expect(
    protectedApps(line, [line, alt], rows, catalog, ['cdn.service.test'])
      .business,
  ).toMatchObject({ total: 3, hits: 1, misses: 2, outside: 1 })
  expect(
    lineEvidence(line, 'Residential_ISP', rows, indexLines([line, alt])),
  ).toMatchObject({
    hits: 1,
    misses: 2,
  })
})
