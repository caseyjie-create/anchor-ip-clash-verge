import {
  CheckCircleOutlineRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  WarningAmberRounded,
} from '@mui/icons-material'
import { Alert, Box, Chip, Grid, Stack, Typography, alpha } from '@mui/material'

import type { FixedIpChainReport, StageStatus } from '@/services/cmds'

import { PurityScorecard } from './purity-scorecard'

interface ChainDiagnosticPanelProps {
  report: FixedIpChainReport
  lineName?: string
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
}: ChainDiagnosticPanelProps) => {
  const intel = report.exitIntel

  return (
    <Stack spacing={1.5} sx={{ mt: 1.5 }}>
      {(!report.overallOk ||
        !intel?.confirmed ||
        intel.purityGrade === 'mismatch') && (
        <Alert severity="warning" sx={{ py: 0.5, borderRadius: 1.5 }}>
          {report.summary}
        </Alert>
      )}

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

      {intel && <PurityScorecard intel={intel} lineName={lineName} />}
    </Stack>
  )
}
