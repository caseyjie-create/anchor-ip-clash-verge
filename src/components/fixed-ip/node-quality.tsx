import { Button, Stack, Typography } from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import delayManager from '@/services/delay'
import type { ProxyViewV1 } from '@/types/proxy-view'
import { displayRegionLabel, matchesRegion } from '@/utils/proxy-region'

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
  const biLocal = useBi()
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
          ? biLocal(
              `当前范围没有可直接绑定的${region}节点，请更改筛选或策略组。`,
              `No pinnable ${displayRegionLabel(region)} nodes in scope; adjust region filter or group.`,
            )
          : biLocal(
              '没有可固定的订阅节点，请使用地区优选。',
              'No pinnable subscription nodes; use Auto Region Pool.',
            )}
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
  const biLocal = useBi()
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
          ? biLocal(
              `停止评估 · ${tested}/${nodes.length}`,
              `Stop Benchmark · ${tested}/${nodes.length}`,
            )
          : biLocal(
              `评估入口节点 · ${nodes.length} 个`,
              `Benchmark ${nodes.length} Transit Node(s)`,
            )}
      </Button>
      <Typography variant="caption" color="text.secondary">
        {biLocal(
          '每个节点访问测速地址 3 次，按成功次数、延迟和波动排序。点选后将固定该节点，应用时生效。',
          'Tests each node 3 times and ranks by success count, median latency, and jitter. Clicking a node pins it in your draft.',
        )}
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
            <span className="route-tag positive">
              {biLocal('优选', 'Best')}
            </span>
          )}
          <span
            className={
              s.successes === 3 ? 'route-tag positive' : 'route-tag caution'
            }
          >
            {biLocal(`${s.successes}/3 成功`, `${s.successes}/3 OK`)}
          </span>
          <span className="route-tag neutral">{s.median} ms</span>
          <span className="route-tag neutral">
            {biLocal(`波动 ${s.spread} ms`, `Jitter ${s.spread} ms`)}
          </span>
          {target === s.name
            ? biLocal('当前', 'Active')
            : biLocal('选用', 'Select')}
        </Button>
      ))}
      {!running && tested > 0 && !scores.length && (
        <Typography variant="caption">
          {biLocal(
            '没有可用节点，请检查订阅或网络。',
            'No reachable nodes found; check your subscription or network.',
          )}
        </Typography>
      )}
    </Stack>
  )
}
