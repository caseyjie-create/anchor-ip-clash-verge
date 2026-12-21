import {
  BugReportRounded,
  CheckCircleOutlineRounded,
  ContentCopyRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  Stack,
  Typography,
  alpha,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'

import {
  buildPlainLanguageDiagnosis,
  buildSanitizedDiagnosticMarkdown,
} from '@/components/fixed-ip/diagnostic-report'
import type {
  FixedIpChainReport,
  FixedIpDiagnostics,
  FixedIpLockPause,
  StageStatus,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import getSystem from '@/utils/get-system'

import { PurityScorecard } from './purity-scorecard'

interface ChainDiagnosticPanelProps {
  report: FixedIpChainReport
  lineName?: string
  diagnostics?: FixedIpDiagnostics
  lockPause?: FixedIpLockPause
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

export const ChainDiagnosticPanel = ({
  report,
  lineName,
  diagnostics,
  lockPause,
}: ChainDiagnosticPanelProps) => {
  const intel = report.exitIntel
  const diagnosis = buildPlainLanguageDiagnosis(report, diagnostics, lockPause)

  const handleCopySanitizedReport = async () => {
    const md = buildSanitizedDiagnosticMarkdown({
      osLabel: getSystem(),
      lineName,
      report,
      diagnostics,
      lockPause,
    })
    try {
      await writeText(md)
    } catch {
      await navigator.clipboard.writeText(md)
    }
    showNotice.success(
      '已复制脱敏诊断报告（已自动剔除订阅地址、代理账密与完整 IP），可直接粘贴到 GitHub Issue',
    )
  }

  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      <Alert
        severity={diagnosis.severity}
        sx={{ py: 0.75, borderRadius: 1.5 }}
        action={
          <Button
            color="inherit"
            size="small"
            startIcon={<ContentCopyRounded fontSize="small" />}
            onClick={() => void handleCopySanitizedReport()}
            sx={{ whiteSpace: 'nowrap' }}
          >
            复制脱敏 Issue 报告
          </Button>
        }
      >
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          {diagnosis.headline}
        </Typography>
        <Typography variant="caption" sx={{ display: 'block', mt: 0.25 }}>
          {diagnosis.conclusion}
        </Typography>
        {diagnosis.suggestions.length > 0 && (
          <Stack spacing={0.25} sx={{ mt: 0.5 }}>
            {diagnosis.suggestions.map((tip) => (
              <Typography key={tip} variant="caption">
                • {tip}
              </Typography>
            ))}
          </Stack>
        )}
      </Alert>

      {report.stages.length > 0 && (
        <Grid container spacing={1.25}>
          {report.stages.map((stage) => (
            <Grid key={stage.id} size={{ xs: 12, md: 4 }}>
              <Box
                sx={(theme) => ({
                  p: 1.25,
                  height: '100%',
                  boxSizing: 'border-box',
                  borderRadius: 2,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: alpha(
                    stage.status === 'failed'
                      ? theme.palette.error.main
                      : stage.status === 'warning'
                        ? theme.palette.warning.main
                        : stage.status === 'skipped'
                          ? theme.palette.text.secondary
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
                    {typeof stage.latencyMs === 'number' && (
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
      )}

      {report.stages.length === 0 && (
        <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<BugReportRounded fontSize="small" />}
            onClick={() => void handleCopySanitizedReport()}
          >
            导出脱敏诊断报告
          </Button>
        </Stack>
      )}

      {intel && <PurityScorecard intel={intel} lineName={lineName} />}
    </Stack>
  )
}
