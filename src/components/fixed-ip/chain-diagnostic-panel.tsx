import {
  CheckCircleOutlineRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  PublicRounded,
  ScheduleRounded,
  ShieldOutlined,
  WarningAmberRounded,
} from '@mui/icons-material'
import { Alert, Box, Chip, Grid, Stack, Typography, alpha } from '@mui/material'

import type {
  FixedIpChainReport,
  PurityGrade,
  StageStatus,
} from '@/services/cmds'

interface ChainDiagnosticPanelProps {
  report: FixedIpChainReport
}

const stageColor = (
  status: StageStatus,
): 'success' | 'warning' | 'error' | 'default' => {
  switch (status) {
    case 'ok':
      return 'success'
    case 'warning':
      return 'warning'
    case 'failed':
      return 'error'
    default:
      return 'default'
  }
}

const stageIcon = (status: StageStatus) => {
  switch (status) {
    case 'ok':
      return <CheckCircleOutlineRounded fontSize="small" color="success" />
    case 'warning':
      return <WarningAmberRounded fontSize="small" color="warning" />
    case 'failed':
      return <ErrorOutlineRounded fontSize="small" color="error" />
    default:
      return <InfoOutlined fontSize="small" color="action" />
  }
}

const purityBadge = (
  grade: PurityGrade,
): { label: string; color: 'success' | 'warning' | 'error' | 'default' } => {
  switch (grade) {
    case 'residentialClean':
      return { label: '✓ 住宅 ISP 纯净出口', color: 'success' }
    case 'datacenterWarning':
      return { label: '⚠ 机房 / 高风控属性警告', color: 'error' }
    case 'mismatch':
      return { label: '⚠ 出口 IP 与配置不一致', color: 'warning' }
    default:
      return { label: '未知属性', color: 'default' }
  }
}

export const ChainDiagnosticPanel = ({ report }: ChainDiagnosticPanelProps) => {
  const intel = report.exitIntel
  const badge = intel ? purityBadge(intel.purityGrade) : null

  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      <Alert
        severity={report.overallOk ? 'success' : 'warning'}
        sx={{ py: 0.5, borderRadius: 1.5 }}
      >
        <strong>专线诊断</strong> {report.summary}
      </Alert>

      <Grid container spacing={1.25}>
        {report.stages.map((stage) => (
          <Grid key={stage.id} size={{ xs: 12, md: 4 }}>
            <Box
              sx={(theme) => ({
                p: 1.25,
                height: '100%',
                borderRadius: 2,
                border: `1px solid ${theme.palette.divider}`,
                bgcolor: alpha(
                  stage.status === 'failed'
                    ? theme.palette.error.main
                    : stage.status === 'warning'
                      ? theme.palette.warning.main
                      : theme.palette.success.main,
                  0.04,
                ),
              })}
            >
              <Stack spacing={0.75}>
                <Stack
                  direction="row"
                  spacing={0.75}
                  sx={{
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={0.5}
                    sx={{ alignItems: 'center' }}
                  >
                    {stageIcon(stage.status)}
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      {stage.title}
                    </Typography>
                  </Stack>
                  {stage.latencyMs !== null && (
                    <Chip
                      size="small"
                      color={stageColor(stage.status)}
                      variant="outlined"
                      label={`${stage.latencyMs}ms`}
                      sx={{ height: 20, fontSize: 11 }}
                    />
                  )}
                </Stack>

                <Typography variant="caption" color="text.primary">
                  {stage.detail}
                </Typography>

                {stage.hint && (
                  <Typography
                    variant="caption"
                    color="warning.main"
                    sx={{ lineHeight: 1.5 }}
                  >
                    建议：{stage.hint}
                  </Typography>
                )}
              </Stack>
            </Box>
          </Grid>
        ))}
      </Grid>

      {intel && badge && (
        <Box
          sx={(theme) => ({
            p: 1.5,
            borderRadius: 2,
            border: `1px solid ${theme.palette.divider}`,
            bgcolor: alpha(theme.palette.primary.main, 0.04),
          })}
        >
          <Stack spacing={1}>
            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              sx={{
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
              }}
            >
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center' }}
              >
                <PublicRounded fontSize="small" color="primary" />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  出口纯净度与环境风控体检
                </Typography>
                <Chip size="small" color={badge.color} label={badge.label} />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                数据来源：{intel.provider} · {intel.latencyMs}ms
              </Typography>
            </Stack>

            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              sx={{ flexWrap: 'wrap' }}
            >
              <Chip
                size="small"
                variant="outlined"
                label={`出口 IP：${intel.exitIp}`}
              />
              {(intel.country || intel.city) && (
                <Chip
                  size="small"
                  variant="outlined"
                  label={`归属地：${[intel.country, intel.city].filter(Boolean).join(' · ')}`}
                />
              )}
              {(intel.asn || intel.org) && (
                <Chip
                  size="small"
                  variant="outlined"
                  label={`ISP：${[intel.asn, intel.org].filter(Boolean).join(' ')}`}
                />
              )}
              {intel.isDatacenter !== null && (
                <Chip
                  size="small"
                  color={intel.isDatacenter ? 'error' : 'success'}
                  variant="outlined"
                  label={intel.isDatacenter ? '机房段 IP' : '非机房段（ISP）'}
                />
              )}
              {intel.timezone && (
                <Chip
                  size="small"
                  icon={<ScheduleRounded />}
                  color={intel.timezoneMismatch ? 'warning' : 'success'}
                  variant="outlined"
                  label={`出口时区：${intel.timezone}（本机 UTC${intel.localTimezoneOffset}）`}
                />
              )}
            </Stack>

            {intel.timezoneMismatch && (
              <Alert
                severity="warning"
                icon={<ScheduleRounded fontSize="small" />}
                sx={{ py: 0.25, borderRadius: 1.5 }}
              >
                <strong>环境风控提醒（时区不一致）：</strong>
                你的系统时区（UTC{intel.localTimezoneOffset}）与住宅出口时区（
                {intel.timezone}
                ）不一致。运营 TikTok / X / Instagram
                等重风控账号时，建议在指纹浏览器中将时区与语言同步为出口所在地区。
              </Alert>
            )}

            <Stack
              direction="row"
              spacing={0.75}
              sx={{ alignItems: 'center', color: 'text.secondary' }}
            >
              <ShieldOutlined fontSize="small" />
              <Typography variant="caption">
                WebRTC 防泄漏提示：建议在浏览器中关闭 WebRTC 暴露本地真实
                IP（或使用指纹浏览器 / WebRTC Leak Prevent 插件），搭配 AnchorIP
                的 TUN + 关闭 IPv6 + Fail-Closed 实现全链路隔离。
              </Typography>
            </Stack>
          </Stack>
        </Box>
      )}
    </Stack>
  )
}
