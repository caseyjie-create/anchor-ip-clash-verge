import {
  CloseRounded,
  ContentCopyRounded,
  DeleteOutlineRounded,
  HistoryRounded,
  SecurityRounded,
  TerminalRounded,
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
import { useState } from 'react'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import {
  launchProxyTerminal,
  type FixedIpRouteProfile,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import getSystem from '@/utils/get-system'

import {
  clearExitDriftHistory,
  useExitDriftSummary,
  type DriftLevel,
} from './exit-drift-history'

interface CliGuardModalProps {
  open: boolean
  line: FixedIpRouteProfile
  currentExitIp?: string
  onClose: () => void
}

const driftChipColor = (
  level: DriftLevel,
): 'success' | 'info' | 'warning' | 'error' => {
  switch (level) {
    case 'ok':
      return 'success'
    case 'notice':
      return 'info'
    case 'warn':
      return 'warning'
    default:
      return 'error'
  }
}

const codeBoxSx = (theme: { palette: { mode: string; divider: string } }) => ({
  m: 0,
  p: 1.5,
  borderRadius: 1.5,
  overflowX: 'auto',
  fontFamily: 'Consolas, Monaco, monospace',
  fontSize: 12,
  lineHeight: 1.6,
  bgcolor:
    theme.palette.mode === 'dark'
      ? alpha('#000000', 0.35)
      : alpha('#0f172a', 0.04),
  border: `1px solid ${theme.palette.divider}`,
})

export const CliGuardModal = ({
  open,
  line,
  currentExitIp,
  onClose,
}: CliGuardModalProps) => {
  const isWindows = getSystem() === 'windows'
  const [tab, setTab] = useState<'terminal' | 'hook' | 'drift'>('terminal')
  const [hookOs, setHookOs] = useState<'win' | 'unix'>(
    isWindows ? 'win' : 'unix',
  )
  const [launching, setLaunching] = useState(false)
  const { masked } = useRoutePrivacy()
  const { data: drift } = useExitDriftSummary(line.id)

  const port = line.localPort
  const hasAuth = !!line.localPortUsername?.trim() && !!line.localPortPassword
  const authPrefix = hasAuth
    ? `${encodeURIComponent(line.localPortUsername!.trim())}:${encodeURIComponent(line.localPortPassword!)}@`
    : ''
  const httpProxy = port ? `http://${authPrefix}127.0.0.1:${port}` : ''
  const socksProxy = port ? `socks5h://${authPrefix}127.0.0.1:${port}` : ''

  const psCmd = port
    ? `$env:HTTP_PROXY="${httpProxy}"\n$env:HTTPS_PROXY="${httpProxy}"\n$env:ALL_PROXY="${socksProxy}"\n$env:NO_PROXY="localhost,127.0.0.1,::1"\ncurl.exe -sS https://api.ipify.org`
    : ''
  const bashCmd = port
    ? `export HTTP_PROXY="${httpProxy}"\nexport HTTPS_PROXY="${httpProxy}"\nexport ALL_PROXY="${socksProxy}"\nexport NO_PROXY="localhost,127.0.0.1,::1"\ncurl -sS https://api.ipify.org`
    : ''

  const expectedIp =
    currentExitIp?.trim() ||
    (/^\d{1,3}(\.\d{1,3}){3}$/.test(line.residential.server.trim())
      ? line.residential.server.trim()
      : 'YOUR_EXPECTED_EXIT_IP')

  const psHookCommand =
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "& (Join-Path $env:USERPROFILE \'.claude\\\\anchor-ip-guard.ps1\')"'
  const unixHookCommand = '"$HOME/.claude/anchor-ip-guard.sh"'
  const activeHookCommand = hookOs === 'win' ? psHookCommand : unixHookCommand

  const claudeSettingsJson = JSON.stringify(
    {
      hooks: {
        SessionStart: [
          {
            hooks: [
              {
                type: 'command',
                command: activeHookCommand,
              },
            ],
          },
        ],
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: activeHookCommand,
              },
            ],
          },
        ],
      },
    },
    null,
    2,
  )

  const escapePsDouble = (v: string) =>
    v.replaceAll('`', '``').replaceAll('"', '`"').replaceAll('$', '`$')
  const escapeShSingle = (v: string) => v.replaceAll("'", "'\\''")
  const rawPortUrl = `http://127.0.0.1:${port || 18101}`
  const psProxyAuthBlock = hasAuth
    ? `$secPass = ConvertTo-SecureString "${escapePsDouble(line.localPortPassword!)}" -AsPlainText -Force\n$cred = [PSCredential]::new("${escapePsDouble(line.localPortUsername!.trim())}", $secPass)\n$irmParams = @{ Uri = "https://api.ipapi.is"; Proxy = $proxy; ProxyCredential = $cred; TimeoutSec = 6 }`
    : `$irmParams = @{ Uri = "https://api.ipapi.is"; Proxy = $proxy; TimeoutSec = 6 }`

  const psHookScript = `# %USERPROFILE%\\.claude\\anchor-ip-guard.ps1 (AnchorIP Claude Code Pre-flight IP Guard)
$ErrorActionPreference = "Stop"
$proxy = "${rawPortUrl}"
$expected = "${expectedIp}"
try {
  ${psProxyAuthBlock}
  $res = Invoke-RestMethod @irmParams
  $ip = $res.ip
  $cc = $res.location.country_code
  if ($cc -in @("CN","HK","RU","BY","KP","IR","CU","SY")) {
    Write-Error "[AnchorIP Guard] Blocked: unsupported exit region ($cc / $ip)"
    exit 2
  }
  if ($expected -ne "YOUR_EXPECTED_EXIT_IP" -and $ip -ne $expected) {
    Write-Error "[AnchorIP Guard] Blocked: exit IP drifted ($ip != $expected)"
    exit 2
  }
  if ($res.is_datacenter -or $res.is_tor -or $res.is_abuser) {
    Write-Error "[AnchorIP Guard] Blocked: risky exit IP ($ip)"
    exit 2
  }
} catch {
  Write-Error "[AnchorIP Guard] Pre-flight check failed: $_"
  exit 2
}`

  const unixProxyUrl = `http://${authPrefix}127.0.0.1:${port || 18101}`
  const unixHookScript = `#!/usr/bin/env bash
# ~/.claude/anchor-ip-guard.sh (AnchorIP Claude Code Pre-flight IP Guard for macOS/Linux)
# 首次保存后请执行：chmod +x ~/.claude/anchor-ip-guard.sh
set -euo pipefail
PROXY='${escapeShSingle(unixProxyUrl)}'
EXPECTED='${escapeShSingle(expectedIp)}'
BODY="$(curl -fsS --max-time 6 -x "$PROXY" https://api.ipapi.is)" || {
  echo "[AnchorIP Guard] Pre-flight check failed" >&2
  exit 2
}
python3 - "$EXPECTED" <<'PY' <<<"$BODY"
import json, sys
expected = sys.argv[1]
data = json.load(sys.stdin)
ip = str(data.get("ip", ""))
cc = str((data.get("location") or {}).get("country_code", "")).upper()
if cc in {"CN", "HK", "RU", "BY", "KP", "IR", "CU", "SY"}:
    sys.stderr.write(f"[AnchorIP Guard] Blocked: unsupported exit region ({cc} / {ip})\\n")
    sys.exit(2)
if expected != "YOUR_EXPECTED_EXIT_IP" and ip != expected:
    sys.stderr.write(f"[AnchorIP Guard] Blocked: exit IP drifted ({ip} != {expected})\\n")
    sys.exit(2)
if data.get("is_datacenter") or data.get("is_tor") or data.get("is_abuser"):
    sys.stderr.write(f"[AnchorIP Guard] Blocked: risky exit IP ({ip})\\n")
    sys.exit(2)
PY`

  const activeHookScript = hookOs === 'win' ? psHookScript : unixHookScript
  const activeHookPath =
    hookOs === 'win'
      ? '~/.claude/anchor-ip-guard.ps1'
      : '~/.claude/anchor-ip-guard.sh（保存后执行 chmod +x ~/.claude/anchor-ip-guard.sh）'

  const handleLaunchTerminal = async () => {
    if (!port) {
      showNotice.warning('请先为本专线分配独立端口并保存应用')
      return
    }
    setLaunching(true)
    try {
      await launchProxyTerminal(
        port,
        line.localPortUsername?.trim() || null,
        line.localPortPassword || null,
        line.name,
      )
      showNotice.success(`已打开绑定「${line.name}」(:${port}) 的终端窗口！`)
    } catch (err) {
      showNotice.error(`打开终端失败：${errorDetail(err)}`)
    } finally {
      setLaunching(false)
    }
  }

  const copyText = (text: string, label: string) => {
    void writeText(text).then(() => showNotice.success(`已复制${label}`))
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
            <TerminalRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              终端 / Claude Code 防封套件 · {line.name}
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
              onChange={(_, val: 'terminal' | 'hook' | 'drift') => setTab(val)}
            >
              <Tab
                icon={<TerminalRounded fontSize="small" />}
                iconPosition="start"
                label="一键隔离终端"
                value="terminal"
              />
              <Tab
                icon={<SecurityRounded fontSize="small" />}
                iconPosition="start"
                label="Claude Code 防封 Hook"
                value="hook"
              />
              <Tab
                icon={<HistoryRounded fontSize="small" />}
                iconPosition="start"
                label={`30 天 IP 漂移${drift ? ` (${drift.uniqueIps})` : ''}`}
                value="drift"
              />
            </Tabs>
          </Box>

          {tab === 'terminal' && (
            <Stack spacing={1.75}>
              {!port ? (
                <Alert severity="warning">
                  本专线尚未配置「独立端口」。请先在专线设置中填写独立端口（如
                  18101）并点击「保存并应用」，即可一键启动预绑定此专线的终端窗口。
                </Alert>
              ) : (
                <>
                  <Alert severity="info">
                    一键打开的新终端窗口会自动注入 <code>HTTP_PROXY</code> /{' '}
                    <code>HTTPS_PROXY</code> / <code>ALL_PROXY</code> 指向本专线独立端口{' '}
                    <strong>127.0.0.1:{port}</strong>。在里面直接运行{' '}
                    <code>claude</code>、<code>codex</code> 或脚本，全程锁死纯净住宅出口，绝不串普通机场 IP。
                  </Alert>

                  <Stack direction="row" spacing={1}>
                    <Button
                      variant="contained"
                      startIcon={<TerminalRounded />}
                      loading={launching}
                      onClick={() => void handleLaunchTerminal()}
                    >
                      一键打开绑定本专线的终端窗口
                    </Button>
                  </Stack>

                  <Box>
                    <Stack
                      direction="row"
                      sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}
                    >
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>
                        Windows PowerShell 手动注入命令
                      </Typography>
                      <Button
                        size="small"
                        startIcon={<ContentCopyRounded fontSize="small" />}
                        onClick={() => copyText(psCmd, 'PowerShell 代理命令')}
                      >
                        复制
                      </Button>
                    </Stack>
                    <Box component="pre" sx={codeBoxSx}>
                      {psCmd}
                    </Box>
                  </Box>

                  <Box>
                    <Stack
                      direction="row"
                      sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}
                    >
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>
                        macOS / Linux / Git Bash / WSL 注入命令
                      </Typography>
                      <Button
                        size="small"
                        startIcon={<ContentCopyRounded fontSize="small" />}
                        onClick={() => copyText(bashCmd, 'Bash/Zsh 代理命令')}
                      >
                        复制
                      </Button>
                    </Stack>
                    <Box component="pre" sx={codeBoxSx}>
                      {bashCmd}
                    </Box>
                  </Box>
                </>
              )}
            </Stack>
          )}

          {tab === 'hook' && (
            <Stack spacing={1.75}>
              <Alert severity="info">
                参考开源防封最佳实践：在 <code>Claude Code</code> 每次启动会话（
                <code>SessionStart</code>）和发送提示词（
                <code>UserPromptSubmit</code>）前，先校验当前出口 IP、国家地区与纯净度，一旦发现串
                IP、落入受限地区（CN/HK/RU 等）或机房段立即硬阻断，从根源避免账号误封。
              </Alert>

              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                  目标系统：
                </Typography>
                <Chip
                  size="small"
                  clickable
                  color={hookOs === 'unix' ? 'primary' : 'default'}
                  variant={hookOs === 'unix' ? 'filled' : 'outlined'}
                  label="macOS / Linux (.sh)"
                  onClick={() => setHookOs('unix')}
                />
                <Chip
                  size="small"
                  clickable
                  color={hookOs === 'win' ? 'primary' : 'default'}
                  variant={hookOs === 'win' ? 'filled' : 'outlined'}
                  label="Windows PowerShell (.ps1)"
                  onClick={() => setHookOs('win')}
                />
              </Stack>

              <Box>
                <Stack
                  direction="row"
                  sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}
                >
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>
                    步骤 1：将以下脚本保存为 {activeHookPath}
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<ContentCopyRounded fontSize="small" />}
                    onClick={() => copyText(activeHookScript, '防封校验脚本')}
                  >
                    复制脚本
                  </Button>
                </Stack>
                <Box component="pre" sx={[codeBoxSx, { maxHeight: 220 }]}>
                  {activeHookScript}
                </Box>
              </Box>

              <Box>
                <Stack
                  direction="row"
                  sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}
                >
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>
                    步骤 2：合并到 ~/.claude/settings.json 的 hooks 字段
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<ContentCopyRounded fontSize="small" />}
                    onClick={() =>
                      copyText(claudeSettingsJson, 'Claude Code Hook 配置')
                    }
                  >
                    复制 JSON
                  </Button>
                </Stack>
                <Box component="pre" sx={[codeBoxSx, { maxHeight: 190 }]}>
                  {claudeSettingsJson}
                </Box>
              </Box>
            </Stack>
          )}

          {tab === 'drift' && (
            <Stack spacing={1.5}>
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
                  <Chip
                    color={driftChipColor(drift?.level ?? 'ok')}
                    label={drift?.label ?? '暂无记录'}
                  />
                  <Typography variant="caption" color="text.secondary">
                    标准：1 个稳定 · 2–3 注意 · 4–6 警告 · 7+ 高危（30 天滑动窗口）
                  </Typography>
                </Stack>
                {!!drift?.records.length && (
                  <Button
                    size="small"
                    color="inherit"
                    startIcon={<DeleteOutlineRounded fontSize="small" />}
                    onClick={() => {
                      clearExitDriftHistory(line.id)
                      showNotice.success('已清空本线 30 天出口漂移记录')
                    }}
                  >
                    清空记录
                  </Button>
                )}
              </Stack>

              {!drift?.records.length ? (
                <Alert severity="info">
                  本专线近 30 天尚无双源确认的实测 IP 记录。点击「实测出口」或开启「每 5 分钟自动检测」后将自动记录，帮你随时识别住宅 IP 供应商是否悄悄换段。
                </Alert>
              ) : (
                <Stack spacing={0.75}>
                  {drift.records.map((rec) => (
                    <Box
                      key={rec.ip}
                      sx={(theme) => ({
                        px: 1.5,
                        py: 1,
                        borderRadius: 1.5,
                        border: `1px solid ${theme.palette.divider}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1,
                        flexWrap: 'wrap',
                      })}
                    >
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Typography
                          variant="body2"
                          sx={{ fontFamily: 'monospace', fontWeight: 700 }}
                        >
                          {masked ? '•••.•••.•••.•••' : rec.ip}
                        </Typography>
                        {rec.location && !masked && (
                          <Chip size="small" variant="outlined" label={rec.location} />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        首次 {new Date(rec.firstSeen).toLocaleDateString()} · 最近{' '}
                        {new Date(rec.lastSeen).toLocaleString()}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>关闭</Button>
      </DialogActions>
    </Dialog>
  )
}
