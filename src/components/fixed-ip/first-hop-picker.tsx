import { Autocomplete, Box, MenuItem, TextField } from '@mui/material'
import { useEffect, useMemo, useState } from 'react'

import { nodeHealth } from '@/store/entry-history'
import type { ProxyNodeView, ProxyViewV1 } from '@/types/proxy-view'
import { classifyDelay, compareByDelay } from '@/utils/delay'
import {
  automaticRegion,
  poolLabel,
  proxyRegion,
  regionCode,
} from '@/utils/proxy-region'

import { usePoolHistory } from './first-hop-history'
import {
  autoHopNode,
  duplicateEntryNames,
  entryFromRegions,
  entryRegions,
  firstHopGroup,
  firstHopGroupIssue,
  firstHopIssue,
  firstHopNode,
  memberName,
  poolMatches,
  type EntrySelection,
} from './first-hop-options'
import { EntryHistory, FirstHopPool } from './first-hop-pool'

import './first-hop-picker.scss'

type Method = 'region' | 'node' | 'group'

const methods = [
  ['region', '多地区优选'],
  ['node', '固定一个节点'],
  ['group', '跟随策略组'],
] as const

function collectOptions(view?: ProxyViewV1) {
  const groups = (view?.groups ?? []).filter(firstHopGroup)
  const byRegion = new Map<string, Map<string, ProxyNodeView>>()
  const nodes = new Map<string, { region: string; delay: number }>()
  for (const node of Object.values(view?.records ?? {})) {
    if (!autoHopNode(node)) continue
    const region = automaticRegion(node.name)
    const code = region && regionCode(region)
    if (code) {
      const members = byRegion.get(code) ?? new Map<string, ProxyNodeView>()
      members.set(node.name, node)
      byRegion.set(code, members)
    }
    if (firstHopNode(node))
      nodes.set(node.name, {
        region: region ?? proxyRegion(node.name) ?? '其他',
        delay: node.history.at(-1)?.delay ?? -1,
      })
  }
  const regions = new Map([...byRegion].sort((a, b) => b[1].size - a[1].size))
  const manual = [...new Set([...nodes.values()].map((n) => n.region))]
  return {
    groups,
    nodes,
    regions,
    manual,
    duplicates: duplicateEntryNames(view),
  }
}

interface FirstHopPickerProps {
  demo?: boolean
  view?: ProxyViewV1
  safeGroups?: readonly string[]
  issue?: string
  selection: EntrySelection & { id?: string }
  onChange: (choice: EntrySelection) => void
  onRegionChange?: (label: string) => void
}

