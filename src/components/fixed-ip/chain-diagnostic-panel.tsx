import {
  BugReportRounded,
  CheckCircleOutlineRounded,
  ContentCopyRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  RefreshRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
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
  hasIpQualityRisk,
  type DiagnosticRepairActionId,
  type DiagnosticTopology,
} from '@/components/fixed-ip/diagnostic-report'
import { isEnglishUi, useBi } from '@/services/anchor-i18n'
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
  topology?: DiagnosticTopology
  retesting?: boolean
  onRetest?: () => void
  onRepairAction?: (action: DiagnosticRepairActionId) => void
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
  topology,
  retesting = false,
  onRetest,
  onRepairAction,
}: ChainDiagnosticPanelProps) => {
  const bi = useBi()
  const isEn = isEnglishUi()
  const intel = report.exitIntel
  const localizeStageTitle = (stage: FixedIpChainReport['stages'][number]) => {
    if (!isEn) return stage.title
    if (stage.id === 'local_proxy') return 'Local Proxy & Port'
    if (stage.id === 'entry_hop') return 'Subscription Entry Hop'
    if (stage.id === 'vps_jump') {
      if (stage.status === 'skipped') {
        return topology?.skipVpsHop
          ? 'Jump VPS (No-VPS Mode)'
          : 'Jump VPS (Via Transit)'
      }
      return 'Jump VPS'
    }
    if (stage.id === 'exit_purity') return 'Residential Exit & Purity'
    return stage.title
  }
  const pinnedMatchesCleanGateway = Boolean(
    intel?.confirmed &&
      intel.ipMatched === false &&
      topology?.pinnedIp?.trim() &&
      topology.pinnedIp.trim() === intel.exitIp.trim() &&
      !hasIpQualityRisk(intel),
  )
  const effectiveStageStatus = (
    stage: FixedIpChainReport['stages'][number],
  ): StageStatus => {
    if (
      stage.id === 'exit_purity' &&
      stage.status === 'warning' &&
      pinnedMatchesCleanGateway
    ) {
      return 'ok'
    }
    return stage.status
  }
  const localizeStageDetail = (stage: FixedIpChainReport['stages'][number]) => {
    if (
      stage.id === 'exit_purity' &&
      stage.status === 'warning' &&
      pinnedMatchesCleanGateway &&
      intel
    ) {
      return bi(
        `实测出口 ${intel.exitIp} 已匹配已确认固定基准（代理网关 ${intel.expectedIp || '域名'} 转发模式）`,
        `Probed exit ${intel.exitIp} matches confirmed fixed baseline (gateway host ${intel.expectedIp || 'domain'}).`,
      )
    }
    if (!isEn || !/[\u4e00-\u9fff]/.test(stage.detail)) return stage.detail
    if (stage.status === 'skipped') {
      if (stage.id === 'vps_jump') {
        return topology?.skipVpsHop
          ? 'No-VPS 2-Hop mode active; Jump VPS stage skipped.'
          : 'Direct VPS probe skipped in 3-Hop mode to preserve transit isolation; verified end-to-end via subscription entry.'
      }
      if (stage.id === 'entry_hop') {
        return 'Direct-VPS mode active; subscription entry hop skipped.'
      }
      return 'Skipped for current line topology.'
    }
    if (stage.status === 'warning' && stage.id === 'exit_purity' && intel) {
      if (!intel.confirmed) {
        return `Single-source or conflicting exit probe (${intel.exitIp}); not yet dual-source verified.`
      }
      if (intel.ipMatched === false) {
        return `Probed exit ${intel.exitIp} differs from configured ${intel.expectedIp || 'address'} · Grade ${intel.purityLetter} (${intel.purityScore}/100).`
      }
    }
    if (stage.status === 'ok') {
      if (stage.id === 'local_proxy') {
        return 'AnchorIP core and local listener port are healthy.'
      }
      if (stage.id === 'entry_hop') {
        return 'Subscription transit hop reachable.'
      }
      if (stage.id === 'vps_jump') {
        return 'Jump VPS reachable and forwarding normally.'
      }
      if (stage.id === 'exit_purity' && intel) {
        return `${intel.exitIp} · Grade ${intel.purityLetter} (${intel.purityScore}/100)${intel.isDualIsp ? ' · Dual-ISP' : ''}`
      }
      return 'Stage check passed.'
    }
    return stage.detail
  }
  const diagnosis = buildPlainLanguageDiagnosis(
    report,
    diagnostics,
    lockPause,
    topology,
  )

  const handleCopySanitizedReport = async () => {
    const md = buildSanitizedDiagnosticMarkdown({
      appVersion,
      osLabel: getSystem(),
      lineName,
      report,
      diagnostics,
      lockPause,
      topology,
    })
    try {
      await writeText(md)
    } catch {
      try {
        await navigator.clipboard.writeText(md)
      } catch {
        showNotice.error(
          bi(
            '复制脱敏诊断报告失败，请重试',
            'Failed to copy sanitized report, please retry',
          ),
        )
        return
      }
    }
    showNotice.success(
      bi(
        '已复制脱敏诊断报告（已自动剔除订阅链接、代理账密与完整 IP），可直接粘贴到 GitHub Issue',
        'Sanitized diagnostic report copied (URLs, credentials, and full IPs redacted)',
      ),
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
            <Stack
              direction="row"
              spacing={0.75}
              useFlexGap
              sx={{ alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Typography variant="body2" sx={{ fontWeight: 750 }}>
                {diagnosis.headline}
              </Typography>
              {diagnosis.topologyLabel && (
                <Chip
                  size="small"
                  variant="outlined"
                  label={diagnosis.topologyLabel}
                  sx={{ height: 20, fontSize: 11 }}
                />
              )}
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ overflowWrap: 'anywhere' }}
            >
              {diagnosis.conclusion}
            </Typography>
            {diagnosis.dimensions && (
              <Stack
                direction="row"
                spacing={0.75}
                useFlexGap
                sx={{ pt: 0.4, flexWrap: 'wrap' }}
              >
                <Chip
                  size="small"
                  variant="outlined"
                  color={
                    diagnosis.dimensions.fixedIpConsistent
                      ? 'success'
                      : 'warning'
                  }
                  icon={
                    diagnosis.dimensions.fixedIpConsistent ? (
                      <CheckCircleOutlineRounded fontSize="small" />
                    ) : (
                      <WarningAmberRounded fontSize="small" />
                    )
                  }
                  label={diagnosis.dimensions.fixedIpLabel}
                  sx={{ height: 'auto', py: 0.25, '& .MuiChip-label': { whiteSpace: 'normal' } }}
                />
                <Chip
                  size="small"
                  variant="outlined"
                  color={diagnosis.dimensions.qualityOk ? 'success' : 'warning'}
                  icon={
                    diagnosis.dimensions.qualityOk ? (
                      <CheckCircleOutlineRounded fontSize="small" />
                    ) : (
                      <WarningAmberRounded fontSize="small" />
                    )
                  }
                  label={diagnosis.dimensions.qualityLabel}
                  sx={{ height: 'auto', py: 0.25, '& .MuiChip-label': { whiteSpace: 'normal' } }}
                />
              </Stack>
            )}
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
            {(onRepairAction || onRetest) &&
              diagnosis.repairActions.length > 0 && (
                <Stack
                  direction="row"
                  spacing={0.75}
                  useFlexGap
                  sx={{ pt: 0.75, flexWrap: 'wrap' }}
                >
                  {diagnosis.repairActions.map((act) => {
                    const isRetest = act.id === 'retest'
                    if (isRetest && !onRetest) return null
                    if (!isRetest && !onRepairAction) return null
                    return (
                      <Button
                        key={act.id}
                        size="small"
                        variant={act.primary ? 'contained' : 'outlined'}
                        color={
                          diagnosis.severity === 'error' && act.primary
                            ? 'error'
                            : 'primary'
                        }
                        loading={isRetest && retesting}
                        disabled={retesting}
                        startIcon={
                          isRetest ? (
                            <RefreshRounded fontSize="small" />
                          ) : undefined
                        }
                        onClick={() => {
                          if (isRetest) onRetest?.()
                          else onRepairAction?.(act.id)
                        }}
                        sx={{ whiteSpace: 'nowrap' }}
                      >
                        {act.label}
                      </Button>
                    )
                  })}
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
          {bi('复制脱敏 Issue 报告', 'Copy Sanitized Report')}
        </Button>
      </div>

      {report.stages.length > 0 && (
        <Grid container spacing={1.25}>
          {report.stages.map((stage) => {
            const status = effectiveStageStatus(stage)
            const hideGatewayHint =
              stage.id === 'exit_purity' &&
              stage.status === 'warning' &&
              pinnedMatchesCleanGateway
            return (
            <Grid key={stage.id} size={{ xs: 12, md: 3 }}>
              <Box
                sx={(theme) => ({
                  p: 1.25,
                  height: '100%',
                  boxSizing: 'border-box',
                  borderRadius: 2,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: alpha(
                    status === 'failed'
                      ? theme.palette.error.main
                      : status === 'warning'
                        ? theme.palette.warning.main
                        : status === 'skipped'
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
                      {stageIcon(status)}
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>
                        {localizeStageTitle(stage)}
                      </Typography>
                    </Stack>
                    {typeof stage.latencyMs === 'number' &&
                    status !== 'skipped' ? (
                      <Chip
                        size="small"
                        color={stageColor(status)}
                        variant="outlined"
                        label={`${stage.latencyMs}ms`}
                        sx={{
                          height: 20,
                          fontSize: 11,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      />
                    ) : status === 'skipped' ? (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={bi('已跳过', 'Skipped')}
                        sx={{ height: 20, fontSize: 10.5 }}
                      />
                    ) : null}
                  </Stack>

                  <Typography variant="caption" color="text.primary">
                    {localizeStageDetail(stage)}
                  </Typography>

                  {stage.hint && !hideGatewayHint && (
                    <Typography
                      variant="caption"
                      color="warning.main"
                      sx={{ lineHeight: 1.5 }}
                    >
                      {bi('建议：', 'Hint: ')}
                      {stage.hint}
                    </Typography>
                  )}
                </Stack>
              </Box>
            </Grid>
            )
          })}
        </Grid>
      )}

      {intel && <PurityScorecard intel={intel} lineName={lineName} />}
    </Stack>
  )
}
