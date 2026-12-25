import {
  BlockRounded,
  CheckCircleOutlineRounded,
  DeleteOutlineRounded,
  RemoveCircleOutlineRounded,
  SecurityRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid,
  LinearProgress,
  Stack,
  TextField,
  Tooltip,
  Typography,
  alpha,
} from '@mui/material'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import { BasePage } from '@/components/base'
import { LineHealthPanel } from '@/components/fixed-ip/line-health-panel'
import { ResourceAssetsPanel } from '@/components/fixed-ip/resource-assets-panel'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useBi } from '@/services/anchor-i18n'
import {
  getTrafficLedger,
  getFixedIpPresetCatalog,
  getFixedIpConfig,
  quickExcludeResidentialDomain,
  resetTrafficLedger,
  setTrafficBudgetMb,
  type TrafficLedgerSnapshot,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import parseTraffic from '@/utils/parse-traffic'
import {
  auditSensitiveConnections,
  protectedRoutes,
} from '@/utils/traffic-classifier'

import './traffic.scss'

const formatBytes = (bytes: number): string => {
  const [val, unit] = parseTraffic(Math.max(0, bytes))
  return `${val} ${unit}`
}

const TrafficLedgerPage = () => {
  const bi = useBi()
  const navigate = useNavigate()
  const [period, setPeriod] = useState<'daily' | 'monthly'>('daily')
  const [budgetInput, setBudgetInput] = useState<string | null>(null)
  const [savingBudget, setSavingBudget] = useState(false)
  const [busyDomain, setBusyDomain] = useState<string | null>(null)

  const {
    data: ledger,
    error: ledgerError,
    mutate: mutateLedger,
  } = useSWR<TrafficLedgerSnapshot>('getTrafficLedger', getTrafficLedger, {
    refreshInterval: 5000,
  })

  const { response: liveConnResp } = useConnectionData({ enabled: true })

  const activeBuckets = period === 'daily' ? ledger?.daily : ledger?.monthly

  const resBytes =
    (activeBuckets?.residential.upload ?? 0) +
    (activeBuckets?.residential.download ?? 0)
  const airportBytes =
    (activeBuckets?.airport.upload ?? 0) +
    (activeBuckets?.airport.download ?? 0)
  const directBytes =
    (activeBuckets?.direct.upload ?? 0) + (activeBuckets?.direct.download ?? 0)
  const totalBytes = resBytes + airportBytes + directBytes

  const resPct = totalBytes > 0 ? Math.round((resBytes / totalBytes) * 100) : 0
  const airportPct =
    totalBytes > 0 ? Math.round((airportBytes / totalBytes) * 100) : 0
  const directPct = totalBytes > 0 ? Math.max(0, 100 - resPct - airportPct) : 0

  const monthlyResBytes =
    (ledger?.monthly.residential.upload ?? 0) +
    (ledger?.monthly.residential.download ?? 0)
  const limitMb = ledger?.monthlyResidentialLimitMb ?? 5120
  const limitBytes = limitMb * 1024 * 1024
  const budgetRatio =
    limitBytes > 0 ? Math.min(100, (monthlyResBytes / limitBytes) * 100) : 0

  const topDomains = useMemo(() => {
    const map = activeBuckets?.residentialDomains ?? {}
    return Object.entries(map)
      .filter(([, bytes]) => (bytes ?? 0) > 0)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .slice(0, 15)
  }, [activeBuckets])

  const topProcesses = useMemo(() => {
    const map = activeBuckets?.residentialProcesses ?? {}
    return Object.entries(map)
      .filter(([, bytes]) => (bytes ?? 0) > 0)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .slice(0, 10)
  }, [activeBuckets])

  const groupRows = useMemo(() => {
    const map = activeBuckets?.byGroup ?? {}
    return Object.entries(map)
      .map(([name, b]) => ({
        name,
        upload: b?.upload ?? 0,
        download: b?.download ?? 0,
        total: (b?.upload ?? 0) + (b?.download ?? 0),
      }))
      .sort((a, b) => b.total - a.total)
  }, [activeBuckets])

  const { data: library } = useSWR(
    ['getFixedIpPresetCatalog'],
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const { data: config, mutate: refreshConfig } = useSWR(
    'getFixedIpConfig',
    getFixedIpConfig,
  )
  const expected = useMemo(
    () =>
      protectedRoutes(
        config,
        new Map(
          library?.categories.flatMap((c) =>
            c.items.map((i) => [i.id, i] as const),
          ),
        ),
      ),
    [config, library],
  )
  const internalBytes = useMemo(
    () =>
      liveConnResp.data?.activeConnections.reduce(
        (sum, conn) =>
          conn.metadata?.type === 'Inner'
            ? sum + conn.download + conn.upload
            : sum,
        0,
      ) ?? 0,
    [liveConnResp.data],
  )
  const auditItems = useMemo(
    () =>
      auditSensitiveConnections(
        liveConnResp.data?.activeConnections ?? [],
        undefined,
        expected,
      ),
    [liveConnResp.data, expected],
  )
  const leakedCount = auditItems.reduce(
    (total, item) => total + (item.unexpected ? item.count : 0),
    0,
  )
  const backupCount = auditItems.reduce(
    (total, item) => total + (item.backup ? item.count : 0),
    0,
  )

  const handleSaveBudget = async () => {
    const raw = (budgetInput ?? String(limitMb)).trim()
    const parsed = Number(raw)
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 0) {
      showNotice.error(
        bi(
          '请输入大于等于 0 的整数（单位 MB，0 表示不限）',
          'Enter an integer ≥ 0 in MB (0 = unlimited)',
        ),
      )
      return
    }
    setSavingBudget(true)
    try {
      const { value: updated } = await mutate(
        () => setTrafficBudgetMb(parsed),
        {
          id: 'traffic-ledger',
          errorNotice: false,
        },
      )
      await mutateLedger(updated, false)
      setBudgetInput(null)
      showNotice.success(
        parsed === 0
          ? bi('已关闭月度住宅流量预警', 'Monthly residential budget alert disabled')
          : bi(
              `已更新月度住宅流量预算为 ${parsed} MB`,
              `Monthly residential budget set to ${parsed} MB`,
            ),
      )
    } catch (err) {
      showNotice.error(
        bi(`保存预算失败：${errorDetail(err)}`, `Failed to save budget: ${errorDetail(err)}`),
      )
    } finally {
      setSavingBudget(false)
    }
  }

  const handleReset = async (scope: 'daily' | 'all') => {
    try {
      const { value: updated } = await mutate(() => resetTrafficLedger(scope), {
        id: 'traffic-ledger',
        errorNotice: false,
      })
      await mutateLedger(updated, false)
      showNotice.success(
        scope === 'daily'
          ? bi('已清零今日流量账本', 'Cleared today’s traffic ledger')
          : bi('已清零全部流量账本', 'Cleared all traffic ledger records'),
      )
    } catch (err) {
      showNotice.error(
        bi(`重置失败：${errorDetail(err)}`, `Reset failed: ${errorDetail(err)}`),
      )
    }
  }

  const handleExcludeDomain = async (domain: string) => {
    setBusyDomain(domain)
    try {
      const result = await mutate(() => quickExcludeResidentialDomain(domain), {
        id: 'save-fixed-ip',
        errorNotice: false,
        revalidate: ['getExitRoutes', 'getFixedIpDiagnostics'],
      })
      if (!result.ok) return
      await refreshConfig(result.value, false)
      showNotice.success(
        bi(
          `${domain} 已加入省流排除。没有安全的订阅入口时将阻断新连接。`,
          `${domain} added to residential bypass. New connections are blocked if no safe transit entry exists.`,
        ),
      )
    } catch (err) {
      showNotice.error(
        bi(`操作失败：${errorDetail(err)}`, `Operation failed: ${errorDetail(err)}`),
      )
    } finally {
      setBusyDomain(null)
    }
  }

  return (
    <BasePage
      title={<WorkspaceTabs />}
      header={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<DeleteOutlineRounded fontSize="small" />}
            onClick={() => void handleReset('daily')}
          >
            {bi('清零今日', 'Clear Today')}
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={() => void navigate('/fixed-ip?tab=rules')}
          >
            {bi('管理专线规则', 'Line Rules')}
          </Button>
        </Stack>
      }
    >
      <Stack className="traffic-ledger" spacing={2} sx={{ pb: 3 }}>
        {ledgerError && (
          <Alert severity="warning">
            {bi(
              '无法读取本机流量账本。请检查存储空间与文件权限，原文件将保留。',
              'Could not read local traffic ledger. Check disk space and permissions; original file is preserved.',
            )}
          </Alert>
        )}
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{
            justifyContent: 'space-between',
            alignItems: { xs: 'flex-start', sm: 'center' },
          }}
        >
          <div className="v2-segmented" role="group" aria-label={bi('统计周期', 'Billing period')}>
            <button
              type="button"
              aria-pressed={period === 'daily'}
              onClick={() => setPeriod('daily')}
            >
              {bi('今日', 'Today')} ({ledger?.today ?? '-'})
            </button>
            <button
              type="button"
              aria-pressed={period === 'monthly'}
              onClick={() => setPeriod('monthly')}
            >
              {bi('本月', 'This Month')} ({ledger?.month ?? '-'})
            </button>
          </div>

          <span className="v2-badge v2-badge-cobalt">
            {bi('每 5 秒刷新 · 记录保存在本机', 'Refreshes every 5s · Stored locally')}
          </span>
        </Stack>

        <div className="v2-kpi-grid">
          <div className="v2-kpi-card">
            <div className="v2-kpi-label">
              <span>{bi('固定住宅 IP 流量', 'Static Residential IP Traffic')}</span>
              <span className="v2-badge v2-badge-emerald">{resPct}%</span>
            </div>
            <div className="v2-kpi-value">{formatBytes(resBytes)}</div>
          </div>

          <div className="v2-kpi-card">
            <div className="v2-kpi-label">
              <span>{bi('机场代理流量', 'Subscription Proxy Traffic')}</span>
              <span className="v2-badge v2-badge-cobalt">{airportPct}%</span>
            </div>
            <div className="v2-kpi-value">{formatBytes(airportBytes)}</div>
          </div>

          <div className="v2-kpi-card">
            <div className="v2-kpi-label">
              <span>{bi('本地直连 & 规则拦截', 'Direct & Blocked')}</span>
              <span className="v2-badge v2-badge-rose">
                {bi(
                  `拦截 ${activeBuckets?.rejectedCount ?? 0} 次`,
                  `${activeBuckets?.rejectedCount ?? 0} blocked`,
                )}
              </span>
            </div>
            <div className="v2-kpi-value">{formatBytes(directBytes)}</div>
          </div>
        </div>

        <Card variant="outlined">
          <CardContent>
            <Stack spacing={2}>
              <div className="ledger-totals">
                <strong>
                  {bi('总流量', 'Total')} {formatBytes(totalBytes)}
                </strong>
                <span>
                  {bi(
                    `当前内部中转 ${formatBytes(internalBytes)} · 不计入总量`,
                    `Internal transit ${formatBytes(internalBytes)} · excluded from total`,
                  )}
                </span>
                <span>
                  {bi(
                    `规则拦截（REJECT） ${activeBuckets?.rejectedCount ?? 0} 次`,
                    `Rule blocks (REJECT): ${activeBuckets?.rejectedCount ?? 0}`,
                  )}
                </span>
              </div>
              <div className="ledger-table">
                <table aria-label={bi('按出口统计流量', 'Traffic breakdown by outbound')}>
                  <thead>
                    <tr>
                      <th>{bi('出口', 'Channel')}</th>
                      <th>{bi('上传', 'Upload')}</th>
                      <th>{bi('下载', 'Download')}</th>
                      <th>{bi('流量合计', 'Total')}</th>
                      <th>{bi('占比', 'Share')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      {
                        name: bi('固定住宅 IP', 'Static Residential IP'),
                        traffic: activeBuckets?.residential,
                        total: resBytes,
                        percent: resPct,
                      },
                      {
                        name: bi('机场代理', 'Subscription Proxy'),
                        traffic: activeBuckets?.airport,
                        total: airportBytes,
                        percent: airportPct,
                      },
                      {
                        name: bi('本地直连', 'Direct'),
                        traffic: activeBuckets?.direct,
                        total: directBytes,
                        percent: directPct,
                      },
                    ].map(({ name, traffic, total, percent }) => (
                      <tr key={name}>
                        <th scope="row">{name}</th>
                        <td>{formatBytes(traffic?.upload ?? 0)}</td>
                        <td>{formatBytes(traffic?.download ?? 0)}</td>
                        <td>
                          <strong>{formatBytes(total)}</strong>
                        </td>
                        <td>
                          <div className="ledger-share">
                            <span aria-hidden="true">
                              <i style={{ width: percent + '%' }} />
                            </span>
                            {percent}%
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                sx={{
                  alignItems: { xs: 'stretch', sm: 'center' },
                  justifyContent: 'space-between',
                }}
              >
                <Box sx={{ flex: 1 }}>
                  <Stack
                    direction="row"
                    sx={{ justifyContent: 'space-between', mb: 0.5 }}
                  >
                    <Typography variant="caption" sx={{ fontWeight: 600 }}>
                      {bi('本月住宅流量预算：', 'Monthly Residential Budget: ')}
                      {formatBytes(monthlyResBytes)} /{' '}
                      {limitMb > 0
                        ? `${(limitMb / 1024).toFixed(2)} GB`
                        : bi('不限', 'Unlimited')}
                    </Typography>
                    <Typography
                      variant="caption"
                      color={
                        budgetRatio >= 100
                          ? 'error.main'
                          : budgetRatio >= 80
                            ? 'warning.main'
                            : 'text.secondary'
                      }
                      sx={{ fontWeight: 600 }}
                    >
                      {limitMb > 0
                        ? `${budgetRatio.toFixed(1)}%`
                        : bi('未设上限', 'No Limit')}
                    </Typography>
                  </Stack>
                  {limitMb > 0 && (
                    <LinearProgress
                      variant="determinate"
                      value={budgetRatio}
                      color={
                        budgetRatio >= 100
                          ? 'error'
                          : budgetRatio >= 80
                            ? 'warning'
                            : 'primary'
                      }
                      sx={{ height: 7, borderRadius: 4 }}
                    />
                  )}
                </Box>

                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'center' }}
                >
                  <TextField
                    size="small"
                    type="number"
                    label={bi('月度预算 (MB)', 'Budget (MB)')}
                    value={budgetInput ?? String(limitMb)}
                    onChange={(e) => setBudgetInput(e.target.value)}
                    sx={{ width: 130 }}
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={savingBudget}
                    onClick={() => void handleSaveBudget()}
                  >
                    {bi('保存预算', 'Save')}
                  </Button>
                </Stack>
              </Stack>

              {groupRows.length > 0 && (
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ flexWrap: 'wrap' }}
                >
                  {groupRows.map((row) => (
                    <Chip
                      key={row.name}
                      size="small"
                      variant="outlined"
                      color="primary"
                      label={`${row.name}: ${formatBytes(row.total)}`}
                    />
                  ))}
                </Stack>
              )}
            </Stack>
          </CardContent>
        </Card>

        <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardContent>
            <Stack
              direction="row"
              spacing={1}
              sx={{
                justifyContent: 'space-between',
                alignItems: 'center',
                mb: 1.5,
              }}
            >
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center' }}
              >
                <SecurityRounded fontSize="small" color="primary" />
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {bi(
                    '专线规则 · 当前应用与域名连接',
                    'Line Rules · Active Protected Connections',
                  )}
                </Typography>
              </Stack>
              <Chip
                size="small"
                color={
                  leakedCount > 0
                    ? 'error'
                    : backupCount
                      ? 'warning'
                      : 'default'
                }
                label={
                  leakedCount > 0
                    ? bi(
                        `${leakedCount} 条连接未命中指定专线`,
                        `${leakedCount} connection(s) missed line`,
                      )
                    : backupCount
                      ? bi(
                          `${backupCount} 条连接已切换到指定备用专线`,
                          `${backupCount} on backup line`,
                        )
                      : !config?.enabled
                        ? bi('专线已暂停', 'Fixed IP Paused')
                        : auditItems.length
                          ? bi('未发现偏离', 'No Deviations')
                          : bi('等待连接', 'Waiting for Connections')
                }
              />
            </Stack>

            {auditItems.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {bi(
                  '暂无匹配所选应用或域名的活动连接。内部中转不计入应用流量。',
                  'No active connections match protected apps or domains. Internal transit is excluded.',
                )}
              </Typography>
            ) : (
              <Stack spacing={1}>
                {auditItems.map((item) => {
                  const isLeaked = item.unexpected
                  return (
                    <Box
                      key={item.id}
                      sx={(theme) => ({
                        p: 1.25,
                        borderRadius: 1.5,
                        border: `1px solid ${
                          isLeaked
                            ? alpha(theme.palette.error.main, 0.45)
                            : theme.palette.divider
                        }`,
                        bgcolor: isLeaked
                          ? alpha(theme.palette.error.main, 0.05)
                          : 'transparent',
                      })}
                    >
                      <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        sx={{
                          justifyContent: 'space-between',
                          alignItems: { xs: 'flex-start', sm: 'center' },
                        }}
                      >
                        <Stack
                          direction="row"
                          spacing={1}
                          useFlexGap
                          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                        >
                          {isLeaked ? (
                            <WarningAmberRounded
                              fontSize="small"
                              color="error"
                            />
                          ) : item.backup ? (
                            <WarningAmberRounded
                              fontSize="small"
                              color="warning"
                            />
                          ) : item.lane === 'reject' ? (
                            <BlockRounded fontSize="small" color="warning" />
                          ) : (
                            <CheckCircleOutlineRounded
                              fontSize="small"
                              color="success"
                            />
                          )}
                          <Typography
                            variant="body2"
                            sx={{
                              fontWeight: 600,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {item.host} {item.count > 1 && ' × ' + item.count}
                          </Typography>
                          <Chip
                            size="small"
                            label={item.family}
                            sx={{ height: 20, fontSize: 11 }}
                          />
                          <Typography variant="caption" color="text.secondary">
                            {bi('进程：', 'Process: ')}
                            {item.process} · {bi('链路：', 'Chain: ')}
                            {item.chainSummary}
                          </Typography>
                        </Stack>

                        {isLeaked ? (
                          <Button
                            size="small"
                            variant="contained"
                            color="error"
                            onClick={() =>
                              void navigate('/?view=apps', {
                                state: { processName: item.process },
                              })
                            }
                          >
                            {bi('检查分流', 'Inspect Route')}
                          </Button>
                        ) : (
                          <Chip
                            size="small"
                            color={
                              item.lane === 'reject' || item.backup
                                ? 'warning'
                                : 'success'
                            }
                            variant="outlined"
                            label={
                              item.lane === 'reject'
                                ? bi('已拦截，无出口', 'Blocked (No Exit)')
                                : item.backup
                                  ? bi('已切至备用 · ', 'Backup · ') + item.backup
                                  : bi('已命中专线', 'Hit Line')
                            }
                          />
                        )}
                      </Stack>
                    </Box>
                  )
                })}
              </Stack>
            )}
          </CardContent>
        </Card>

        <Grid container spacing={2}>
          <Grid size={{ xs: 12, md: 7 }}>
            <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
              <CardContent>
                <Typography
                  variant="subtitle1"
                  sx={{ fontWeight: 600, mb: 0.5 }}
                >
                  {bi('住宅流量 · 域名', 'Residential Traffic · Domains')}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mb: 1.5 }}
                >
                  {bi(
                    '用量最高的 15 个域名。独立端口和进程绑定优先于省流排除。命中排除规则的新连接改用主专线的订阅入口，无安全入口时阻断。',
                    'Top 15 domains. Dedicated ports and process bindings take priority over exclusions. New connections matching an exclusion use the main transit entry or are blocked if no safe entry exists.',
                  )}
                </Typography>

                {topDomains.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {bi('暂无住宅域名消耗记录', 'No residential domain usage recorded yet')}
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {topDomains.map(([domain, bytes]) => (
                      <Stack
                        key={domain}
                        direction="row"
                        spacing={1}
                        sx={{
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          py: 0.5,
                          borderBottom: 1,
                          borderColor: 'divider',
                        }}
                      >
                        <Typography
                          variant="body2"
                          noWrap
                          sx={{ fontVariantNumeric: 'tabular-nums', flex: 1 }}
                        >
                          {domain}
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                            flexShrink: 0,
                          }}
                        >
                          {formatBytes(bytes ?? 0)}
                        </Typography>
                        <Tooltip
                          title={bi(
                            '此域名及子域名将绕过住宅代理。没有安全的订阅入口时会阻断连接。',
                            'Bypass residential IP for this domain and subdomains (blocks if no safe transit entry exists).',
                          )}
                        >
                          <Button
                            size="small"
                            variant="text"
                            color="warning"
                            startIcon={
                              <RemoveCircleOutlineRounded fontSize="small" />
                            }
                            disabled={busyDomain !== null || !config?.enabled}
                            onClick={() => void handleExcludeDomain(domain)}
                          >
                            {busyDomain === domain
                              ? bi('处理中', 'Working…')
                              : bi('排除住宅', 'Bypass')}
                          </Button>
                        </Tooltip>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </CardContent>
            </Card>
          </Grid>

          <Grid size={{ xs: 12, md: 5 }}>
            <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
              <CardContent>
                <Typography
                  variant="subtitle1"
                  sx={{ fontWeight: 600, mb: 0.5 }}
                >
                  {bi('住宅流量 · 应用', 'Residential Traffic · Apps')}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mb: 1.5 }}
                >
                  {bi(
                    '按进程统计，显示用量最高的 10 项。',
                    'Top 10 processes by residential IP volume.',
                  )}
                </Typography>

                {topProcesses.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {bi('暂无进程消耗记录', 'No process usage recorded yet')}
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {topProcesses.map(([proc, bytes]) => (
                      <Stack
                        key={proc}
                        direction="row"
                        spacing={1}
                        sx={{
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          py: 0.5,
                          borderBottom: 1,
                          borderColor: 'divider',
                        }}
                      >
                        <Typography
                          variant="body2"
                          noWrap
                          sx={{ fontVariantNumeric: 'tabular-nums', flex: 1 }}
                        >
                          {proc}
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {formatBytes(bytes ?? 0)}
                        </Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </CardContent>
            </Card>
          </Grid>
        </Grid>

        <LineHealthPanel config={config} />
        <ResourceAssetsPanel
          config={config}
          onCompareProviders={(kind) => void navigate(`/resources?cat=${kind}`)}
        />
      </Stack>
    </BasePage>
  )
}

export default TrafficLedgerPage
