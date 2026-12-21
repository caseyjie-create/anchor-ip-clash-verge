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
import type { FixedIpConfig } from '@/services/cmds'
import { configuredLines } from '@/utils/connection-route'

interface LineHealthPanelProps {
  config?: FixedIpConfig
}

const formatDuration = (ms: number): string => {
  if (ms <= 0) return '0 分钟'
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) return `${mins} 分钟`
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `${hours} 小时 ${rem} 分钟` : `${hours} 小时`
}

const formatCoverage = (spanMs: number, sampleCount: number): string => {
  if (sampleCount <= 0) return '尚未观测'
  if (spanMs < 60_000) return `覆盖 <1 分钟 · ${sampleCount} 次`
  const mins = Math.round(spanMs / 60_000)
  if (mins < 60) return `覆盖 ${mins} 分钟 · ${sampleCount} 次`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `覆盖 ${hours} 小时 · ${sampleCount} 次`
  const days = Math.round((hours / 24) * 10) / 10
  return `覆盖 ${days} 天 · ${sampleCount} 次`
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
                  7×24 专线可用率与故障时间轴
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  自动记录 5 分钟巡检、唤醒复检与手动体检；关机或休眠空窗标为「未观测」，不误计故障。
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              {lines.length > 0 && (
                <FormControl size="small" sx={{ minWidth: 165 }}>
                  <InputLabel>查看专线</InputLabel>
                  <Select
                    label="查看专线"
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
                清空记录
              </Button>
            </Stack>
          </Stack>

          {/* Top 3 KPI Summary Cards matching AnchorIP V2 language */}
          <div className="v2-kpi-grid">
            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>24 小时观测在线率</span>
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
                  {h24.sampleCount > 0 ? `${h24.sampleCount} 次采样` : '未观测'}
                </span>
              </div>
              <div className="v2-kpi-value">
                {h24.uptimePct !== null ? `${h24.uptimePct.toFixed(1)}%` : '—'}
              </div>
              <Typography variant="caption" color="text.secondary">
                {formatCoverage(h24.observedSpanMs, h24.sampleCount)}
                {report.lastOkAt ? ` · 最近成功 ${formatClock(report.lastOkAt)}` : ''}
              </Typography>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>平均实测延迟（24h / 30d）</span>
                <span className="v2-badge v2-badge-cyan">稳定度观测</span>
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
                <span>30 天故障与出口变化</span>
                <span
                  className={
                    d30.incidentCount > 0 || d30.driftCount > 0
                      ? 'v2-badge v2-badge-amber'
                      : 'v2-badge v2-badge-emerald'
                  }
                >
                  {d30.incidentCount === 0 && d30.driftCount === 0
                    ? '运行平稳'
                    : '有波动记录'}
                </span>
              </div>
              <div className="v2-kpi-value" style={{ fontSize: 19 }}>
                {d30.incidentCount} 故障 · {d30.driftCount} 漂移
              </div>
            </div>
          </div>

          {/* Uptime Kuma-style Heartbeat Strip */}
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
                近期观测心跳条（每格为一次独立探测，虚线代表休眠/未运行间隔）
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {report.lastSampleAt
                  ? `最近观测：${formatClock(report.lastSampleAt)}`
                  : '等待首次巡检采样'}
              </Typography>
            </Stack>
            <div className="v2-heartbeat-bars" role="img" aria-label="近期专线观测心跳">
              {Array.from({ length: emptyPrefix }).map((_, idx) => (
                <span
                  // Static placeholder slots before first observations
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
                    ? sample.note || '探测失败'
                    : sample.kind === 'drift'
                      ? '出口变化'
                      : '正常'
                }${sample.latencyMs ? ` · ${sample.latencyMs}ms` : ''}`
                return (
                  <Fragment key={`${sample.ts}-${sample.kind}`}>
                    {hasGap && (
                      <Tooltip title="休眠或未运行空窗（未观测）">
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

          {/* Consistent Traffic Ledger Table for 24h / 7d / 30d */}
          <div className="ledger-table">
            <table>
              <thead>
                <tr>
                  <th>质量指标</th>
                  {windows.map((w) => (
                    <th key={w.label}>{w.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>观测在线率与覆盖</td>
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
                            {w.lastOkAt ? ` · 成功 ${formatClock(w.lastOkAt)}` : ''}
                          </Typography>
                        </Stack>
                      ) : (
                        '未观测'
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>平均延迟</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.avgLatencyMs !== null ? `${w.avgLatencyMs}ms` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>确认故障（连续≥2次或锁定暂停）</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.sampleCount > 0 ? `${w.incidentCount} 次` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>公网出口变化</td>
                  {windows.map((w) => (
                    <td key={w.label}>
                      {w.sampleCount > 0 ? `${w.driftCount} 次` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>观测期最长中断</td>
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

          {/* Vertical Status Timeline */}
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              状态与故障时间轴
            </Typography>
            {report.timeline.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                暂无观测记录。开启首页出口监控、执行端口池批量体检或点击「体检所选专线」后，这里会自动累计在线率与故障恢复时间轴。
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
