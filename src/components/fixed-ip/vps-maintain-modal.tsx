import {
  BuildRounded,
  CloseRounded,
  LockOutlined,
  RefreshRounded,
  SwapHorizRounded,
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
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
  alpha,
} from '@mui/material'
import { useState } from 'react'

import {
  maintainVpsGost,
  type VpsAuthMethod,
  type VpsDeployResult,
  type VpsMaintainAction,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

interface VpsMaintainModalProps {
  open: boolean
  initialHost: string
  currentPort: number
  mixedPort: number
  onClose: () => void
  onRotated: (result: VpsDeployResult) => void
}

interface HostKeyChallenge {
  mismatch: boolean
  host: string
  alg: string
  fingerprint: string
  expected?: string
  pendingAction: VpsMaintainAction
}

const parseHostKeyChallenge = (
  detail: string,
  pendingAction: VpsMaintainAction,
): HostKeyChallenge | null => {
  const isMismatch = detail.includes('SSH_HOST_KEY_MISMATCH|')
  const isVerify = detail.includes('SSH_HOST_KEY_VERIFY_REQUIRED|')
  if (!isMismatch && !isVerify) return null
  const fields: Record<string, string> = {}
  for (const part of detail.split('|')) {
    const idx = part.indexOf('=')
    if (idx > 0) {
      fields[part.slice(0, idx)] = part.slice(idx + 1)
    }
  }
  if (!fields.fingerprint) return null
  return {
    mismatch: isMismatch,
    host: fields.host ?? '',
    alg: fields.alg ?? 'ssh',
    fingerprint: fields.fingerprint,
    expected: fields.expected,
    pendingAction,
  }
}

export const VpsMaintainModal = (props: VpsMaintainModalProps) => {
  const { open, initialHost, currentPort, mixedPort, onClose, onRotated } =
    props

  const [host, setHost] = useState(initialHost)
  const [sshPort, setSshPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [authMethod, setAuthMethod] = useState<VpsAuthMethod>('password')
  const [secret, setSecret] = useState('')
  const [keyPassphrase, setKeyPassphrase] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [viaLocalProxy, setViaLocalProxy] = useState(true)
  const [newPort, setNewPort] = useState(
    String(
      currentPort >= 1024 && currentPort < 65000 ? currentPort + 100 : 21880,
    ),
  )
  const [busy, setBusy] = useState(false)
  const [output, setOutput] = useState('')
  const [hostKeyChallenge, setHostKeyChallenge] =
    useState<HostKeyChallenge | null>(null)

  const handleClose = () => {
    if (busy) return
    setSecret('')
    setKeyPassphrase('')
    setHostKeyChallenge(null)
    onClose()
  }

  const runAction = async (
    action: VpsMaintainAction,
    confirmedFingerprint?: string,
  ) => {
    if (!host.trim() || !secret) {
      showNotice.error('请填写 VPS IP 与 SSH 密码/私钥')
      return
    }
    setBusy(true)
    setHostKeyChallenge(null)
    setOutput('正在经 SSH 执行维护操作...')
    try {
      const res = await maintainVpsGost({
        host: host.trim(),
        sshPort: Number.parseInt(sshPort, 10) || 22,
        username: username.trim() || 'root',
        authMethod,
        secret,
        keyPassphrase:
          authMethod === 'privateKey' && keyPassphrase.trim()
            ? keyPassphrase
            : null,
        viaLocalProxy,
        expectedHostFingerprint: confirmedFingerprint ?? null,
        action,
      })
      setSecret('')
      setKeyPassphrase('')
      setHostKeyChallenge(null)
      setOutput(`${res.summary}\n\n${res.output}`)
      if (res.rotatedEndpoint) {
        onRotated(res.rotatedEndpoint)
        showNotice.success(
          `${res.summary}。跳板设置已更新，请点击「保存并应用」。`,
        )
      } else if (res.ok) {
        showNotice.success(res.summary)
      } else {
        showNotice.info(res.summary)
      }
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      const challenge = parseHostKeyChallenge(detail, action)
      if (challenge) {
        setHostKeyChallenge(challenge)
        setOutput(
          challenge.mismatch
            ? `警告：服务器 SSH 主机密钥已变更（原：${challenge.expected ?? '-'}，现：${challenge.fingerprint}），已中止发送凭据。`
            : `首次连接，请核对 SSH 公钥指纹：${challenge.alg} ${challenge.fingerprint}`,
        )
      } else {
        setOutput(`执行失败：${detail}`)
        showNotice.error(`VPS 维护失败：${detail}`)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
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
            <BuildRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              跳板 VPS 运维
            </Typography>
          </Stack>
          <IconButton size="small" onClick={handleClose} disabled={busy}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info" icon={<LockOutlined fontSize="small" />}>
            请先检查服务状态。重启或更换端口会中断使用此跳板的连接，换端口后请保存专线设置。
          </Alert>

          <Grid container spacing={1.5}>
            <Grid size={{ xs: 12, sm: 5 }}>
              <TextField
                size="small"
                fullWidth
                label="VPS IP"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                disabled={busy}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 2.5 }}>
              <TextField
                size="small"
                fullWidth
                label="SSH 端口"
                value={sshPort}
                onChange={(e) => setSshPort(e.target.value)}
                disabled={busy}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 2.5 }}>
              <TextField
                size="small"
                fullWidth
                label="用户名"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={busy}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 2 }}>
              <TextField
                select
                size="small"
                fullWidth
                label="方式"
                value={authMethod}
                onChange={(e) => {
                  setAuthMethod(e.target.value as VpsAuthMethod)
                  setSecret('')
                  setKeyPassphrase('')
                }}
                disabled={busy}
              >
                <MenuItem value="password">密码</MenuItem>
                <MenuItem value="privateKey">私钥</MenuItem>
              </TextField>
            </Grid>

            <Grid size={{ xs: 12, sm: 8 }}>
              <TextField
                size="small"
                fullWidth
                label={
                  authMethod === 'password' ? 'SSH 密码' : 'OpenSSH 私钥 PEM'
                }
                type={
                  authMethod === 'password' && !showSecret ? 'password' : 'text'
                }
                multiline={authMethod === 'privateKey'}
                minRows={authMethod === 'privateKey' ? 2 : 1}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                disabled={busy}
                slotProps={
                  authMethod === 'password'
                    ? {
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                size="small"
                                edge="end"
                                onClick={() => setShowSecret((v) => !v)}
                              >
                                {showSecret ? (
                                  <VisibilityOffRounded fontSize="small" />
                                ) : (
                                  <VisibilityRounded fontSize="small" />
                                )}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                      }
                    : undefined
                }
              />
            </Grid>

            <Grid
              size={{ xs: 12, sm: 4 }}
              sx={{ display: 'flex', alignItems: 'center' }}
            >
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={viaLocalProxy}
                    onChange={(e) => setViaLocalProxy(e.target.checked)}
                    disabled={busy}
                  />
                }
                label={`经本地代理 (:${mixedPort})`}
              />
            </Grid>

            {authMethod === 'privateKey' && (
              <Grid size={{ xs: 12 }}>
                <TextField
                  size="small"
                  fullWidth
                  type="password"
                  label="私钥口令（未加密私钥可留空）"
                  value={keyPassphrase}
                  onChange={(e) => setKeyPassphrase(e.target.value)}
                  disabled={busy}
                />
              </Grid>
            )}
          </Grid>

          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}
          >
            <Button
              variant="outlined"
              startIcon={<TerminalRounded fontSize="small" />}
              disabled={busy}
              onClick={() => void runAction({ kind: 'checkStatus' })}
            >
              巡检 gost 状态
            </Button>
            <Button
              variant="outlined"
              color="warning"
              startIcon={<RefreshRounded fontSize="small" />}
              disabled={busy}
              onClick={() => void runAction({ kind: 'restartGost' })}
            >
              一键重启 gost
            </Button>
            <TextField
              size="small"
              type="number"
              label="目标新端口"
              value={newPort}
              onChange={(e) => setNewPort(e.target.value)}
              disabled={busy}
              sx={{ width: 130 }}
            />
            <Button
              variant="contained"
              startIcon={<SwapHorizRounded fontSize="small" />}
              disabled={busy}
              onClick={() => {
                const parsed = Number.parseInt(newPort, 10)
                if (
                  !Number.isInteger(parsed) ||
                  parsed < 1024 ||
                  parsed > 65535
                ) {
                  showNotice.error('新端口需为 1024-65535 之间的高位端口')
                  return
                }
                void runAction({ kind: 'rotatePort', new_port: parsed })
              }}
            >
              换端口并轮换强密码
            </Button>
          </Stack>

          <Box
            component="pre"
            sx={(theme) => ({
              m: 0,
              p: 1.5,
              minHeight: 110,
              maxHeight: 220,
              overflowY: 'auto',
              borderRadius: 2,
              fontFamily: 'monospace',
              fontSize: 12,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              border: `1px solid ${theme.palette.divider}`,
              bgcolor:
                theme.palette.mode === 'dark'
                  ? alpha('#000000', 0.35)
                  : alpha('#0f172a', 0.04),
            })}
          >
            {output ||
              '选择上方任意运维操作即可一键巡检或修复远程 VPS 的 gost 服务。'}
          </Box>

          {hostKeyChallenge && (
            <Alert
              severity={hostKeyChallenge.mismatch ? 'error' : 'warning'}
              sx={{ borderRadius: 2 }}
              action={
                <Button
                  size="small"
                  color={hostKeyChallenge.mismatch ? 'error' : 'warning'}
                  variant="contained"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      hostKeyChallenge.pendingAction,
                      hostKeyChallenge.fingerprint,
                    )
                  }
                >
                  {hostKeyChallenge.mismatch
                    ? '确认更新指纹并继续'
                    : '信任此指纹并继续'}
                </Button>
              }
            >
              <Typography
                variant="caption"
                component="div"
                sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
              >
                {hostKeyChallenge.host}（{hostKeyChallenge.alg}）当前指纹：
                {hostKeyChallenge.fingerprint}
                {hostKeyChallenge.expected
                  ? ` ｜ 原指纹：${hostKeyChallenge.expected}`
                  : ''}
              </Typography>
            </Alert>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={handleClose} disabled={busy}>
          关闭
        </Button>
      </DialogActions>
    </Dialog>
  )
}
