import {
  ContentCopyRounded,
  FiberManualRecordRounded,
  StopCircleRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'

import {
  buildSanitizedRuleContribution,
  normalizeRecordedHost,
  type RecordedDomainCategory,
  summarizeRecordedHosts,
} from '@/components/fixed-ip/rule-recorder'
import {
  getFixedIpPresetCatalog,
  type FixedIpConfig,
  type FixedIpRouteProfile,
  saveFixedIpConfig,
  simulateFixedIpRoute,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { isLineConfigured } from '@/utils/connection-route'
import { processBasename } from '@/utils/process-bindings'

interface RuleRecorderDialogProps {
  open: boolean
  appName: string
  activeConnections: IConnectionsItem[]
  config?: FixedIpConfig
  lines: FixedIpRouteProfile[]
  onClose: () => void
  onSaved?: () => void
}

const CATEGORY_META: Record<
  RecordedDomainCategory,
  { label: string; badge: string }
> = {
  core: { label: '核心服务', badge: 'v2-badge v2-badge-emerald' },
  static: { label: '静态资源 / CDN', badge: 'v2-badge v2-badge-cyan' },
  thirdParty: { label: '第三方统计 / 遥测', badge: 'v2-badge v2-badge-amber' },
}

const canonicalRuleDomain = (raw: string): string => {
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\*\./, '')
    .replace(/^\./, '')
    .replace(/\.$/, '')
  return normalizeRecordedHost(stripped) ?? stripped
}

const connProcessKey = (conn: IConnectionsItem): string =>
  processBasename(
    conn.metadata.process || conn.metadata.processPath || '',
  ).toLowerCase()

export function RuleRecorderDialog({
  open,
  appName,
  activeConnections,
  config,
  lines,
  onClose,
  onSaved,
}: RuleRecorderDialogProps) {
  const { data: presetCatalog } = useSWR(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const [recording, setRecording] = useState(true)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [hostCounts, setHostCounts] = useState<Map<string, number>>(() => {
    const initial = new Map<string, number>()
    const targetApp = processBasename(appName).toLowerCase()
    for (const conn of activeConnections) {
      if (connProcessKey(conn) !== targetApp) continue
      const host = conn.metadata.host?.trim()
      if (host) initial.set(host, (initial.get(host) ?? 0) + 1)
    }
    return initial
  })
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [widened, setWidened] = useState<Record<string, boolean>>({})
  const [migrateConflicts, setMigrateConflicts] = useState(true)
  const enabledLines = useMemo(
    () => lines.filter((l) => l.enabled && isLineConfigured(l)),
    [lines],
  )
  const [targetLineId, setTargetLineId] = useState<string>(
    () => lines.find((l) => l.enabled && isLineConfigured(l))?.id ?? lines[0]?.id ?? 'main',
  )
  const effectiveTargetLineId = enabledLines.some((l) => l.id === targetLineId)
    ? targetLineId
    : (enabledLines[0]?.id ?? '')
  const [saving, setSaving] = useState(false)
  const seenConnIdsRef = useRef<Set<string>>(
    new Set(
      activeConnections
        .filter(
          (c) => connProcessKey(c) === processBasename(appName).toLowerCase(),
        )
        .map((c) => `${c.id}:${c.metadata.host?.trim() ?? ''}`),
    ),
  )
  const activeConnsRef = useRef(activeConnections)
  useEffect(() => {
    activeConnsRef.current = activeConnections
  }, [activeConnections])

  const normalizedApp = processBasename(appName).toLowerCase()

  useEffect(() => {
    if (!open || !recording) return
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1)
      const newlyFound: string[] = []
      for (const conn of activeConnsRef.current) {
        if (connProcessKey(conn) !== normalizedApp) continue
        const host = conn.metadata.host?.trim()
        if (!host) continue
        const key = `${conn.id}:${host}`
        if (seenConnIdsRef.current.has(key)) continue
        seenConnIdsRef.current.add(key)
        newlyFound.push(host)
      }
      if (newlyFound.length) {
        setHostCounts((prev) => {
          const next = new Map(prev)
          for (const h of newlyFound) {
            next.set(h, (next.get(h) ?? 0) + 1)
          }
          return next
        })
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [open, recording, normalizedApp])

  const entries = useMemo(() => summarizeRecordedHosts(hostCounts), [hostCounts])
  const countsByCat = useMemo(() => {
    const counts = { core: 0, static: 0, thirdParty: 0 }
    for (const e of entries) counts[e.category] += 1
    return counts
  }, [entries])

  const chosenDomains = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const e of entries) {
      if (!(selected[e.domain] ?? e.recommended)) continue
      const ruleDomain =
        widened[e.domain] && e.suggestedParentDomain
          ? e.suggestedParentDomain
          : e.domain
      const key = ruleDomain.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        out.push(ruleDomain)
      }
    }
    return out
  }, [entries, selected, widened])

  const presetDomainsById = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const cat of presetCatalog?.categories ?? []) {
      for (const item of cat.items) {
        map.set(
          item.id,
          item.domains.map(canonicalRuleDomain).filter(Boolean),
        )
      }
    }
    return map
  }, [presetCatalog])

  const domainConflicts = useMemo(() => {
    if (!config || !effectiveTargetLineId || !chosenDomains.length) return []
    const chosenNorm = chosenDomains.map(canonicalRuleDomain).filter(Boolean)
    const chosenSet = new Set(chosenNorm)
    const domainMatches = (ruleDom: string, chosen: string) =>
      chosen === ruleDom || chosen.endsWith(`.${ruleDom}`)
    const hits: Array<{
      domain: string
      lineName: string
      lineId: string
      fromPreset: boolean
    }> = []
    const seenHit = new Set<string>()
    const recordHit = (
      domain: string,
      lineName: string,
      lineId: string,
      fromPreset: boolean,
    ) => {
      const k = `${lineId}:${domain}:${fromPreset}`
      if (seenHit.has(k)) return
      seenHit.add(k)
      hits.push({ domain, lineName, lineId, fromPreset })
    }
    const inspectLine = (
      lineId: string,
      lineName: string,
      customDomains: string[],
      presetIds: string[],
    ) => {
      for (const raw of customDomains) {
        const norm = canonicalRuleDomain(raw)
        if (!norm) continue
        if (chosenSet.has(norm)) {
          recordHit(norm, lineName, lineId, false)
        } else {
          for (const chosen of chosenNorm) {
            if (domainMatches(norm, chosen)) {
              recordHit(chosen, lineName, lineId, false)
            }
          }
        }
      }
      for (const pid of presetIds) {
        for (const pDom of presetDomainsById.get(pid) ?? []) {
          for (const chosen of chosenNorm) {
            if (domainMatches(pDom, chosen)) {
              recordHit(chosen, lineName, lineId, true)
            }
          }
        }
      }
    }
    if (effectiveTargetLineId !== 'main' && config.enabled && isLineConfigured(config)) {
      inspectLine('main', '主专线', config.customDomains, config.presetIds)
    }
    for (const extra of config.extraProfiles) {
      if (extra.id === effectiveTargetLineId) continue
      if (!extra.enabled || !isLineConfigured(extra)) continue
      inspectLine(extra.id, extra.name, extra.customDomains, extra.presetIds)
    }
    return hits
  }, [chosenDomains, config, effectiveTargetLineId, presetDomainsById])

  const customDomainConflicts = domainConflicts.filter((h) => !h.fromPreset)
  const presetDomainConflicts = domainConflicts.filter((h) => h.fromPreset)

  const processOwnerConflict = useMemo(() => {
    if (!effectiveTargetLineId || !appName) return null
    const appKey = processBasename(appName).toLowerCase()
    const owner = enabledLines.find(
      (l) =>
        l.id !== effectiveTargetLineId &&
        l.processNames.some((p) => processBasename(p).toLowerCase() === appKey),
    )
    return owner ?? null
  }, [appName, effectiveTargetLineId, enabledLines])

  const toggleCategory = (cat: RecordedDomainCategory) => {
    const catItems = entries.filter((e) => e.category === cat)
    if (!catItems.length) return
    const allChecked = catItems.every(
      (e) => selected[e.domain] ?? e.recommended,
    )
    setSelected((prev) => {
      const next = { ...prev }
      for (const e of catItems) next[e.domain] = !allChecked
      return next
    })
  }

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0')
    const s = String(sec % 60).padStart(2, '0')
    return `${m}:${s}`
  }

  const handleApply = async () => {
    if (!config || !chosenDomains.length || !effectiveTargetLineId) return
    setSaving(true)
    try {
      const chosenLower = new Set(
        chosenDomains.map(canonicalRuleDomain).filter(Boolean),
      )
      const next: FixedIpConfig = {
        ...config,
        customDomains:
          migrateConflicts && effectiveTargetLineId !== 'main'
            ? config.customDomains.filter(
                (d) => !chosenLower.has(canonicalRuleDomain(d)),
              )
            : [...config.customDomains],
        excludedDomains: config.excludedDomains.filter(
          (d) => !chosenLower.has(canonicalRuleDomain(d)),
        ),
        extraProfiles: config.extraProfiles.map((p) => ({
          ...p,
          customDomains:
            migrateConflicts && p.id !== effectiveTargetLineId
              ? p.customDomains.filter(
                  (d) => !chosenLower.has(canonicalRuleDomain(d)),
                )
              : [...p.customDomains],
        })),
      }
      if (effectiveTargetLineId === 'main') {
        const existing = new Set(
          next.customDomains.map(canonicalRuleDomain).filter(Boolean),
        )
        for (const d of chosenDomains) {
          const norm = canonicalRuleDomain(d)
          if (norm && !existing.has(norm)) {
            existing.add(norm)
            next.customDomains.push(norm)
          }
        }
      } else {
        const target = next.extraProfiles.find(
          (p) => p.id === effectiveTargetLineId,
        )
        if (!target || !target.enabled || !isLineConfigured(target)) {
          throw new Error('所选固定专线未启用或尚未配置完整')
        }
        const existing = new Set(
          target.customDomains.map(canonicalRuleDomain).filter(Boolean),
        )
        for (const d of chosenDomains) {
          const norm = canonicalRuleDomain(d)
          if (norm && !existing.has(norm)) {
            existing.add(norm)
            target.customDomains.push(norm)
          }
        }
      }
      await saveFixedIpConfig(next)

      // Post-save verification: confirm actual routing for this app + saved domains.
      const mismatched: string[] = []
      let verifyErrors = 0
      const sampleHosts = chosenDomains.slice(0, 6)
      for (const h of sampleHosts) {
        try {
          const sim = await simulateFixedIpRoute({
            host: h,
            processName: appName || null,
          })
          if (sim.lineId !== effectiveTargetLineId) {
            const actual = sim.lineName || sim.targetGroup
            mismatched.push(`${h} → ${actual}`)
          }
        } catch {
          verifyErrors += 1
        }
      }

      if (mismatched.length > 0) {
        showNotice.warning(
          `已保存 ${chosenDomains.length} 条域名，但复核发现被更高优先级规则覆盖：${mismatched.slice(0, 2).join('；')}。请检查进程绑定或前置专线预设。`,
        )
      } else if (verifyErrors > 0) {
        showNotice.info(
          `已保存 ${chosenDomains.length} 条域名至目标专线（${verifyErrors} 条自动复核暂未响应，请在规则页手动核验）`,
        )
      } else {
        showNotice.success(
          `已将 ${chosenDomains.length} 条域名规则加入目标专线并复核生效`,
        )
      }
      onSaved?.()
      onClose()
    } catch (err) {
      showNotice.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleCopySanitized = async () => {
    const payload = buildSanitizedRuleContribution(appName, chosenDomains)
    try {
      await writeText(payload)
    } catch {
      try {
        await navigator.clipboard.writeText(payload)
      } catch {
        showNotice.error('复制脱敏规则建议失败，请重试')
        return
      }
    }
    showNotice.success('已复制脱敏域名建议 JSON（不含个人 IP 或凭据）')
  }

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onClose}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
        }}
      >
        <span>智能录制分流规则 · {appName}</span>
        <Chip
          size="small"
          color={recording ? 'error' : 'default'}
          icon={recording ? <FiberManualRecordRounded /> : undefined}
          label={
            recording
              ? `学习中 ${formatTimer(elapsedSec)}`
              : `已停止 ${formatTimer(elapsedSec)}`
          }
        />
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <Alert severity="info" sx={{ py: 0.25 }}>
            完全在本机根据 Mihomo 连接记录观察域名，不解密 HTTPS，不记录账号或聊天内容。录制期间正常操作「{appName}」即可。
          </Alert>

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
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Button
                size="small"
                variant={recording ? 'outlined' : 'contained'}
                color={recording ? 'warning' : 'primary'}
                startIcon={
                  recording ? (
                    <StopCircleRounded />
                  ) : (
                    <FiberManualRecordRounded />
                  )
                }
                onClick={() => setRecording((r) => !r)}
              >
                {recording ? '暂停录制' : '继续录制'}
              </Button>
              <FormControl size="small" sx={{ minWidth: 170 }}>
                <InputLabel>加入目标专线</InputLabel>
                <Select
                  label="加入目标专线"
                  value={effectiveTargetLineId}
                  onChange={(e) => setTargetLineId(e.target.value)}
                >
                  {lines.map((line) => {
                    const ready = line.enabled && isLineConfigured(line)
                    return (
                      <MenuItem key={line.id} value={line.id} disabled={!ready}>
                        {line.name}
                        {!ready ? '（未启用）' : ''}
                      </MenuItem>
                    )
                  })}
                </Select>
              </FormControl>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              发现 {entries.length} · 已选 {chosenDomains.length}
            </Typography>
          </Stack>

          {processOwnerConflict && (
            <Alert severity="warning" sx={{ py: 0.25 }}>
              应用「{appName}」已整进程绑定到「{processOwnerConflict.name}」（进程规则优先级高于域名规则）。写入其他专线的域名在该应用内可能不会优先生效。
            </Alert>
          )}

          {domainConflicts.length > 0 && (
            <Alert severity="warning" sx={{ py: 0.35 }}>
              <Stack spacing={0.5}>
                <span>
                  检测到 {domainConflicts.length} 条域名已被其他已启用专线覆盖（如{' '}
                  {domainConflicts[0].domain} → {domainConflicts[0].lineName}
                  {domainConflicts[0].fromPreset ? ' 的规则库预设' : ''}）。
                </span>
                {customDomainConflicts.length > 0 && (
                  <FormControlLabel
                    sx={{ m: 0 }}
                    control={
                      <Checkbox
                        size="small"
                        checked={migrateConflicts}
                        onChange={(_, v) => setMigrateConflicts(v)}
                      />
                    }
                    label={
                      <Typography variant="caption">
                        保存时自动从其他专线自定义域名中迁出冲突项，确保目标专线生效
                      </Typography>
                    }
                  />
                )}
                {presetDomainConflicts.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    其中 {presetDomainConflicts.length} 条命中了其他专线的内置预设（无法自动迁出，请按需在对应专线取消勾选该预设）。
                  </Typography>
                )}
              </Stack>
            </Alert>
          )}

          {entries.length > 0 && (
            <Stack
              direction="row"
              spacing={0.75}
              useFlexGap
              sx={{ flexWrap: 'wrap', alignItems: 'center' }}
            >
              <Typography variant="caption" color="text.secondary">
                按分类全选/反选：
              </Typography>
              {(['core', 'static', 'thirdParty'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className="v2-sim-pill"
                  onClick={() => toggleCategory(cat)}
                >
                  {CATEGORY_META[cat].label} ({countsByCat[cat]})
                </button>
              ))}
            </Stack>
          )}

          {entries.length === 0 ? (
            <Box
              sx={{
                p: 3,
                textAlign: 'center',
                border: '1px dashed var(--v2-border, var(--divider-color))',
                borderRadius: 2,
                color: 'text.secondary',
              }}
            >
              等待「{appName}」产生新的域名连接…
            </Box>
          ) : (
            <Stack spacing={0.6} sx={{ maxHeight: 300, overflowY: 'auto' }}>
              {entries.map((entry) => {
                const cat = CATEGORY_META[entry.category]
                const checked = selected[entry.domain] ?? entry.recommended
                const isWidened = Boolean(
                  widened[entry.domain] && entry.suggestedParentDomain,
                )
                const effectiveDomain = isWidened
                  ? entry.suggestedParentDomain!
                  : entry.domain
                return (
                  <Box
                    key={entry.domain}
                    sx={{
                      px: 1.25,
                      py: 0.65,
                      borderRadius: 1.5,
                      border: '1px solid var(--v2-border, var(--divider-color))',
                      bgcolor: checked
                        ? 'var(--v2-surface-tint, transparent)'
                        : 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1,
                    }}
                  >
                    <FormControlLabel
                      sx={{ m: 0, flex: 1, minWidth: 0 }}
                      control={
                        <Checkbox
                          size="small"
                          checked={checked}
                          onChange={(_, v) =>
                            setSelected((prev) => ({
                              ...prev,
                              [entry.domain]: v,
                            }))
                          }
                        />
                      }
                      label={
                        <Box sx={{ minWidth: 0 }}>
                          <Typography
                            variant="body2"
                            noWrap
                            sx={{
                              fontWeight: 650,
                              fontFamily: 'Consolas, monospace',
                            }}
                          >
                            {effectiveDomain}
                          </Typography>
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            noWrap
                          >
                            精确主机 {entry.domain}（{entry.hits} 次）
                            {isWidened ? ' · 已手动扩大至父域' : ''}
                          </Typography>
                        </Box>
                      }
                    />
                    <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', flexShrink: 0 }}>
                      {entry.suggestedParentDomain && (
                        <Chip
                          size="small"
                          variant={isWidened ? 'filled' : 'outlined'}
                          color={isWidened ? 'primary' : 'default'}
                          label={
                            isWidened
                              ? '恢复精确主机'
                              : `扩大至 ${entry.suggestedParentDomain}`
                          }
                          onClick={() =>
                            setWidened((prev) => ({
                              ...prev,
                              [entry.domain]: !prev[entry.domain],
                            }))
                          }
                          sx={{ height: 21, fontSize: 10.5 }}
                        />
                      )}
                      <span className={cat.badge}>{cat.label}</span>
                    </Stack>
                  </Box>
                )
              })}
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 2 }}>
        <Button
          size="small"
          startIcon={<ContentCopyRounded />}
          disabled={!chosenDomains.length}
          onClick={() => void handleCopySanitized()}
        >
          复制脱敏规则建议
        </Button>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose} disabled={saving}>
            关闭
          </Button>
          <Button
            variant="contained"
            disabled={
              !chosenDomains.length ||
              !config ||
              !effectiveTargetLineId ||
              saving
            }
            onClick={() => void handleApply()}
          >
            {saving ? '写入并复核中…' : `加入专线（${chosenDomains.length}）`}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  )
}
