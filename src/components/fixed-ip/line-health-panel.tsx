import { DeleteOutlineRounded, MonitorHeartRounded } from '@mui/icons-material'
import {
  Box,
  Button,
  Card,
  CardContent,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { Fragment, useState } from 'react'

import {
  clearLineHealthHistory,
  UNOBSERVED_GAP_MS,
  useLineHealthReport,
} from '@/components/fixed-ip/line-health-history'
import { useBi } from '@/services/anchor-i18n'
import type { FixedIpConfig } from '@/services/cmds'
import { configuredLines } from '@/utils/connection-route'

interface LineHealthPanelProps {
  config?: FixedIpConfig
}

const formatClock = (ts: number): string => {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${m}-${day} ${h}:${min}`
}

export function LineHealthPanel({ config }: LineHealthPanelProps) {
  const bi = useBi()
  const formatDuration = (ms: number): string => {
    if (ms <= 0) return bi('0 分钟', '0 min')
    const mins = Math.max(1, Math.round(ms / 60_000))
    if (mins < 60) return bi(`${mins} 分钟`, `${mins} min`)
    const hours = Math.floor(mins / 60)
    const rem = mins % 60
    return rem
      ? bi(`${hours} 小时 ${rem} 分钟`, `${hours}h ${rem}m`)
      : bi(`${hours} 小时`, `${hours}h`)
  }
  const formatCoverage = (spanMs: number, sampleCount: number): string => {
    if (sampleCount <= 0) return bi('尚未观测', 'Unobserved')
    if (spanMs < 60_000)
      return bi(`覆盖 <1 分钟 · ${sampleCount} 次`, `<1m span · ${sampleCount} checks`)
    const mins = Math.round(spanMs / 60_000)
    if (mins < 60)
      return bi(`覆盖 ${mins} 分钟 · ${sampleCount} 次`, `${mins}m span · ${sampleCount} checks`)
    const hours = Math.floor(mins / 60)
    if (hours < 48)
      return bi(`覆盖 ${hours} 小时 · ${sampleCount} 次`, `${hours}h span · ${sampleCount} checks`)
    const days = Math.round((hours / 24) * 10) / 10
    return bi(`覆盖 ${days} 天 · ${sampleCount} 次`, `${days}d span · ${sampleCount} checks`)
  }
  const localizeWindowLabel = (label: string) =>
    label === '最近 24 小时'
      ? bi('最近 24 小时', 'Last 24h')
      : label === '最近 7 天'
        ? bi('最近 7 天', 'Last 7d')
        : label === '最近 30 天'
          ? bi('最近 30 天', 'Last 30d')
          : label

  const lines = configuredLines(config)
  const [selectedId, setSelectedId] = useState<string>(lines[0]?.id ?? 'main')
  const activeId = lines.some((l) => l.id === selectedId)
    ? selectedId
    : (lines[0]?.id ?? 'main')
  const report = useLineHealthReport(activeId)
  const windows = [report.windows.h24, report.windows.d7, report.windows.d30]
  const h24 = report.windows.h24
  const d30 = report.windows.d30

  const slots = 36
  const emptyPrefix = Math.max(0, slots - report.recentSamples.length)

  return (
    <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
      <CardContent>
        <Stack spacing={2}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            sx={{
              alignItems: { xs: 'stretch', sm: 'center' },
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <MonitorHeartRounded color="primary" fontSize="small" />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                  {bi(
                    '7×24 专线可用率与故障时间轴',
                    '24×7 Line Availability & Incident Timeline',
                  )}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {bi(
                    '自动记录 5 分钟巡检、唤醒复检与手动体检；关机或休眠空窗标为「未观测」，不误计故障。',
                    'Logs 5-minute probes, wake re-checks, and manual tests. Offline/sleep gaps are marked unobserved and never counted as incidents.',
                  )}
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              {lines.length > 0 && (
                <FormControl size="small" sx={{ minWidth: 165 }}>
                  <InputLabel>{bi('查看专线', 'Select Line')}</InputLabel>
                  <Select
                    label={bi('查看专线', 'Select Line')}
                    value={activeId}
                    onChange={(e) => setSelectedId(e.target.value)}
                  >
                    {lines.map((line) => (
                      <MenuItem key={line.id} value={line.id}>
                        {line.name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
              <Button
                size="small"
                color="inherit"
                startIcon={<DeleteOutlineRounded fontSize="small" />}
                disabled={!report.lastSampleAt}
                onClick={() => clearLineHealthHistory(activeId)}
                sx={{ whiteSpace: 'nowrap' }}
              >
                {bi('清空记录', 'Clear History')}
              </Button>
            </Stack>
          </Stack>

          <div className="v2-kpi-grid">
            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>{bi('24 小时观测在线率', '24h Observed Uptime')}</span>
                <span
                  className={
                    h24.uptimePct === null
                      ? 'v2-badge v2-badge-cobalt'
                      : h24.uptimePct >= 99
                        ? 'v2-badge v2-badge-emerald'
                        : h24.uptimePct >= 95
                          ? 'v2-badge v2-badge-amber'
                          : 'v2-badge v2-badge-rose'
                  }
                >
                  {h24.sampleCount > 0
                    ? bi(`${h24.sampleCount} 次采样`, `${h24.sampleCount} samples`)
                    : bi('未观测', 'Unobserved')}
                </span>
              </div>
              <div className="v2-kpi-value">
                {h24.uptimePct !== null ? `${h24.uptimePct.toFixed(1)}%` : '—'}
              </div>
              <Typography variant="caption" color="text.secondary">
                {formatCoverage(h24.observedSpanMs, h24.sampleCount)}
                {report.lastOkAt
                  ? bi(
                      ` · 最近成功 ${formatClock(report.lastOkAt)}`,
                      ` · Last OK ${formatClock(report.lastOkAt)}`,
                    )
                  : ''}
              </Typography>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>
                  {bi('平均实测延迟（24h / 30d）', 'Avg Exit Latency (24h / 30d)')}
                </span>
                <span className="v2-badge v2-badge-cyan">
                  {bi('稳定度观测', 'Stability')}
                </span>
              </div>
              <div className="v2-kpi-value" style={{ fontSize: 19 }}>
                {h24.avgLatencyMs !== null ? `${h24.avgLatencyMs}ms` : '—'}
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                  sx={{ ml: 1 }}
                >
                  / 30d{' '}
                  {d30.avgLatencyMs !== null ? `${d30.avgLatencyMs}ms` : '—'}
                </Typography>
              </div>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>{bi('30 天故障与出口变化', '30d Incidents & Drift')}</span>
                <span
                  className={
                    d30.incidentCount > 0 || d30.driftCount > 0
                      ? 'v2-badge v2-badge-amber'
                      : 'v2-badge v2-badge-emerald'
                  }
                >
                  {d30.incidentCount === 0 && d30.driftCount === 0
                    ? bi('运行平稳', 'Steady')
                    : bi('有波动记录', 'Events Logged')}
                </span>
              </div>
              <div className="v2-kpi-value" style={{ fontSize: 19 }}>
                {bi(
                  `${d30.incidentCount} 故障 · ${d30.driftCount} 漂移`,
                  `${d30.incidentCount} incidents · ${d30.driftCount} drift`,
                )}
              </div>
            </div>
          </div>

          <div className="v2-heartbeat-strip">
            <Stack
              direction="row"
              sx={{
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1,
              }}
            >
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                {bi(
                  '近期观测心跳条（每格为一次独立探测，虚线代表休眠/未运行间隔）',
                  'Recent Probe Heartbeat (each bar is one probe; dashed gap marks sleep/offline)',
                )}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {report.lastSampleAt
                  ? bi(
                      `最近观测：${formatClock(report.lastSampleAt)}`,
                      `Last probe: ${formatClock(report.lastSampleAt)}`,
                    )
                  : bi('等待首次巡检采样', 'Waiting for first probe')}
              </Typography>
            </Stack>
            <div
              className="v2-heartbeat-bars"
              role="img"
              aria-label={bi('近期专线观测心跳', 'Recent line heartbeat')}
            >
              {Array.from({ length: emptyPrefix }).map((_, idx) => (
                <span
                  // eslint-disable-next-line @eslint-react/no-array-index-key
                  key={`empty-${idx}`}
                  className="v2-hb-tick"
                  data-state="empty"
                />
              ))}
              {report.recentSamples.map((sample, idx) => {
                const prev = idx > 0 ? report.recentSamples[idx - 1] : null
                const hasGap =
                  prev !== null && sample.ts - prev.ts > UNOBSERVED_GAP_MS
                const state = !sample.ok
                  ? 'fail'
                  : sample.kind === 'drift'
                    ? 'drift'
                    : 'ok'
                const tip = `${formatClock(sample.ts)} · ${
                  !sample.ok
                    ? sample.note || bi('探测失败', 'Probe failed')
                    : sample.kind === 'drift'
                      ? bi('出口变化', 'Exit IP drift')
                      : bi('正常', 'OK')
                }${sample.latencyMs ? ` · ${sample.latencyMs}ms` : ''}`
                return (
                  <Fragment key={`${sample.ts}-${sample.kind}`}>
                    {hasGap && (
                      <Tooltip
                        title={bi(
                          '休眠或未运行空窗（未观测）',
                          'Sleep or offline gap (unobserved)',
                        )}
                      >
                        <span className="v2-hb-gap" />
                      </Tooltip>
                    )}
                    <Tooltip title={tip}>
                      <span className="v2-hb-tick" data-state={state} />
                    </Tooltip>
                  </Fragment>
                )
              })}
            </div>
          </div>

          <div className="ledger-table">
            <table>
              <thead>
                <tr>
                  <th>{bi('质量指标', 'Metric')}</th>
                  {windows.map((w) => (
                    <th key={w.label}>{localizeWindowLabel(w.label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{bi('观测在线率与覆盖', 'Observed Uptime & Span')}</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.uptimePct !== null ? (
                        <Stack spacing={0.25} sx={{ alignItems: 'flex-start' }}>
                          <span
                            className={
                              w.uptimePct >= 99
                                ? 'v2-badge v2-badge-emerald'
                                : w.uptimePct >= 95
                                  ? 'v2-badge v2-badge-amber'
                                  : 'v2-badge v2-badge-rose'
                            }
                          >
                            {w.uptimePct.toFixed(1)}%
                          </span>
                          <Typography variant="caption" color="text.secondary">
                            {formatCoverage(w.observedSpanMs, w.sampleCount)}
                            {w.lastOkAt
                              ? bi(
                                  ` · 成功 ${formatClock(w.lastOkAt)}`,
                                  ` · OK ${formatClock(w.lastOkAt)}`,
                                )
                              : ''}
                          </Typography>
                        </Stack>
                      ) : (
                        bi('未观测', 'Unobserved')
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>{bi('平均延迟', 'Avg Latency')}</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.avgLatencyMs !== null ? `${w.avgLatencyMs}ms` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>
                    {bi(
                      '确认故障（连续≥2次或锁定暂停）',
                      'Confirmed Incidents (≥2 fails or lock pause)',
                    )}
                  </td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.sampleCount > 0
                        ? bi(`${w.incidentCount} 次`, String(w.incidentCount))
                        : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>{bi('公网出口变化', 'Public Exit Drift')}</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.sampleCount > 0
                        ? bi(`${w.driftCount} 次`, String(w.driftCount))
                        : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>{bi('观测期最长中断', 'Longest Observed Outage')}</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.sampleCount > 0
                        ? formatDuration(w.longestOutageMs)
                        : '—'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              {bi('状态与故障时间轴', 'Status & Incident Timeline')}
            </Typography>
            {report.timeline.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {bi(
                  '暂无观测记录。开启首页出口监控、执行端口池批量体检或点击「体检所选专线」后，这里会自动累计在线率与故障恢复时间轴。',
                  'No observations yet. Enable cockpit exit monitoring, run a Port Pool batch audit, or test a line to build availability and incident history.',
                )}
              </Typography>
            ) : (
              <div className="v2-timeline">
                {report.timeline.map((evt) => (
                  <div
                    key={`${evt.ts}-${evt.title}`}
                    className="v2-timeline-item"
                    data-tone={evt.tone}
                  >
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ fontFamily: 'Consolas, monospace', minWidth: 88 }}
                    >
                      {formatClock(evt.ts)}
                    </Typography>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      {evt.title}
                    </Typography>
                    {evt.detail && (
                      <Typography variant="caption" color="text.secondary">
                        · {evt.detail}
                      </Typography>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  )
}
