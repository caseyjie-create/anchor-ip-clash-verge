import { memo, useId } from 'react'

import land from '@/assets/geo/land.json'
import { useBi, useIsEnglish } from '@/services/anchor-i18n'

import type { Place } from './route-geo'

export interface MapArcItem {
  id: string
  label: string
  from?: Place
  to?: Place
  port?: number
  status: 'ok' | 'warn' | 'bad' | 'idle'
  selected?: boolean
  purityLetter?: string
  kind?: 'fixed' | 'subscription'
}

interface GlobalRouteMapProps {
  routes: readonly MapArcItem[]
  onSelect?: (id: string) => void
  masked?: boolean
  compact?: boolean
  emptyHint?: string
}

const VIEW_W = 880
const VIEW_H = 340
// Shift world longitude so Asia-Pacific and Europe-America corridors both sit comfortably inside frame.
// Standard land.json coordinates use equirectangular lon in [-180, 180], lat in [-90, 90] (y = -lat).
const SCALE = 2.02
const ORIGIN_X = 292
const ORIGIN_Y = 196

const projectPoint = (place: Place): { x: number; y: number } => {
  // Wrap negative Americas longitudes (+360) so trans-Pacific Asia -> US arcs flow cleanly left-to-right!
  const lon = place.lon < -30 ? place.lon + 360 : place.lon
  const x = ORIGIN_X + (lon - 75) * SCALE
  const y = ORIGIN_Y - place.lat * SCALE
  return {
    x: Math.max(26, Math.min(VIEW_W - 26, x)),
    y: Math.max(24, Math.min(VIEW_H - 24, y)),
  }
}

const shortCity = (place: Place, isEn: boolean) => {
  if (isEn) {
    const en = place.english || place.name
    return en.length > 13 ? en.slice(0, 12) + '…' : en
  }
  return place.name === '美因河畔法兰克福'
    ? '法兰克福'
    : place.name.length > 7
      ? place.name.slice(0, 6) + '…'
      : place.name
}

const buildArc = (
  a: { x: number; y: number },
  b: { x: number; y: number },
) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const dist = Math.hypot(dx, dy)
  const lift = Math.min(110, Math.max(28, dist * 0.28))
  const cx = (a.x + b.x) / 2
  const cy = Math.min(a.y, b.y) - lift
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
}

const statusToneColor = (status: MapArcItem['status']) => {
  switch (status) {
    case 'ok':
      return '#10b981'
    case 'warn':
      return '#f59e0b'
    case 'bad':
      return '#ef4444'
    default:
      return '#3b82f6'
  }
}

