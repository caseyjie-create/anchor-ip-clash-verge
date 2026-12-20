import { Button, Stack, Typography } from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import delayManager from '@/services/delay'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { matchesRegion } from '@/utils/proxy-region'

import {
  firstHopGroup,
  firstHopNode,
  poolMatches,
  type RegionChoice,
} from './first-hop-options'

type Score = { name: string; successes: number; median: number; spread: number }

export const NodeQuality = ({
  view,
  region,
  pool,
  target,
  choose,
}: {
  view: ProxyViewV1
  region: string
  pool?: RegionChoice[]
  target: string
  choose: (name: string) => void
}) => {
  const group = view.groups.find((g) => firstHopGroup(g) && g.name === target)
  const members = new Set<string>()
  const visited = new Set<string>()
  const pending = group ? [group] : []
  while (pending.length) {
    const current = pending.pop()
    if (!current || visited.has(current.name)) continue
    visited.add(current.name)
    for (const member of current.members) {
      if (member.kind === 'node') members.add(member.recordId)
      if (member.kind === 'group') {
        const nested = view.groups.find((g) => g.name === member.name)
        if (nested) pending.push(nested)
      }
    }
  }
  const nodes = Object.values(view.records).filter(
    (node) =>
      firstHopNode(node) &&
      (pool && !region
        ? poolMatches(pool, node.name)
        : matchesRegion(node.name, region)) &&
      (!group || members.has(node.recordId)),
  )
  if (!nodes.length)
    return (
      <Typography variant="caption" color="text.secondary">
        {region
          ? `当前范围没有可直接绑定的${region}节点，请更改筛选或策略组。`
          : '没有可固定的订阅节点，请使用地区优选。'}
      </Typography>
    )

  const names = nodes.map((node) => node.name)
  return (
    <QualityResults
      key={JSON.stringify([target, names])}
      nodes={names}
      target={target}
      choose={choose}
    />
  )
}

const QualityResults = ({
  nodes,
  target,
  choose,
}: {
  nodes: string[]
  target: string
  choose: (name: string) => void
}) => {
  const [scores, setScores] = useState<Score[]>([])
  const [running, setRunning] = useState(false)
  const [tested, setTested] = useState(0)
  const generationRef = useRef(0)
  useEffect(
    () => () => {
      generationRef.current++
    },
    [],
  )
  const evaluate = async () => {
    const run = ++generationRef.current
    setRunning(true)
    setScores([])
    setTested(0)
    const url = delayManager.getUrl(target)
    let cursor = 0
    const worker = async () => {
      while (cursor < nodes.length && generationRef.current === run) {
        const name = nodes[cursor++]
        const samples: number[] = []
        for (let i = 0; i < 3; i++) {
          const result = await delayManager
            .unifiedDelayCheck(name, url, 4000)
            .catch(() => null)
          if (generationRef.current !== run) return
          if (result && result.delay > 0 && result.delay < 4000)
            samples.push(result.delay)
        }
        setTested((n) => n + 1)
        if (!samples.length) continue
        samples.sort((a, b) => a - b)
        const score = {
          name,
          successes: samples.length,
          median:
            (samples[Math.floor((samples.length - 1) / 2)] +
              samples[Math.floor(samples.length / 2)]) /
            2,
          spread: samples[samples.length - 1] - samples[0],
        }
        setScores((prev) =>
          [...prev, score]
            .sort(
              (a, b) =>
                b.successes - a.successes ||
                a.median - b.median ||
                a.spread - b.spread,
            )
            .slice(0, 3),
        )
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, nodes.length) }, worker))
    if (generationRef.current === run) setRunning(false)
  }
  return (
    <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
      <Button
        size="small"
        variant="outlined"
        onClick={() => {
          if (running) {
            generationRef.current++
            setRunning(false)
          } else void evaluate()
        }}
      >
        {running
          ? `停止评估 · ${tested}/${nodes.length}`
          : `评估入口节点 · ${nodes.length} 个`}
      </Button>
      <Typography variant="caption" color="text.secondary">
        每个节点访问测速地址 3
        次，按成功次数、延迟和波动排序。点选后将固定该节点，应用时生效。
      </Typography>
      {scores.map((s, index) => (
        <Button
          size="small"
          key={s.name}
          onClick={() => choose(s.name)}
          sx={{
            width: '100%',
            gap: 1,
            textTransform: 'none',
            flexWrap: 'wrap',
            justifyContent: 'flex-start',
          }}
        >
          <span
            style={{
              flex: '1 1 130px',
              textAlign: 'left',
              overflowWrap: 'anywhere',
            }}
          >
            {s.name}
          </span>
          {!running && index === 0 && s.successes === 3 && (
            <span className="route-tag positive">优选</span>
          )}
          <span
            className={
              s.successes === 3 ? 'route-tag positive' : 'route-tag caution'
            }
          >
            {s.successes}/3 成功
          </span>
          <span className="route-tag neutral">{s.median} ms</span>
          <span className="route-tag neutral">波动 {s.spread} ms</span>
          {target === s.name ? '当前' : '选用'}
        </Button>
      ))}
      {!running && tested > 0 && !scores.length && (
        <Typography variant="caption">
          没有可用节点，请检查订阅或网络。
        </Typography>
      )}
    </Stack>
  )
}
