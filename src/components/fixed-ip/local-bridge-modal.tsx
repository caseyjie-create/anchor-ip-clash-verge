import {
  CheckCircleOutlineRounded,
  ContentCopyRounded,
  ExtensionRounded,
  TerminalRounded,
  VisibilityOffRounded,
  VisibilityRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useEffect, useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import { getLocalApiPairing, type LocalApiPairing } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

interface LocalBridgeModalProps {
  open: boolean
  onClose: () => void
}

type BridgeTab = 'extension' | 'mcp' | 'cli'

export function LocalBridgeModal({ open, onClose }: LocalBridgeModalProps) {
  const t = useBi()
  const [tab, setTab] = useState<BridgeTab>('extension')
  const [pairing, setPairing] = useState<LocalApiPairing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void getLocalApiPairing()
      .then((res) => {
        if (!cancelled) {
          setError(null)
          setPairing(res)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [open])

  const handleClose = () => {
    setReveal(false)
    onClose()
  }

  const copyText = async (text: string, label: string) => {
    try {
      await writeText(text)
    } catch {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        showNotice.error(
          t(`复制${label}失败，请手动复制`, `Failed to copy ${label}; copy manually`),
        )
        return
      }
    }
    showNotice.success(t(`已复制${label}`, `Copied ${label}`))
  }

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'anchor-ip': {
          command: 'node',
          args: [
            t(
              '<anchor-ip-mcp 路径>/bin/anchor-ip-mcp.mjs',
              '<path-to-anchor-ip-mcp>/bin/anchor-ip-mcp.mjs',
            ),
          ],
        },
      },
    },
    null,
    2,
  )

  const projectYaml = t(
    `# 放在项目根目录（不含任何代理密码）\nline: main\nverify_exit: true\nstrict_mode: true`,
    `# Place in project root (contains no proxy credentials)\nline: main\nverify_exit: true\nstrict_mode: true`,
  )

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <ExtensionRounded color="primary" />
          <span>
            {t(
              'CLI / MCP / 浏览器助手本机桥接',
              'CLI / MCP / Browser Extension Local Bridge',
            )}
          </span>
        </Stack>
        {pairing && (
          <span className="v2-badge v2-badge-emerald">
            <CheckCircleOutlineRounded sx={{ fontSize: 13 }} />
            127.0.0.1:{pairing.port}
          </span>
        )}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.75}>
          <div
            className="v2-segmented"
            role="tablist"
            aria-label={t('选择桥接生态', 'Choose bridge integration')}
          >
            {(
              [
                [
                  'extension',
                  t(
                    '浏览器助手 (Chrome/Edge/Firefox)',
                    'Browser Extension (Chrome/Edge/Firefox)',
                  ),
                ],
                ['mcp', t('MCP 诊断服务', 'MCP Diagnostic Server')],
                ['cli', t('项目级 CLI', 'Project CLI')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {error && <Alert severity="error">{error}</Alert>}

          {tab === 'extension' && pairing && (
            <Stack spacing={1.25}>
              <Typography variant="body2" color="text.secondary">
                {t('加载 ', 'Load ')}
                <code>packages/browser-extension</code>{' '}
                {t(
                  '扩展后，点击浏览器右上角 AnchorIP 图标粘贴下方配对码，即可查看当前网页命中的固定 IP 专线并一键切换绑定。',
                  'in your browser, click the AnchorIP icon, and paste the pairing code below to inspect matched lines and switch bindings.',
                )}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Box
                  component="code"
                  sx={{
                    flex: 1,
                    p: 1.1,
                    borderRadius: 1.5,
                    border: '1px solid var(--v2-border, var(--divider-color))',
                    bgcolor: 'var(--v2-surface-subtle, var(--background-color))',
                    fontSize: 12,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {reveal
                    ? pairing.pairingCode
                    : `anchor-v1:${pairing.port}:••••••••••••••••••••`}
                </Box>
                <IconButton
                  size="small"
                  aria-label={t('显示或隐藏配对码', 'Show or hide pairing code')}
                  onClick={() => setReveal((v) => !v)}
                >
                  {reveal ? (
                    <VisibilityOffRounded fontSize="small" />
                  ) : (
                    <VisibilityRounded fontSize="small" />
                  )}
                </IconButton>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<ContentCopyRounded />}
                  onClick={() =>
                    void copyText(
                      pairing.pairingCode,
                      t('浏览器助手配对码', 'pairing code'),
                    )
                  }
                >
                  {t('复制配对码', 'Copy code')}
                </Button>
              </Stack>
              <Alert severity="info" sx={{ py: 0.25 }}>
                {t(
                  '本机接口严格仅对浏览器扩展源放行 CORS，绝不响应普通网页请求，且永不返回住宅代理密码或订阅链接。',
                  'The local API strictly limits CORS to browser extension origins, never responds to normal web pages, and never returns proxy passwords or subscription URLs.',
                )}
              </Alert>
            </Stack>
          )}

          {tab === 'mcp' && (
            <Stack spacing={1.25}>
              <Stack
                direction="row"
                sx={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {t(
                    'Claude Code / Cursor / Codex 只读 MCP 配置',
                    'Read-Only MCP Config for Claude Code / Cursor / Codex',
                  )}
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ContentCopyRounded />}
                  onClick={() =>
                    void copyText(mcpSnippet, t('MCP 配置片段', 'MCP config snippet'))
                  }
                >
                  {t('复制 JSON', 'Copy JSON')}
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t('自动读取本机令牌文件（', 'Reads the local token file (')}
                <code>{pairing?.instanceFilePath || 'singleton-instance.json'}</code>
                {t('），提供 ', ') and exposes 5 read-only tools including ')}
                <code>list_lines</code>
                {t('、', ', ')}
                <code>get_exit_ip</code>
                {t('、', ', ')}
                <code>explain_route</code>
                {t('、', ', ')}
                <code>diagnose_connection</code>
                {t(' 等 5 个只读工具。', '.')}
              </Typography>
              <Box
                component="pre"
                sx={{
                  m: 0,
                  p: 1.25,
                  borderRadius: 1.5,
                  border: '1px solid var(--v2-border, var(--divider-color))',
                  bgcolor: 'var(--v2-surface-subtle, var(--background-color))',
                  fontSize: 11.5,
                  overflowX: 'auto',
                }}
              >
                {mcpSnippet}
              </Box>
            </Stack>
          )}

          {tab === 'cli' && (
            <Stack spacing={1.25}>
              <Stack
                direction="row"
                sx={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                  <TerminalRounded fontSize="small" color="primary" />
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {t(
                      '项目根目录 .anchor-ip.yaml 模板',
                      'Project Root .anchor-ip.yaml Template',
                    )}
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ContentCopyRounded />}
                  onClick={() =>
                    void copyText(
                      projectYaml,
                      t('.anchor-ip.yaml 模板', '.anchor-ip.yaml template'),
                    )
                  }
                >
                  {t('复制模板', 'Copy template')}
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t('进入不同项目文件夹后执行 ', 'Run ')}
                <code>anchor run -- claude</code> {t('或 ', 'or ')}{' '}
                <code>anchor run --line jp-work --verify -- npm install</code>
                {t(
                  '，自动验证出口并注入该专线的独立端口代理环境变量。',
                  ' inside a project directory to verify the exit and inject that line’s dedicated port proxy env vars.',
                )}
              </Typography>
              <Box
                component="pre"
                sx={{
                  m: 0,
                  p: 1.25,
                  borderRadius: 1.5,
                  border: '1px solid var(--v2-border, var(--divider-color))',
                  bgcolor: 'var(--v2-surface-subtle, var(--background-color))',
                  fontSize: 11.5,
                  overflowX: 'auto',
                }}
              >
                {projectYaml}
              </Box>
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>{t('关闭', 'Close')}</Button>
      </DialogActions>
    </Dialog>
  )
}