export const GlobalRouteMap = memo(function GlobalRouteMap({
  routes,
  onSelect,
  masked = false,
  compact = false,
  emptyHint,
}: GlobalRouteMapProps) {
  const bi = useBi()
  const isEn = useIsEnglish()
  const rawId = useId()
  const mapId = rawId.replaceAll(':', '')

  // Draw non-selected routes first so the selected line always renders cleanly on top.
  const ordered = [...routes].sort(
    (a, b) => Number(!!a.selected) - Number(!!b.selected),
  )

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className={compact ? 'global-route-map compact' : 'global-route-map'}
      role="img"
      aria-label={bi('全球固定 IP 航线地图', 'Global Fixed IP Route Map')}
    >
      <defs>
        <pattern
          id={`${mapId}-dots`}
          width="5.6"
          height="5.6"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="2.8" cy="2.8" r="1.35" fill="var(--map-dot, var(--coast))" />
        </pattern>
        <path d={land} id={`${mapId}-land`} fillRule="evenodd" />
        <clipPath id={`${mapId}-clip`}>
          {[-360, 0, 360].map((shift) => (
            <use
              key={shift}
              href={`#${mapId}-land`}
              transform={`translate(${ORIGIN_X + (shift - 75) * SCALE} ${ORIGIN_Y}) scale(${SCALE})`}
            />
          ))}
        </clipPath>
        <linearGradient id={`${mapId}-active-arc`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--primary-main)" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
        <filter id={`${mapId}-glow`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Subtle radar latitude / longitude grid */}
      <g
        fill="none"
        stroke="var(--coast)"
        opacity=".22"
        strokeWidth=".75"
        strokeDasharray="3 5"
      >
        <line x1="0" y1="68" x2={VIEW_W} y2="68" />
        <line x1="0" y1="136" x2={VIEW_W} y2="136" />
        <line x1="0" y1="204" x2={VIEW_W} y2="204" />
        <line x1="0" y1="272" x2={VIEW_W} y2="272" />
        <line x1="176" y1="0" x2="176" y2={VIEW_H} />
        <line x1="352" y1="0" x2="352" y2={VIEW_H} />
        <line x1="528" y1="0" x2="528" y2={VIEW_H} />
        <line x1="704" y1="0" x2="704" y2={VIEW_H} />
      </g>

      {/* Dotted continents */}
      <rect
        width={VIEW_W}
        height={VIEW_H}
        fill={`url(#${mapId}-dots)`}
        clipPath={`url(#${mapId}-clip)`}
      />

      {/* Plotted routes */}
      {ordered.map((item) => {
        const start = item.from ? projectPoint(item.from) : undefined
        const end = item.to ? projectPoint(item.to) : undefined
        const hasArc = !!(start && end && item.from !== item.to)
        const arcPath = hasArc ? buildArc(start, end) : undefined
        const endColor = statusToneColor(item.status)
        const active = !!item.selected

        return (
          <g
            key={item.id}
            className={active ? 'map-route active' : 'map-route'}
            style={{ cursor: onSelect ? 'pointer' : 'default' }}
            onClick={() => onSelect?.(item.id)}
          >
            {arcPath && (
              <>
                <path
                  d={arcPath}
                  fill="none"
                  stroke={
                    active ? `url(#${mapId}-active-arc)` : 'var(--primary-main)'
                  }
                  strokeWidth={active ? 3 : 1.5}
                  strokeLinecap="round"
                  strokeDasharray={active ? undefined : '5 5'}
                  opacity={active ? 0.95 : 0.42}
                  filter={active ? `url(#${mapId}-glow)` : undefined}
                />
                {active && (
                  <circle r="4.2" fill="#10b981" filter={`url(#${mapId}-glow)`}>
                    <animateMotion
                      dur="2.8s"
                      repeatCount="indefinite"
                      path={arcPath}
                    />
                  </circle>
                )}
              </>
            )}

            {/* Origin / Transit Marker */}
            {start && item.from && (
              <g transform={`translate(${start.x} ${start.y})`}>
                <circle
                  r={active ? 11 : 7}
                  fill="var(--primary-main)"
                  opacity={active ? 0.16 : 0.1}
                />
                <circle
                  r={active ? 5.2 : 3.8}
                  fill="var(--primary-main)"
                  stroke="var(--panel)"
                  strokeWidth={2}
                />
                {active && (
                  <g transform="translate(0 21)">
                    <rect
                      x="-42"
                      y="-11"
                      width="84"
                      height="19"
                      rx="9.5"
                      fill="var(--panel)"
                      stroke="var(--divider-color)"
                      strokeWidth="1"
                      opacity="0.94"
                    />
                    <text
                      y="2"
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="600"
                      fill="var(--ink)"
                    >
                      {shortCity(item.from, isEn)}
                      {bi('中转', ' Transit')}
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* Destination Residential Exit Marker */}
            {end && item.to && (
              <g transform={`translate(${end.x} ${end.y})`}>
                {active && (
                  <circle r="16" fill={endColor} opacity="0.18">
                    <animate
                      attributeName="r"
                      values="10;20;10"
                      dur="2.4s"
                      repeatCount="indefinite"
                    />
                    <animate
                      attributeName="opacity"
                      values="0.32;0.05;0.32"
                      dur="2.4s"
                      repeatCount="indefinite"
                    />
                  </circle>
                )}
                <circle
                  r={active ? 6.5 : 4.8}
                  fill={endColor}
                  stroke="var(--panel)"
                  strokeWidth={2.2}
                />
                <g transform={`translate(0 ${active ? 23 : 20})`}>
                  <rect
                    x={active ? -58 : -46}
                    y="-11"
                    width={active ? 116 : 92}
                    height="20"
                    rx="10"
                    fill="var(--panel)"
                    stroke={active ? endColor : 'var(--divider-color)'}
                    strokeWidth={active ? 1.3 : 1}
                    opacity="0.96"
                  />
                  <text
                    y="2.5"
                    textAnchor="middle"
                    fontSize={active ? '11.5' : '10.5'}
                    fontWeight={active ? '700' : '600'}
                    fill="var(--ink)"
                  >
                    {shortCity(item.to, isEn)}
                    {item.kind === 'subscription'
                      ? bi(' · 当前节点', ' · Active')
                      : !masked && item.port
                        ? ` :${item.port}`
                        : active
                          ? bi(' · 住宅出口', ' · Exit')
                          : ''}
                  </text>
                </g>
              </g>
            )}
          </g>
        )
      })}
      {ordered.length === 0 && emptyHint && (
        <g transform={`translate(${VIEW_W / 2} ${VIEW_H / 2})`}>
          <rect
            x="-170"
            y="-18"
            width="340"
            height="36"
            rx="18"
            fill="var(--panel)"
            stroke="var(--divider-color)"
            strokeWidth="1"
            opacity="0.94"
          />
          <text
            y="4"
            textAnchor="middle"
            fontSize="12"
            fontWeight="600"
            fill="var(--subtle)"
          >
            {emptyHint}
          </text>
        </g>
      )}
    </svg>
  )
})