export function FirstHopPicker({
  demo = false,
  view,
  safeGroups,
  issue: reportedIssue,
  selection,
  onChange,
  onRegionChange,
}: FirstHopPickerProps) {
  const { firstHopTarget: target } = selection
  const choices = entryRegions(selection)
  const history = usePoolHistory(choices, demo ? null : selection.id)
  const { groups, nodes, regions, manual, duplicates } = useMemo(
    () => collectOptions(view),
    [view],
  )
  const group = groups.find((g) => g.name === target)
  const issue =
    reportedIssue ??
    firstHopIssue({ ...selection, useThreeHop: true }, view, safeGroups)
  const method: Method = choices.length
    ? 'region'
    : group && !issue
      ? 'group'
      : nodes.has(target)
        ? 'node'
        : regions.size
          ? 'region'
          : 'node'
  const [browsing, setBrowsing] = useState<Method>()
  const mode = browsing ?? method
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (mode !== 'region' || demo) return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [mode, demo])
  const [filter, setFilter] = useState('')
  const changeFilter = (label: string) => {
    setFilter(label)
    onRegionChange?.(label)
  }
  const area = manual.includes(filter) ? filter : ''
  const allowedGroups = useMemo(
    () =>
      new Set(
        groups
          .filter((g) => !firstHopGroupIssue(g, safeGroups))
          .map((g) => g.name),
      ),
    [groups, safeGroups],
  )
  const setMode = (next: Method) => {
    if (next === 'region') setNow(Date.now())
    setBrowsing(next)
    if (next !== 'node') changeFilter('')
  }
  const options = useMemo(() => {
    if (mode === 'group')
      return groups
        .map((g) => g.name)
        .sort(
          (a, b) => Number(allowedGroups.has(b)) - Number(allowedGroups.has(a)),
        )
    if (mode === 'region') return []
    return [...nodes]
      .filter(([, node]) => !area || node.region === area)
      .sort((a, b) => compareByDelay(a[1].delay, b[1].delay))
      .map(([name]) => name)
  }, [area, mode, groups, nodes, allowedGroups])
  const member = memberName(view, target)
  const current = history?.current
  const blocked = current && !poolMatches(choices, current)
  const candidates = choices.flatMap((choice) => {
    const entries = regions.get(choice.region)
    return entries
      ? [...entries.values()].filter(
          (node) => !choice.nodes.length || choice.nodes.includes(node.name),
        )
      : []
  })
  const count = candidates.length
  const health = candidates.map((node) =>
    duplicates.has(node.name)
      ? 'untested'
      : nodeHealth(node.history.at(-1), now),
  )
  const failures = health.filter((s) => s === 'timeout' || s === 'error').length
  const passed = health.filter((s) => s === 'measured').length
  const active = health[candidates.findIndex((node) => node.name === current)]
  const warning = blocked || active === 'timeout' || active === 'error'
  const selected =
    !issue && method === mode && options.includes(target) ? target : null
  const pick = (value: string) => {
    if (mode === 'group' && !allowedGroups.has(value)) return
    onChange({
      firstHopTarget: value,
      firstHopRegion: undefined,
      firstHopPool: undefined,
    })
    setBrowsing(undefined)
  }
  const defaultMissing =
    !choices.length && (!target || (target === 'PROXY' && !group))
  const description =
    mode === 'region'
      ? '勾选地区可用全部节点，点击地区名可单独勾选。只在已选范围内自动切换，指定节点按完整名称匹配，改名需重选。'
      : mode === 'node'
        ? '始终通过指定节点。节点更名或失效后，需要重新选择。'
        : '跟随组内选择。含直连、空成员或无法核对来源的组已禁用。'
  return (
    <section className="hop-picker" aria-label="选择订阅入口">
      <div className="hop-method" role="group" aria-label="查找入口">
        {methods.map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hop-description">{description}</p>
      {mode === 'region' && (!!regions.size || !!choices.length) && (
        <FirstHopPool
          regions={regions}
          choices={choices}
          duplicates={duplicates}
          current={blocked ? undefined : current}
          now={demo ? undefined : now}
          onChange={(next) => onChange(entryFromRegions(next))}
        />
      )}
      {mode !== 'region' && (
        <div className="hop-search">
          {mode === 'node' && !!manual.length && (
            <TextField
              select
              size="small"
              label="筛选地区"
              value={area}
              slotProps={{
                inputLabel: { shrink: true },
                select: { displayEmpty: true },
              }}
              onChange={(e) => changeFilter(e.target.value)}
              sx={{ flex: '0 1 150px', minWidth: 118 }}
            >
              <MenuItem value="">全部地区</MenuItem>
              {manual.map((r) => (
                <MenuItem key={r} value={r}>
                  {r}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Autocomplete<string, false, true>
            key={mode + area}
            disableClearable
            size="small"
            sx={{ flex: '1 1 215px', minWidth: 0 }}
            openOnFocus
            selectOnFocus
            options={options}
            value={selected ?? ''}
            getOptionDisabled={(name) =>
              mode === 'group' && !allowedGroups.has(name)
            }
            onChange={(_, name) => pick(name)}
            noOptionsText={
              mode === 'node' && !nodes.size
                ? '没有可固定的节点，请使用地区优选'
                : '没有匹配的选项'
            }
            filterOptions={(items, { inputValue }) => {
              const text = inputValue.trim().toLowerCase()
              const region = /^(?:[a-z]{2}|[\u{1f1e6}-\u{1f1ff}]{2})$/iu.test(
                text,
              )
                ? proxyRegion(text)
                : undefined
              return !text || inputValue === selected
                ? items
                : items.filter((name) => {
                    const label = nodes.get(name)?.region
                    return (
                      name.toLowerCase().includes(text) ||
                      label?.includes(text) ||
                      (!!region && region === label)
                    )
                  })
            }}
            renderOption={({ key, ...props }, name) => {
              const node = nodes.get(name)
              const delay = node?.delay ?? -1
              const status = classifyDelay(delay)
              const detail =
                mode === 'group'
                  ? allowedGroups.has(name)
                    ? memberName(view, name) === name
                      ? '组内调度'
                      : memberName(view, name)
                    : '不可用于专线'
                  : (node?.region ?? '') +
                    ' · ' +
                    (status === 'measured'
                      ? delay + ' ms'
                      : {
                          testing: '测速中',
                          timeout: '超时',
                          error: '失败',
                          untested: '未测',
                        }[status])
              return (
                <li key={key} {...props}>
                  <Box sx={{ flex: 1, overflowWrap: 'anywhere', fontSize: 14 }}>
                    {name}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      ml: 1,
                      fontSize: 12,
                      color: 'text.secondary',
                      maxWidth: '44%',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {detail}
                  </Box>
                </li>
              )
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label={mode === 'group' ? '选择安全策略组' : '选择订阅节点'}
                placeholder={
                  mode === 'node' ? '搜索节点名称，如东京 02' : '输入名称搜索'
                }
                slotProps={{
                  ...params.slotProps,
                  inputLabel: { ...params.slotProps?.inputLabel, shrink: true },
                }}
              />
            )}
          />
        </div>
      )}
      {mode === 'region' && !regions.size && !choices.length && (
        <p>没有识别出地区，请检查订阅或手动选择节点。</p>
      )}
      {mode === 'group' && !allowedGroups.size && (
        <p>暂无可用策略组，请按地区优选或固定一个节点。</p>
      )}
      <div
        className="hop-result"
        aria-live="polite"
        data-tone={
          issue
            ? defaultMissing
              ? 'idle'
              : 'warn'
            : warning
              ? 'warn'
              : choices.length && active !== 'measured'
                ? 'idle'
                : 'ready'
        }
      >
        {issue ? (
          <>
            <b>{defaultMissing ? '待选择' : '入口不可用'}</b>
            <span>{issue}</span>
            {group && nodes.has(member) && !choices.length && (
              <button
                type="button"
                onClick={() => {
                  onChange({
                    firstHopTarget: member,
                    firstHopRegion: undefined,
                    firstHopPool: undefined,
                  })
                  setBrowsing(undefined)
                }}
              >
                固定使用 {member}
              </button>
            )}
          </>
        ) : (
          <>
            <b>已选入口</b>
            <span>
              {choices.length
                ? poolLabel(choices) +
                  ' · ' +
                  count +
                  (duplicates.size ? ' 个候选名称' : ' 个候选节点')
                : target}
              {choices.length
                ? !history
                  ? ' · 应用后自动选择'
                  : blocked
                    ? ' · 暂无有效入口'
                    : current
                      ? ' · 组内当前 ' +
                        current +
                        (warning ? ' · 探测失败' : '')
                      : ' · 等待内核确认'
                : group && member !== target
                  ? ' → ' + member
                  : ''}
            </span>
            {mode !== method ? (
              <small>点选后才会替换当前入口</small>
            ) : (
              count === 1 && <small>仅一个候选，暂时无法自动切换</small>
            )}
          </>
        )}
      </div>
      {mode === 'region' && history && (
        <EntryHistory
          history={history}
          passed={passed}
          failures={failures}
          pending={count - passed - failures}
        />
      )}
    </section>
  )
}
