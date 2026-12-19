import delayManager from '@/services/delay'
import { memberDetails } from '@/types/proxy-view'
import { compareByDelay, DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { matchesRegion, proxyRegion } from '@/utils/proxy-region'
import { compileStringMatcher } from '@/utils/search-matcher'

import type { ResolvedMemberOccurrence } from './use-render-list'

export type ProxySortType = 0 | 1 | 2

export type ProxySearchState = {
  region?: string
  matchCase?: boolean
  matchWholeWord?: boolean
  useRegularExpression?: boolean
}

export function filterSort(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  filterText: string,
  sortType: ProxySortType,
  latencyTimeout?: number,
  searchState?: ProxySearchState,
) {
  const region = searchState?.region
  const scoped = region
    ? proxies.filter(({ member }) => matchesRegion(member.ref.name, region))
    : proxies
  const fp = filterProxies(scoped, groupName, filterText, searchState)
  const sp = sortProxies(fp, groupName, sortType, latencyTimeout)
  return sp
}

const regex1 = /delay([=<>])(\d+|timeout|error)/i
const regex2 = /type=(.*)/i

export const isDelayFilter = (filterText: string) =>
  regex1.test(filterText.trim())

function filterProxies(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  filterText: string,
  searchState?: ProxySearchState,
) {
  const query = filterText.trim()
  if (!query) return proxies

  const res1 = regex1.exec(query)
  if (res1) {
    const symbol = res1[1]
    const symbol2 = res1[2].toLowerCase()
    const value =
      symbol2 === 'error' ? 1e5 : symbol2 === 'timeout' ? 3000 : +symbol2

    return proxies.filter(({ member }) => {
      const delay = delayManager.getDelayFix(member, groupName)

      if (delay < 0) return false
      if (symbol === '=' && symbol2 === 'error') return delay >= 1e5
      if (symbol === '=' && symbol2 === 'timeout')
        return delay < 1e5 && delay >= 3000
      if (symbol === '=') return delay == value
      if (symbol === '<') return delay <= value
      if (symbol === '>') return delay >= value
      return false
    })
  }

  const res2 = regex2.exec(query)
  if (res2) {
    const type = res2[1].toLowerCase()
    return proxies.filter(({ member }) =>
      (memberDetails(member)?.type ?? '').toLowerCase().includes(type),
    )
  }

  const {
    matchCase = false,
    matchWholeWord = false,
    useRegularExpression = false,
  } = searchState ?? {}
  const compiled = compileStringMatcher(query, {
    matchCase,
    matchWholeWord,
    useRegularExpression,
  })

  if (!compiled.isValid) return []
  return proxies.filter(
    ({ member }) =>
      compiled.matcher(member.ref.name) ||
      (!useRegularExpression &&
        !matchWholeWord &&
        proxyRegion(member.ref.name)?.includes(query)),
  )
}

export function availableRegions(names: Iterable<string>) {
  const counts = new Map<string, number>()
  for (const name of names) {
    const region = proxyRegion(name) ?? '其他'
    counts.set(region, (counts.get(region) ?? 0) + 1)
  }
  return new Map(
    [...counts].sort(([a, left], [b, right]) =>
      a === '其他' ? 1 : b === '其他' ? -1 : right - left,
    ),
  )
}

export function nodeScope(query: string, region: string, currentOnly: boolean) {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({
      word,
      country: /^[a-z]{2}$/i.test(word) ? proxyRegion(word) : undefined,
    }))
  return (name: string, current?: string | null) => {
    if (currentOnly && name !== current) return false
    const location = proxyRegion(name) ?? '其他'
    if (region && region !== location) return false
    const label = name.toLowerCase()
    return words.every(
      ({ word, country }) =>
        label.includes(word) || location.includes(word) || location === country,
    )
  }
}

function sortProxies(
  proxies: ResolvedMemberOccurrence[],
  groupName: string,
  sortType: ProxySortType,
  latencyTimeout?: number,
) {
  if (!proxies) return []
  if (sortType === 0) return proxies

  const effectiveTimeout =
    typeof latencyTimeout === 'number' && latencyTimeout > 0
      ? latencyTimeout
      : DEFAULT_DELAY_TIMEOUT

  if (sortType === 1 && proxies.length > 1) {
    return proxies
      .map((proxy) => ({
        proxy,
        delay: delayManager.getDelayFix(proxy.member, groupName),
      }))
      .sort((a, b) => compareByDelay(a.delay, b.delay, effectiveTimeout))
      .map(({ proxy }) => proxy)
  }
  const list = proxies.slice()
  if (sortType !== 1) {
    list.sort((a, b) => a.member.ref.name.localeCompare(b.member.ref.name))
  }

  return list
}
