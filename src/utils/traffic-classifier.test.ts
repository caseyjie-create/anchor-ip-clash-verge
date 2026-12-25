import { describe, expect, it } from 'vitest'

import type { FixedIpConfig } from '@/services/cmds'

import { rememberConnectionLine } from './connection-route'
import {
  protectedRoutes,
  auditSensitiveConnections,
  classifyConnectionChains,
  matchSensitiveFamily,
} from './traffic-classifier'

describe('traffic-classifier', () => {
  it('classifies residential, multi-region residential, airport, direct, and reject chains', () => {
    expect(classifyConnectionChains(['Residential_ISP', '固定住宅IP'])).toEqual(
      { lane: 'residential', groupLabel: '固定住宅IP' },
    )

    expect(
      classifyConnectionChains(['AnchorIP_ISP_uk', '固定IP·英国TikTok']),
    ).toEqual({ lane: 'residential', groupLabel: '固定IP·英国TikTok' })

    expect(classifyConnectionChains(['HK-01', 'PROXY'])).toEqual({
      lane: 'airport',
      groupLabel: 'PROXY',
    })

    expect(classifyConnectionChains(['DIRECT'])).toEqual({
      lane: 'direct',
      groupLabel: 'DIRECT',
    })

    expect(classifyConnectionChains(['REJECT', '固定住宅IP'])).toEqual({
      lane: 'reject',
      groupLabel: 'REJECT',
    })

    expect(classifyConnectionChains(['REJECT'])).toEqual({
      lane: 'reject',
      groupLabel: 'REJECT',
    })

    // Non-fail-closed fallback leaks inside `固定住宅IP` must NEVER be misclassified as residential.
    expect(classifyConnectionChains(['DIRECT', '固定住宅IP'])).toEqual({
      lane: 'direct',
      groupLabel: 'DIRECT',
    })

    expect(classifyConnectionChains(['香港机场', '固定住宅IP'])).toEqual({
      lane: 'airport',
      groupLabel: '香港机场',
    })
  })

  it('only flags selected traffic and aggregates sockets without counting internal hops', () => {
    const line = {
      enabled: true,
      vps: { server: 'relay', port: 1080 },
      residential: { server: 'exit', port: 1081 },
      customDomains: [],
      presetIds: ['openai'],
      processNames: [],
    }
    const config = {
      ...line,
      excludedDomains: ['assets.openai.com'],
      extraProfiles: [
        {
          ...line,
          id: 'uk',
          name: 'UK',
          processNames: ['app.exe'],
          presetIds: [],
        },
      ],
    } as unknown as FixedIpConfig
    const expected = protectedRoutes(
      config,
      new Map([['openai', ['openai.com']]]),
    )
    const socket = (
      host: string,
      process = 'browser.exe',
      type = 'Tun',
      chains = ['DIRECT'],
    ) =>
      ({
        metadata: { host, process, type },
        chains,
        upload: 1,
        download: 9,
      }) as IConnectionsItem
    const beforeBinding = socket('chat.openai.com')
    rememberConnectionLine(beforeBinding)
    const items = auditSensitiveConnections(
      [
        beforeBinding,
        socket('chat.openai.com'),
        socket('chat.openai.com'),
        socket('chat.openai.com', 'browser.exe', 'Inner'),
        socket('claude.ai'),
        socket('assets.openai.com'),
        socket('api.openai.com', 'app.exe', 'Tun', ['AnchorIP_ISP_uk']),
      ],
      undefined,
      expected,
    )
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ unexpected: true, count: 2, bytes: 20 })
    expect(items[1]).toMatchObject({ unexpected: false, family: 'UK' })
  })

  it('checks Codex destinations separately unless the whole process is bound', () => {
    const line = {
      enabled: true,
      skipVpsHop: true,
      residential: { server: 'exit', port: 1081 },
      processNames: [],
    }
    const config = {
      ...line,
      presetIds: ['gpt'],
      excludedDomains: ['openai.com', 'extra.test', '203.0.113.7'],
      extraProfiles: [
        {
          ...line,
          id: 'other',
          localPort: 18102,
          customDomains: ['extra.test', '192.0.2.7', '203.0.113.8'],
        },
      ],
    } as unknown as FixedIpConfig
    const preset = {
      domains: ['chatgpt.com', 'openai.com', 'api.openai.com'],
      cidrs: ['203.0.113.0/24', '2001:db8::/32'],
      processNames: ['codex.exe'],
    }
    const catalog = new Map([['gpt', preset]])
    const socket = (host: string, destinationIP = '', inboundName = '') =>
      ({
        metadata: { host, destinationIP, process: 'Codex.exe', inboundName },
        chains: ['DIRECT'],
      }) as IConnectionsItem
    const scope = protectedRoutes(config, catalog)
    expect(scope(socket('qq.com'))).toBeUndefined()
    const gpt = { ...socket('chatgpt.com'), chains: ['Residential_ISP'] }
    const split = auditSensitiveConnections(
      [gpt, socket('qq.com')],
      undefined,
      scope,
    )
    expect(split).toMatchObject([{ host: 'chatgpt.com', unexpected: false }])
    expect(scope(socket('api.openai.com'))?.line.id).toBe('main')
    expect(scope(socket('openai.com'))).toBeUndefined()
    expect(scope(socket('extra.test'))?.line.id).toBe('other')
    expect(scope(socket('', '203.0.113.7'))?.line.id).toBe('main')
    expect(scope(socket('', '192.0.2.7'))).toBeNull()
    expect(scope(socket('192.0.2.7'))).toBeNull()
    expect(scope(socket('203.0.113.7'))?.line.id).toBe('main')
    expect(scope(socket('203.0.113.8'))?.line.id).toBe('main')
    expect(scope(socket('[2001:db8::7]'))?.line.id).toBe('main')
    const bound = protectedRoutes(
      { ...config, processNames: ['codex.exe'], excludedDomains: ['qq.com'] },
      catalog,
    )
    expect(bound(socket('qq.com'))?.line.id).toBe('main')
    expect(bound(socket('qq.com', '', 'AnchorIP_In_18102'))?.line.id).toBe(
      'other',
    )
  })

  it('accepts a configured backup only via its originating selector, never a pinned port', () => {
    const line = {
      enabled: true,
      vps: { server: 'relay', port: 1080 },
      residential: { server: 'exit', port: 1081 },
      customDomains: [],
      presetIds: [],
      processNames: [],
    }
    const config = {
      ...line,
      processNames: ['app.exe'],
      localPort: 19011,
      backupProfileId: 'alt',
      extraProfiles: [
        { ...line, id: 'alt', name: 'West' },
        {
          ...line,
          id: 'second',
          name: 'West',
          processNames: ['other.exe'],
          backupProfileId: 'main',
        },
      ],
    } as unknown as FixedIpConfig
    const expected = protectedRoutes(config, new Map())
    const audit = (chains: string[], process = 'app.exe', inboundName = '') =>
      auditSensitiveConnections(
        [{ metadata: { process, inboundName }, chains } as IConnectionsItem],
        undefined,
        expected,
      )[0]
    const routed = ['AnchorIP_ISP_alt', '固定住宅IP']
    expect(audit(routed)).toMatchObject({ backup: 'West', unexpected: false })
    expect(audit(routed, 'app.exe', 'AnchorIP_In_19011').unexpected).toBe(true)
    expect(audit(['AnchorIP_ISP_alt', '固定IP·West']).unexpected).toBe(true)
    expect(audit(['AnchorIP_ISP_alt']).unexpected).toBe(true)
    expect(audit([...routed, 'DIRECT']).unexpected).toBe(true)
    expect(
      audit(['Residential_ISP', '固定IP·West'], 'other.exe').unexpected,
    ).toBe(true)
    expect(
      audit(['Residential_ISP', '固定IP·West #2'], 'other.exe'),
    ).toMatchObject({
      backup: '主专线',
      unexpected: false,
    })
  })

  it('matches sensitive AI and social families and sorts leaks first', () => {
    expect(matchSensitiveFamily('api.openai.com')).toBe('ChatGPT / OpenAI')
    expect(matchSensitiveFamily('claude.ai')).toBe('Claude / Anthropic')
    expect(matchSensitiveFamily('example.org')).toBeNull()

    const items = auditSensitiveConnections([
      {
        id: '1',
        upload: 100,
        download: 400,
        chains: ['Residential_ISP', '固定住宅IP'],
        metadata: { host: 'chatgpt.com', process: 'chrome.exe' },
      } as IConnectionsItem,
      {
        id: '2',
        upload: 50,
        download: 50,
        chains: ['HK-01', 'PROXY'],
        metadata: { host: 'abs.twimg.com', process: 'chrome.exe' },
      } as IConnectionsItem,
    ])

    expect(items).toHaveLength(2)
    expect(items[0].host).toBe('abs.twimg.com')
    expect(items[0].lane).toBe('airport')
    expect(items[1].host).toBe('chatgpt.com')
    expect(items[1].lane).toBe('residential')
  })
})
