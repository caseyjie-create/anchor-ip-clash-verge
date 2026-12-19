import { describe, expect, it } from 'vitest'

import {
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
