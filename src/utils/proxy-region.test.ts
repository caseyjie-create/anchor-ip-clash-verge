import { expect, it } from 'vitest'

import { automaticRegion, proxyRegion } from './proxy-region'

it('recognizes subscription flag variants consistently and excludes quota entries', () => {
  for (const detect of [proxyRegion, automaticRegion]) {
    expect(detect('🇺🇲 美国 01')).toBe('美国')
    expect(detect('🇨🇳 台湾 02')).toBe('台湾')
    expect(detect('🇨🇳 TPE 03')).toBe('台湾')
    expect(detect('🇨🇳 广州 04')).toBe('中国大陆')
    for (const notice of ['套餐到期日期', '套餐重置日期', '订阅获取时间']) {
      expect(detect('🇭🇰 ' + notice + '：2030-01-01')).toBeUndefined()
    }
  }
  expect(automaticRegion('🇨🇳 台湾 → 日本')).toBeUndefined()
})

it('only automatically selects unambiguous regions recognized on raw node names', () => {
  for (const name of [
    '东京 → 洛杉矶',
    'NRT → LAX',
    'ＪＰ 01',
    '🇯🇵 US',
    'jp.example.org',
  ])
    expect(automaticRegion(name)).toBeUndefined()
  expect(proxyRegion('ＪＰ 01')).toBe('日本')
  expect(automaticRegion('日本 CN2 GIA 东京 NRT')).toBe('日本')
  expect(automaticRegion('香港 HKG 🇭🇰')).toBe('香港')
  expect(automaticRegion('印度尼西亚')).toBe('印度尼西亚')
})
