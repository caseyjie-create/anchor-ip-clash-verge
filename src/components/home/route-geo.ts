import data from '@/assets/geo/cities.json'
import type { FixedIpConfig } from '@/services/cmds'
import { regionLabel } from '@/utils/proxy-region'

export type MapRoute = Pick<
  FixedIpConfig,
  | 'vps'
  | 'residential'
  | 'useThreeHop'
  | 'firstHopTarget'
  | 'firstHopRegion'
  | 'firstHopPool'
> & { id?: string; name?: string; skipVpsHop?: boolean }
export type Place = {
  name: string
  english: string
  region: string
  lon: number
  lat: number
}
export type Labels = { from?: string; to?: string }

export function readSavedRoutePlaces(id = 'main'): Labels {
  try {
    return (
      JSON.parse(
        localStorage.getItem('anchor:route-places:' + (id || 'main')) ?? '{}',
      ) ?? {}
    )
  } catch {
    return {}
  }
}

const regions: Place[] = [
  { name: '欧洲', english: 'Europe', region: 'EU', lon: 12, lat: 50 },
  { name: '日本', english: 'Japan', region: 'JP', lon: 138, lat: 36 },
  { name: '美国', english: 'United States', region: 'US', lon: -99, lat: 39 },
  { name: '英国', english: 'United Kingdom', region: 'GB', lon: -2, lat: 54 },
  { name: '德国', english: 'Germany', region: 'DE', lon: 10, lat: 51 },
  { name: '法国', english: 'France', region: 'FR', lon: 2, lat: 47 },
  { name: '加拿大', english: 'Canada', region: 'CA', lon: -107, lat: 55 },
  { name: '荷兰', english: 'Netherlands', region: 'NL', lon: 5, lat: 52 },
  { name: '韩国', english: 'South Korea', region: 'KR', lon: 128, lat: 36 },
]
export const places: Place[] = [
  ...(data as [string, string, string, number, number][]).map(
    ([name, english, region, lon, lat]) => ({
      name,
      english,
      region,
      lon,
      lat,
    }),
  ),
  ...regions,
]
export const placeKey = (p: Place) => p.region + '-' + p.lon + '-' + p.lat
const byKey = new Map(places.map((p) => [placeKey(p), p]))
const aliases: Record<string, string[]> = {
  香港: ['hkg', 'hk', 'hongkong'],
  洛杉矶: ['lax', 'la'],
  亚特兰大: ['atl'],
  东京: ['tyo', 'nrt', 'hnd'],
  新加坡: ['sin', 'sg'],
  伦敦: ['lhr', 'lon'],
  阿姆斯特丹: ['ams'],
  美因河畔法兰克福: ['fra', '法兰克福'],
  纽约: ['nyc'],
  欧洲: ['eu'],
  美国: ['usa', 'us'],
  日本: ['jp'],
}
const index = places
  .flatMap((p) =>
    [p.name, p.english, ...(aliases[p.name] ?? [])]
      .filter(Boolean)
      .map((value) => ({ p, value: value.toLowerCase() })),
  )
  .sort((a, b) => b.value.length - a.value.length)
export function inferPlace(text: string) {
  const str = text
    .trim()
    .toLowerCase()
    .replace(/\.[a-z]{2}\.?(?::\d+)?$/, '')
  if (!str || /^[\d.:]+$/.test(str)) return
  const words = ' ' + str.replace(/[^a-z]+/g, ' ') + ' '
  let best: Place | undefined
  for (const { p, value } of index) {
    if (
      /^[a-z ]+$/.test(value)
        ? words.includes(' ' + value + ' ')
        : value.length > 1 && str.includes(value)
    ) {
      if (!regions.includes(p)) return p
      best ??= p
    }
  }
  return best
}
export function routePlaces(route: MapRoute, labels: Labels = {}, node = '') {
  const rawName = route.name ?? ''
  const parts = rawName.split(/→|➜|⇒|[-=]+>|至|到|\bto\b|\s[-–—]\s/i)
  let start = parts.length > 1 ? parts[0] : ''
  let end = parts[parts.length - 1]
  if (parts.length === 1) {
    const viaParts = rawName.split(/经|\bvia\b/i)
    if (viaParts.length === 2) {
      // "洛杉矶经亚特兰大" / "Hong Kong via Europe": destination first, transit after "经/via".
      end = viaParts[0]
      start = viaParts[1]
    }
  }
  const auto =
    route.useThreeHop &&
    (route.firstHopRegion ??
      (route.firstHopPool?.length
        ? route.firstHopPool[0].region
        : undefined))
  const source = route.useThreeHop
    ? node || (auto ? '' : route.firstHopTarget)
    : route.skipVpsHop
      ? ''
      : route.vps.server
  const from =
    byKey.get(labels.from ?? '') ??
    inferPlace(source) ??
    inferPlace(auto ? regionLabel(auto) : start) ??
    inferPlace(start)
  const to =
    byKey.get(labels.to ?? '') ??
    inferPlace(end) ??
    inferPlace(route.residential.server)
  return { from, to }
}

// Unwrap the shorter arc so a trans-Pacific route stays in one viewport.
export function projectRoute(from?: Place, to?: Place) {
  const center = from ?? to
  const dx = from && to ? ((to.lon - from.lon + 540) % 360) - 180 : 0
  const dy = from && to ? from.lat - to.lat : 0
  const scale = center
    ? Math.min(
        285 / Math.max(12, Math.abs(dx)),
        115 / Math.max(6, Math.abs(dy)),
      )
    : 1.12
  const x = 238 - (center ? center.lon + dx / 2 : 8) * scale
  const y = center ? 130 + (center.lat - dy / 2) * scale : 135
  const point = (side: number) => ({
    x: 238 + (side * dx * scale) / 2,
    y: 130 + (side * dy * scale) / 2,
  })
  return { scale, x, y, start: point(-1), end: point(1) }
}
