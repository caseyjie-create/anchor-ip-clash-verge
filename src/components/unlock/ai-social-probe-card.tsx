import { Button, Typography } from '@mui/material'
import { useState } from 'react'

import {
  probeAiSocialAccess,
  type AiSocialProbeResult,
  type ProbeStatus,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

const statusMeta = (
  status: ProbeStatus,
): { label: string; color: 'success' | 'warning' | 'error' } => {
  switch (status) {
    case 'available':
      return { label: '可用', color: 'success' }
    case 'challenged':
      return { label: '触发验证', color: 'warning' }
    case 'blocked':
      return { label: '受限/拦截', color: 'error' }
    default:
      return { label: '连接失败', color: 'error' }
  }
}

export const AiSocialProbeCard = () => {
  const [testing, setTesting] = useState(false)
  const [results, setResults] = useState<AiSocialProbeResult[]>([])

  const handleRun = async () => {
    setTesting(true)
    try {
      const items = await probeAiSocialAccess()
      setResults(items)
      const okCount = items.filter((i) => i.status === 'available').length
      showNotice.success(
        `AI & 社媒专项检测完成：${okCount}/${items.length} 项正常可用`,
      )
    } catch (err) {
      const detail =
        typeof err === 'object' && err !== null && 'detail' in err
          ? String((err as { detail: unknown }).detail)
          : String(err)
      showNotice.error(`专项检测失败：${detail}`)
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <div className="test-heading">
        <div>
          <h2>AI 与社媒访问</h2>
          <p>
            需先开启并保存固定专线。测试使用当前分流规则，各服务可能走不同出口。
          </p>
        </div>
        <Button
          size="small"
          variant="outlined"
          loading={testing}
          onClick={() => void handleRun()}
        >
          {testing ? '正在测试' : '测试 AI 与社媒'}
        </Button>
      </div>
      {results.length === 0 ? (
        <p className="test-targets">
          ChatGPT、OpenAI API、Claude、Gemini、X、TikTok、Instagram 与
          Cloudflare
        </p>
      ) : (
        <div className="test-results">
          <table aria-label="AI 与社媒测试结果">
            <thead>
              <tr>
                <th>服务</th>
                <th>状态</th>
                <th>地区</th>
                <th>延迟</th>
                <th>详情</th>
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
