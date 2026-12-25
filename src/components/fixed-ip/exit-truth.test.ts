import { describe, expect, it } from 'vitest'

import type { FixedIpRouteProfile, PresetCatalogResponse } from '@/services/cmds'
import { indexLines, rememberConnectionLine } from '@/utils/connection-route'

import {
  evaluateAppExitTruth,
  evaluateConnectionExitTruth,
  type ExitTruthContext,
} from './exit-truth'
import { guardReport } from './guard-report'
import { lineEndpointFingerprint, type CachedPuritySnapshot } from './purity-cache'

const makeLine = (
  id: string,
  name: string,
  ip: string,
  overrides: Partial<FixedIpRouteProfile> = {},
): FixedIpRouteProfile => ({
  id,
  name,
  enabled: true,
  useThreeHop: true,
  skipVpsHop: true,
  firstHopTarget: 'Tokyo-01',
  firstHopRegion: undefined,
  firstHopPool: [],
  vps: {
    proxyType: 'socks5',
    server: '',
    port: 0,
    username: '',
    password: '',
    udp: true,
  },
  residential: {
    proxyType: 'socks5',
    server: ip,
    port: 1080,
    username: 'u',
    password: 'p',
    udp: true,
  },
  failClosed: true,
  backupProfileId: undefined,
  exitLockMode: 'exactIpLock',
  lockedExitIp: ip,
  lockedExitRegion: 'US',
  presetIds: [],
  customDomains: [],
  processNames: [],
  localPort: 18101,
  localPortAllowLan: false,
  localPortUsername: '',
  localPortPassword: '',
  ...overrides,
})

const makeConn = (
  id: string,
  host: string,
  chains: string[],
  process = 'chrome.exe',
  rule = 'ProcessName',
  rulePayload = 'chrome.exe',
): IConnectionsItem =>
  ({
    id,
    upload: 100,
    download: 200,
    start: '2026-12-22T01:00:00Z',
    chains,
    rule,
    rulePayload,
    metadata: {
      network: 'tcp',
      type: 'HTTP',
      host,
      destinationIP: '',
      destinationPort: '443',
      sourceIP: '127.0.0.1',
      sourcePort: '50000',
      process,
      processPath: `C:\\Apps\\${process}`,
      inboundName: '',
      remoteDestination: '',
    },
  }) as unknown as IConnectionsItem

const makeSnap = (
  line: FixedIpRouteProfile,
  overrides: Partial<CachedPuritySnapshot> = {},
): CachedPuritySnapshot => ({
  exitIp: line.residential.server,
  location: 'US · Los Angeles',
  isp: 'AS7922 Comcast',
  purityScore: 98,
  purityLetter: 'A+',
  isDualIsp: true,
  latencyMs: 140,
  confirmed: true,
  checkedAt: 1_700_000_000_000,
  endpointKey: lineEndpointFingerprint(line),
  intel: {
    exitIp: line.residential.server,
    expectedIp: line.residential.server,
    ipMatched: true,
    confirmed: true,
    sampledEntry: 'Tokyo-01',
    country: 'United States',
    city: 'Los Angeles',
    timezone: 'America/Los_Angeles',
    localTimezoneOffset: '+08:00',
    timezoneMismatch: true,
    asn: 'AS7922',
    org: 'Comcast',
    asnType: 'isp',
    companyType: 'isp',
    isDatacenter: false,
    isDualIsp: true,
    isProxy: false,
    isVpn: false,
    isTor: false,
    isAbuser: false,
    purityScore: 98,
    purityLetter: 'A+',
    purityGrade: 'residentialClean',
    latencyMs: 140,
    provider: 'ipapi.is',
  },
  ...overrides,
})

