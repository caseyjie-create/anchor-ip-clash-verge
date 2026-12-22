import { WarningAmberRounded } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'

import { bi, useBi } from '@/services/anchor-i18n'
import type { ProtectedRouteImpact } from '@/services/cmds'

interface RouteChangeAuditDialogProps {
  open: boolean
  impacts: ProtectedRouteImpact[]
  auditError?: string | null
  saving?: boolean
  onCancel: () => void
  onConfirm: () => void
}

const severityChip = (
  severity: string,
): { label: string; color: 'error' | 'warning' | 'success' } => {
  switch (severity) {
    case 'danger':
      return {
        label: bi('失去固定 IP 保护', 'Loses Fixed IP Protection'),
        color: 'error',
      }
    case 'warn':
      return { label: bi('专线切换', 'Line Changed'), color: 'warning' }
    default:
      return { label: bi('保持不变', 'Unchanged'), color: 'success' }
  }
}

export function RouteChangeAuditDialog({
  open,
  impacts,
  auditError,
  saving,
  onCancel,
  onConfirm,
}: RouteChangeAuditDialogProps) {
  const biLocal = useBi()
  const dangerCount = impacts.filter((i) => i.severity === 'danger').length
  const warnCount = impacts.filter((i) => i.severity === 'warn').length

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onCancel}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <WarningAmberRounded
          color={auditError || dangerCount > 0 ? 'error' : 'warning'}
        />
        {biLocal('配置生效前分流影响预检', 'Pre-Apply Routing Impact Check')}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {auditError ? (
            <Alert severity="error">
              {biLocal(
                `生效前分流审计执行失败（${auditError}），无法自动核验本次修改是否会导致受保护应用或域名回落至直连。建议先取消并检查配置，或在明确知情后继续应用。`,
                `Pre-apply routing audit failed (${auditError}). Cannot verify whether protected apps or domains will drop to DIRECT. Cancel to review, or apply knowingly.`,
              )}
            </Alert>
          ) : (
            <Alert severity={dangerCount > 0 ? 'error' : 'warning'}>
              {dangerCount > 0
                ? biLocal(
                    `检测到 ${dangerCount} 个原受保护应用或域名将失去固定 IP 绑定（可能回落至直连或普通代理）。请确认是否继续应用。`,
                    `${dangerCount} protected app(s) or domain(s) will lose Fixed IP protection (falling back to DIRECT or general proxy). Confirm before applying.`,
                  )
                : biLocal(
                    `检测到 ${warnCount} 个受保护应用或域名将切换固定专线，出口 IP 会随之变化。`,
                    `${warnCount} protected app(s) or domain(s) will switch to a different fixed IP line.`,
                  )}
            </Alert>
          )}
          <Stack spacing={1} sx={{ maxHeight: 320, overflowY: 'auto' }}>
            {impacts.map((item) => {
              const chip = severityChip(item.severity)
              return (
                <Box
                  key={`${item.kind}-${item.subject}`}
                  sx={{
                    p: 1.1,
                    borderRadius: 1.25,
                    border: '1px solid var(--divider-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.4,
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {item.kind === 'process'
                        ? biLocal('应用：', 'App: ')
                        : biLocal('域名：', 'Domain: ')}
                      {item.subject}
                    </Typography>
                    <Chip size="small" color={chip.color} label={chip.label} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {item.beforeTarget} → <strong>{item.afterTarget}</strong> ·{' '}
                    {item.reason}
                  </Typography>
                </Box>
              )
            })}
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={saving}>
          {biLocal('取消并返回修改', 'Cancel & Edit')}
        </Button>
        <Button
          variant="contained"
          color={dangerCount > 0 ? 'error' : 'warning'}
          onClick={onConfirm}
          disabled={saving}
        >
          {saving
            ? biLocal('正在应用…', 'Applying…')
            : biLocal('我已确认风险，继续应用', 'Apply Anyway')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
