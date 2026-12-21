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
import { regionLabel } from '@/utils/proxy-region'

import { SettingsSearchContext } from '../settings-search-context'

type TransferFile = Awaited<ReturnType<typeof readTransferFile>>
type RecoveryPoint = Awaited<
  ReturnType<typeof recoveryStatus>
>['points'][number]
type Entry = RecoveryPoint['entries'][number]['current']
const savedTime = (time?: number | null) =>
  time ? new Date(time * 1000).toLocaleString() : '时间未知'
type Action = {
  label: string
  warning: string
  apply: () => Promise<unknown>
  subscription?: boolean
  point?: RecoveryPoint
}

function EntryChoice({ entry }: { entry: Entry }) {
  switch (entry.mode) {
    case 'absent':
      return '无此专线'
    case 'twoHop':
      return '两跳 · 不经订阅节点'
    case 'named':
      return entry.value || '未指定入口'
    case 'regions': {
      const summary = entry.value.map(
        ({ region, nodes }) =>
          regionLabel(region) +
          (nodes.length ? `指定 ${nodes.length} 个` : '全部'),
      )
      const count = entry.value.reduce((n, item) => n + item.nodes.length, 0)
      const names = entry.value
        .filter((region) => region.nodes.length)
        .map(({ region, nodes }) => (
          <div key={region}>
            {regionLabel(region)} · {nodes.join('、')}
          </div>
        ))
      return (
        <>
          {summary.join(' · ')}
          {count > 4 ? (
            <details>
              <summary style={{ cursor: 'pointer' }}>
                查看 {count} 个指定节点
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
  const { masked } = useRoutePrivacy()
  if (!point.entries?.length) return null
  if (masked) {
    return <Typography variant="caption">截图隐私已隐藏入口差异</Typography>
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
      <strong style={{ gridColumn: '1 / -1' }}>{line} · 中转入口</strong>
      <Typography variant="inherit" color="text.secondary">
        当前
      </Typography>
      <div>
        <EntryChoice entry={current} />
      </div>
      <Typography variant="inherit" color="primary">
        恢复后
      </Typography>
      <div>
        <EntryChoice entry={restored} />
      </div>
    </Box>
  ))
}

export function RecoveryCenter({ initialOpen }: { initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen)
  return (
    <>
      <Button startIcon={<RestoreRounded />} onClick={() => setOpen(true)}>
        恢复中心
      </Button>
      {open && <RecoveryDialog close={() => setOpen(false)} />}
    </>
  )
}

function RecoveryDialog({ close }: { close: () => void }) {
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
      if (!outcome.ok) throw new Error('内核忙，请稍后重试')
      setResult({
        severity: 'success',
        text: request.label + '完成。请用新连接核对专线与出口。',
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
        text: `已添加 ${report.imported} 个订阅，跳过重复 ${report.duplicates} 个，失败 ${report.failed} 个。${report.issues[0]?.reason ?? '请确认入口节点可用后恢复专线。'}`,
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
      <DialogTitle sx={{ pb: 0 }}>恢复中心</DialogTitle>
      <Tabs value={tab} onChange={(_, next) => changeTab(next)} sx={{ px: 2 }}>
        <Tab disabled={busy} value="local" label="本机恢复" />
        <Tab disabled={busy} value="export" label="导出到新电脑" />
        <Tab disabled={busy} value="import" label="从备份迁入" />
      </Tabs>
      <DialogContent dividers>
        <Stack spacing={2}>
          {tab === 'local' ? (
            <>
              {error ? (
                <Alert severity="error">{errorDetail(error)}</Alert>
              ) : !data ? (
                <Typography>正在校验恢复点…</Typography>
              ) : (
                <>
                  {data.readFailed ? (
                    <Alert severity="error">
                      专线文件读取失败，已锁定写入。
                      {data.usingSnapshot
                        ? '正在使用最近一次有效的专线配置。'
                        : '当前没有可用的已启用专线，内核已设置为拒绝连接。'}
                      恢复前会单独保留原文件。
                    </Alert>
                  ) : !data.sourceValid ? (
                    <Alert severity="warning">
                      专线文件无法读取或已在外部更改。请重新启动后检查恢复选项。
                    </Alert>
                  ) : (
                    <Typography color="text.secondary" variant="body2">
                      {latest
                        ? '专线配置校验通过。保存更改前自动保留上一版。'
                        : '尚未创建专线恢复点。首次保存后自动生成。'}
                    </Typography>
                  )}
                  {!!data.invalidPoints && (
                    <Alert severity="warning">
                      有 {data.invalidPoints} 个恢复点无法通过校验，已停用。
                    </Alert>
                  )}
                  <Stack
                    direction="row"
                    sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
                  >
                    <Typography sx={{ mr: 'auto', fontWeight: 600 }}>
                      固定专线
                    </Typography>
                    {latest && data.readFailed && (
                      <Button
                        variant="contained"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: '恢复最近有效配置',
                            point: latestPoint,
                            warning:
                              '恢复所有专线、规则和应用绑定，将重新加载内核。',
                            apply: () => restoreFixedSnapshot(false, latest),
                          })
                        }
                      >
                        恢复最近有效配置
                      </Button>
                    )}
                    {previous && previous !== latest && (
                      <Button
                        variant="outlined"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: '回到上一版专线',
                            point: previousPoint,
                            warning:
                              '当前专线、规则和应用绑定将换回上次保存前的配置。',
                            apply: () => restoreFixedSnapshot(true, previous),
                          })
                        }
                      >
                        回到上一版
                      </Button>
                    )}
                    {data.readFailed && (
                      <Button
                        color="error"
                        disabled={busy}
                        onClick={() =>
                          setAction({
                            label: '重建空配置',
                            warning:
                              '所有固定 IP 保护将关闭，应用可能直连。原文件将另存。已有加密备份时请优先选择「从备份迁入」。',
                            apply: resetUnreadableFixedIp,
                          })
                        }
                      >
                        重建空配置
                      </Button>
                    )}
                    {!data.readFailed && (!previous || previous === latest) && (
                      <Typography color="text.secondary" variant="body2">
                        暂无上一版
                      </Typography>
                    )}
                  </Stack>
                  {sharedTime && (
                    <Typography color="text.secondary" variant="body2">
                      两份备份均写于 {savedTime(latestPoint.saved)}
                      。上一版保留了这次保存前的配置。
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
                          {point.previous ? '上一版' : '最近有效配置'}
                          {!sharedTime && ' · 备份于 ' + savedTime(point.saved)}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {point.lines} 条专线 · {point.services} 项预设 ·{' '}
                          {point.bindings} 个应用绑定
                        </Typography>
                        {point.changes.length > 0 && (
                          <Typography variant="caption" color="warning.main">
                            与当前配置不同的项目 · {point.changes.join('、')}
                          </Typography>
                        )}
                        <EntryChanges point={point} />
                      </Stack>
                    ))}
                  <Divider />
                  <Stack spacing={1}>
                    <Typography sx={{ fontWeight: 600 }}>订阅回滚</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {data.subscriptions.length
                        ? '恢复节点内容，保留当前更新方式和周期。下次自动更新仍会生效。'
                        : '订阅内容更新后，这里会保留更新前的版本。'}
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
                            备份于 {savedTime(point.saved)}
                          </Typography>
                        </Typography>
                        <Button
                          disabled={busy || data.readFailed}
                          onClick={() =>
                            setAction({
                              label: '回滚订阅',
                              warning: `将「${point.name}」恢复到上一次更新前。内核会先检查节点和规则。`,
                              subscription: true,
                              apply: () =>
                                restoreSubscriptionSnapshot(
                                  point.uid,
                                  point.version,
                                ),
                            })
                          }
                        >
                          回滚订阅
                        </Button>
                      </Stack>
                    ))}
                  </Stack>
                </>
              )}
              <Divider />
              <Typography variant="body2" color="text.secondary">
                Windows
                软件内升级前会备份本机设置、订阅与专线。换电脑请使用加密迁移包，普通
                ZIP 不含固定专线。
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
                  管理本机 ZIP 与 WebDAV 备份
                </Button>
              )}
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                {tab === 'export'
                  ? '加密保存固定专线、应用绑定、远程订阅链接和更新偏好。新电脑需联网重新下载订阅。本地脚本和系统代理设置不会迁移。'
                  : '仅导入本人信任的文件。选择 .anchorpack 迁移包或旧版 .anchorip 专线备份。'}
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
                  {file?.name ?? '选择加密备份'}
                </Button>
              )}
              <TextField
                autoComplete="new-password"
                type="password"
                disabled={busy}
                size="small"
                label={
                  tab === 'export' ? '设置迁移口令，至少 8 个字符' : '解密口令'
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
                    label="再次输入口令"
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value)}
                    error={!!repeat && repeat !== password}
                    helperText={
                      repeat && repeat !== password
                        ? '两次输入不一致'
                        : '请单独保存口令，遗失后无法找回。'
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
                            text: '已保存迁移包。请在新电脑的恢复中心选择「从备份迁入」。',
                          })
                          setPassword('')
                          setRepeat('')
                        }
                      })
                    }
                  >
                    保存加密迁移包
                  </Button>
                </>
              ) : (
                <>
                  {!file?.legacy && (
                    <>
                      <Typography variant="body2">
                        先联网下载订阅，跳过已有的相同链接。也可以只恢复专线。
                      </Typography>
                      <Button
                        disabled={
                          !canImport ||
                          (data?.readFailed && !data.usingSnapshot)
                        }
                        variant="outlined"
                        onClick={loadSubscriptions}
                      >
                        解密并下载订阅
                      </Button>
                    </>
                  )}
                  <Button
                    disabled={!canImport}
                    variant="contained"
                    onClick={() =>
                      file &&
                      setAction({
                        label: '恢复专线',
                        warning:
                          '将用文件中的固定 IP、凭据和应用绑定替换本机专线。恢复后请确认订阅入口和实际出口。',
                        apply: () =>
                          file.legacy
                            ? importFixedIpBundle(file.bundle, password)
                            : restoreTransferLines(file.bundle, password),
                      })
                    }
                  >
                    解密并恢复专线
                  </Button>
                </>
              )}
            </>
          )}
          {busy && <Typography variant="body2">正在处理，请稍候…</Typography>}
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
            {isValidating ? '校验中…' : '重新校验'}
          </Button>
        )}
        <Button disabled={busy} onClick={close}>
          关闭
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
            <Button onClick={() => setAction(undefined)}>取消</Button>
            <Button variant="contained" onClick={() => confirm(action)}>
              确认{action.label}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  )
}
