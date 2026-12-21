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
import type { FixedIpConfig } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { configuredLines } from '@/utils/connection-route'
import { openExternalUrl } from '@/utils/open-external-url'

interface ResourceAssetsPanelProps {
  config?: FixedIpConfig
  onCompareProviders?: (kind: ResourceAssetKind) => void
}

const KIND_META: Record<ResourceAssetKind, { label: string; badge: string }> = {
  residential: { label: '静态住宅 IP', badge: 'v2-badge v2-badge-emerald' },
  vps: { label: '跳板 VPS', badge: 'v2-badge v2-badge-violet' },
  airport: { label: '机场订阅', badge: 'v2-badge v2-badge-cobalt' },
  fingerprint: { label: '指纹浏览器', badge: 'v2-badge v2-badge-cyan' },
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
      showNotice.warning('请填写资源名称（例如：美国住宅 01）')
      return
    }
    if (form.expiresAt?.trim() && daysUntilDate(form.expiresAt) === null) {
      showNotice.warning('到期日期无效，请检查年月日（格式 YYYY-MM-DD）')
      return
    }
    if (form.manageUrl?.trim() && !sanitizeHttpManageUrl(form.manageUrl)) {
      showNotice.warning('服务商管理/续费链接需以 https:// 或 http:// 开头')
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
    showNotice.success('已保存资源到期与成本记录（仅存储于本机）')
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
                  已购固定 IP / VPS / 订阅到期与月度成本
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  自动同步订阅到期时间，手动登记静态住宅 IP 与 VPS 到期日及月费，提前 7/3/1 天提醒并关联受影响专线与应用。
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
              登记已购资源
            </Button>
          </Stack>

          {/* 3-Card V2 KPI Strip */}
          <div className="v2-kpi-grid">
            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>已纳管资源</span>
                <span className="v2-badge v2-badge-cobalt">仅存本机</span>
              </div>
              <div className="v2-kpi-value">{summary.items.length}</div>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>到期提醒（7 天内 / 已过期）</span>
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
                    ? `${summary.expiredCount} 项已过期`
                    : summary.expiringCount > 0
                      ? `${summary.expiringCount} 项临期`
                      : '全部充裕'}
                </span>
              </div>
              <div className="v2-kpi-value">
                {summary.expiredCount + summary.expiringCount}
              </div>
            </div>

            <div className="v2-kpi-card">
              <div className="v2-kpi-label">
                <span>预估月度总支出</span>
                <span className="v2-badge v2-badge-cyan">月费汇总</span>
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
              检测到资源已过期或将在 7 天内到期，请及时续费或更换出口，以免关联的固定专线及受保护应用中断。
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
                暂未登记住宅 IP 或 VPS 资源。可一键套用常见模板开始追踪到期日与月费：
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
                      name: '美国静态住宅 01',
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  + 登记静态住宅 IP
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'vps',
                      name: '洛杉矶跳板 VPS',
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  + 登记跳板 VPS
                </Button>
              </Stack>
            </Box>
          ) : (
            <Stack spacing={1}>
              {summary.items.map((item) => {
                const kindMeta = KIND_META[item.kind]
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
                              {item.monthlyCost.toFixed(2)}/月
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
                                    : '无法打开该外部链接，请确认以 https:// 或 http:// 开头',
                                ),
                              )
                            }}
                          >
                            续费/管理
                          </Button>
                        )}
                        {onCompareProviders && isUrgent && (
                          <Button
                            size="small"
                            color="secondary"
                            onClick={() => onCompareProviders(item.kind)}
                          >
                            查看替代（含推广）
                          </Button>
                        )}
                        {!item.autoFromProfile && (
                          <>
                            <IconButton
                              size="small"
                              aria-label="编辑资源"
                              onClick={() => openEdit(item)}
                            >
                              <EditRounded fontSize="small" />
                            </IconButton>
                            <IconButton
                              size="small"
                              aria-label="删除资源"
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
                          ? `关联专线：${item.affectedLineName}${
                              item.affectedApps.length
                                ? ` · 受影响应用：${item.affectedApps.join('、')}`
                                : ''
                            }`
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
                      name: '美国静态住宅 01',
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  + 登记静态住宅 IP
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    openAdd({
                      kind: 'vps',
                      name: '洛杉矶跳板 VPS',
                      linkedLineId: lines[0]?.id ?? '',
                    })
                  }
                >
                  + 登记跳板 VPS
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
        <DialogTitle>{form.id ? '编辑已购资源' : '登记已购资源'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>资源类型</InputLabel>
              <Select
                label="资源类型"
                value={form.kind}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    kind: e.target.value as ResourceAssetKind,
                  }))
                }
              >
                <MenuItem value="residential">静态住宅 IP</MenuItem>
                <MenuItem value="vps">跳板 VPS</MenuItem>
                <MenuItem value="airport">机场订阅</MenuItem>
                <MenuItem value="fingerprint">指纹浏览器</MenuItem>
              </Select>
            </FormControl>
            <TextField
              size="small"
              label="资源名称"
              placeholder="如：美国洛杉矶住宅 01 / 日本 VPS"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              fullWidth
            />
            <TextField
              size="small"
              label="服务商名称（可选）"
              placeholder="如：Cliproxy / RackNerd"
              value={form.provider}
              onChange={(e) =>
                setForm((f) => ({ ...f, provider: e.target.value }))
              }
              fullWidth
            />
            <TextField
              size="small"
              type="date"
              label="到期日期"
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
                label="月度费用（可选）"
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
                <InputLabel>币种</InputLabel>
                <Select
                  label="币种"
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
                <InputLabel>关联固定专线（定位受影响应用）</InputLabel>
                <Select
                  label="关联固定专线（定位受影响应用）"
                  value={form.linkedLineId ?? ''}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, linkedLineId: e.target.value }))
                  }
                >
                  <MenuItem value="">不关联</MenuItem>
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
              label="服务商管理/续费链接（可选）"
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
          <Button onClick={() => setDialogOpen(false)}>取消</Button>
          <Button variant="contained" onClick={handleSave}>
            保存
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  )
}