describe('A1 unified exit truth', () => {
  const NOW = 1_700_000_060_000 // +60s after sample
  const usMain = makeLine('main', '美国专线', '203.0.113.18', {
    processNames: ['chrome.exe'],
  })
  const jpExtra = makeLine('jp', '日本专线', '198.51.100.44', {
    lockedExitRegion: 'JP',
    localPort: 18102,
  })
  const byLeaf = indexLines([usMain, jpExtra])

  const baseCtx = (overrides: Partial<ExitTruthContext> = {}): ExitTruthContext => ({
    byLeaf,
    purities: {
      main: makeSnap(usMain),
      jp: makeSnap(jpExtra, {
        location: 'JP · Tokyo',
        intel: {
          ...makeSnap(jpExtra).intel!,
          country: 'Japan',
          city: 'Tokyo',
        },
      }),
    },
    nowMs: NOW,
    pinnedIpForLine: (line) => line.lockedExitIp ?? null,
    ...overrides,
  })

  it('never substitutes bound line IP for DIRECT, REJECT, or waiting connections', () => {
    const directRow = makeConn('c1', 'chatgpt.com', ['DIRECT', 'MATCH'], 'chrome.exe', 'MATCH', '')
    const directTruth = evaluateConnectionExitTruth(directRow, baseCtx(), {
      fallbackBoundLine: usMain,
    })
    expect(directTruth.state).toBe('missed')
    expect(directTruth.tone).toBe('bad')
    expect(directTruth.actualLine).toBeUndefined()
    expect(directTruth.probe).toBeUndefined()
    expect(directTruth.label).toContain('未命中')

    const appDirect = evaluateAppExitTruth([directRow], usMain, baseCtx())
    expect(appDirect.state).toBe('missed')
    expect(appDirect.hitCount).toBe(0)
    expect(appDirect.primaryHitProbe).toBeUndefined()
    expect(appDirect.badgeLabel).not.toContain('203.0.113.18')

    const rejectRow = makeConn('c2', 'chatgpt.com', ['REJECT', '固定住宅IP'])
    const rejectTruth = evaluateConnectionExitTruth(rejectRow, baseCtx(), {
      fallbackBoundLine: usMain,
    })
    expect(rejectTruth.state).toBe('blocked')
    expect(rejectTruth.probe).toBeUndefined()
    expect(rejectTruth.label).not.toContain('203.0.113.18')

    const waitingApp = evaluateAppExitTruth([], usMain, baseCtx())
    expect(waitingApp.state).toBe('waiting')
    expect(waitingApp.badgeLabel).toContain('等待新连接')
    expect(waitingApp.badgeLabel).not.toContain('203.0.113.18')
  })

  it('judges protected and normal split-tunnel targets separately within one browser process', () => {
    const siteBoundMain = makeLine('main', '美国专线', '203.0.113.18', {
      processNames: [],
      presetIds: ['chatgpt'],
    })
    const catalog = {
      version: '1',
      checkedRemote: true,
      categories: [
        {
          id: 'ai',
          name: 'AI',
          items: [
            {
              id: 'chatgpt',
              name: 'ChatGPT',
              domains: ['chatgpt.com'],
              cidrs: [],
            },
          ],
        },
      ],
    } as unknown as PresetCatalogResponse

    const ctx = baseCtx({
      byLeaf: indexLines([siteBoundMain]),
      catalog,
      purities: { main: makeSnap(siteBoundMain) },
    })

    const normalDirect = makeConn('n1', 'example.cn', ['DIRECT', 'MATCH'], 'chrome.exe', 'MATCH', '')
    const protectedHit = makeConn(
      'p1',
      'chatgpt.com',
      ['Tokyo-01', 'Residential_ISP', '固定住宅IP'],
      'chrome.exe',
      'DomainSuffix',
      'chatgpt.com',
    )
    const protectedMiss = makeConn(
      'p2',
      'chatgpt.com',
      ['DIRECT', 'MATCH'],
      'chrome.exe',
      'MATCH',
      '',
    )

    const normalTruth = evaluateConnectionExitTruth(normalDirect, ctx)
    expect(normalTruth.state).toBe('outside')
    expect(normalTruth.tone).toBe('neutral')
    expect(normalTruth.probe).toBeUndefined()

    // Allowed direct + protected hit should NOT raise business miss alarm.
    const okMixed = evaluateAppExitTruth([normalDirect, protectedHit], undefined, ctx)
    expect(okMixed.state).toBe('verified')
    expect(okMixed.tone).toBe('ok')
    expect(okMixed.missedCount).toBe(0)
    expect(okMixed.outsideCount).toBe(1)

    // Protected deviation MUST surface as missed and locatable.
    const badMixed = evaluateAppExitTruth([normalDirect, protectedMiss], undefined, ctx)
    expect(badMixed.state).toBe('missed')
    expect(badMixed.missedCount).toBe(1)
  })

  it.each(['Codex.exe', 'Claude.exe', 'Mail.exe'])(
    'checks protected requests independently in %s and ignores stale feeds',
    (app) => {
      const main = { ...usMain, processNames: [], customDomains: ['service.test'] }
      const ctx = baseCtx({ byLeaf: indexLines([main]) })
      const normal = makeConn('1', 'qq.com', ['DIRECT'], app)
      const hit = makeConn('2', 'service.test', ['Tokyo-01', 'Residential_ISP'], app)
      const blocked = makeConn('3', 'service.test', ['REJECT'], app)
      const miss = makeConn('4', 'api.service.test', ['DIRECT'], app)
      const inspect = (connections: IConnectionsItem[], fresh = true) =>
        guardReport({ ctx, connections, probes: new Map(), ready: true, fresh, mode: 'rule' })
      expect(inspect([normal, hit, blocked])).toMatchObject({ issues: [], blocked: 1 })
      expect(inspect([normal, hit, miss]).issues).toEqual([
        { app, kind: 'miss', lineId: 'main', target: 'api.service.test', observedAt: Date.parse(miss.start) },
      ])
      expect(inspect([miss], false).issues).toEqual([])
      const partial = evaluateAppExitTruth([normal, blocked], undefined, ctx)
      expect(partial.badgeLabel).not.toContain('无外网出口')
    },
  )

  it('only applies a new binding to new sockets and preserves closed history', () => {
    const old = makeConn('old', 'qq.com', ['DIRECT'])
    rememberConnectionLine(old)
    const updated = { ...old, upload: 400 }
    const fresh = makeConn('new', 'qq.com', ['DIRECT'])
    const ctx = baseCtx()
    const result = guardReport({
      ctx, connections: [updated, fresh], probes: new Map(),
      fresh: true, ready: true, mode: 'rule',
    })
    expect(result.beforeBinding).toBe(1)
    expect(result.issues).toHaveLength(1)
    expect(evaluateConnectionExitTruth(updated, ctx).tone).toBe('neutral')
    expect(evaluateConnectionExitTruth(updated, ctx, { closed: true }).state).not.toBe('missed')
    expect(evaluateConnectionExitTruth(fresh, ctx).state).toBe('missed')
  })

  it('reports the dedicated port target even when the app is bound to another line', () => {
    const row = makeConn('p', 'qq.com', ['Residential_ISP'])
    row.metadata.inboundName = 'AnchorIP_In_18102'
    const app = evaluateAppExitTruth([row], usMain, baseCtx())
    expect(app.detail).toContain(jpExtra.name)
    expect(app.expectedLine?.id).toBe(jpExtra.id)
  })

  it('avoids assigning a destination to the wrong line while presets load', () => {
    const ctx = baseCtx({
      byLeaf: indexLines([
        { ...usMain, processNames: [], customDomains: ['service.test'] },
        { ...jpExtra, presetIds: ['pending'] },
      ]),
    })
    const report = guardReport({
      ctx,
      connections: [makeConn('1', 'service.test', ['Tokyo-01', 'AnchorIP_ISP_jp'])],
      probes: new Map(),
      fresh: true,
      ready: false,
      mode: 'rule',
    })
    expect(report.rulesComplete).toBe(false)
    expect(report.routes[0].outcome).toBe('unknown')
    expect(report.issues).toEqual([])
  })

  it('identifies the affected line when one app uses two protected routes', () => {
    const ctx = baseCtx({
      byLeaf: indexLines([
        { ...usMain, processNames: [], customDomains: ['one.test'] },
        { ...jpExtra, customDomains: ['two.test'] },
      ]),
      purities: {
        main: makeSnap(usMain),
        jp: makeSnap(jpExtra, { exitIp: '198.51.100.45' }),
      },
    })
    const rows = [
      makeConn('1', 'one.test', ['Tokyo-01', 'Residential_ISP']),
      makeConn('2', 'two.test', ['Tokyo-01', 'AnchorIP_ISP_jp']),
    ]
    const app = evaluateAppExitTruth(rows, undefined, ctx)
    expect(app.state).toBe('anomaly')
    expect(app.badgeLabel).toContain(jpExtra.name)
  })

  it('keeps 3-day-old single-source, pre-switch, closed, and masked samples strictly honest', () => {
    const hitRow = makeConn(
      'h1',
      'chatgpt.com',
      ['Tokyo-01', 'Residential_ISP', '固定住宅IP'],
    )

    // 1. 3-day-old single-source snapshot cannot turn green.
    const staleSingle = makeSnap(usMain, {
      confirmed: false,
      checkedAt: NOW - 3 * 24 * 60 * 60 * 1000,
    })
    const staleTruth = evaluateConnectionExitTruth(
      hitRow,
      baseCtx({ purities: { main: staleSingle } }),
    )
    expect(staleTruth.state).toBe('unverified')
    expect(staleTruth.tone).not.toBe('ok')
    expect(staleTruth.probe?.historicalOnly).toBe(true)

    // 2. Pre-switch entry sample cannot turn green.
    const preSwitchTruth = evaluateConnectionExitTruth(
      hitRow,
      baseCtx({
        currentEntryByLine: new Map([['main', 'Osaka-02']]),
      }),
    )
    expect(preSwitchTruth.state).toBe('unverified')
    expect(preSwitchTruth.tone).not.toBe('ok')
    expect(preSwitchTruth.probe?.freshness).toBe('entry_changed')

    // 3. Recent dual-source sample turns green.
    const freshTruth = evaluateConnectionExitTruth(
      hitRow,
      baseCtx({
        currentEntryByLine: new Map([['main', 'Tokyo-01']]),
      }),
    )
    expect(freshTruth.state).toBe('verified')
    expect(freshTruth.tone).toBe('ok')
    expect(freshTruth.probe?.exitIp).toBe('203.0.113.18')

    // 4. Closed historical connection is NOT overwritten by live probe.
    const closedTruth = evaluateConnectionExitTruth(hitRow, baseCtx(), {
      closed: true,
    })
    expect(closedTruth.closed).toBe(true)
    expect(closedTruth.probe).toBeUndefined()
    expect(closedTruth.tone).not.toBe('ok')

    // 5. Privacy mask hides raw IP everywhere.
    const maskedTruth = evaluateConnectionExitTruth(
      hitRow,
      baseCtx({ masked: true }),
    )
    expect(maskedTruth.probe?.exitIp).toBeUndefined()
    expect(maskedTruth.label).not.toContain('203.0.113.18')
    expect(maskedTruth.detail).not.toContain('203.0.113.18')
  })

  it('flags wrong-line routing without leaking expected line IP', () => {
    const wrongLineRow = makeConn(
      'w1',
      'chatgpt.com',
      ['Tokyo-01', 'AnchorIP_ISP_jp', '固定IP·日本专线'],
    )
    const truth = evaluateConnectionExitTruth(wrongLineRow, baseCtx(), {
      fallbackBoundLine: usMain,
    })
    expect(truth.state).toBe('missed')
    expect(truth.expectedLine?.id).toBe('main')
    expect(truth.actualLine?.id).toBe('jp')
    expect(truth.probe?.exitIp).toBe('198.51.100.44')
    expect(truth.label).not.toContain('203.0.113.18')
  })

  it('invalidates cached verification after transit switch even on connections using the new transit hop', () => {
    const newHopRow = makeConn(
      'h-osaka',
      'chatgpt.com',
      ['Osaka-02', 'Residential_ISP', '固定住宅IP'],
    )
    // Snapshot was probed via Tokyo-01, while current transit and live connection moved to Osaka-02.
    const switchedTruth = evaluateConnectionExitTruth(
      newHopRow,
      baseCtx({
        currentEntryByLine: new Map([['main', 'Osaka-02']]),
      }),
    )
    expect(switchedTruth.state).toBe('unverified')
    expect(switchedTruth.tone).not.toBe('ok')
    expect(switchedTruth.probe?.freshness).toBe('entry_changed')

    // Legacy 3-hop snapshot missing sampledEntry must also require re-probe when currentEntry is known.
    const snapWithoutEntry = makeSnap(usMain, {
      sampledEntry: undefined,
      intel: { ...makeSnap(usMain).intel!, sampledEntry: undefined },
    })
    const untaggedTruth = evaluateConnectionExitTruth(
      newHopRow,
      baseCtx({
        purities: { main: snapWithoutEntry },
        currentEntryByLine: new Map([['main', 'Osaka-02']]),
      }),
    )
    expect(untaggedTruth.state).toBe('unverified')
    expect(untaggedTruth.probe?.freshness).toBe('entry_unknown')
  })

  it('scrubs raw IPs from lock-pause and drift details when screenshot privacy is enabled', () => {
    const hitRow = makeConn(
      'h-paused',
      'chatgpt.com',
      ['Tokyo-01', 'Residential_ISP', '固定住宅IP'],
    )
    const pausedTruth = evaluateConnectionExitTruth(
      hitRow,
      baseCtx({
        masked: true,
        lockPauses: {
          main: {
            profileId: 'main',
            pausedAt: NOW - 5_000,
            reason: '出口由 203.0.113.18 变为 198.51.100.89',
            expectedIp: '203.0.113.18',
            observedIp: '198.51.100.89',
          },
        },
      }),
    )
    expect(pausedTruth.state).toBe('anomaly')
    expect(pausedTruth.detail).not.toContain('203.0.113.18')
    expect(pausedTruth.detail).not.toContain('198.51.100.89')
    expect(pausedTruth.label).not.toContain('203.0.113.18')
    expect(pausedTruth.label).not.toContain('198.51.100.89')
  })

  it('distinguishes unconfirmed gateway/domain exits from verified and pinned-baseline exits', () => {
    const alertGateway = makeLine('main', '美国专线', '203.0.113.18', {
      exitLockMode: 'alertOnly',
      lockedExitIp: undefined,
      processNames: ['chrome.exe'],
    })
    const mismatchSnap = makeSnap(alertGateway, {
      exitIp: '203.0.113.89',
      intel: {
        ...makeSnap(alertGateway).intel!,
        exitIp: '203.0.113.89',
        expectedIp: '203.0.113.18',
        ipMatched: false,
        confirmed: true,
      },
    })
    const hitRow = makeConn(
      'h-unconfirmed',
      'chatgpt.com',
      ['Tokyo-01', 'Residential_ISP', '固定住宅IP'],
    )
    const unpinnedCtx: ExitTruthContext = {
      byLeaf: indexLines([alertGateway]),
      purities: { main: mismatchSnap },
      nowMs: NOW,
      pinnedIpForLine: () => null,
    }

    // Case A: dual-source consistent, alertOnly, no pinned baseline, IP != configured -> unconfirmed (NOT verified!)
    const connUnconfirmed = evaluateConnectionExitTruth(hitRow, unpinnedCtx)
    expect(connUnconfirmed.state).toBe('unconfirmed')
    expect(connUnconfirmed.tone).toBe('warn')
    expect(connUnconfirmed.label).toContain('出口待确认')
    expect(connUnconfirmed.label).not.toContain('已核验')

    const appUnconfirmed = evaluateAppExitTruth([hitRow], alertGateway, unpinnedCtx)
    expect(appUnconfirmed.state).toBe('unconfirmed')
    expect(appUnconfirmed.tone).toBe('warn')
    expect(appUnconfirmed.unconfirmedCount).toBe(1)
    expect(appUnconfirmed.badgeLabel).toContain('出口待确认')

    const inspect = (observedBaseline?: string, confirmed = true) =>
      guardReport({
        ctx: {
          ...unpinnedCtx,
          purities: { main: { ...mismatchSnap, observedBaseline, confirmed } },
        },
        probes: new Map(),
        connections: [hitRow],
        ready: true,
        fresh: true,
        mode: 'rule',
      })
    expect(inspect().issues).toEqual([])
    expect(inspect('203.0.113.90', false).issues).toEqual([])
    expect(inspect('203.0.113.90').issues).toEqual([{ kind: 'drift', lineId: 'main' }])
    expect(inspect(mismatchSnap.exitIp).resolved).toContainEqual({
      kind: 'drift', lineId: 'main', observedAt: mismatchSnap.checkedAt,
    })

    // Case B: once the user confirms/pins 203.0.113.89 (including via lockedExitIp with default resolver), turns verified.
    const pinnedGateway = { ...alertGateway, lockedExitIp: '203.0.113.89' }
    const pinnedSnap = makeSnap(pinnedGateway, {
      exitIp: '203.0.113.89',
      intel: {
        ...makeSnap(pinnedGateway).intel!,
        exitIp: '203.0.113.89',
        expectedIp: '203.0.113.18',
        ipMatched: false,
        confirmed: true,
      },
    })
    const pinnedTruth = evaluateConnectionExitTruth(hitRow, {
      byLeaf: indexLines([pinnedGateway]),
      purities: { main: pinnedSnap },
      nowMs: NOW,
    })
    expect(pinnedTruth.state).toBe('verified')
    expect(pinnedTruth.tone).toBe('ok')

    // Case C: domain residential host without pinned baseline -> unconfirmed.
    const domainLine = makeLine('main', '美国域名专线', 'us-res.provider.net', {
      exitLockMode: 'alertOnly',
      lockedExitIp: undefined,
    })
    const domainSnap = makeSnap(domainLine, {
      exitIp: '203.0.113.89',
      intel: {
        ...makeSnap(domainLine).intel!,
        exitIp: '203.0.113.89',
        expectedIp: 'us-res.provider.net',
        ipMatched: false,
        confirmed: true,
      },
    })
    const domainTruth = evaluateConnectionExitTruth(hitRow, {
      byLeaf: indexLines([domainLine]),
      purities: { main: domainSnap },
      nowMs: NOW,
      pinnedIpForLine: () => null,
    })
    expect(domainTruth.state).toBe('unconfirmed')
    expect(domainTruth.tone).toBe('warn')
  })
})
