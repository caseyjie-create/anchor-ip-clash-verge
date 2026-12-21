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

import type { ProtectedRouteImpact } from '@/services/cmds'

interface RouteChangeAuditDialogProps {
  open: boolean
  impacts: ProtectedRouteImpact[]
  auditError?: string | null
  saving?: boolean
  onCancel: () => void
  onConfirm: () => void
}

const SEVERITY_CHIP: Record<
  string,
  { label: string; color: 'error' | 'warning' | 'success' }
> = {
  danger: { label: '失去固定 IP 保护', color: 'error' },
  warn: { label: '专线切换', color: 'warning' },
  safe: { label: '保持不变', color: 'success' },
}

export function RouteChangeAuditDialog({
  open,
  impacts,
  auditError,
  saving,
  onCancel,
  onConfirm,
}: RouteChangeAuditDialogProps) {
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
        配置生效前分流影响预检
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {auditError ? (
            <Alert severity="error">
              生效前分流审计执行失败（{auditError}），无法自动核验本次修改是否会导致受保护应用或域名回落至直连。建议先取消并检查配置，或在明确知情后继续应用。
            </Alert>
          ) : (
            <Alert severity={dangerCount > 0 ? 'error' : 'warning'}>
              {dangerCount > 0
                ? `检测到 ${dangerCount} 个原受保护应用或域名将失去固定 IP 绑定（可能回落至直连或普通代理）。请确认是否继续应用。`
                : `检测到 ${warnCount} 个受保护应用或域名将切换固定专线，出口 IP 会随之变化。`}
            </Alert>
          )}
          <Stack spacing={1} sx={{ maxHeight: 320, overflowY: 'auto' }}>
            {impacts.map((item) => {
              const chip = SEVERITY_CHIP[item.severity] ?? SEVERITY_CHIP.safe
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
                      {item.kind === 'process' ? '应用' : '域名'}：{item.subject}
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
          取消并返回修改
        </Button>
        <Button
          variant="contained"
          color={dangerCount > 0 ? 'error' : 'warning'}
          onClick={onConfirm}
          disabled={saving}
        >
          {saving ? '正在应用…' : '我已确认风险，继续应用'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
