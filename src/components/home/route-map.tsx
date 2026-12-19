import { memo, useId } from 'react'

import land from '@/assets/geo/land.json'

import { type Place, projectRoute } from './route-geo'

type Point = { x: number; y: number }
function Marker({
  city,
  point,
  above,
}: {
  city: Place
  point: Point
  above: boolean
}) {
  const title = city.name === '美因河畔法兰克福' ? '法兰克福' : city.name
  return (
    <g transform={'translate(' + point.x + ' ' + point.y + ')'}>
      <circle r={14} fill="var(--primary-main)" opacity=".13" />
      <circle
        r={6.2}
        fill="var(--primary-main)"
        stroke="var(--panel)"
        strokeWidth={2.4}
      />
      <text
        y={above ? -16 : 28}
        fontSize={15}
        fontWeight={600}
        fill="var(--ink)"
        textAnchor="middle"
        stroke="var(--sky)"
        strokeWidth="4"
        paintOrder="stroke"
      >
        {title.length > 9 ? title.slice(0, 8) + '…' : title}
      </text>
    </g>
  )
}
export const RouteMap = memo(function RouteMap({
  from,
  to,
  active = false,
}: {
  from?: Place
  to?: Place
  active?: boolean
}) {
  const id = useId().replaceAll(':', '')
  const { x, y, scale, start, end } = projectRoute(from, to)
  const both = from && to && from !== to
  const tall = Math.abs(start.x - end.x) < 85
  const cx = (start.x + end.x) / 2 + (tall ? 105 : 0)
  const cy =
    (start.y + end.y) / 2 -
    (tall ? 0 : Math.min(122, Math.abs(start.x - end.x) * 0.44))
  const arc =
    'M' +
    start.x +
    ' ' +
    start.y +
    ' Q' +
    cx +
    ' ' +
    cy +
    ' ' +
    end.x +
    ' ' +
    end.y
  const mid = {
    x: (start.x + end.x + 2 * cx) / 4,
    y: (start.y + end.y + 2 * cy) / 4,
  }
  const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI
  return (
    <svg
      viewBox="0 0 440 232"
      className="flight-map"
      role="img"
      aria-label={
        from || to
          ? '地区示意图，' +
            (from?.name ?? '未标注') +
            '至' +
            (to?.name ?? '未标注')
          : '世界地图，尚未标注地区'
      }
    >
      <defs>
        <pattern
          id={id + 'dots'}
          width="5.4"
          height="5.4"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="2.7" cy="2.7" r="1.48" fill="var(--coast)" />
        </pattern>
        <path d={land} id={id + 'land'} fillRule="evenodd" />
        <clipPath id={id + 'cut'}>
          {[-360, 0, 360].map((shift) => (
            <use
              key={shift}
              href={'#' + id + 'land'}
              transform={
                'translate(' +
                (x + shift * scale) +
                ' ' +
                y +
                ') scale(' +
                scale +
                ')'
              }
            />
          ))}
        </clipPath>
      </defs>
      <g fill="none" stroke="var(--coast)" opacity=".28" strokeWidth=".8">
        <path d="M0 15 Q220 57 440 13 M0 82 Q220 113 440 80 M0 147 Q220 173 440 145 M0 211 Q220 229 440 209 M148 0L124 232 M211 0L205 232 M275 0L294 232 M342 0L384 232 M80 0L33 232" />
      </g>
      <rect
        width="440"
        height="232"
        fill={'url(#' + id + 'dots)'}
        clipPath={'url(#' + id + 'cut)'}
      />
      {both && (
        <g
          fill="none"
          stroke="var(--primary-main)"
          strokeWidth="2.6"
          strokeLinecap="round"
        >
          <path d={arc} strokeDasharray={active ? undefined : '5 6'} />
          <path
            d="M-7 -5L2 0L-7 5"
            transform={
              'translate(' + mid.x + ' ' + mid.y + ') rotate(' + angle + ')'
            }
          />
        </g>
      )}
      {from && (
        <Marker
          city={from}
          point={start}
          above={start.y > end.y ? false : tall && !!both}
        />
      )}
      {to && to !== from && (
        <Marker city={to} point={end} above={end.y < start.y && tall} />
      )}
    </svg>
  )
})
