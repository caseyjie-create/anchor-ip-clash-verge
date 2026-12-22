import {
  BoltRounded,
  CloseRounded,
  LockOutlined,
  OpenInNewRounded,
  TerminalRounded,
  VisibilityOffRounded,
  VisibilityRounded,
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
  InputAdornment,
  LinearProgress,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
  alpha,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import { subscribeVpsDeployLog } from '@/services/bus'
import {
  deployVpsGost,
  type VpsAuthMethod,
  type VpsDeployResult,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

interface VpsDeployModalProps {
  open: boolean
  initialHost: string
  initialSocksPort: number
  mixedPort: number
  onClose: () => void
  onDeployed: (result: VpsDeployResult) => void
  onJumpToVpsResources: () => void
}

interface HostKeyChallenge {
  mismatch: boolean
  host: string
  alg: string
  fingerprint: string
  expected?: string
}

const parseHostKeyChallenge = (detail: string): HostKeyChallenge | null => {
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
  }
}

export const VpsDeployModal = (props: VpsDeployModalProps) => {
  const {
    open,
    initialHost,
    initialSocksPort,
    mixedPort,
    onClose,
    onDeployed,
    onJumpToVpsResources,
  } = props
  const t = useBi()

  const [host, setHost] = useState(initialHost)
  const [sshPort, setSshPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [authMethod, setAuthMethod] = useState<VpsAuthMethod>('password')
  const [secret, setSecret] = useState('')
  const [keyPassphrase, setKeyPassphrase] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [socksPort, setSocksPort] = useState(
    String(initialSocksPort >= 1024 ? initialSocksPort : 20880),
  )
  const [viaLocalProxy, setViaLocalProxy] = useState(true)

  const [deployed, setDeployed] = useState(false)
  const [deploying, setDeploying] = useState(false)
  const [stage, setStage] = useState(0)
  const [totalStages, setTotalStages] = useState(5)
  const [statusText, setStatusText] = useState('')
  const [logs, setLogs] = useState<string[]>([])
  const [deployError, setDeployError] = useState<string | null>(null)
  const [hostKeyChallenge, setHostKeyChallenge] =
    useState<HostKeyChallenge | null>(null)

  const logBoxRef = useRef<HTMLPreElement | null>(null)

  useEffect(() => {
    if (!open) return
    return subscribeVpsDeployLog((event) => {
      setStage(event.stage)
      setTotalStages(event.totalStages)
      setStatusText(event.status)
      setLogs((prev) => [...prev, event.line])
      if (event.error) {
        setDeployError(event.error)
      }
    })
  }, [open])

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight
    }
  }, [logs])

  const handleClose = () => {
    if (deploying) return
    setSecret('')
    setKeyPassphrase('')
    setHostKeyChallenge(null)
    onClose()
  }

  const handleStartDeploy = async (confirmedFingerprint?: string) => {
    const trimmedHost = host.trim()
    const parsedSshPort = Number.parseInt(sshPort, 10)
    const parsedSocksPort = Number.parseInt(socksPort, 10)

    if (!trimmedHost) {
      showNotice.error(
        t('请填写 VPS 服务器 IP 或域名', 'Enter the VPS server IP or hostname'),
      )
      return
    }
    if (
      !Number.isInteger(parsedSshPort) ||
      parsedSshPort < 1 ||
      parsedSshPort > 65535
    ) {
      showNotice.error(
        t('SSH 端口需为 1-65535 之间的整数', 'SSH port must be between 1 and 65535'),
      )
      return
    }
    if (
      !Number.isInteger(parsedSocksPort) ||
      parsedSocksPort < 1024 ||
      parsedSocksPort > 65535
    ) {
      showNotice.error(
        t(
          'SOCKS5 端口建议使用 1024-65535 之间的高位端口',
          'SOCKS5 port should be a high port between 1024 and 65535',
        ),
      )
      return
    }
    if (!secret) {
      showNotice.error(
        authMethod === 'password'
          ? t('请输入 SSH 登录密码', 'Enter the SSH password')
          : t('请粘贴 OpenSSH 私钥内容', 'Paste the OpenSSH private key'),
      )
      return
    }

    setDeploying(true)
    setStage(1)
    setStatusText(t('正在发起连接...', 'Connecting...'))
    setLogs([])
    setDeployError(null)
    setHostKeyChallenge(null)

    try {
      const result = await deployVpsGost({
        host: trimmedHost,
        sshPort: parsedSshPort,
        username: username.trim() || 'root',
        authMethod,
        secret,
        keyPassphrase:
          authMethod === 'privateKey' && keyPassphrase ? keyPassphrase : null,
        socksPort: parsedSocksPort,
        viaLocalProxy,
        expectedHostFingerprint: confirmedFingerprint ?? null,
      })

      setSecret('')
      setKeyPassphrase('')
      setHostKeyChallenge(null)
      onDeployed(result)
      showNotice.success(
        t(
          `已部署并回填 ${result.host}:${result.port}。请保存专线设置。`,
          `Deployed and filled ${result.host}:${result.port}. Save line settings to apply.`,
        ),
      )
      setDeployed(true)
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      const challenge = parseHostKeyChallenge(detail)
      if (challenge) {
        setHostKeyChallenge(challenge)
        setDeployError(
          challenge.mismatch
            ? t(
                '检测到服务器 SSH 主机密钥已变更，请谨慎核对！',
                'SSH host key changed! Verify carefully before proceeding.',
              )
            : t(
                '首次连接该 VPS，请核对 SSH 公钥指纹后再发送凭据。',
                'First connection to this VPS. Verify the SSH fingerprint before sending credentials.',
              ),
        )
      } else {
        setDeployError(detail)
        showNotice.error(
          t(`一键部署失败：${detail}`, `Deployment failed: ${detail}`),
        )
      }
    } finally {
      setDeploying(false)
    }
  }

  const progressValue =
    totalStages > 0 ? Math.min(100, Math.round((stage / totalStages) * 100)) : 0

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
          spacing={1}
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <BoltRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {t('部署跳板 VPS · gost v3', 'Deploy Jump VPS · gost v3')}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Button
              size="small"
              variant="text"
              endIcon={<OpenInNewRounded fontSize="small" />}
              disabled={deploying}
              onClick={() => {
                onJumpToVpsResources()
              }}
            >
              {t('查看推荐 VPS', 'Recommended VPS')}
            </Button>
            <IconButton size="small" onClick={handleClose} disabled={deploying}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          {deployed && (
            <Alert severity="success">
              {t(
                '跳板代理已部署，代理凭据已填入专线。请返回并保存设置。',
                'Jump proxy deployed and credentials filled into the line. Return and save settings.',
              )}
            </Alert>
          )}
          {!deployed && (
            <Alert severity="info" icon={<LockOutlined fontSize="small" />}>
              {t(
                '填写服务器的 SSH 登录信息。首次连接请核对主机指纹。部署会安装 gost 并配置代理端口，生成的凭据会填入当前专线。',
                'Enter your server SSH details. Verify the host fingerprint on first connect. Deployment installs gost, configures the proxy port, and fills credentials into this line.',
              )}
            </Alert>
          )}

          <Grid
            container
            spacing={1.5}
            sx={{ display: deployed ? 'none' : 'flex' }}
          >
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t('VPS 服务器 IP / 域名', 'VPS IP / Hostname')}
                placeholder={t('例如 vps.example.com', 'e.g. vps.example.com')}
                value={host}
                onChange={(e) => setHost(e.target.value)}
                size="small"
                fullWidth
                disabled={deploying}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                label={t('SSH 端口', 'SSH Port')}
                value={sshPort}
                onChange={(e) => setSshPort(e.target.value)}
                size="small"
                fullWidth
                disabled={deploying}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                label={t('SSH 用户名', 'SSH User')}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                size="small"
                fullWidth
                disabled={deploying}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField
                select
                label={t('认证方式', 'Auth Method')}
                value={authMethod}
                onChange={(e) => {
                  setAuthMethod(e.target.value as VpsAuthMethod)
                  setSecret('')
                }}
                size="small"
                fullWidth
                disabled={deploying}
              >
                <MenuItem value="password">
                  {t('SSH 密码登录', 'SSH Password')}
                </MenuItem>
                <MenuItem value="privateKey">
                  {t('OpenSSH 私钥', 'OpenSSH Private Key')}
                </MenuItem>
              </TextField>
            </Grid>

            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField
                label={t('部署目标 SOCKS5 端口', 'Target SOCKS5 Port')}
                helperText={t('推荐高位随机端口，默认 20880', 'High port recommended, default 20880')}
                value={socksPort}
                onChange={(e) => setSocksPort(e.target.value)}
                size="small"
                fullWidth
                disabled={deploying}
              />
            </Grid>

            <Grid
              size={{ xs: 12, sm: 4 }}
              sx={{ display: 'flex', alignItems: 'center' }}
            >
              <FormControlLabel
                control={
                  <Switch
                    checked={viaLocalProxy}
                    onChange={(e) => setViaLocalProxy(e.target.checked)}
                    disabled={deploying}
                  />
                }
                label={
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {t('经由本地代理 SSH', 'SSH via local proxy')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t(
                        `通过 127.0.0.1:${mixedPort} 防止直连超时`,
                        `Via 127.0.0.1:${mixedPort} to avoid direct timeouts`,
                      )}
                    </Typography>
                  </Box>
                }
              />
            </Grid>

            {authMethod === 'password' ? (
              <Grid size={{ xs: 12 }}>
                <TextField
                  label={t(
                    'SSH 登录密码（部署后自动销毁）',
                    'SSH Password (cleared after deploy)',
                  )}
                  type={showSecret ? 'text' : 'password'}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  size="small"
                  fullWidth
                  disabled={deploying}
                  slotProps={{
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <IconButton
                            size="small"
                            onClick={() => setShowSecret((v) => !v)}
                            edge="end"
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
                  }}
                />
              </Grid>
            ) : (
              <>
                <Grid size={{ xs: 12 }}>
                  <TextField
                    label={t('OpenSSH 私钥内容（PEM 格式）', 'OpenSSH Private Key (PEM)')}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    multiline
                    minRows={3}
                    maxRows={6}
                    size="small"
                    fullWidth
                    disabled={deploying}
                  />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <TextField
                    label={t(
                      '私钥口令 Passphrase（如无密码保护可留空）',
                      'Key Passphrase (leave blank if none)',
                    )}
                    type="password"
                    value={keyPassphrase}
                    onChange={(e) => setKeyPassphrase(e.target.value)}
                    size="small"
                    fullWidth
                    disabled={deploying}
                  />
                </Grid>
              </>
            )}
          </Grid>

          <Box
            sx={(theme) => ({
              borderRadius: 2,
              border: `1px solid ${theme.palette.divider}`,
              bgcolor:
                theme.palette.mode === 'dark'
                  ? alpha('#000000', 0.35)
                  : alpha('#0f172a', 0.04),
              p: 1.5,
            })}
          >
            <Stack
              direction="row"
              sx={{
                alignItems: 'center',
                justifyContent: 'space-between',
                mb: 1,
              }}
            >
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center' }}
              >
                <TerminalRounded fontSize="small" color="action" />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  {t('实时部署日志', 'Live Deployment Log')}
                </Typography>
              </Stack>
              <Chip
                size="small"
                label={statusText || t('等待开始', 'Idle')}
                color={
                  deployError
                    ? 'error'
                    : deployed
                      ? 'success'
                      : deploying
                        ? 'primary'
                        : 'default'
                }
                variant="outlined"
              />
            </Stack>

            {deploying && (
              <LinearProgress
                variant="determinate"
                value={progressValue}
                sx={{ mb: 1, borderRadius: 1 }}
              />
            )}

            <Box
              component="pre"
              ref={logBoxRef}
              sx={{
                m: 0,
                p: 1,
                minHeight: 110,
                maxHeight: 200,
                overflowY: 'auto',
                fontFamily: 'monospace',
                fontSize: 12,
                lineHeight: 1.6,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                color: 'text.secondary',
              }}
            >
              {logs.length > 0
                ? logs.join('\n')
                : t(
                    '填写 VPS SSH 信息后点击「开始一键部署」，将自动完成：环境检测 → 安装 gost v3 → 生成 16 位强密码与 systemd 服务 → 放行防火墙 → 验证端口连通性。',
                    'Enter SSH details and click "Start Deploy" to check the host, install gost v3, generate a 16-char password + systemd service, open firewall rules, and verify port reachability.',
                  )}
            </Box>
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
                  disabled={deploying}
                  onClick={() =>
                    void handleStartDeploy(hostKeyChallenge.fingerprint)
                  }
                >
                  {hostKeyChallenge.mismatch
                    ? t('确认已重装，更新信任并继续', 'Confirm reinstall, update trust & continue')
                    : t('核对无误，信任此指纹并继续', 'Trust fingerprint & continue')}
                </Button>
              }
            >
              <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                {hostKeyChallenge.mismatch
                  ? t(
                      '⚠ 警告：VPS 的 SSH 主机指纹与上次记录不一致（警惕中间人攻击）',
                      'Warning: VPS SSH host fingerprint changed (beware MITM)',
                    )
                  : t(
                      '🔒 首次连接安全校验（RFC 4253）：已暂停发送密码/私钥',
                      'First-connection host key verification (RFC 4253): credentials withheld',
                    )}
              </Typography>
              <Typography
                variant="caption"
                component="div"
                sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
              >
                {t('主机：', 'Host: ')}
                {hostKeyChallenge.host} ({hostKeyChallenge.alg})
                <br />
                {t('当前指纹：', 'Current fingerprint: ')}
                {hostKeyChallenge.fingerprint}
                {hostKeyChallenge.expected && (
                  <>
                    <br />
                    {t('原信任指纹：', 'Previous fingerprint: ')}
                    {hostKeyChallenge.expected}
                  </>
                )}
              </Typography>
            </Alert>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {deployed ? (
          <Button variant="contained" onClick={handleClose}>
            {t('返回专线设置', 'Back to Line Settings')}
          </Button>
        ) : (
          <>
            <Button onClick={handleClose} disabled={deploying}>
              {t('关闭', 'Close')}
            </Button>
            <Button
              variant="contained"
              startIcon={<BoltRounded />}
              onClick={() => void handleStartDeploy()}
              disabled={deploying}
            >
              {deploying
                ? t('部署执行中…', 'Deploying…')
                : t('开始一键部署', 'Start Deploy')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
