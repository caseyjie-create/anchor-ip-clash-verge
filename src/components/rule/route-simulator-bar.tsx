import { AltRouteRounded, SearchRounded } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import {
  type RouteSimulationResult,
  simulateFixedIpRoute,
} from '@/services/cmds'

const OUTCOME_META: Record<
  string,
  {
    label: string
    color: 'success' | 'error' | 'warning' | 'info' | 'default'
  }
> = {
  fixed_ip: { label: '命中固定专线', color: 'success' },
  paused_lock: { label: '专线已锁定暂停 (REJECT)', color: 'error' },
  proxy: { label: '普通代理出口', color: 'info' },
  direct: { label: '本机直连 (DIRECT)', color: 'warning' },
  reject: { label: '规则拦截 (REJECT)', color: 'error' },
  unknown: { label: '未识别出口', color: 'default' },
}

export function RouteSimulatorBar() {
  const [host, setHost] = useState('')
  const [processName, setProcessName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RouteSimulationResult | null>(null)

  const runSimulation = async () => {
    const trimmedHost = host.trim()
    const trimmedProc = processName.trim()
    if (!trimmedHost && !trimmedProc) {
      setError(
        '请输入要测试的域名/网址或应用进程名（如 chatgpt.com / chrome.exe）',
      )
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await simulateFixedIpRoute({
        host: trimmedHost || 'example.com',
        processName: trimmedProc || null,
      })
      setResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const meta = result
    ? (OUTCOME_META[result.outcome] ?? OUTCOME_META.unknown)
    : null

  return (
    <Box
      className="v2-surface-card"
      sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1.25 }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}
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
          placeholder="访问域名或网址（如 chatgpt.com / api.anthropic.com）"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runSimulation()
          }}
          sx={{ flex: 2, minWidth: 200 }}
        />
        <TextField
          size="small"
          placeholder="应用进程名（可选，如 chrome.exe / claude.exe）"
          value={processName}
          onChange={(e) => setProcessName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runSimulation()
          }}
          sx={{ flex: 1.2, minWidth: 170 }}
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

      {error && (
        <Alert severity="warning" sx={{ py: 0.25 }}>
          {error}
        </Alert>
      )}

      {result && meta && (
        <Box
          sx={{
            p: 1.25,
            borderRadius: 1.5,
            border: '1px solid var(--v2-border, var(--divider-color))',
            bgcolor: 'action.hover',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.75,
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <Chip size="small" color={meta.color} label={meta.label} />
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {result.lineName
                ? `${result.lineName}（${result.targetGroup}）`
                : result.targetGroup}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              模式：{result.mode.toUpperCase()}
              {result.matchedRule
                ? ` · 命中第 ${result.matchedRuleIndex ?? '-'} 条：${result.matchedRule}`
                : ' · 未命中显式规则'}
            </Typography>
          </Stack>

          {result.hopSummary.length > 0 && (
            <Typography variant="caption" color="text.secondary">
              链路路径：{result.hopSummary.join(' → ')}
            </Typography>
          )}

          {result.warnings.map((warn) => (
            <Alert key={warn} severity="warning" sx={{ py: 0.15 }}>
              {warn}
            </Alert>
          ))}

          {result.conflicts.length > 0 && (
            <Box sx={{ mt: 0.25 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 600 }}
              >
                较低优先级同时匹配的规则（存在规则覆盖，共{' '}
                {result.conflicts.length} 条）：
              </Typography>
              <Stack spacing={0.25} sx={{ mt: 0.25 }}>
                {result.conflicts.slice(0, 4).map((c) => (
                  <Typography
                    key={`${c.ruleIndex}-${c.rule}`}
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontFamily: 'monospace' }}
                  >
                    #{c.ruleIndex} {c.rule}
                    {c.lineName ? `（${c.lineName}）` : ''}
                  </Typography>
                ))}
              </Stack>
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}
