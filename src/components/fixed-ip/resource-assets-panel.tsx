import {
  AddRounded,
  DeleteOutlineRounded,
  EditRounded,
  OpenInNewRounded,
  PaymentsRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import {
  daysUntilDate,
  deleteResourceAsset,
  evaluateResourceAssets,
  type ResourceAssetKind,
  type ResourceCurrency,
  sanitizeHttpManageUrl,
  upsertResourceAsset,
  useResourceAssets,
  type UserResourceAsset,
} from '@/components/fixed-ip/resource-assets'
import { useProfiles } from '@/hooks/use-profiles'
import { useBi } from '@/services/anchor-i18n'
import type { FixedIpConfig } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { configuredLines } from '@/utils/connection-route'
import { openExternalUrl } from '@/utils/open-external-url'

interface ResourceAssetsPanelProps {
  config?: FixedIpConfig
  onCompareProviders?: (kind: Exclude<ResourceAssetKind, 'airport'>) => void
}

const EMPTY_FORM: Omit<UserResourceAsset, 'id'> & { id?: string } = {
  kind: 'residential',
  name: '',
  provider: '',
  expiresAt: '',
  monthlyCost: undefined,
  currency: 'USD',
  manageUrl: '',
  linkedLineId: '',
  notes: '',
}

export function ResourceAssetsPanel({
  config,
  onCompareProviders,
}: ResourceAssetsPanelProps) {
  const bi = useBi()
  const kindMetaMap: Record<ResourceAssetKind, { label: string; badge: string }> = {
    residential: {
      label: bi('静态住宅 IP', 'Static Residential IP'),
      badge: 'v2-badge v2-badge-emerald',
    },
    vps: {
      label: bi('跳板 VPS', 'Jump VPS'),
      badge: 'v2-badge v2-badge-violet',
    },
    airport: {
      label: bi('机场订阅', 'Subscription'),
      badge: 'v2-badge v2-badge-cobalt',
    },
    fingerprint: {
      label: bi('指纹浏览器', 'Antidetect Browser'),
      badge: 'v2-badge v2-badge-cyan',
    },
  }

  const manualAssets = useResourceAssets()
  const { profiles } = useProfiles()
  const lines = useMemo(() => configuredLines(config), [config])
  const summary = useMemo(
    () =>
      evaluateResourceAssets(
        manualAssets,
        profiles?.items ?? undefined,
        config,
      ),
    [manualAssets, profiles?.items, config],
  )

  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<typeof EMPTY_FORM>(EMPTY_FORM)

  const openAdd = (preset?: Partial<typeof EMPTY_FORM>) => {
    setForm({ ...EMPTY_FORM, ...preset })
    setDialogOpen(true)
  }

  const openEdit = (asset: UserResourceAsset) => {
    setForm({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      provider: asset.provider,
      expiresAt: asset.expiresAt ?? '',
      monthlyCost: asset.monthlyCost,
      currency: asset.currency,
      manageUrl: asset.manageUrl ?? '',
      linkedLineId: asset.linkedLineId ?? '',
      notes: asset.notes ?? '',
    })
    setDialogOpen(true)
  }

  const handleSave = () => {
    if (!form.name.trim()) {
      showNotice.warning(
        bi(
          '请填写资源名称（例如：美国住宅 01）',
          'Enter a resource name (e.g. US Residential 01)',
        ),
      )
      return
    }
    if (form.expiresAt?.trim() && daysUntilDate(form.expiresAt) === null) {
      showNotice.warning(
        bi(
          '到期日期无效，请检查年月日（格式 YYYY-MM-DD）',
          'Invalid expiry date; use YYYY-MM-DD format',
        ),
      )
      return
    }
    if (form.manageUrl?.trim() && !sanitizeHttpManageUrl(form.manageUrl)) {
      showNotice.warning(
        bi(
          '服务商管理/续费链接需以 https:// 或 http:// 开头',
          'Provider management URL must start with https:// or http://',
        ),
      )
      return
    }
    upsertResourceAsset({
      ...form,
      monthlyCost:
        typeof form.monthlyCost === 'number' && !Number.isNaN(form.monthlyCost)
          ? form.monthlyCost
          : undefined,
    })
    setDialogOpen(false)
    showNotice.success(
      bi(
        '已保存资源到期与成本记录（仅存储于本机）',
        'Saved expiry & cost record (stored locally only)',
      ),
    )
  }

  const urgencyBadge = (urgency: string) => {
    if (urgency === 'expired' || urgency === 'day1')
      return 'v2-badge v2-badge-rose'
    if (urgency === 'day3' || urgency === 'day7')
      return 'v2-badge v2-badge-amber'
    if (urgency === 'ok') return 'v2-badge v2-badge-emerald'
    return 'v2-badge v2-badge-cobalt'
  }

  const costText =
    [
      summary.monthlyUsd > 0 ? `$${summary.monthlyUsd.toFixed(2)}` : '',
      summary.monthlyCny > 0 ? `¥${summary.monthlyCny.toFixed(2)}` : '',
    ]
      .filter(Boolean)
      .join(' + ') || '—'

  return (
    <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
      <CardContent>
        <Stack spacing={1.75}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            sx={{
              alignItems: { xs: 'stretch', sm: 'center' },
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <PaymentsRounded color="primary" fontSize="small" />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                  {bi(
                    '已购固定 IP / VPS / 订阅到期与月度成本',
                    'Purchased IPs, VPS & Subscriptions — Expiry & Cost',
                  )}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {bi(
                    '自动同步订阅到期时间，手动登记静态住宅 IP 与 VPS 到期日及月费，提前 7/3/1 天提醒并关联受影响专线与应用。',
                    'Syncs subscription expiry automatically and tracks manual Static IP / VPS renewal dates and monthly cost with 7/3/1-day alerts.',
                  )}
                </Typography>
              </Box>
            </Stack>
            <Button
              size="small"
              variant="contained"
              startIcon={<AddRounded fontSize="small" />}
              onClick={() => openAdd()}
              sx={{ whiteSpace: 'nowrap' }}
            >
              {bi('登记已购资源', 'Track Resource')}
            </Button>
          </Stack>

          <div className="v2-kpi-grid">
            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>{bi('已纳管资源', 'Tracked Resources')}</span>
                <span className="v2-badge v2-badge-cobalt">
                  {bi('仅存本机', 'Local Only')}
                </span>
              </div>
              <div className="v2-kpi-value">{summary.items.length}</div>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>
                  {bi('到期提醒（7 天内 / 已过期）', 'Expiring ≤7d / Expired')}
                </span>
                <span
                  className={
                    summary.expiredCount > 0
                      ? 'v2-badge v2-badge-rose'
                      : summary.expiringCount > 0
                        ? 'v2-badge v2-badge-amber'
                        : 'v2-badge v2-badge-emerald'
                  }
                >
                  {summary.expiredCount > 0
                    ? bi(`${summary.expiredCount} 项已过期`, `${summary.expiredCount} expired`)
                    : summary.expiringCount > 0
                      ? bi(`${summary.expiringCount} 项临期`, `${summary.expiringCount} expiring`)
                      : bi('全部充裕', 'All Good')}
                </span>
              </div>
              <div className="v2-kpi-value">
                {summary.expiredCount + summary.expiringCount}
              </div>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>{bi('预估月度总支出', 'Estimated Monthly Cost')}</span>
                <span className="v2-badge v2-badge-cyan">
                  {bi('月费汇总', 'Monthly')}
                </span>
              </div>
              <div className="v2-kpi-value" style={{ fontSize: 19 }}>
                {costText}
              </div>
            </div>
          </div>

          {(summary.expiredCount > 0 || summary.expiringCount > 0) && (
            <Alert
              severity={summary.expiredCount > 0 ? 'error' : 'warning'}
              sx={{ py: 0.25, borderRadius: 1.5 }}
            >
              {bi(
                '检测到资源已过期或将在 7 天内到期，请及时续费或更换出口，以免关联的固定专线及受保护应用中断。',
                'One or more resources are expired or expiring within 7 days. Renew or swap exits to prevent line interruptions.',
              )}
            </Alert>
          )}

          {summary.items.length === 0 ? (
            <Box
              sx={{
                p: 2.5,
                borderRadius: 2,
                border: '1px dashed var(--v2-border, var(--divider-color))',
                textAlign: 'center',
              }}
            >
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
                {bi(
                  '暂未登记住宅 IP 或 VPS 资源。可一键套用常见模板开始追踪到期日与月费：',
                  'No Residential IPs or VPS tracked yet. Start with a quick template:',
                )}
              </Typography>
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ justifyContent: 'center', flexWrap: 'wrap' }}
              >
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'residential',
                      name: bi('美国静态住宅 01', 'US Static Residential 01'),
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  {bi('+ 登记静态住宅 IP', '+ Add Residential IP')}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'vps',
                      name: bi('洛杉矶跳板 VPS', 'Los Angeles Jump VPS'),
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  {bi('+ 登记跳板 VPS', '+ Add Jump VPS')}
                </Button>
              </Stack>
            </Box>
          ) : (
            <Stack spacing={1}>
              {summary.items.map((item) => {
                const { kind } = item
                const kindMeta = kindMetaMap[kind]
                const isUrgent =
                  item.urgency === 'expired' ||
                  item.urgency === 'day1' ||
                  item.urgency === 'day3' ||
                  item.urgency === 'day7'
                return (
                  <div
                    key={item.id}
                    className="v2-asset-row"
                    data-urgency={item.urgency}
                  >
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
                        useFlexGap
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        <span className={kindMeta.badge}>{kindMeta.label}</span>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {item.name}
                        </Typography>
                        {item.provider && (
                          <Typography variant="caption" color="text.secondary">
                            · {item.provider}
                          </Typography>
                        )}
                      </Stack>

                      <Stack
                        direction="row"
                        spacing={0.75}
                        useFlexGap
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        <span className={urgencyBadge(item.urgency)}>
                          {item.expiresAt
                            ? `${item.expiresAt} · ${item.urgencyLabel}`
                            : item.urgencyLabel}
                        </span>
                        {typeof item.monthlyCost === 'number' &&
                          item.monthlyCost > 0 && (
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 700,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {item.currency === 'CNY' ? '¥' : '$'}
                              {item.monthlyCost.toFixed(2)}
                              {bi('/月', '/mo')}
                            </Typography>
                          )}
                        {item.manageUrl && (
                          <Button
                            size="small"
                            variant="outlined"
                            endIcon={<OpenInNewRounded fontSize="small" />}
                            onClick={() => {
                              void openExternalUrl(item.manageUrl!).catch((err) =>
                                showNotice.error(
                                  err instanceof Error
                                    ? err.message
                                    : bi(
                                        '无法打开该外部链接，请确认以 https:// 或 http:// 开头',
                                        'Could not open URL; ensure it starts with https:// or http://',
                                      ),
                                ),
                              )
                            }}
                          >
                            {bi('续费/管理', 'Renew / Manage')}
                          </Button>
                        )}
                        {onCompareProviders && isUrgent && kind !== 'airport' && (
                          <Button
                            size="small"
                            color="secondary"
                            onClick={() => onCompareProviders(kind)}
                          >
                            {bi('查看替代（含推广）', 'Alternatives (Partner)')}
                          </Button>
                        )}
                        {!item.autoFromProfile && (
                          <>
                            <IconButton
                              size="small"
                              aria-label={bi('编辑资源', 'Edit resource')}
                              onClick={() => openEdit(item)}
                            >
                              <EditRounded fontSize="small" />
                            </IconButton>
                            <IconButton
                              size="small"
                              aria-label={bi('删除资源', 'Delete resource')}
                              onClick={() => deleteResourceAsset(item.id)}
                            >
                              <DeleteOutlineRounded fontSize="small" />
                            </IconButton>
                          </>
                        )}
                      </Stack>
                    </Stack>

                    {(item.affectedLineName || item.notes) && (
                      <Typography variant="caption" color="text.secondary">
                        {item.affectedLineName
                          ? bi(
                              `关联专线：${item.affectedLineName}${
                                item.affectedApps.length
                                  ? ` · 受影响应用：${item.affectedApps.join('、')}`
                                  : ''
                              }`,
                              `Linked line: ${item.affectedLineName}${
                                item.affectedApps.length
                                  ? ` · Affected apps: ${item.affectedApps.join(', ')}`
                                  : ''
                              }`,
                            )
                          : ''}
                        {item.affectedLineName && item.notes ? ' · ' : ''}
                        {item.notes ?? ''}
                      </Typography>
                    )}
                  </div>
                )
              })}
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ pt: 0.5, flexWrap: 'wrap' }}
              >
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'residential',
                      name: bi('美国静态住宅 01', 'US Static Residential 01'),
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  {bi('+ 登记静态住宅 IP', '+ Add Residential IP')}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'vps',
                      name: bi('洛杉矶跳板 VPS', 'Los Angeles Jump VPS'),
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  {bi('+ 登记跳板 VPS', '+ Add Jump VPS')}
                </Button>
              </Stack>
            </Stack>
          )}
        </Stack>
      </CardContent>

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>
          {form.id
            ? bi('编辑已购资源', 'Edit Resource')
            : bi('登记已购资源', 'Track Resource')}
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>{bi('资源类型', 'Resource Type')}</InputLabel>
              <Select
                label={bi('资源类型', 'Resource Type')}
                value={form.kind}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    kind: e.target.value as ResourceAssetKind,
                  }))
                }
              >
                <MenuItem value="residential">
                  {bi('静态住宅 IP', 'Static Residential IP')}
                </MenuItem>
                <MenuItem value="vps">{bi('跳板 VPS', 'Jump VPS')}</MenuItem>
                <MenuItem value="airport">
                  {bi('机场订阅', 'Subscription')}
                </MenuItem>
                <MenuItem value="fingerprint">
                  {bi('指纹浏览器', 'Antidetect Browser')}
                </MenuItem>
              </Select>
            </FormControl>
            <TextField
              size="small"
              label={bi('资源名称', 'Name')}
              placeholder={bi(
                '如：美国洛杉矶住宅 01 / 日本 VPS',
                'e.g. US Los Angeles Residential 01',
              )}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              fullWidth
            />
            <TextField
              size="small"
              label={bi('服务商名称（可选）', 'Provider (optional)')}
              placeholder="e.g. Cliproxy / RackNerd"
              value={form.provider}
              onChange={(e) =>
                setForm((f) => ({ ...f, provider: e.target.value }))
              }
              fullWidth
            />
            <TextField
              size="small"
              type="date"
              label={bi('到期日期', 'Expiry Date')}
              slotProps={{ inputLabel: { shrink: true } }}
              value={form.expiresAt ?? ''}
              onChange={(e) =>
                setForm((f) => ({ ...f, expiresAt: e.target.value }))
              }
              fullWidth
            />
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                type="number"
                label={bi('月度费用（可选）', 'Monthly Cost (optional)')}
                value={form.monthlyCost ?? ''}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    monthlyCost: e.target.value
                      ? Number(e.target.value)
                      : undefined,
                  }))
                }
                sx={{ flex: 2 }}
              />
              <FormControl size="small" sx={{ flex: 1 }}>
                <InputLabel>{bi('币种', 'Currency')}</InputLabel>
                <Select
                  label={bi('币种', 'Currency')}
                  value={form.currency}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      currency: e.target.value as ResourceCurrency,
                    }))
                  }
                >
                  <MenuItem value="USD">USD ($)</MenuItem>
                  <MenuItem value="CNY">CNY (¥)</MenuItem>
                </Select>
              </FormControl>
            </Stack>
            {lines.length > 0 && (
              <FormControl size="small" fullWidth>
                <InputLabel>
                  {bi(
                    '关联固定专线（定位受影响应用）',
                    'Linked Fixed IP Line',
                  )}
                </InputLabel>
                <Select
                  label={bi(
                    '关联固定专线（定位受影响应用）',
                    'Linked Fixed IP Line',
                  )}
                  value={form.linkedLineId ?? ''}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, linkedLineId: e.target.value }))
                  }
                >
                  <MenuItem value="">{bi('不关联', 'None')}</MenuItem>
                  {lines.map((line) => (
                    <MenuItem key={line.id} value={line.id}>
                      {line.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
            <TextField
              size="small"
              label={bi(
                '服务商管理/续费链接（可选）',
                'Renewal / Billing URL (optional)',
              )}
              placeholder="https://..."
              value={form.manageUrl ?? ''}
              onChange={(e) =>
                setForm((f) => ({ ...f, manageUrl: e.target.value }))
              }
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>
            {bi('取消', 'Cancel')}
          </Button>
          <Button variant="contained" onClick={handleSave}>
            {bi('保存', 'Save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  )
}
