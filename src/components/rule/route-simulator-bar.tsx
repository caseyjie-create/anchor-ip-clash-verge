import {
  AltRouteRounded,
  ArrowForwardRounded,
  SearchRounded,
} from '@mui/icons-material'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { Fragment, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'

import {
  getFixedIpConfig,
  type RouteSimulationResult,
  simulateFixedIpRoute,
} from '@/services/cmds'
import { configuredLines } from '@/utils/connection-route'

const OUTCOME_META: Record<string, { label: string; badge: string }> = {
  fixed_ip: { label: '命中固定专线', badge: 'v2-badge v2-badge-emerald' },
  paused_lock: {
    label: '专线锁定暂停 (REJECT)',
    badge: 'v2-badge v2-badge-rose',
  },
  proxy: { label: '普通代理出口', badge: 'v2-badge v2-badge-cobalt' },
  direct: { label: '本机直连 (DIRECT)', badge: 'v2-badge v2-badge-amber' },
  reject: { label: '规则拦截 (REJECT)', badge: 'v2-badge v2-badge-rose' },
  unknown: { label: '未识别出口', badge: 'v2-badge v2-badge-cobalt' },
}

const SAMPLE_HOSTS = [
  'api.anthropic.com',
  'chatgpt.com',
  'github.com',
  'youtube.com',
] as const

export function RouteSimulatorBar() {
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig, {
    revalidateOnFocus: false,
  })
  const boundProcesses = useMemo(() => {
    const set = new Set<string>()
    for (const line of configuredLines(config)) {
      for (const proc of line.processNames) {
        if (proc.trim()) set.add(proc.trim())
      }
    }
    return Array.from(set).sort()
  }, [config])

  const [host, setHost] = useState('')
  const [processName, setProcessName] = useState('')
  const [procPopupOpen, setProcPopupOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RouteSimulationResult | null>(null)
  const [queriedTarget, setQueriedTarget] = useState<{
    host: string
    processName: string
  } | null>(null)
  const requestSeqRef = useRef(0)

  const invalidateStaleResult = () => {
    requestSeqRef.current += 1
    setLoading(false)
    setResult(null)
    setQueriedTarget(null)
    setError(null)
  }

  const runSimulation = async (overrideHost?: string, overrideProc?: string) => {
    const trimmedHost = (overrideHost ?? host).trim()
    const trimmedProc = (overrideProc ?? processName).trim()
    if (!trimmedHost && !trimmedProc) {
      invalidateStaleResult()
      setError(
        '请输入要测试的域名/网址或应用进程名（如 chatgpt.com / chrome.exe）',
      )
      return
    }
    const seq = ++requestSeqRef.current
    const effectiveHost = trimmedHost || 'example.com'
    setLoading(true)
    setError(null)
    setResult(null)
    setQueriedTarget(null)
    try {
      const res = await simulateFixedIpRoute({
        host: effectiveHost,
        processName: trimmedProc || null,
      })
      if (seq !== requestSeqRef.current) return
      setResult(res)
      setQueriedTarget({ host: effectiveHost, processName: trimmedProc })
    } catch (err) {
      if (seq !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false)
      }
    }
  }

  const meta = result
    ? (OUTCOME_META[result.outcome] ?? OUTCOME_META.unknown)
    : null

  return (
    <Box
      className="v2-surface-card"
      sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1.15 }}
    >
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={1}
        sx={{ alignItems: { xs: 'stretch', md: 'center' } }}
      >
        <Stack
          direction="row"
          spacing={0.75}
          sx={{ alignItems: 'center', mr: 0.5 }}
        >
          <AltRouteRounded fontSize="small" color="primary" />
          <Typography variant="subtitle2" noWrap sx={{ fontWeight: 700 }}>
            查询怎么走
          </Typography>
        </Stack>
        <TextField
          size="small"
          placeholder="输入域名或网址（如 chatgpt.com / api.anthropic.com）"
          value={host}
          onChange={(e) => {
            setHost(e.target.value)
            invalidateStaleResult()
          }}
          onKeyDown={(e) => {
            if (e.defaultPrevented || e.nativeEvent.isComposing) return
            if (e.key === 'Enter') void runSimulation()
          }}
          sx={{ flex: 2, minWidth: 200 }}
        />
        <Autocomplete
          freeSolo
          size="small"
          open={procPopupOpen}
          onOpen={() => setProcPopupOpen(true)}
          onClose={() => setProcPopupOpen(false)}
          options={boundProcesses}
          inputValue={processName}
          onInputChange={(_, val) => {
            setProcessName(val)
            invalidateStaleResult()
          }}
          sx={{ flex: 1.25, minWidth: 180 }}
          renderInput={(params) => (
            <TextField
              {...params}
              placeholder={
                boundProcesses.length
                  ? '选择或输入进程（如 chrome.exe）'
                  : '应用进程名（可选）'
              }
              onKeyDown={(e) => {
                if (
                  procPopupOpen ||
                  e.defaultPrevented ||
                  e.nativeEvent.isComposing
                ) {
                  return
                }
                if (e.key === 'Enter') void runSimulation()
              }}
            />
          )}
        />
        <Button
          variant="contained"
          size="small"
          startIcon={<SearchRounded />}
          disabled={loading}
          onClick={() => void runSimulation()}
          sx={{ whiteSpace: 'nowrap', px: 2 }}
        >
          {loading ? '推演中…' : '模拟分流'}
        </Button>
      </Stack>

      <div className="v2-sim-quick">
        <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25 }}>
          快捷测试：
        </Typography>
        {SAMPLE_HOSTS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="v2-sim-pill"
            onClick={() => {
              setHost(sample)
              void runSimulation(sample, processName)
            }}
          >
            {sample}
          </button>
        ))}
      </div>

      {error && (
        <Alert severity="warning" sx={{ py: 0.25 }}>
          {error}
        </Alert>
      )}

      {result && meta && queriedTarget && (
        <div className="v2-sim-result">
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mb: 0.25 }}
          >
            本次推演对象：
            <strong style={{ fontFamily: 'Consolas, monospace' }}>
              {queriedTarget.host}
            </strong>
            {queriedTarget.processName
              ? ` · 进程 ${queriedTarget.processName}`
              : '（未指定进程）'}
          </Typography>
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
            <Stack
              direction="row"
              spacing={0.85}
              useFlexGap
              sx={{ alignItems: 'center', flexWrap: 'wrap' }}
            >
              <span className={meta.badge}>{meta.label}</span>
              <Typography variant="body2" sx={{ fontWeight: 750 }}>
                {result.lineName
                  ? `${result.lineName}（${result.targetGroup}）`
                  : result.targetGroup}
              </Typography>
              <span className="v2-badge v2-badge-cyan">
                {result.mode.toUpperCase()}
              </span>
            </Stack>
            {result.matchedRule && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontFamily: 'Consolas, monospace' }}
              >
                #{result.matchedRuleIndex ?? '-'} {result.matchedRule}
              </Typography>
            )}
          </Stack>

          {(result.hopSummary ?? []).length > 0 && (
            <div className="v2-sim-hops">
              <span>推演链路</span>
              {(result.hopSummary ?? []).map((hop, idx) => (
                <Fragment key={hop}>
                  {idx > 0 && <ArrowForwardRounded sx={{ fontSize: 13 }} />}
                  <span className="v2-sim-hop-node">{hop}</span>
                </Fragment>
              ))}
            </div>
          )}

          {(result.warnings ?? []).map((warn) => (
            <Alert key={warn} severity="warning" sx={{ py: 0.15 }}>
              {warn}
            </Alert>
          ))}

          {(result.conflicts ?? []).length > 0 && (
            <Box sx={{ pt: 0.25 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 650 }}
              >
                较低优先级同时匹配的规则（存在覆盖，共{' '}
                {(result.conflicts ?? []).length} 条）：
              </Typography>
              <Stack spacing={0.25} sx={{ mt: 0.35 }}>
                {(result.conflicts ?? []).slice(0, 4).map((c) => (
                  <Typography
                    key={`${c.ruleIndex}-${c.rule}`}
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontFamily: 'Consolas, monospace' }}
                  >
                    #{c.ruleIndex} {c.rule}
                    {c.lineName ? `（${c.lineName}）` : ''}
                  </Typography>
                ))}
              </Stack>
            </Box>
          )}
        </div>
      )}
    </Box>
  )
}
