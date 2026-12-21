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

import {
  getLocalLanIps,
  type FixedIpConfig,
  type FixedIpRouteProfile,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import { configuredLines, isLineConfigured } from '@/utils/connection-route'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'

interface BatchResidentialModalProps {
  open: boolean
  initialTab?: 'import' | 'export'
  config: FixedIpConfig
  mixedPort: number
  verifiedOnly?: boolean
  allowedLineIds?: string[]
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
  onClose,
  onAppendProfiles,
}: BatchResidentialModalProps) => {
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

  const [exportFormat, setExportFormat] = useState<
    'adspower' | 'bitbrowser' | 'csv'
  >('adspower')
  const [exportHost, setExportHost] = useState('127.0.0.1')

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
        invalid.push(`${trimmed}（端口超出范围）`)
        continue
      }
      usedPorts.add(assignedPort)
      cursor = assignedPort + 1
      rows.push({
        raw: trimmed,
        name: customName || `住宅端口 #${index}`,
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
  }, [rawText, startPortText, config.localPort, config.extraProfiles, mixedPort])

  const exportLines = useMemo(() => {
    const allowedSet =
      verifiedOnly && allowedLineIds ? new Set(allowedLineIds) : null
    return configuredLines(config).filter((line) => {
      if (!line.enabled || !line.localPort || !isLineConfigured(line)) {
        return false
      }
      if (allowedSet && !allowedSet.has(line.id)) return false
      return true
    })
  }, [allowedLineIds, config, verifiedOnly])

  const exportOutput = useMemo(() => {
    if (!exportLines.length) return ''
    if (exportFormat === 'adspower') {
      return exportLines
        .map((line) => {
          const auth =
            line.localPortUsername?.trim() && line.localPortPassword
              ? `${encodeURIComponent(line.localPortUsername.trim())}:${encodeURIComponent(line.localPortPassword)}@`
              : ''
          return `socks5://${auth}${exportHost}:${line.localPort}`
        })
        .join('\n')
    }
    if (exportFormat === 'bitbrowser') {
      return exportLines
        .map((line) => {
          const user = line.localPortUsername?.trim() ?? ''
          const pass = line.localPortPassword ?? ''
          return user && pass
            ? `${exportHost}:${line.localPort}:${user}:${pass}`
            : `${exportHost}:${line.localPort}`
        })
        .join('\n')
    }
    const header =
      'name,protocol,host,port,username,password,residential_server'
    const csvEscape = (v: string) =>
      /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
    const rows = exportLines.map((line) =>
      [
        line.name,
        'socks5',
        exportHost,
        String(line.localPort),
        line.localPortUsername?.trim() ?? '',
        line.localPortPassword ?? '',
        `${line.residential.server}:${line.residential.port}`,
      ]
        .map(csvEscape)
        .join(','),
    )
    return [header, ...rows].join('\n')
  }, [exportLines, exportFormat, exportHost])

  const handleBatchAdd = () => {
    if (!parsedResult.rows.length) {
      showNotice.warning('请先粘贴至少一条有效的住宅 IP 代理')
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
      `已批量生成 ${created.length} 条附加专线与连续独立端口（请点击右上角「保存并应用」生效）`,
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
        showNotice.success('已导出指纹浏览器批量代理清单！')
      }
    } catch (err) {
      showNotice.error(`导出失败：${errorDetail(err)}`)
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
              批量住宅 IP 映射多端口 · 指纹浏览器清单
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
              <Tab label="批量导入住宅 IP → 连续端口" value="import" />
              <Tab
                label={`导出指纹浏览器清单 (${exportLines.length})`}
                value="export"
              />
            </Tabs>
          </Box>

          {tab === 'import' && (
            <Stack spacing={1.75}>
              <Alert severity="info">
                每行一条静态住宅代理，支持 <code>IP:端口:用户:密码</code>、
                <code>socks5://用户:密码@IP:端口</code>、
                <code>http://...</code>；末尾可加 <code>#美区账号01</code>{' '}
                自定义名称。导入后自动顺延分配独立端口，直接填给 AdsPower / 比特浏览器 / MoreLogin。
              </Alert>

              <TextField
                multiline
                minRows={5}
                maxRows={9}
                size="small"
                fullWidth
                label="批量粘贴静态住宅 IP（每行一条）"
                placeholder={
                  '104.222.10.1:8443:user1:pass1 #美区TikTok-01\nsocks5://user2:pass2@104.222.10.2:8443 #英区Shop-02'
                }
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
              />

              <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <TextField
                    size="small"
                    fullWidth
                    type="number"
                    label="起始独立端口"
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
                        ? '免 VPS 极简两跳（推荐）'
                        : '继承主专线跳板 VPS'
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
                    label="端口允许局域网共享 (0.0.0.0)"
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label="统一本地端口用户（可选）"
                    value={portUser}
                    onChange={(e) => setPortUser(e.target.value)}
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label="统一本地端口密码（可选）"
                    value={portPass}
                    onChange={(e) => setPortPass(e.target.value)}
                  />
                </Grid>
              </Grid>

              {parsedResult.invalid.length > 0 && (
                <Alert severity="warning">
                  有 {parsedResult.invalid.length} 行未能识别，将被忽略：
                  {parsedResult.invalid.slice(0, 3).join('；')}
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
                    解析预览（共 {parsedResult.rows.length} 条，将自动分配连续端口）：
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
                          {row.username ? ` (${row.username})` : ' (免密)'}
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
              {verifiedOnly && (
                <Alert severity="info" sx={{ py: 0.25 }}>
                  已启用「仅导出独立已验出口」筛选，重复、未检测及锁定暂停的端口已自动排除。
                </Alert>
              )}
              {!exportLines.length ? (
                <Alert severity="warning">
                  {verifiedOnly
                    ? '当前没有已实测通过且无重复的独立出口可导出。请先点击「一键体检全部端口」，或关闭「仅独立已验」开关。'
                    : '当前没有已启用且配置了「独立端口」的专线。请先为专线分配独立端口（或在左侧批量导入）。'}
                </Alert>
              ) : (
                <>
                  <Grid container spacing={1.5}>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label="目标格式"
                        value={exportFormat}
                        onChange={(e) =>
                          setExportFormat(
                            e.target.value as 'adspower' | 'bitbrowser' | 'csv',
                          )
                        }
                      >
                        <MenuItem value="adspower">
                          AdsPower / 通用 URI（socks5://host:port）
                        </MenuItem>
                        <MenuItem value="bitbrowser">
                          比特浏览器 / MoreLogin（host:port:user:pass）
                        </MenuItem>
                        <MenuItem value="csv">
                          通用 CSV 表格（含名称与上游 IP）
                        </MenuItem>
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label="接入地址（本机或局域网 IP）"
                        value={exportHost}
                        onChange={(e) => setExportHost(e.target.value)}
                      >
                        <MenuItem value="127.0.0.1">
                          127.0.0.1（本机指纹浏览器）
                        </MenuItem>
                        {(lanIps ?? []).map((ip) => (
                          <MenuItem key={ip} value={ip}>
                            {ip}（局域网其他设备 / 云手机）
                          </MenuItem>
                        ))}
                      </TextField>
                    </Grid>
                  </Grid>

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
                    {exportOutput}
                  </Box>

                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<ContentCopyRounded fontSize="small" />}
                      onClick={() =>
                        void writeText(exportOutput).then(() =>
                          showNotice.success('已复制全部指纹浏览器代理清单'),
                        )
                      }
                    >
                      一键复制全部 ({exportLines.length} 条)
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DownloadRounded fontSize="small" />}
                      onClick={() => void handleExportFile()}
                    >
                      导出文件
                    </Button>
                  </Stack>
                </>
              )}
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>关闭</Button>
        {tab === 'import' && (
          <Button
            variant="contained"
            startIcon={<AddRounded />}
            disabled={!parsedResult.rows.length}
            onClick={handleBatchAdd}
          >
            批量添加 {parsedResult.rows.length} 条专线
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
