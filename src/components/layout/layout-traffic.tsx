import {
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  ErrorOutlineRounded,
  MemoryRounded,
} from '@mui/icons-material'
import type { BoxProps, SvgIconProps, TypographyProps } from '@mui/material'
import { Box, Typography } from '@mui/material'
import { useEffect, useRef } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { useMemoryData } from '@/hooks/use-memory-data'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import { useBi } from '@/services/anchor-i18n'
import parseTraffic from '@/utils/parse-traffic'

import { TrafficGraph, type TrafficRef } from './traffic-graph'

const unavailableSx = {
  p: 1,
  minHeight: 60,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  bgcolor: 'error.light',
  borderRadius: 1,
  color: 'error.contrastText',
}

const TrafficUnavailableFallback = () => {
  const { t } = useTranslation()

  return (
    <Box sx={unavailableSx}>
      <ErrorOutlineRounded sx={{ mr: 1, fontSize: 20 }} />
      <Typography variant="caption">
        {t('shared.feedback.errors.trafficUnavailable')}
      </Typography>
    </Box>
  )
}

// Stable identities keep the emotion sx cache effective across the ~1Hz
// traffic-driven re-renders of LayoutTraffic.
const boxStyle: Pick<BoxProps, 'sx'> = {
  sx: {
    display: 'flex',
    alignItems: 'center',
    whiteSpace: 'nowrap',
  },
}
const memoryBoxStyle: Pick<BoxProps, 'sx'> = {
  sx: {
    ...boxStyle.sx,
    cursor: 'auto',
  },
}
const iconStyle: Pick<SvgIconProps, 'sx'> = {
  sx: { mr: '8px', fontSize: 16 },
}
const valStyle: Pick<TypographyProps, 'component' | 'sx'> = {
  component: 'span',
  sx: { flex: '1 1 56px', userSelect: 'none', textAlign: 'center' },
}
const unitStyle: Pick<TypographyProps, 'component' | 'color' | 'sx'> = {
  component: 'span',
  color: 'grey.500',
  sx: {
    flex: '0 1 27px',
    userSelect: 'none',
    fontSize: '12px',
    textAlign: 'right',
  },
}

export function TrafficBar() {
  const bi = useBi()
  const { pathname, search } = useLocation()
  const { verge } = useVerge()
  const port = useDisplayedMixedPort()
  const { masked } = useRoutePrivacy()
  const navigate = useNavigate()
  const home = pathname === '/'
  if (home && new URLSearchParams(search).get('demo') === '1')
    return (
      <footer className="flight-footer demo-footer">
        <b>{bi('本地演示', 'Local Demo')}</b>
        {bi(
          '仅模拟线路、IP 和流量，不接管应用网络',
          ' Simulates routes, IPs, and traffic only; does not modify real network traffic',
        )}
        <span>
          {bi(
            '离开概览与应用调度后结束',
            'Ends when leaving Cockpit or Application Dispatch',
          )}
        </span>
      </footer>
    )
  const stats = home && new URLSearchParams(search).get('view') === 'traffic'
  if (
    home &&
    !stats &&
    (verge?.home_cards as { traffic?: boolean } | undefined)?.traffic === false
  )
    return null
  return (
    <footer className="flight-footer">
      <LayoutTraffic />
      <span>
        {bi('本地端口', 'Local Port')} {home && masked ? '••••' : port || '—'}
      </span>
      <button onClick={() => void navigate(stats ? '/' : '/?view=traffic')}>
        {stats ? bi('返回概览', 'Back to Cockpit') : bi('流量统计', 'Traffic Stats')} ›
      </button>
    </footer>
  )
}

const LayoutTraffic = () => {
  const { t } = useTranslation()
  const { verge } = useVerge()

  const trafficGraph = verge?.traffic_graph ?? true
  const displayMemory = verge?.enable_memory_usage ?? true

  const trafficRef = useRef<TrafficRef>(null)
  const pageVisible = useVisibility()

  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible })
  const {
    response: { data: memory },
  } = useMemoryData({ enabled: displayMemory && pageVisible })

  useEffect(() => {
    if (trafficRef.current) {
      trafficRef.current.appendData({
        up: traffic?.up || 0,
        down: traffic?.down || 0,
        upTotal: traffic?.upTotal || 0,
        downTotal: traffic?.downTotal || 0,
      })
    }
  }, [traffic])

  const [up, upUnit] = parseTraffic(traffic?.up || 0)
  const [down, downUnit] = parseTraffic(traffic?.down || 0)
  const [inuse, inuseUnit] = parseTraffic(memory?.inuse || 0)

  return (
    <ErrorBoundary
      FallbackComponent={TrafficUnavailableFallback}
      onError={(error, errorInfo) =>
        console.error('[LayoutTraffic]', error, errorInfo)
      }
    >
      <Box sx={{ position: 'relative' }}>
        {trafficGraph && pageVisible && (
          <div
            style={{ width: '100%', height: 60, marginBottom: 6 }}
            onClick={trafficRef.current?.toggleStyle}
          >
            <TrafficGraph ref={trafficRef} />
          </div>
        )}

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Box
            title={`${t('home.components.traffic.metrics.uploadSpeed')}`}
            {...boxStyle}
          >
            <ArrowUpwardRounded
              {...iconStyle}
              color={(traffic?.up || 0) > 0 ? 'secondary' : 'disabled'}
            />
            <Typography {...valStyle} color="secondary">
              {up}
            </Typography>
            <Typography {...unitStyle}>{upUnit}/s</Typography>
          </Box>

          <Box
            title={`${t('home.components.traffic.metrics.downloadSpeed')}`}
            {...boxStyle}
          >
            <ArrowDownwardRounded
              {...iconStyle}
              color={(traffic?.down || 0) > 0 ? 'primary' : 'disabled'}
            />
            <Typography {...valStyle} color="primary">
              {down}
            </Typography>
            <Typography {...unitStyle}>{downUnit}/s</Typography>
          </Box>

          {displayMemory && (
            <Box
              title={`${t('home.components.traffic.metrics.memoryUsage')} `}
              {...memoryBoxStyle}
              color={'disabled'}
            >
              <MemoryRounded {...iconStyle} />
              <Typography {...valStyle}>{inuse}</Typography>
              <Typography {...unitStyle}>{inuseUnit}</Typography>
            </Box>
          )}
        </Box>
      </Box>
    </ErrorBoundary>
  )
}
