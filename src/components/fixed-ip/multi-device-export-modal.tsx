import {
  CloseRounded,
  ContentCopyRounded,
  DevicesRounded,
  DownloadRounded,
  QrCode2Rounded,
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
  IconButton,
  Stack,
  Tab,
  Tabs,
  Typography,
  alpha,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeTextFile } from '@tauri-apps/plugin-fs'
import { QRCodeSVG } from 'qrcode.react'
import { useMemo, useState } from 'react'
import useSWR from 'swr'

import { useBi } from '@/services/anchor-i18n'
import {
  getLocalLanIps,
  type FixedIpRouteProfile,
  type PresetCategory,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import { version as appVersion } from '@root/package.json'

interface MultiDeviceExportModalProps {
  open: boolean
  line: FixedIpRouteProfile
  presets: PresetCategory[]
  blockQuic: boolean
  blockAnthropicIpv6: boolean
  onClose: () => void
}

const toBase64Utf8 = (input: string) => {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

const collectLineDomains = (
  line: FixedIpRouteProfile,
  presets: PresetCategory[],
): string[] => {
  const set = new Set<string>()
  const selected = new Set(line.presetIds)
  for (const cat of presets) {
    for (const item of cat.items) {
      if (selected.has(item.id)) {
        for (const d of item.domains) set.add(d.trim().toLowerCase())
      }
    }
  }
  for (const raw of line.customDomains) {
    const cleaned = raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split(/[/?#:]/)[0]
      .replace(/^\*\./, '')
    if (cleaned.includes('.')) set.add(cleaned)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

const buildShadowrocketUri = (
  scheme: 'socks' | 'http',
  server: string,
  port: number,
  username: string | undefined,
  password: string | undefined,
  remark: string,
) => {
  const auth = username?.trim() ? `${username.trim()}:${password ?? ''}@` : ''
  const payload = `${auth}${server.trim()}:${port}`
  return `${scheme}://${toBase64Utf8(payload)}?remarks=${encodeURIComponent(remark)}`
}

const codeBoxSx = (theme: { palette: { mode: string; divider: string } }) => ({
  m: 0,
  p: 1.5,
  borderRadius: 1.5,
  overflowX: 'auto',
  maxHeight: 280,
  fontFamily: 'Consolas, Monaco, monospace',
  fontSize: 12,
  lineHeight: 1.55,
  bgcolor:
    theme.palette.mode === 'dark'
      ? alpha('#000000', 0.35)
      : alpha('#0f172a', 0.04),
  border: `1px solid ${theme.palette.divider}`,
})

export const MultiDeviceExportModal = ({
  open,
  line,
  presets,
  blockQuic,
  blockAnthropicIpv6,
  onClose,
}: MultiDeviceExportModalProps) => {
  const t = useBi()
  const [tab, setTab] = useState<'shadowrocket' | 'clashParty' | 'flclash'>(
    'shadowrocket',
  )
  const [qrMode, setQrMode] = useState<'residential' | 'lan'>('residential')
  const { data: lanIps } = useSWR(
    open && line.localPort && line.localPortAllowLan ? 'getLocalLanIps' : null,
    getLocalLanIps,
    { revalidateOnFocus: false },
  )

  const domains = useMemo(
    () => collectLineDomains(line, presets),
    [line, presets],
  )
  const groupName =
    line.id === 'main' ? '固定住宅IP' : `固定IP·${line.name.trim() || line.id}`
  const resName = `AnchorIP_${line.id === 'main' ? 'ISP' : line.id}`
  const vpsName = `AnchorIP_VPS_${line.id === 'main' ? 'Main' : line.id}`
  const resScheme = line.residential.proxyType === 'http' ? 'http' : 'socks'
  const lanIp = lanIps?.[0]
  const canLanQr = !!(line.localPort && line.localPortAllowLan && lanIp)

  const qrRemark =
    qrMode === 'lan' && canLanQr
      ? `AnchorIP LAN · ${line.name}`
      : `AnchorIP · ${line.name}`

  const qrUri = useMemo(() => {
    if (qrMode === 'lan' && canLanQr && line.localPort) {
      return buildShadowrocketUri(
        'socks',
        lanIp,
        line.localPort,
        line.localPortUsername,
        line.localPortPassword,
        qrRemark,
      )
    }
    if (!line.residential.server.trim()) return ''
    return buildShadowrocketUri(
      resScheme,
      line.residential.server,
      line.residential.port,
      line.residential.username,
      line.residential.password,
      qrRemark,
    )
  }, [qrMode, canLanQr, lanIp, line, resScheme, qrRemark])

  const shadowrocketModule = useMemo(() => {
    const lines = [
      `#!name=AnchorIP · ${line.name}`,
      `#!desc=${t(`多设备同出口分流规则（由 AnchorIP V${appVersion} 本地生成，无云端上传）`, `Multi-device shared exit rules (generated locally by AnchorIP V${appVersion}, no cloud upload)`)}`,
      '',
      '[Rule]',
    ]
    if (blockQuic) {
      lines.push('AND,((PROTOCOL,UDP),(DEST-PORT,443)),REJECT')
    }
    if (blockAnthropicIpv6) {
      lines.push('IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve')
    }
    for (const domain of domains) {
      lines.push(`DOMAIN-SUFFIX,${domain},${qrRemark}`)
    }
    return lines.join('\n')
  }, [line.name, blockQuic, blockAnthropicIpv6, domains, qrRemark, t])

  const yamlQuote = (v: string) =>
    `"${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\r', '').replaceAll('\n', '')}"`

  const clashPartyYaml = useMemo(() => {
    const firstHop = line.firstHopTarget?.trim() || 'PROXY'
    const proxyLines: string[] = ['proxies:']
    if (!line.skipVpsHop && line.vps.server.trim()) {
      proxyLines.push(
        `  - name: ${yamlQuote(vpsName)}`,
        `    type: ${line.vps.proxyType}`,
        `    server: ${yamlQuote(line.vps.server.trim())}`,
        `    port: ${line.vps.port}`,
      )
      if (line.vps.username?.trim())
        proxyLines.push(`    username: ${yamlQuote(line.vps.username.trim())}`)
      if (line.vps.password)
        proxyLines.push(`    password: ${yamlQuote(line.vps.password)}`)
      proxyLines.push(`    udp: ${line.vps.proxyType === 'socks5' && line.vps.udp}`)
      if (line.useThreeHop)
        proxyLines.push(`    dialer-proxy: ${yamlQuote(firstHop)}`)
    }
    proxyLines.push(
      `  - name: ${yamlQuote(resName)}`,
      `    type: ${line.residential.proxyType}`,
      `    server: ${yamlQuote(line.residential.server.trim())}`,
      `    port: ${line.residential.port}`,
    )
    if (line.residential.username?.trim())
      proxyLines.push(
        `    username: ${yamlQuote(line.residential.username.trim())}`,
      )
    if (line.residential.password)
      proxyLines.push(`    password: ${yamlQuote(line.residential.password)}`)
    proxyLines.push(
      `    udp: ${line.residential.proxyType === 'socks5' && line.residential.udp}`,
    )
    if (line.skipVpsHop) {
      if (line.useThreeHop)
        proxyLines.push(`    dialer-proxy: ${yamlQuote(firstHop)}`)
    } else if (line.vps.server.trim()) {
      proxyLines.push(`    dialer-proxy: ${yamlQuote(vpsName)}`)
    }

    const groupLines = [
      '',
      'proxy-groups:',
      `  - name: "${groupName}"`,
      '    type: select',
      '    proxies:',
      `      - "${resName}"`,
      '      - "REJECT"',
    ]

    const ruleLines = ['', 'rules:']
    if (blockQuic) {
      ruleLines.push('  - "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT"')
    }
    if (blockAnthropicIpv6) {
      ruleLines.push('  - "IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve"')
    }
    for (const domain of domains) {
      ruleLines.push(`  - "DOMAIN-SUFFIX,${domain},${groupName}"`)
    }

    return [
      `# ${t(`AnchorIP V${appVersion} -> Clash Party / Mihomo Party 覆写片段（${line.name}）`, `AnchorIP V${appVersion} -> Clash Party / Mihomo Party Override (${line.name})`)}`,
      `# ${t('如首跳策略组名称不同，请将 dialer-proxy 改为你订阅中的节点或组名。', 'If your subscription uses a different first-hop group name, update dialer-proxy accordingly.')}`,
      ...proxyLines,
      ...groupLines,
      ...ruleLines,
    ].join('\n')
  }, [
    line,
    vpsName,
    resName,
    groupName,
    blockQuic,
    blockAnthropicIpv6,
    domains,
    t,
  ])

  const flclashJs = useMemo(() => {
    const firstHop = line.firstHopTarget?.trim() || 'PROXY'
    const proxies: Record<string, unknown>[] = []
    if (!line.skipVpsHop && line.vps.server.trim()) {
      proxies.push({
        name: vpsName,
        type: line.vps.proxyType,
        server: line.vps.server.trim(),
        port: line.vps.port,
        ...(line.vps.username?.trim() ? { username: line.vps.username.trim() } : {}),
        ...(line.vps.password ? { password: line.vps.password } : {}),
        udp: line.vps.proxyType === 'socks5' && line.vps.udp,
        ...(line.useThreeHop ? { 'dialer-proxy': firstHop } : {}),
      })
    }
    proxies.push({
      name: resName,
      type: line.residential.proxyType,
      server: line.residential.server.trim(),
      port: line.residential.port,
      ...(line.residential.username?.trim()
        ? { username: line.residential.username.trim() }
        : {}),
      ...(line.residential.password ? { password: line.residential.password } : {}),
      udp: line.residential.proxyType === 'socks5' && line.residential.udp,
      ...(line.skipVpsHop
        ? line.useThreeHop
          ? { 'dialer-proxy': firstHop }
          : {}
        : line.vps.server.trim()
          ? { 'dialer-proxy': vpsName }
          : {}),
    })

    const topRules: string[] = []
    if (blockQuic) topRules.push('AND,((NETWORK,UDP),(DST-PORT,443)),REJECT')
    if (blockAnthropicIpv6) topRules.push('IP-CIDR6,2607:6bc0::/32,REJECT,no-resolve')
    for (const domain of domains) {
      topRules.push(`DOMAIN-SUFFIX,${domain},${groupName}`)
    }

    return `// ${t(`AnchorIP V${appVersion} -> FlClash 覆写脚本（${line.name}）`, `AnchorIP V${appVersion} -> FlClash Override Script (${line.name})`)}
function main(config) {
  const injectedProxies = ${JSON.stringify(proxies, null, 2)};
  const injectedGroup = {
    name: ${JSON.stringify(groupName)},
    type: "select",
    proxies: [${JSON.stringify(resName)}, "REJECT"]
  };
  const topRules = ${JSON.stringify(topRules, null, 2)};

  config.proxies = [...(config.proxies || []), ...injectedProxies];
  config["proxy-groups"] = [injectedGroup, ...(config["proxy-groups"] || [])];
  config.rules = [...topRules, ...(config.rules || [])];
  return config;
}`
  }, [line, vpsName, resName, groupName, blockQuic, blockAnthropicIpv6, domains, t])

  const copyContent = (text: string, label: string) => {
    void writeText(text).then(() =>
      showNotice.success(t(`已复制${label}`, `Copied ${label}`)),
    )
  }

  const saveFile = async (
    content: string,
    defaultPath: string,
    ext: string,
    label: string,
  ) => {
    try {
      const path = await saveDialog({
        defaultPath,
        filters: [{ name: label, extensions: [ext] }],
      })
      if (path) {
        await writeTextFile(path, content)
        showNotice.success(t(`已导出 ${label}`, `Exported ${label}`))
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
            <DevicesRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {t('多设备同出口一键导出', 'Multi-Device Shared Exit Export')} ·{' '}
              {line.name}
            </Typography>
          </Stack>
          <IconButton size="small" onClick={onClose}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info">
            {t('所有配置均在', 'All configs are ')}
            <strong>{t('本机纯本地生成', 'generated locally on this device')}</strong>
            {t(
              '（零云端上传），包含密码凭据，请勿公开分享。让手机（Shadowrocket）与其他电脑（Clash Party / FlClash）共用同一个住宅 IP，杜绝多端串 IP。',
              ' (zero cloud upload) and include proxy credentials—do not share publicly. Share the same residential IP across phones (Shadowrocket) and other desktops (Clash Party / FlClash).',
            )}
          </Alert>

          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs
              value={tab}
              onChange={(_, val: 'shadowrocket' | 'clashParty' | 'flclash') =>
                setTab(val)
              }
            >
              <Tab
                icon={<QrCode2Rounded fontSize="small" />}
                iconPosition="start"
                label={t('Shadowrocket (iOS 小火箭)', 'Shadowrocket (iOS)')}
                value="shadowrocket"
              />
              <Tab
                label={t('Clash Party YAML 覆写', 'Clash Party YAML')}
                value="clashParty"
              />
              <Tab
                label={t('FlClash JS 覆写', 'FlClash JS Override')}
                value="flclash"
              />
            </Tabs>
          </Box>

          {tab === 'shadowrocket' && (
            <Stack spacing={2}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={2}
                sx={{ alignItems: 'center' }}
              >
                <Box
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    bgcolor: '#ffffff',
                    border: '1px solid rgba(0,0,0,0.12)',
                    flexShrink: 0,
                    minWidth: 156,
                    minHeight: 156,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {qrUri ? (
                    <QRCodeSVG value={qrUri} size={156} level="M" />
                  ) : (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ textAlign: 'center', px: 1 }}
                    >
                      {t(
                        '请先配置住宅代理或开启局域网端口',
                        'Configure residential proxy or enable a LAN port first',
                      )}
                    </Typography>
                  )}
                </Box>
                <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Chip
                      size="small"
                      color={qrMode === 'residential' ? 'primary' : 'default'}
                      variant={qrMode === 'residential' ? 'filled' : 'outlined'}
                      label={t('直接导入住宅节点', 'Import residential node directly')}
                      onClick={() => setQrMode('residential')}
                    />
                    <Chip
                      size="small"
                      color={qrMode === 'lan' ? 'primary' : 'default'}
                      variant={qrMode === 'lan' ? 'filled' : 'outlined'}
                      disabled={!canLanQr}
                      label={
                        canLanQr
                          ? t(
                              `同 Wi-Fi 走本机端口 (${lanIp}:${line.localPort})`,
                              `Same Wi-Fi via local port (${lanIp}:${line.localPort})`,
                            )
                          : t(
                              '开启局域网端口后可扫码直连本机',
                              'Enable LAN port to scan & connect via this device',
                            )
                      }
                      onClick={() => setQrMode('lan')}
                    />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {t(
                      '打开 iPhone Shadowrocket → 左上角扫码即可添加此节点。',
                      'Open Shadowrocket on iOS and scan the QR code to add this node.',
                    )}
                    {qrMode === 'residential' &&
                      t(
                        '（小火箭内置「代理通过」可指定你的机场前置节点组成链式代理。）',
                        ' (Use "Proxy Through" in Shadowrocket to chain through your subscription node.)',
                      )}
                    {qrMode === 'lan' &&
                      t(
                        '（手机将直接复用本电脑的完整三跳/两跳住宅链路，无需在手机端配前置节点！）',
                        ' (Your phone will reuse this device’s full multi-hop chain without extra mobile proxy setup.)',
                      )}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<ContentCopyRounded fontSize="small" />}
                      onClick={() =>
                        copyContent(
                          qrUri,
                          t('Shadowrocket 节点链接', 'Shadowrocket node URI'),
                        )
                      }
                    >
                      {t('复制节点链接', 'Copy node URI')}
                    </Button>
                  </Stack>
                </Stack>
              </Stack>

              <Box>
                <Stack
                  direction="row"
                  sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}
                >
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>
                    {t(
                      `Shadowrocket 模块文件（${domains.length} 条分流规则）`,
                      `Shadowrocket Module (${domains.length} routing rules)`,
                    )}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      startIcon={<ContentCopyRounded fontSize="small" />}
                      onClick={() =>
                        copyContent(
                          shadowrocketModule,
                          t('Shadowrocket 模块', 'Shadowrocket module'),
                        )
                      }
                    >
                      {t('复制', 'Copy')}
                    </Button>
                    <Button
                      size="small"
                      startIcon={<DownloadRounded fontSize="small" />}
                      onClick={() =>
                        void saveFile(
                          shadowrocketModule,
                          `anchor-ip-${line.id}.module`,
                          'module',
                          'Shadowrocket Module',
                        )
                      }
                    >
                      {t('导出 .module', 'Export .module')}
                    </Button>
                  </Stack>
                </Stack>
                <Box component="pre" sx={codeBoxSx}>
                  {shadowrocketModule}
                </Box>
              </Box>
            </Stack>
          )}

          {tab === 'clashParty' && (
            <Stack spacing={1}>
              <Stack
                direction="row"
                sx={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  {t(
                    `Clash Party / Mihomo Party YAML 覆写片段（${domains.length} 条域名）`,
                    `Clash Party / Mihomo Party YAML Override (${domains.length} domains)`,
                  )}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    startIcon={<ContentCopyRounded fontSize="small" />}
                    onClick={() =>
                      copyContent(
                        clashPartyYaml,
                        t('Clash Party YAML 覆写', 'Clash Party YAML override'),
                      )
                    }
                  >
                    {t('复制 YAML', 'Copy YAML')}
                  </Button>
                  <Button
                    size="small"
                    startIcon={<DownloadRounded fontSize="small" />}
                    onClick={() =>
                      void saveFile(
                        clashPartyYaml,
                        `anchor-ip-${line.id}-override.yaml`,
                        'yaml',
                        'Clash Party YAML Override',
                      )
                    }
                  >
                    {t('导出 .yaml', 'Export .yaml')}
                  </Button>
                </Stack>
              </Stack>
              <Box component="pre" sx={codeBoxSx}>
                {clashPartyYaml}
              </Box>
            </Stack>
          )}

          {tab === 'flclash' && (
            <Stack spacing={1}>
              <Stack
                direction="row"
                sx={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  {t(
                    'FlClash（Android / 桌面端）JS 覆写脚本',
                    'FlClash (Android / Desktop) JS Override Script',
                  )}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    startIcon={<ContentCopyRounded fontSize="small" />}
                    onClick={() =>
                      copyContent(
                        flclashJs,
                        t('FlClash JS 覆写脚本', 'FlClash JS override script'),
                      )
                    }
                  >
                    {t('复制脚本', 'Copy script')}
                  </Button>
                  <Button
                    size="small"
                    startIcon={<DownloadRounded fontSize="small" />}
                    onClick={() =>
                      void saveFile(
                        flclashJs,
                        `anchor-ip-${line.id}-flclash.js`,
                        'js',
                        'FlClash JS Override',
                      )
                    }
                  >
                    {t('导出 .js', 'Export .js')}
                  </Button>
                </Stack>
              </Stack>
              <Box component="pre" sx={codeBoxSx}>
                {flclashJs}
              </Box>
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{t('关闭', 'Close')}</Button>
      </DialogActions>
    </Dialog>
  )
}
