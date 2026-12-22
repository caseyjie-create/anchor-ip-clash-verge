import {
  AddRounded,
  CloseRounded,
  ContentCopyRounded,
  DownloadRounded,
  PlaylistAddRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
  alpha,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeTextFile } from '@tauri-apps/plugin-fs'
import { useMemo, useState } from 'react'
import useSWR from 'swr'

import { useBi } from '@/services/anchor-i18n'
import {
  getLocalLanIps,
  type FixedIpConfig,
  type FixedIpRouteProfile,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'

import {
  formatBatchModalExport,
  selectBatchModalExportLines,
  type BatchExportFormat,
} from './port-pool-report'

interface BatchResidentialModalProps {
  open: boolean
  initialTab?: 'import' | 'export'
  config: FixedIpConfig
  mixedPort: number
  verifiedOnly?: boolean
  allowedLineIds?: string[]
  scopeLabel?: string
  onClose: () => void
  onAppendProfiles: (created: FixedIpRouteProfile[]) => void
}

interface ParsedBatchLine {
  raw: string
  name: string
  proxyType: 'socks5' | 'http'
  server: string
  port: number
  username: string
  password: string
  assignedPort: number
}

const nextAvailablePort = (
  used: Set<number>,
  candidateStart: number,
): number => {
  let p = Math.max(1024, Math.min(65535, candidateStart))
  while (used.has(p) && p <= 65535) p++
  return p
}

export const BatchResidentialModal = ({
  open,
  initialTab = 'import',
  config,
  mixedPort,
  verifiedOnly = false,
  allowedLineIds,
  scopeLabel,
  onClose,
  onAppendProfiles,
}: BatchResidentialModalProps) => {
  const t = useBi()
  const [tab, setTab] = useState<'import' | 'export'>(initialTab)
  const [rawText, setRawText] = useState('')
  const [startPortText, setStartPortText] = useState(() => {
    const ports = [
      config.localPort ?? 18100,
      ...config.extraProfiles.map((p) => p.localPort ?? 0),
    ]
    return String(Math.max(18101, ...ports) + 1)
  })
  const [skipVpsHop, setSkipVpsHop] = useState(true)
  const [allowLan, setAllowLan] = useState(false)
  const [portUser, setPortUser] = useState('')
  const [portPass, setPortPass] = useState('')

  const [exportFormat, setExportFormat] =
    useState<BatchExportFormat>('adspower')
  const [exportHost, setExportHost] = useState('127.0.0.1')
  const [wantCredentials, setWantCredentials] = useState(false)
  const [credentialsConfirmed, setCredentialsConfirmed] = useState(false)
  const [showPreviewPasswords, setShowPreviewPasswords] = useState(false)

  const { data: lanIps } = useSWR(open ? 'getLocalLanIps' : null, getLocalLanIps, {
    revalidateOnFocus: false,
  })

  const parsedResult = useMemo(() => {
    const usedPorts = new Set<number>([mixedPort])
    if (config.localPort) usedPorts.add(config.localPort)
    for (const p of config.extraProfiles) {
      if (p.localPort) usedPorts.add(p.localPort)
    }

    const startPort = Number.parseInt(startPortText, 10) || 18102
    const rows: ParsedBatchLine[] = []
    const invalid: string[] = []
    let cursor = startPort
    let index = config.extraProfiles.length + 1

    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let body = trimmed
      let customName = ''
      const hashIdx = trimmed.indexOf('#')
      if (hashIdx > 0) {
        body = trimmed.slice(0, hashIdx).trim()
        customName = trimmed.slice(hashIdx + 1).trim()
      }
      const parsed = parseProxyEndpointString(body)
      if (!parsed) {
        invalid.push(trimmed)
        continue
      }
      const assignedPort = nextAvailablePort(usedPorts, cursor)
      if (assignedPort > 65535) {
        invalid.push(`${trimmed}${t('（端口超出范围）', ' (port out of range)')}`)
        continue
      }
      usedPorts.add(assignedPort)
      cursor = assignedPort + 1
      rows.push({
        raw: trimmed,
        name: customName || t(`住宅端口 #${index}`, `Residential Port #${index}`),
        proxyType: parsed.proxyType ?? 'socks5',
        server: parsed.server,
        port: parsed.port,
        username: parsed.username ?? '',
        password: parsed.password ?? '',
        assignedPort,
      })
      index++
    }
    return { rows, invalid }
  }, [rawText, startPortText, config.localPort, config.extraProfiles, mixedPort, t])

  const exportLines = useMemo(
    () =>
      selectBatchModalExportLines({
        allLines: configuredLines(config),
        allowedLineIds,
        isConfigured: isLineConfigured,
      }),
    [allowedLineIds, config],
  )

  const hasExportPasswords = useMemo(
    () =>
      exportLines.some(
        (line) =>
          Boolean(line.localPortUsername?.trim()) &&
          Boolean(line.localPortPassword),
      ),
    [exportLines],
  )

  const effectiveIncludeCredentials =
    wantCredentials && (!hasExportPasswords || credentialsConfirmed)

  const {
    output: exportOutput,
    preview: exportPreview,
    includesPasswords,
  } = useMemo(
    () =>
      formatBatchModalExport({
        lines: exportLines,
        format: exportFormat,
        host: exportHost,
        includeCredentials: effectiveIncludeCredentials,
        showPasswords: showPreviewPasswords,
      }),
    [
      exportLines,
      exportFormat,
      exportHost,
      effectiveIncludeCredentials,
      showPreviewPasswords,
    ],
  )

  const handleBatchAdd = () => {
    if (!parsedResult.rows.length) {
      showNotice.warning(
        t(
          '请先粘贴至少一条有效的住宅 IP 代理',
          'Paste at least one valid residential proxy first',
        ),
      )
      return
    }
    const nowTag = Date.now().toString(36).slice(-4)
    const created: FixedIpRouteProfile[] = parsedResult.rows.map((row, i) => ({
      id: `batch-${nowTag}-${i + 1}`,
      name: row.name,
      enabled: true,
      localPort: row.assignedPort,
      localPortAllowLan: allowLan,
      localPortUsername: portUser.trim() || undefined,
      localPortPassword: portPass || undefined,
      useThreeHop: skipVpsHop ? true : config.useThreeHop,
      skipVpsHop,
      firstHopTarget:
        config.firstHopRegion || config.firstHopPool
          ? ''
          : config.firstHopTarget || 'PROXY',
      firstHopRegion: config.firstHopRegion,
      firstHopPool: config.firstHopPool,
      vps: skipVpsHop
        ? {
            proxyType: 'socks5',
            server: '',
            port: 20880,
            username: '',
            password: '',
            udp: true,
          }
        : { ...config.vps },
      residential: {
        proxyType: row.proxyType,
        server: row.server,
        port: row.port,
        username: row.username || undefined,
        password: row.password || undefined,
        udp: row.proxyType === 'socks5',
      },
      failClosed: true,
      exitLockMode: 'alertOnly' as const,
      presetIds: [],
      customDomains: [],
      processNames: [],
    }))
    onAppendProfiles(created)
    showNotice.success(
      t(
        `已批量生成 ${created.length} 条附加专线与连续独立端口（请点击右上角「保存并应用」生效）`,
        `Added ${created.length} additional lines with sequential ports (click "Save & Apply" to activate)`,
      ),
    )
    setRawText('')
    onClose()
  }

  const handleExportFile = async () => {
    if (!exportOutput) return
    const ext = exportFormat === 'csv' ? 'csv' : 'txt'
    try {
      const path = await saveDialog({
        defaultPath: `anchor-ip-fingerprints-${exportFormat}.${ext}`,
        filters: [{ name: 'Fingerprint Browser Proxies', extensions: [ext] }],
      })
      if (path) {
        await writeTextFile(path, exportOutput)
        showNotice.success(
          t('已导出指纹浏览器批量代理清单！', 'Exported browser proxy list.'),
        )
      }
    } catch (err) {
      showNotice.error(
        t(`导出失败：${errorDetail(err)}`, `Export failed: ${errorDetail(err)}`),
      )
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
    >
      <DialogTitle sx={{ pb: 1 }}>
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <PlaylistAddRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {t(
                '批量住宅 IP 映射多端口 · 指纹浏览器清单',
                'Batch Residential IP Port Mapping · Browser List',
              )}
            </Typography>
          </Stack>
          <IconButton size="small" onClick={onClose}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs
              value={tab}
              onChange={(_, val: 'import' | 'export') => setTab(val)}
            >
              <Tab
                label={t('批量导入住宅 IP → 连续端口', 'Batch Import → Sequential Ports')}
                value="import"
              />
              <Tab
                label={t(
                  `导出指纹浏览器清单 (${exportLines.length})`,
                  `Export Browser List (${exportLines.length})`,
                )}
                value="export"
              />
            </Tabs>
          </Box>

          {tab === 'import' && (
            <Stack spacing={1.75}>
              <Alert severity="info">
                {t('每行一条静态住宅代理，支持 ', 'One static residential proxy per line. Supports ')}
                <code>{t('IP:端口:用户:密码', 'host:port:user:pass')}</code>
                {t('、', ', ')}
                <code>{t('socks5://用户:密码@IP:端口', 'socks5://user:pass@host:port')}</code>
                {t('、', ', ')}
                <code>http://...</code>
                {t('；末尾可加 ', '; append ')}
                <code>{t('#美区账号01', '#US-Account-01')}</code>{' '}
                {t(
                  '自定义名称。导入后自动顺延分配独立端口，直接填给 AdsPower / 比特浏览器 / MoreLogin。',
                  'for a custom label. Sequential local ports are assigned automatically for AdsPower, BitBrowser, or MoreLogin.',
                )}
              </Alert>

              <TextField
                multiline
                minRows={5}
                maxRows={9}
                size="small"
                fullWidth
                label={t('批量粘贴静态住宅 IP（每行一条）', 'Paste static residential proxies (one per line)')}
                placeholder={t(
                  '104.222.10.1:8443:user1:pass1 #美区TikTok-01\nsocks5://user2:pass2@104.222.10.2:8443 #英区Shop-02',
                  '198.51.100.1:8443:user1:pass1 #US-Shop-01\nsocks5://user2:pass2@198.51.100.2:8443 #UK-Shop-02',
                )}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
              />

              <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField
                    size="small"
                    fullWidth
                    type="number"
                    label={t('起始独立端口', 'Starting port')}
                    value={startPortText}
                    onChange={(e) => setStartPortText(e.target.value)}
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4.5 }}>
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={skipVpsHop}
                        onChange={(e) => setSkipVpsHop(e.target.checked)}
                      />
                    }
                    label={
                      skipVpsHop
                        ? t('免 VPS 极简两跳（推荐）', '2-Hop No-VPS (Recommended)')
                        : t('继承主专线跳板 VPS', 'Inherit Primary Jump VPS')
                    }
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 4.5 }}>
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={allowLan}
                        onChange={(e) => setAllowLan(e.target.checked)}
                      />
                    }
                    label={t('端口允许局域网共享 (0.0.0.0)', 'Allow LAN sharing (0.0.0.0)')}
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label={t('统一本地端口用户（可选）', 'Shared local port username (optional)')}
                    value={portUser}
                    onChange={(e) => setPortUser(e.target.value)}
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label={t('统一本地端口密码（可选）', 'Shared local port password (optional)')}
                    value={portPass}
                    onChange={(e) => setPortPass(e.target.value)}
                  />
                </Grid>
              </Grid>

              {parsedResult.invalid.length > 0 && (
                <Alert severity="warning">
                  {t(
                    `有 ${parsedResult.invalid.length} 行未能识别，将被忽略：${parsedResult.invalid.slice(0, 3).join('；')}`,
                    `${parsedResult.invalid.length} unrecognized line(s) will be skipped: ${parsedResult.invalid.slice(0, 3).join('; ')}`,
                  )}
                </Alert>
              )}

              {parsedResult.rows.length > 0 && (
                <Box
                  sx={(theme) => ({
                    p: 1.25,
                    borderRadius: 1.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: alpha(theme.palette.primary.main, 0.03),
                    maxHeight: 200,
                    overflowY: 'auto',
                  })}
                >
                  <Typography
                    variant="caption"
                    sx={{ fontWeight: 700, display: 'block', mb: 0.75 }}
                  >
                    {t(
                      `解析预览（共 ${parsedResult.rows.length} 条，将自动分配连续端口）：`,
                      `Parsed preview (${parsedResult.rows.length} entries, sequential ports assigned):`,
                    )}
                  </Typography>
                  <Stack spacing={0.5}>
                    {parsedResult.rows.map((row) => (
                      <Stack
                        key={`${row.assignedPort}-${row.server}`}
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        <Chip
                          size="small"
                          color="primary"
                          variant="outlined"
                          label={`:${row.assignedPort}`}
                        />
                        <Typography variant="caption" sx={{ fontWeight: 700 }}>
                          {row.name}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ fontFamily: 'monospace' }}
                        >
                          {row.proxyType}://{row.server}:{row.port}
                          {row.username
                            ? ` (${row.username})`
                            : t(' (免密)', ' (no auth)')}
                        </Typography>
                      </Stack>
                    ))}
                  </Stack>
                </Box>
              )}
            </Stack>
          )}

          {tab === 'export' && (
            <Stack spacing={1.5}>
              <Alert severity="info" sx={{ py: 0.25 }}>
                {t(
                  `导出范围：${scopeLabel || '已启用端口'}（共 ${exportLines.length} 条）${verifiedOnly ? ' · 仅独立已验出口' : ''}。默认脱敏导出，不包含明文密码。`,
                  `Export scope: ${scopeLabel || 'Enabled ports'} (${exportLines.length} line(s))${verifiedOnly ? ' · Unique verified exits only' : ''}. Sanitized by default with no plaintext passwords.`,
                )}
              </Alert>
              {!exportLines.length ? (
                <Alert severity="warning">
                  {allowedLineIds !== undefined
                    ? verifiedOnly
                      ? t(
                          '当前筛选范围内没有已实测通过且无重复的独立出口可导出（共 0 条）。请调整搜索/筛选条件，先点击「一键体检全部端口」，或关闭「仅独立已验」开关。',
                          '0 verified unique exits match the current filter/scope. Adjust search/filter, run "Audit All Ports", or turn off "Unique verified only".',
                        )
                      : t(
                          '当前筛选或勾选范围匹配 0 条带独立端口的专线，已阻止回退导出其他专线。请清空搜索词或调整导出范围。',
                          'Current search/selection matches 0 dedicated-port lines; fallback export of other lines is blocked. Clear search or change export scope.',
                        )
                    : t(
                        '当前没有已启用且配置了「独立端口」的专线。请先为专线分配独立端口（或在左侧批量导入）。',
                        'No enabled lines have a dedicated port yet. Assign a local port first or batch-import on the left tab.',
                      )}
                </Alert>
              ) : (
                <>
                  <Grid container spacing={1.5}>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label={t('目标格式', 'Target format')}
                        value={exportFormat}
                        onChange={(e) =>
                          setExportFormat(
                            e.target.value as BatchExportFormat,
                          )
                        }
                      >
                        <MenuItem value="adspower">
                          {t(
                            'AdsPower / 通用 URI（socks5://host:port）',
                            'AdsPower / Generic URI (socks5://host:port)',
                          )}
                        </MenuItem>
                        <MenuItem value="bitbrowser">
                          {t(
                            '比特浏览器 / MoreLogin（host:port）',
                            'BitBrowser / MoreLogin (host:port)',
                          )}
                        </MenuItem>
                        <MenuItem value="csv">
                          {t(
                            '通用 CSV 表格（含名称与上游 IP）',
                            'Generic CSV (with line name & upstream IP)',
                          )}
                        </MenuItem>
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label={t('接入地址（本机或局域网 IP）', 'Bind host (local or LAN IP)')}
                        value={exportHost}
                        onChange={(e) => setExportHost(e.target.value)}
                      >
                        <MenuItem value="127.0.0.1">
                          {t('127.0.0.1（本机指纹浏览器）', '127.0.0.1 (local browser)')}
                        </MenuItem>
                        {(lanIps ?? []).map((ip) => (
                          <MenuItem key={ip} value={ip}>
                            {t(
                              `${ip}（局域网其他设备 / 云手机）`,
                              `${ip} (LAN devices / cloud phone)`,
                            )}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Grid>
                  </Grid>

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
                    <FormControlLabel
                      sx={{ m: 0 }}
                      control={
                        <Switch
                          size="small"
                          checked={wantCredentials}
                          onChange={(e) => {
                            const checked = e.target.checked
                            setWantCredentials(checked)
                            if (!checked) {
                              setCredentialsConfirmed(false)
                              setShowPreviewPasswords(false)
                            }
                          }}
                        />
                      }
                      label={
                        <Typography variant="caption">
                          {t(
                            '包含端口账号密码（仅用于可信浏览器导入）',
                            'Include port credentials (for trusted browser import only)',
                          )}
                        </Typography>
                      }
                    />
                    {includesPasswords && (
                      <Button
                        size="small"
                        color="inherit"
                        onClick={() => setShowPreviewPasswords((v) => !v)}
                      >
                        {showPreviewPasswords
                          ? t('隐藏预览密码', 'Mask Preview')
                          : t('显示明文预览', 'Reveal Preview')}
                      </Button>
                    )}
                  </Stack>

                  {wantCredentials && hasExportPasswords && !credentialsConfirmed && (
                    <Alert
                      severity="warning"
                      action={
                        <Button
                          size="small"
                          color="warning"
                          variant="contained"
                          onClick={() => setCredentialsConfirmed(true)}
                        >
                          {t('确认包含明文密码', 'Confirm Plaintext')}
                        </Button>
                      }
                    >
                      {t(
                        `即将导出 ${exportLines.length} 条专线的本地端口明文账号密码（范围：${scopeLabel || '已启用端口'}）。确认前仍仅导出脱敏清单。`,
                        `About to include plaintext port credentials for ${exportLines.length} line(s) (${scopeLabel || 'Enabled ports'}). Output remains sanitized until confirmed.`,
                      )}
                    </Alert>
                  )}

                  <Box
                    component="pre"
                    sx={(theme) => ({
                      m: 0,
                      p: 1.5,
                      borderRadius: 1.5,
                      overflowX: 'auto',
                      maxHeight: 240,
                      fontFamily: 'Consolas, Monaco, monospace',
                      fontSize: 12,
                      lineHeight: 1.6,
                      bgcolor:
                        theme.palette.mode === 'dark'
                          ? alpha('#000000', 0.35)
                          : alpha('#0f172a', 0.04),
                      border: `1px solid ${theme.palette.divider}`,
                    })}
                  >
                    {exportPreview}
                  </Box>

                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="contained"
                      color={includesPasswords ? 'warning' : 'primary'}
                      startIcon={<ContentCopyRounded fontSize="small" />}
                      onClick={() =>
                        void writeText(exportOutput).then(() =>
                          showNotice.success(
                            includesPasswords
                              ? t(
                                  `已复制含明文凭据清单（${exportLines.length} 条）`,
                                  `Copied credentialed proxy list (${exportLines.length})`,
                                )
                              : t(
                                  `已复制脱敏代理清单（${exportLines.length} 条）`,
                                  `Copied sanitized proxy list (${exportLines.length})`,
                                ),
                          ),
                        )
                      }
                    >
                      {includesPasswords
                        ? t(
                            `复制含密码清单 (${exportLines.length} 条)`,
                            `Copy with passwords (${exportLines.length})`,
                          )
                        : t(
                            `复制脱敏清单 (${exportLines.length} 条)`,
                            `Copy sanitized (${exportLines.length})`,
                          )}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DownloadRounded fontSize="small" />}
                      onClick={() => void handleExportFile()}
                    >
                      {t('导出文件', 'Export file')}
                    </Button>
                  </Stack>
                </>
              )}
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{t('关闭', 'Close')}</Button>
        {tab === 'import' && (
          <Button
            variant="contained"
            startIcon={<AddRounded />}
            disabled={!parsedResult.rows.length}
            onClick={handleBatchAdd}
          >
            {t(
              `批量添加 ${parsedResult.rows.length} 条专线`,
              `Add ${parsedResult.rows.length} line(s)`,
            )}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
