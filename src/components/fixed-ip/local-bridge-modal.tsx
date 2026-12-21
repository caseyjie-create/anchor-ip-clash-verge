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

import { getLocalApiPairing, type LocalApiPairing } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

interface LocalBridgeModalProps {
  open: boolean
  onClose: () => void
}

type BridgeTab = 'extension' | 'mcp' | 'cli'

export function LocalBridgeModal({ open, onClose }: LocalBridgeModalProps) {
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
        showNotice.error(`复制${label}失败，请手动复制`)
        return
      }
    }
    showNotice.success(`已复制${label}`)
  }

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'anchor-ip': {
          command: 'node',
          args: ['<anchor-ip-mcp 路径>/bin/anchor-ip-mcp.mjs'],
        },
      },
    },
    null,
    2,
  )

  const projectYaml = `# 放在项目根目录（不含任何代理密码）\nline: main\nverify_exit: true\nstrict_mode: true`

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
          <span>CLI / MCP / 浏览器助手本机桥接</span>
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
          <div className="v2-segmented" role="tablist" aria-label="选择桥接生态">
            {(
              [
                ['extension', '浏览器助手 (Chrome/Edge/Firefox)'],
                ['mcp', 'MCP 诊断服务'],
                ['cli', '项目级 CLI'],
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
                加载 <code>packages/browser-extension</code>{' '}
                扩展后，点击浏览器右上角 AnchorIP 图标粘贴下方配对码，即可查看当前网页命中的固定 IP 专线并一键切换绑定。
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
                  aria-label="显示或隐藏配对码"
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
                    void copyText(pairing.pairingCode, '浏览器助手配对码')
                  }
                >
                  复制配对码
                </Button>
              </Stack>
              <Alert severity="info" sx={{ py: 0.25 }}>
                本机接口严格仅对浏览器扩展源放行 CORS，绝不响应普通网页请求，且永不返回住宅代理密码或订阅链接。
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
                  Claude Code / Cursor / Codex 只读 MCP 配置
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ContentCopyRounded />}
                  onClick={() => void copyText(mcpSnippet, 'MCP 配置片段')}
                >
                  复制 JSON
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                自动读取本机令牌文件（<code>{pairing?.instanceFilePath || 'singleton-instance.json'}</code>），提供{' '}
                <code>list_lines</code>、<code>get_exit_ip</code>、
                <code>explain_route</code>、<code>diagnose_connection</code> 等 5 个只读工具。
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
                    项目根目录 .anchor-ip.yaml 模板
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ContentCopyRounded />}
                  onClick={() => void copyText(projectYaml, '.anchor-ip.yaml 模板')}
                >
                  复制模板
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                进入不同项目文件夹后执行 <code>anchor run -- claude</code> 或{' '}
                <code>anchor run --line jp-work --verify -- npm install</code>，自动验证出口并注入该专线的独立端口代理环境变量。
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
        <Button onClick={handleClose}>关闭</Button>
      </DialogActions>
    </Dialog>
  )
}
