import { RestoreRounded } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material'
import { use, useState } from 'react'
import useSWR from 'swr'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { bi as biStatic, useBi } from '@/services/anchor-i18n'
import {
  importFixedIpBundle,
  recoveryStatus,
  resetUnreadableFixedIp,
  restoreFixedSnapshot,
  restoreSubscriptionSnapshot,
  restoreTransferLines,
  restoreTransferSubscriptions,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail } from '@/services/notice-service'
import { readTransferFile, saveTransferFile } from '@/services/recovery-files'
import { displayRegionLabel } from '@/utils/proxy-region'

import { SettingsSearchContext } from '../settings-search-context'

type TransferFile = Awaited<ReturnType<typeof readTransferFile>>
type RecoveryPoint = Awaited<
  ReturnType<typeof recoveryStatus>
>['points'][number]
type Entry = RecoveryPoint['entries'][number]['current']
const savedTime = (time?: number | null) =>
  time
    ? new Date(time * 1000).toLocaleString()
    : biStatic('时间未知', 'Unknown time')
type Action = {
  label: string
  warning: string
  apply: () => Promise<unknown>
  subscription?: boolean
  point?: RecoveryPoint
}

function EntryChoice({ entry }: { entry: Entry }) {
  const bi = useBi()
  switch (entry.mode) {
    case 'absent':
      return bi('无此专线', 'Line absent')
    case 'twoHop':
      return bi('两跳 · 不经订阅节点', 'Two-hop · No subscription transit')
    case 'named':
      return entry.value || bi('未指定入口', 'Unspecified entry')
    case 'regions': {
      const summary = entry.value.map(
        ({ region, nodes }) =>
          displayRegionLabel(region) +
          (nodes.length
            ? bi(`指定 ${nodes.length} 个`, ` (${nodes.length} pinned)`)
            : bi('全部', ' (All)')),
      )
      const count = entry.value.reduce((n, item) => n + item.nodes.length, 0)
      const names = entry.value
        .filter((region) => region.nodes.length)
        .map(({ region, nodes }) => (
          <div key={region}>
            {displayRegionLabel(region)} · {nodes.join(bi('、', ', '))}
          </div>
        ))
      return (
        <>
          {summary.join(' · ')}
          {count > 4 ? (
            <details>
              <summary style={{ cursor: 'pointer' }}>
                {bi(`查看 ${count} 个指定节点`, `View ${count} pinned nodes`)}
              </summary>
              {names}
            </details>
          ) : (
            names
          )}
        </>
      )
    }
  }
}

function EntryChanges({ point }: { point: RecoveryPoint }) {
  const bi = useBi()
  const { masked } = useRoutePrivacy()
  if (!point.entries?.length) return null
  if (masked) {
    return (
      <Typography variant="caption">
        {bi(
          '截图隐私已隐藏入口差异',
          'Entry diff hidden while privacy mode is enabled',
        )}
      </Typography>
    )
  }
  return point.entries.map(({ line, current, restored }) => (
    <Box
      key={line}
      sx={{
        typography: 'body2',
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        columnGap: 1.5,
        rowGap: 0.25,
        overflowWrap: 'anywhere',
        pt: 0.5,
      }}
    >
      <strong style={{ gridColumn: '1 / -1' }}>
        {line} · {bi('中转入口', 'Transit Entry')}
      </strong>
      <Typography variant="inherit" color="text.secondary">
        {bi('当前', 'Current')}
      </Typography>
      <div>
        <EntryChoice entry={current} />
      </div>
      <Typography variant="inherit" color="primary">
        {bi('恢复后', 'Restored')}
      </Typography>
      <div>
        <EntryChoice entry={restored} />
      </div>
    </Box>
  ))
}

export function RecoveryCenter({ initialOpen }: { initialOpen: boolean }) {
  const bi = useBi()
  const [open, setOpen] = useState(initialOpen)
  return (
    <>
      <Button startIcon={<RestoreRounded />} onClick={() => setOpen(true)}>
        {bi('恢复中心', 'Recovery Center')}
      </Button>
      {open && <RecoveryDialog close={() => setOpen(false)} />}
    </>
  )
}

