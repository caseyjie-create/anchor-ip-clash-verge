import {
  CheckCircleOutlineRounded,
  DeleteOutlineRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  MonitorHeartRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import {
  clearLineHealthHistory,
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

  return (
    <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
      <CardContent>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.25}
          sx={{
            alignItems: { xs: 'stretch', sm: 'center' },
            justifyContent: 'space-between',
            mb: 1.5,
          }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <MonitorHeartRounded color="primary" fontSize="small" />
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                7×24 专线可用率与故障历史
              </Typography>
              <Typography variant="caption" color="text.secondary">
                基于本机 5 分钟巡检、休眠唤醒复检与手动体检统计；电脑关机或未运行期间按「未观测」剔除，不误计为正常或故障。
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            {lines.length > 0 && (
              <FormControl size="small" sx={{ minWidth: 160 }}>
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
            >
              清空记录
            </Button>
          </Stack>
        </Stack>

        <TableContainer
          sx={{
            border: '1px solid var(--divider-color)',
            borderRadius: 1.5,
            mb: 2,
          }}
        >
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700 }}>质量指标</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right" sx={{ fontWeight: 700 }}>
                    {w.label}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell>观测在线率</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right">
                    {w.uptimePct === null ? (
                      <Typography variant="caption" color="text.secondary">
                        未观测
                      </Typography>
                    ) : (
                      <Chip
                        size="small"
                        color={
                          w.uptimePct >= 99
                            ? 'success'
                            : w.uptimePct >= 95
                              ? 'warning'
                              : 'error'
                        }
                        label={`${w.uptimePct.toFixed(1)}%（${w.sampleCount}次）`}
                      />
                    )}
                  </TableCell>
                ))}
              </TableRow>
              <TableRow>
                <TableCell>平均延迟</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right">
                    {w.avgLatencyMs !== null ? `${w.avgLatencyMs}ms` : '—'}
                  </TableCell>
                ))}
              </TableRow>
              <TableRow>
                <TableCell>确认故障次数（连续≥2次或锁定暂停）</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right">
                    {w.sampleCount > 0 ? `${w.incidentCount} 次` : '—'}
                  </TableCell>
                ))}
              </TableRow>
              <TableRow>
                <TableCell>公网出口变化</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right">
                    {w.sampleCount > 0 ? `${w.driftCount} 次` : '—'}
                  </TableCell>
                ))}
              </TableRow>
              <TableRow>
                <TableCell>观测期最长中断</TableCell>
                {windows.map((w) => (
                  <TableCell key={w.label} align="right">
                    {w.sampleCount > 0 ? formatDuration(w.longestOutageMs) : '—'}
                  </TableCell>
                ))}
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>

        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
          状态与故障时间轴
        </Typography>
        {report.timeline.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            该专线尚无观测记录。开启出口监控或在固定专线页点击「体检所选专线」后，这里将自动记录在线率与故障恢复时间轴。
          </Typography>
        ) : (
          <Stack spacing={0.75} sx={{ maxHeight: 240, overflowY: 'auto' }}>
            {report.timeline.map((evt) => (
              <Stack
                key={`${evt.ts}-${evt.title}`}
                direction="row"
                spacing={1}
                sx={{
                  alignItems: 'center',
                  py: 0.5,
                  borderBottom: '1px dashed var(--divider-color)',
                }}
              >
                {evt.tone === 'ok' ? (
                  <CheckCircleOutlineRounded fontSize="small" color="success" />
                ) : evt.tone === 'error' ? (
                  <ErrorOutlineRounded fontSize="small" color="error" />
                ) : evt.tone === 'warn' ? (
                  <WarningAmberRounded fontSize="small" color="warning" />
                ) : (
                  <InfoOutlined fontSize="small" color="info" />
                )}
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontFamily: 'monospace', minWidth: 92 }}
                >
                  {formatClock(evt.ts)}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {evt.title}
                </Typography>
                {evt.detail && (
                  <Typography variant="caption" color="text.secondary" noWrap>
                    · {evt.detail}
                  </Typography>
                )}
              </Stack>
            ))}
          </Stack>
        )}
      </CardContent>
    </Card>
  )
}
