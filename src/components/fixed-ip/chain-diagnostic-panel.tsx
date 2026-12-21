import {
  BugReportRounded,
  CheckCircleOutlineRounded,
  ContentCopyRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  WarningAmberRounded,
} from '@mui/icons-material'
import { Box, Button, Chip, Grid, Stack, Typography, alpha } from '@mui/material'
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
import { version as appVersion } from '@root/package.json'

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
      appVersion,
      osLabel: getSystem(),
      lineName,
      report,
      diagnostics,
      lockPause,
    })
    try {
      await writeText(md)
    } catch {
      try {
        await navigator.clipboard.writeText(md)
      } catch {
        showNotice.error('复制脱敏诊断报告失败，请重试')
        return
      }
    }
    showNotice.success(
      '已复制脱敏诊断报告（已自动剔除订阅链接、代理账密与完整 IP），可直接粘贴到 GitHub Issue',
    )
  }

  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      <div className="v2-diag-banner" data-tone={diagnosis.severity}>
        <Stack
          direction="row"
          spacing={1.25}
          sx={{ flex: '1 1 300px', minWidth: 0, alignItems: 'flex-start' }}
        >
          <Box sx={{ mt: 0.2 }}>
            {diagnosis.severity === 'success' ? (
              <CheckCircleOutlineRounded color="success" />
            ) : diagnosis.severity === 'error' ? (
              <ErrorOutlineRounded color="error" />
            ) : (
              <WarningAmberRounded color="warning" />
            )}
          </Box>
          <Stack spacing={0.4} sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 750 }}>
              {diagnosis.headline}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ overflowWrap: 'anywhere' }}
            >
              {diagnosis.conclusion}
            </Typography>
            {diagnosis.suggestions.length > 0 && (
              <Stack spacing={0.25} sx={{ pt: 0.4 }}>
                {diagnosis.suggestions.map((tip) => (
                  <Typography
                    key={tip}
                    variant="caption"
                    color="text.primary"
                    sx={{ lineHeight: 1.5 }}
                  >
                    • {tip}
                  </Typography>
                ))}
              </Stack>
            )}
          </Stack>
        </Stack>
        <Button
          size="small"
          variant="outlined"
          color="inherit"
          startIcon={
            diagnosis.severity === 'error' ? (
              <BugReportRounded fontSize="small" />
            ) : (
              <ContentCopyRounded fontSize="small" />
            )
          }
          onClick={() => void handleCopySanitizedReport()}
          sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          复制脱敏 Issue 报告
        </Button>
      </div>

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
                        sx={{
                          height: 20,
                          fontSize: 11,
                          fontVariantNumeric: 'tabular-nums',
                        }}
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

      {intel && <PurityScorecard intel={intel} lineName={lineName} />}
    </Stack>
  )
}
