import { Button, Typography } from '@mui/material'
import { useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import {
  probeAiSocialAccess,
  type AiSocialProbeResult,
  type ProbeStatus,
} from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'

export const AiSocialProbeCard = () => {
  const bi = useBi()
  const [testing, setTesting] = useState(false)
  const [results, setResults] = useState<AiSocialProbeResult[]>([])

  const statusMeta = (
    status: ProbeStatus,
  ): { label: string; color: 'success' | 'warning' | 'error' } => {
    switch (status) {
      case 'available':
        return { label: bi('可用', 'Available'), color: 'success' }
      case 'challenged':
        return { label: bi('触发验证', 'Challenged'), color: 'warning' }
      case 'blocked':
        return { label: bi('受限/拦截', 'Blocked'), color: 'error' }
      default:
        return { label: bi('连接失败', 'Failed'), color: 'error' }
    }
  }

  const handleRun = async () => {
    setTesting(true)
    try {
      const items = await probeAiSocialAccess()
      setResults(items)
      const okCount = items.filter((i) => i.status === 'available').length
      showNotice.success(
        bi(
          `AI & 社媒专项检测完成：${okCount}/${items.length} 项正常可用`,
          `AI & Social probe finished: ${okCount}/${items.length} available`,
        ),
      )
    } catch (err) {
      showNotice.error(
        bi(`专项检测失败：${errorDetail(err)}`, `Probe failed: ${errorDetail(err)}`),
      )
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <div className="test-heading">
        <div>
          <h2>{bi('AI 与社媒访问', 'AI & Social Access')}</h2>
          <p>
            {bi(
              '需先开启并保存固定专线。测试使用当前分流规则，各服务可能走不同出口。',
              'Requires a saved, enabled Fixed IP line. Probes follow active routing rules, so targets may use different exits.',
            )}
          </p>
        </div>
        <Button
          size="small"
          variant="outlined"
          loading={testing}
          onClick={() => void handleRun()}
        >
          {testing
            ? bi('正在测试', 'Testing…')
            : bi('测试 AI 与社媒', 'Test AI & Social')}
        </Button>
      </div>
      {results.length === 0 ? (
        <p className="test-targets">
          {bi(
            'ChatGPT、OpenAI API、Claude、Gemini、X、TikTok、Instagram 与 Cloudflare',
            'ChatGPT, OpenAI API, Claude, Gemini, X, TikTok, Instagram, and Cloudflare',
          )}
        </p>
      ) : (
        <div className="test-results">
          <table aria-label={bi('AI 与社媒测试结果', 'AI & Social probe results')}>
            <thead>
              <tr>
                <th>{bi('服务', 'Service')}</th>
                <th>{bi('状态', 'Status')}</th>
                <th>{bi('地区', 'Region')}</th>
                <th>{bi('延迟', 'Latency')}</th>
                <th>{bi('详情', 'Details')}</th>
              </tr>
            </thead>
            <tbody>
              {results.map((item) => {
                const meta = statusMeta(item.status)
                return (
                  <tr key={item.id}>
                    <th scope="row">{item.name}</th>
                    <td>
                      <Typography
                        component="span"
                        sx={{
                          fontSize: 'inherit',
                          color: meta.color + '.main',
                        }}
                      >
                        {meta.label}
                      </Typography>
                    </td>
                    <td>{item.region || '—'}</td>
                    <td>
                      {item.latencyMs === null ? '—' : item.latencyMs + ' ms'}
                    </td>
                    <td>{item.detail}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
