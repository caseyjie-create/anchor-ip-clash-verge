import {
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
import { useEffect, useState } from 'react'

import { getLocalApiPairing, type LocalApiPairing } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

interface LocalBridgeModalProps {
  open: boolean
  onClose: () => void
}

export function LocalBridgeModal({ open, onClose }: LocalBridgeModalProps) {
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

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text)
    showNotice.success(`已复制${label}`)
  }

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'anchor-ip': {
          command: 'node',
          args: [
            '<AnchorIP源码目录>/packages/anchor-ip-mcp/bin/anchor-ip-mcp.mjs',
          ],
        },
      },
    },
    null,
    2,
  )

  const projectYaml = `# 放在项目根目录（不含代理密码）\nline: main\nverify_exit: true\nstrict_mode: true`

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <ExtensionRounded color="primary" />
        CLI / MCP / 浏览器助手本机桥接
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" sx={{ py: 0.25 }}>
            本机桥接接口仅监听回环地址 <code>127.0.0.1</code>{' '}
            并强制令牌认证；不暴露住宅代理密码、VPS 密码或订阅地址。
          </Alert>

          {error && <Alert severity="error">{error}</Alert>}

          {pairing && (
            <Box
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: '1px solid var(--divider-color)',
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                1. 浏览器助手配对码（Chrome / Edge / Firefox）
              </Typography>
              <Typography variant="caption" color="text.secondary">
                监听地址：{pairing.baseUrl} ·
                复制下方配对码粘贴到「AnchorIP
                浏览器助手」扩展弹窗即可查看当前网页固定 IP 并一键切换绑定。
              </Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Box
                  component="code"
                  sx={{
                    flex: 1,
                    p: 1,
                    borderRadius: 1,
                    bgcolor: 'action.hover',
                    fontSize: 12,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {reveal
                    ? pairing.pairingCode
                    : `anchor-v1:${pairing.port}:••••••••••••••••`}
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
            </Box>
          )}

          <Box
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid var(--divider-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.75,
            }}
          >
            <Stack
              direction="row"
              sx={{ alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                2. Claude Code / Cursor MCP 只读诊断服务
              </Typography>
              <Button
                size="small"
                startIcon={<ContentCopyRounded />}
                onClick={() => void copyText(mcpSnippet, 'MCP 配置片段')}
              >
                复制 JSON
              </Button>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              自动读取本机令牌文件，提供 <code>list_lines</code>、
              <code>get_exit_ip</code>、<code>explain_route</code>、
              <code>diagnose_connection</code> 等只读工具。
            </Typography>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1,
                borderRadius: 1,
                bgcolor: 'action.hover',
                fontSize: 11,
                overflowX: 'auto',
              }}
            >
              {mcpSnippet}
            </Box>
          </Box>

          <Box
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid var(--divider-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.75,
            }}
          >
            <Stack
              direction="row"
              sx={{ alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                <TerminalRounded fontSize="small" color="action" />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  3. 项目级固定 IP 环境（.anchor-ip.yaml）
                </Typography>
              </Stack>
              <Button
                size="small"
                startIcon={<ContentCopyRounded />}
                onClick={() => void copyText(projectYaml, '.anchor-ip.yaml 模板')}
              >
                复制模板
              </Button>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              在项目根目录放置 <code>.anchor-ip.yaml</code> 后执行{' '}
              <code>anchor run -- claude</code>
              ，即可在独立端口隔离环境中运行并自动验证出口。
            </Typography>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1,
                borderRadius: 1,
                bgcolor: 'action.hover',
                fontSize: 11,
                overflowX: 'auto',
              }}
            >
              {projectYaml}
            </Box>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>关闭</Button>
      </DialogActions>
    </Dialog>
  )
}
