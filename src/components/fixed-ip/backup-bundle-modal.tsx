import {
  CloseRounded,
  ContentCopyRounded,
  FileDownloadRounded,
  FileUploadRounded,
  LockOutlined,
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
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import {
  open as openDialog,
  save as saveDialog,
} from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import { useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import {
  exportFixedIpBundle,
  importFixedIpBundle,
  type FixedIpConfig,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'

interface BackupBundleModalProps {
  open: boolean
  initialTab?: 'export' | 'import'
  onClose: () => void
  onImported: (config: FixedIpConfig) => void
}

export const BackupBundleModal = ({
  open,
  initialTab = 'export',
  onClose,
  onImported,
}: BackupBundleModalProps) => {
  const t = useBi()
  const [tab, setTab] = useState<'export' | 'import'>(initialTab)
  const [passphrase, setPassphrase] = useState('')
  const [importText, setImportText] = useState('')
  const [busy, setBusy] = useState(false)

  const handleClose = () => {
    if (busy) return
    setPassphrase('')
    setImportText('')
    onClose()
  }

  const handleExportFile = async () => {
    if (passphrase.length < 4) {
      showNotice.error(
        t('加密口令至少需要 4 个字符', 'Passphrase must be at least 4 characters'),
      )
      return
    }
    setBusy(true)
    try {
      const bundle = await exportFixedIpBundle(passphrase)
      const path = await saveDialog({
        defaultPath: 'anchor-ip-backup.anchorip',
        filters: [
          {
            name: 'AnchorIP Encrypted Backup',
            extensions: ['anchorip', 'json'],
          },
        ],
      })
      if (path) {
        await writeTextFile(path, bundle)
        showNotice.success(
          t('已导出 AES-256-GCM 加密配置包！', 'Exported AES-256-GCM encrypted bundle.'),
        )
        handleClose()
      }
    } catch (err) {
      showNotice.error(
        t(`导出失败：${errorDetail(err)}`, `Export failed: ${errorDetail(err)}`),
      )
    } finally {
      setBusy(false)
    }
  }

  const handleCopyEncrypted = async () => {
    if (passphrase.length < 4) {
      showNotice.error(
        t('加密口令至少需要 4 个字符', 'Passphrase must be at least 4 characters'),
      )
      return
    }
    setBusy(true)
    try {
      const bundle = await exportFixedIpBundle(passphrase)
      await writeText(bundle)
      showNotice.success(
        t(
          '已复制加密配置密文到剪贴板，可在另一台设备粘贴导入',
          'Copied encrypted bundle ciphertext to clipboard for import on another device',
        ),
      )
    } catch (err) {
      showNotice.error(
        t(
          `生成密文失败：${errorDetail(err)}`,
          `Failed to encrypt bundle: ${errorDetail(err)}`,
        ),
      )
    } finally {
      setBusy(false)
    }
  }

  const handlePickFile = async () => {
    try {
      const selected = await openDialog({
        multiple: false,
        filters: [
          {
            name: 'AnchorIP Encrypted Backup',
            extensions: ['anchorip', 'json'],
          },
        ],
      })
      if (typeof selected === 'string') {
        const content = await readTextFile(selected)
        setImportText(content)
        showNotice.info(
          t(
            '已读取备份文件，请输入口令后点击「解密并应用」',
            'Backup file loaded. Enter the passphrase and click "Decrypt & Apply".',
          ),
        )
      }
    } catch (err) {
      showNotice.error(
        t(
          `读取文件失败：${errorDetail(err)}`,
          `Failed to read file: ${errorDetail(err)}`,
        ),
      )
    }
  }

  const handleImport = async () => {
    if (!importText.trim()) {
      showNotice.error(
        t(
          '请先选择 .anchorip 文件或粘贴密文',
          'Select an .anchorip file or paste encrypted text first',
        ),
      )
      return
    }
    if (!passphrase) {
      showNotice.error(t('请输入解密口令', 'Enter the decryption passphrase'))
      return
    }
    setBusy(true)
    try {
      const result = await mutate(
        () => importFixedIpBundle(importText, passphrase),
        {
          id: 'save-fixed-ip',
          errorNotice: false,
          revalidate: ['getExitRoutes', 'getFixedIpDiagnostics', ['getProxyView']],
        },
      )
      if (!result.ok) return
      onImported(result.value)
      showNotice.success(
        t(
          '加密配置包已解密恢复并热重载 Mihomo 内核！',
          'Encrypted bundle decrypted, restored, and applied to Mihomo core.',
        ),
      )
      handleClose()
    } catch (err) {
      showNotice.error(
        t(`导入失败：${errorDetail(err)}`, `Import failed: ${errorDetail(err)}`),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
    >
      <DialogTitle sx={{ pb: 1 }}>
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <LockOutlined color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {t(
                '加密配置包（跨设备 / 团队同步）',
                'Encrypted Config Bundle (Cross-Device / Team Sync)',
              )}
            </Typography>
          </Stack>
          <IconButton size="small" onClick={handleClose} disabled={busy}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
            <Tabs
              value={tab}
              onChange={(_, val: 'export' | 'import') => setTab(val)}
            >
              <Tab
                label={t('加密导出 (.anchorip)', 'Encrypt & Export (.anchorip)')}
                value="export"
              />
              <Tab label={t('解密导入', 'Decrypt & Import')} value="import" />
            </Tabs>
          </Box>

          <Alert severity="info">
            {t('使用 ', 'Uses ')}
            <strong>
              {t(
                'AES-256-GCM + 10 万轮 SHA-256 密钥派生',
                'AES-256-GCM + 100k-round SHA-256 key derivation',
              )}
            </strong>
            {t(
              '加密整个固定 IP 方案（含 VPS、静态住宅、多地区附加方案、进程绑定与自定义域名），可放心发给团队或备份到网盘。',
              ' to encrypt your entire fixed-IP configuration (VPS, static residential exits, additional lines, app bindings, and custom domains) for safe backup or device transfer.',
            )}
          </Alert>

          <TextField
            size="small"
            fullWidth
            type="password"
            label={
              tab === 'export'
                ? t('设置加密口令（至少 4 位）', 'Set encryption passphrase (min 4 chars)')
                : t('输入解密口令', 'Enter decryption passphrase')
            }
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            disabled={busy}
          />

          {tab === 'import' && (
            <Stack spacing={1}>
              <Button
                size="small"
                variant="outlined"
                startIcon={<FileUploadRounded />}
                onClick={() => void handlePickFile()}
                disabled={busy}
              >
                {t('选择 .anchorip 备份文件', 'Choose .anchorip backup file')}
              </Button>
              <TextField
                multiline
                minRows={4}
                maxRows={7}
                size="small"
                fullWidth
                placeholder={t(
                  '或直接粘贴加密后的 JSON 密文...',
                  'Or paste encrypted JSON bundle text directly...',
                )}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                disabled={busy}
              />
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={handleClose} disabled={busy}>
          {t('取消', 'Cancel')}
        </Button>
        {tab === 'export' ? (
          <>
            <Button
              variant="outlined"
              startIcon={<ContentCopyRounded fontSize="small" />}
              onClick={() => void handleCopyEncrypted()}
              disabled={busy}
            >
              {t('复制密文', 'Copy ciphertext')}
            </Button>
            <Button
              variant="contained"
              startIcon={<FileDownloadRounded fontSize="small" />}
              onClick={() => void handleExportFile()}
              disabled={busy}
            >
              {t('保存 .anchorip 文件', 'Save .anchorip file')}
            </Button>
          </>
        ) : (
          <Button
            variant="contained"
            startIcon={<FileUploadRounded fontSize="small" />}
            onClick={() => void handleImport()}
            disabled={busy}
          >
            {t('解密并立即应用', 'Decrypt & Apply')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
