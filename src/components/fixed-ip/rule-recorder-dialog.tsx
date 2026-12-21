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
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  buildSanitizedRuleContribution,
  type RecordedDomainCategory,
  summarizeRecordedHosts,
} from '@/components/fixed-ip/rule-recorder'
import {
  type FixedIpConfig,
  type FixedIpRouteProfile,
  saveFixedIpConfig,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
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

const CATEGORY_LABEL: Record<
  RecordedDomainCategory,
  { label: string; color: 'success' | 'info' | 'default' }
> = {
  core: { label: '核心服务', color: 'success' },
  static: { label: '静态资源 / CDN', color: 'info' },
  thirdParty: { label: '第三方统计 / 遥测', color: 'default' },
}

export function RuleRecorderDialog({
  open,
  appName,
  activeConnections,
  config,
  lines,
  onClose,
  onSaved,
}: RuleRecorderDialogProps) {
  const [recording, setRecording] = useState(true)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [hostCounts, setHostCounts] = useState<Map<string, number>>(() => {
    const initial = new Map<string, number>()
    const targetApp = processBasename(appName).toLowerCase()
    for (const conn of activeConnections) {
      if (processBasename(conn.metadata.process || '').toLowerCase() !== targetApp)
        continue
      const host = conn.metadata.host?.trim()
      if (host) initial.set(host, (initial.get(host) ?? 0) + 1)
    }
    return initial
  })
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [targetLineId, setTargetLineId] = useState<string>(
    lines[0]?.id ?? 'main',
  )
  const [saving, setSaving] = useState(false)
  const seenConnIdsRef = useRef<Set<string>>(
    new Set(
      activeConnections
        .filter(
          (c) =>
            processBasename(c.metadata.process || '').toLowerCase() ===
            processBasename(appName).toLowerCase(),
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
        const proc = processBasename(conn.metadata.process || '').toLowerCase()
        if (proc !== normalizedApp) continue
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

  const chosenDomains = useMemo(
    () =>
      entries
        .filter((e) => selected[e.domain] ?? e.recommended)
        .map((e) => e.domain),
    [entries, selected],
  )

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0')
    const s = String(sec % 60).padStart(2, '0')
    return `${m}:${s}`
  }

  const handleApply = async () => {
    if (!config || !chosenDomains.length) return
    setSaving(true)
    try {
      const next: FixedIpConfig = {
        ...config,
        customDomains: [...config.customDomains],
        excludedDomains: config.excludedDomains.filter(
          (d) => !chosenDomains.some((c) => c.toLowerCase() === d.toLowerCase()),
        ),
        extraProfiles: config.extraProfiles.map((p) => ({
          ...p,
          customDomains: [...p.customDomains],
        })),
      }
      if (targetLineId === 'main') {
        const existing = new Set(next.customDomains.map((d) => d.toLowerCase()))
        for (const d of chosenDomains) {
          if (!existing.has(d.toLowerCase())) next.customDomains.push(d)
        }
      } else {
        const target = next.extraProfiles.find((p) => p.id === targetLineId)
        if (!target) throw new Error('所选固定专线不存在')
        const existing = new Set(
          target.customDomains.map((d) => d.toLowerCase()),
        )
        for (const d of chosenDomains) {
          if (!existing.has(d.toLowerCase())) target.customDomains.push(d)
        }
      }
      await saveFixedIpConfig(next)
      showNotice.success(
        `已将 ${chosenDomains.length} 条域名规则加入固定专线并生效`,
      )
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
    await navigator.clipboard.writeText(payload)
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
            完全在本地根据 Mihomo 连接记录观察域名，不解密 HTTPS
            内容，不记录聊天或账号信息。请在录制期间正常操作「{appName}」。
          </Alert>

          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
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
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel>加入目标专线</InputLabel>
              <Select
                label="加入目标专线"
                value={targetLineId}
                onChange={(e) => setTargetLineId(e.target.value)}
              >
                {lines.map((line) => (
                  <MenuItem key={line.id} value={line.id}>
                    {line.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <Typography variant="caption" color="text.secondary">
              已发现 {entries.length} 个域名 · 已选 {chosenDomains.length} 个
            </Typography>
          </Stack>

          {entries.length === 0 ? (
            <Box
              sx={{
                p: 3,
                textAlign: 'center',
                border: '1px dashed var(--divider-color)',
                borderRadius: 1.5,
                color: 'text.secondary',
              }}
            >
              等待「{appName}」产生新的域名连接…
            </Box>
          ) : (
            <Stack spacing={0.5} sx={{ maxHeight: 300, overflowY: 'auto' }}>
              {entries.map((entry) => {
                const cat = CATEGORY_LABEL[entry.category]
                const checked = selected[entry.domain] ?? entry.recommended
                return (
                  <Box
                    key={entry.domain}
                    sx={{
                      px: 1,
                      py: 0.5,
                      borderRadius: 1,
                      border: '1px solid var(--divider-color)',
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
                        <Box>
                          <Typography
                            variant="body2"
                            noWrap
                            sx={{ fontWeight: 600 }}
                          >
                            {entry.domain}
                          </Typography>
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            noWrap
                          >
                            {entry.sampleHosts.join(', ')}（{entry.hits} 次）
                          </Typography>
                        </Box>
                      }
                    />
                    <Chip size="small" color={cat.color} label={cat.label} />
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
            disabled={!chosenDomains.length || !config || saving}
            onClick={() => void handleApply()}
          >
            {saving ? '写入中…' : `加入专线（${chosenDomains.length}）`}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  )
}