function RecoveryDialog({ close }: { close: () => void }) {
  const bi = useBi()
  const settings = use(SettingsSearchContext)
  const {
    data,
    error,
    isValidating,
    mutate: refresh,
  } = useSWR('recoveryStatus', recoveryStatus, {
    revalidateOnMount: true,
    shouldRetryOnError: false,
  })
  const [tab, setTab] = useState<'local' | 'export' | 'import'>('local')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [file, setFile] = useState<TransferFile>()
  const [action, setAction] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{
    severity: 'error' | 'success' | 'warning'
    text: string
  }>()
  const canImport = file && password.length > 0 && !busy
  const latest = data?.latest
  const previous = data?.previous
  const latestPoint = data?.points.find((point) => !point.previous)
  const previousPoint = data?.points.find((point) => point.previous)
  const sharedTime =
    previous !== latest &&
    latestPoint?.saved != null &&
    latestPoint.saved === previousPoint?.saved
  const otherBackups = Array.from(settings ?? []).find(
    (dialog) => dialog.id === 'backup-viewer',
  )

  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setResult(undefined)
    setBusy(true)
    try {
      await work()
    } catch (err) {
      setResult({ severity: 'error', text: errorDetail(err) })
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (request: Action) => {
    setAction(undefined)
    await run(async () => {
      const outcome = await mutate(request.apply, {
        id: request.subscription ? 'recover-subscription' : 'save-fixed-ip',
        revalidate: [
          'getFixedIpConfig',
          'getExitRoutes',
          'getFixedIpDiagnostics',
          ['getProfiles'],
        ],
        errorNotice: false,
      })
      if (!outcome.ok)
        throw new Error(bi('内核忙，请稍后重试', 'Core is busy, try again'))
      setResult({
        severity: 'success',
        text: bi(
          `${request.label}完成。请用新连接核对专线与出口。`,
          `${request.label} completed. Verify lines and exits with new connections.`,
        ),
      })
      setPassword('')
      await refresh()
    })
  }

  const loadSubscriptions = () =>
    run(async () => {
      if (!file) return
      const { value: report } = await mutate(
        () => restoreTransferSubscriptions(file.bundle, password),
        {
          id: 'recover-subscription',
          errorNotice: false,
          revalidate: [['getProfiles']],
        },
      )
      setResult({
        severity: report.failed ? 'warning' : 'success',
        text: bi(
          `已添加 ${report.imported} 个订阅，跳过重复 ${report.duplicates} 个，失败 ${report.failed} 个。${report.issues[0]?.reason ?? '请确认入口节点可用后恢复专线。'}`,
          `Added ${report.imported} subscription(s), skipped ${report.duplicates} duplicate(s), failed ${report.failed}. ${report.issues[0]?.reason ?? 'Confirm transit entries are available before restoring lines.'}`,
        ),
      })
    })

  const changeTab = (next: typeof tab) => {
    setTab(next)
    setResult(undefined)
    setPassword('')
    setRepeat('')
    setFile(undefined)
  }

  return (
    <Dialog
      open
      maxWidth="sm"
      fullWidth
      onClose={() => {
        if (!busy) close()
      }}
    >
      <DialogTitle sx={{ pb: 0 }}>
        {bi('恢复中心', 'Recovery Center')}
      </DialogTitle>
      <Tabs value={tab} onChange={(_, next) => changeTab(next)} sx={{ px: 2 }}>
        <Tab
          disabled={busy}
          value="local"
          label={bi('本机恢复', 'Local Snapshots')}
        />
        <Tab
          disabled={busy}
          value="export"
          label={bi('导出到新电脑', 'Export Bundle')}
        />
        <Tab
          disabled={busy}
          value="import"
          label={bi('从备份迁入', 'Import Bundle')}
        />
      </Tabs>
      <DialogContent dividers>
        <Stack spacing={2}>
          {tab === 'local' ? (
            <>
              {error ? (
                <Alert severity="error">{errorDetail(error)}</Alert>
              ) : !data ? (
                <Typography>
                  {bi('正在校验恢复点…', 'Checking recovery snapshots…')}
                </Typography>
              ) : (
                <>
                  {data.readFailed ? (
                    <Alert severity="error">
                      {bi(
                        '专线文件读取失败，已锁定写入。',
                        'Failed to read Fixed IP file; writes are locked. ',
                      )}
                      {data.usingSnapshot
                        ? bi(
                            '正在使用最近一次有效的专线配置。',
                            'Currently using the last valid snapshot. ',
                          )
                        : bi(
                            '当前没有可用的已启用专线，内核已设置为拒绝连接。',
                            'No valid enabled line is available; protected traffic is fail-closed. ',
                          )}
                      {bi(
                        '恢复前会单独保留原文件。',
                        'The original file is preserved before recovery.',
                      )}
                    </Alert>
                  ) : !data.sourceValid ? (
                    <Alert severity="warning">
                      {bi(
                        '专线文件无法读取或已在外部更改。请重新启动后检查恢复选项。',
                        'Fixed IP file could not be read or changed externally. Restart and check recovery options.',
                      )}
                    </Alert>
                  ) : (
                    <Typography color="text.secondary" variant="body2">
                      {latest
                        ? bi(
                            '专线配置校验通过。保存更改前自动保留上一版。',
                            'Fixed IP config verified. Previous snapshot is saved automatically before updates.',
                          )
                        : bi(
                            '尚未创建专线恢复点。首次保存后自动生成。',
                            'No Fixed IP recovery point yet. Created automatically on first save.',
                          )}
                    </Typography>
                  )}
                  {!!data.invalidPoints && (
                    <Alert severity="warning">
                      {bi(
                        `有 ${data.invalidPoints} 个恢复点无法通过校验，已停用。`,
                        `${data.invalidPoints} snapshot(s) failed validation and were disabled.`,
                      )}
                    </Alert>
                  )}
                  <Stack
                    direction="row"
                    sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
                  >
                    <Typography sx={{ mr: 'auto', fontWeight: 600 }}>
                      {bi('固定专线', 'Fixed IP Lines')}
                    </Typography>
                    {latest && data.readFailed && (
                      <Button
                        variant="contained"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: bi(
                              '恢复最近有效配置',
                              'Restore Last Valid Config',
                            ),
                            point: latestPoint,
                            warning: bi(
                              '恢复所有专线、规则和应用绑定，将重新加载内核。',
                              'Restores all lines, rules, and app bindings, and reloads the core.',
                            ),
                            apply: () => restoreFixedSnapshot(false, latest),
                          })
                        }
                      >
                        {bi('恢复最近有效配置', 'Restore Last Valid')}
                      </Button>
                    )}
                    {previous && previous !== latest && (
                      <Button
                        variant="outlined"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: bi('回到上一版专线', 'Roll Back Previous'),
                            point: previousPoint,
                            warning: bi(
                              '当前专线、规则和应用绑定将换回上次保存前的配置。',
                              'Reverts lines, rules, and app bindings to the state before the last save.',
                            ),
                            apply: () => restoreFixedSnapshot(true, previous),
                          })
                        }
                      >
                        {bi('回到上一版', 'Roll Back Previous')}
                      </Button>
                    )}
                    {data.readFailed && (
                      <Button
                        color="error"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: bi('重建空配置', 'Reset Empty Config'),
                            warning: bi(
                              '所有固定 IP 保护将关闭，应用可能直连。原文件将另存。已有加密备份时请优先选择「从备份迁入」。',
                              'Disables all Fixed IP protections (apps may connect directly). Original file is backed up. Prefer "Import Bundle" if you have an encrypted backup.',
                            ),
                            apply: resetUnreadableFixedIp,
                          })
                        }
                      >
                        {bi('重建空配置', 'Reset Empty')}
                      </Button>
                    )}
                    {!data.readFailed && (!previous || previous === latest) && (
                      <Typography color="text.secondary" variant="body2">
                        {bi('暂无上一版', 'No previous snapshot')}
                      </Typography>
                    )}
                  </Stack>
                  {sharedTime && (
                    <Typography color="text.secondary" variant="body2">
                      {bi(
                        `两份备份均写于 ${savedTime(latestPoint.saved)}。上一版保留了这次保存前的配置。`,
                        `Both snapshots were written at ${savedTime(latestPoint.saved)}. The previous copy keeps the prior config.`,
                      )}
                    </Typography>
                  )}
                  {data.points
                    ?.filter((point) => !point.previous || previous !== latest)
                    .map((point) => (
                      <Stack
                        key={String(point.previous)}
                        spacing={0.4}
                        sx={{
                          borderLeft: '3px solid',
                          borderColor: point.previous
                            ? 'divider'
                            : 'primary.main',
                          pl: 1.5,
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {point.previous
                            ? bi('上一版', 'Previous')
                            : bi('最近有效配置', 'Latest Valid')}
                          {!sharedTime &&
                            bi(
                              ` · 备份于 ${savedTime(point.saved)}`,
                              ` · Saved ${savedTime(point.saved)}`,
                            )}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {bi(
                            `${point.lines} 条专线 · ${point.services} 项预设 · ${point.bindings} 个应用绑定`,
                            `${point.lines} line(s) · ${point.services} preset(s) · ${point.bindings} app binding(s)`,
                          )}
                        </Typography>
                        {point.changes.length > 0 && (
                          <Typography variant="caption" color="warning.main">
                            {bi(
                              `与当前配置不同的项目 · ${point.changes.join('、')}`,
                              `Differs from current · ${point.changes.join(', ')}`,
                            )}
                          </Typography>
                        )}
                        <EntryChanges point={point} />
                      </Stack>
                    ))}
                  <Divider />
                  <Stack spacing={1}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {bi('订阅回滚', 'Subscription Rollback')}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {data.subscriptions.length
                        ? bi(
                            '恢复节点内容，保留当前更新方式和周期。下次自动更新仍会生效。',
                            'Restores previous node content while keeping your update settings and schedule.',
                          )
                        : bi(
                            '订阅内容更新后，这里会保留更新前的版本。',
                            'Previous versions appear here after a subscription updates.',
                          )}
                    </Typography>
                    {data.subscriptions.map((point) => (
                      <Stack
                        direction="row"
                        key={point.uid}
                        sx={{ alignItems: 'center', gap: 2 }}
                      >
                        <Typography variant="body2" noWrap sx={{ flex: 1 }}>
                          {point.name}
                          <Typography
                            component="span"
                            sx={{ display: 'block' }}
                            variant="caption"
                            color="text.secondary"
                          >
                            {bi(
                              `备份于 ${savedTime(point.saved)}`,
                              `Saved ${savedTime(point.saved)}`,
                            )}
                          </Typography>
                        </Typography>
                        <Button
                          disabled={busy || data.readFailed}
                          onClick={() =>
                            setAction({
                              label: bi('回滚订阅', 'Roll Back Subscription'),
                              warning: bi(
                                `将「${point.name}」恢复到上一次更新前。内核会先检查节点和规则。`,
                                `Restores "${point.name}" to the version before its last update. The core validates nodes and rules first.`,
                              ),
                              subscription: true,
                              apply: () =>
                                restoreSubscriptionSnapshot(
                                  point.uid,
                                  point.version,
                                ),
                            })
                          }
                        >
                          {bi('回滚订阅', 'Roll Back')}
                        </Button>
                      </Stack>
                    ))}
                  </Stack>
                </>
              )}
              <Divider />
              <Typography variant="body2" color="text.secondary">
                {bi(
                  'Windows 软件内升级前会备份本机设置、订阅与专线。换电脑请使用加密迁移包，普通 ZIP 不含固定专线。',
                  'In-app upgrades back up local settings, subscriptions, and lines. Use an encrypted transfer bundle when switching devices (standard ZIP excludes Fixed IP).',
                )}
              </Typography>
              {otherBackups && (
                <Button
                  sx={{ alignSelf: 'start' }}
                  disabled={busy}
                  onClick={() => {
                    close()
                    otherBackups.open()
                  }}
                >
                  {bi(
                    '管理本机 ZIP 与 WebDAV 备份',
                    'Manage Local ZIP & WebDAV Backups',
                  )}
                </Button>
              )}
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                {tab === 'export'
                  ? bi(
                      '加密保存固定专线、应用绑定、远程订阅链接和更新偏好。新电脑需联网重新下载订阅。本地脚本和系统代理设置不会迁移。',
                      'Encrypts Fixed IP lines, app bindings, remote subscription URLs, and update preferences. New devices re-download remote subscriptions. Local scripts and system proxy toggles are not transferred.',
                    )
                  : bi(
                      '仅导入本人信任的文件。选择 .anchorpack 迁移包或旧版 .anchorip 专线备份。',
                      'Only import bundles you trust. Choose an .anchorpack transfer bundle or legacy .anchorip line backup.',
                    )}
              </Typography>
              {tab === 'import' && (
                <Button
                  variant="outlined"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const next = await readTransferFile()
                      if (next) {
                        setFile(next)
                        setPassword('')
                      }
                    })
                  }
                >
                  {file?.name ?? bi('选择加密备份', 'Select Encrypted Backup')}
                </Button>
              )}
              <TextField
                autoComplete="new-password"
                type="password"
                disabled={busy}
                size="small"
                label={
                  tab === 'export'
                    ? bi(
                        '设置迁移口令，至少 8 个字符',
                        'Set passphrase (at least 8 characters)',
                      )
                    : bi('解密口令', 'Decryption passphrase')
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {tab === 'export' ? (
                <>
                  <TextField
                    autoComplete="new-password"
                    type="password"
                    disabled={busy}
                    size="small"
                    label={bi('再次输入口令', 'Confirm passphrase')}
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value)}
                    error={!!repeat && repeat !== password}
                    helperText={
                      repeat && repeat !== password
                        ? bi('两次输入不一致', 'Passphrases do not match')
                        : bi(
                            '请单独保存口令，遗失后无法找回。',
                            'Store this passphrase separately; it cannot be recovered if lost.',
                          )
                    }
                  />
                  <Button
                    disabled={
                      busy ||
                      Array.from(password).length < 8 ||
                      password !== repeat
                    }
                    variant="contained"
                    onClick={() =>
                      run(async () => {
                        const { value: saved } = await mutate(
                          () => saveTransferFile(password),
                          { id: 'export-transfer', errorNotice: false },
                        )
                        if (saved) {
                          setResult({
                            severity: 'success',
                            text: bi(
                              '已保存迁移包。请在新电脑的恢复中心选择「从备份迁入」。',
                              'Transfer bundle saved. Open Recovery Center → Import Bundle on the new device.',
                            ),
                          })
                          setPassword('')
                          setRepeat('')
                        }
                      })
                    }
                  >
                    {bi('保存加密迁移包', 'Save Encrypted Bundle')}
                  </Button>
                </>
              ) : (
                <>
                  {!file?.legacy && (
                    <>
                      <Typography variant="body2">
                        {bi(
                          '先联网下载订阅，跳过已有的相同链接。也可以只恢复专线。',
                          'Download remote subscriptions first (duplicates skipped), or restore Fixed IP lines only.',
                        )}
                      </Typography>
                      <Button
                        disabled={
                          !canImport ||
                          (data?.readFailed && !data.usingSnapshot)
                        }
                        variant="outlined"
                        onClick={loadSubscriptions}
                      >
                        {bi('解密并下载订阅', 'Decrypt & Download Subs')}
                      </Button>
                    </>
                  )}
                  <Button
                    disabled={!canImport}
                    variant="contained"
                    onClick={() =>
                      file &&
                      setAction({
                        label: bi('恢复专线', 'Restore Fixed IP Lines'),
                        warning: bi(
                          '将用文件中的固定 IP、凭据和应用绑定替换本机专线。恢复后请确认订阅入口和实际出口。',
                          'Replaces local Fixed IP lines, credentials, and app bindings with the backup. Re-verify transit and exit IPs afterward.',
                        ),
                        apply: () =>
                          file.legacy
                            ? importFixedIpBundle(file.bundle, password)
                            : restoreTransferLines(file.bundle, password),
                      })
                    }
                  >
                    {bi('解密并恢复专线', 'Decrypt & Restore Lines')}
                  </Button>
                </>
              )}
            </>
          )}
          {busy && (
            <Typography variant="body2">
              {bi('正在处理，请稍候…', 'Processing, please wait…')}
            </Typography>
          )}
          {result && <Alert severity={result.severity}>{result.text}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {tab === 'local' && (
          <Button
            disabled={busy || isValidating}
            onClick={() => {
              setResult(undefined)
              void refresh()
            }}
          >
            {isValidating
              ? bi('校验中…', 'Checking…')
              : bi('重新校验', 'Re-check')}
          </Button>
        )}
        <Button disabled={busy} onClick={close}>
          {bi('关闭', 'Close')}
        </Button>
      </DialogActions>
      {action && (
        <Dialog open onClose={() => setAction(undefined)} maxWidth="xs">
          <DialogTitle>{action.label}</DialogTitle>
          <DialogContent>
            {action.warning}
            {action.point && <EntryChanges point={action.point} />}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAction(undefined)}>
              {bi('取消', 'Cancel')}
            </Button>
            <Button variant="contained" onClick={() => confirm(action)}>
              {bi(`确认${action.label}`, `Confirm ${action.label}`)}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  )
}
