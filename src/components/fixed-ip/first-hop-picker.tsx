import { Autocomplete, Box, MenuItem, TextField } from '@mui/material'
import { useEffect, useMemo, useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import { nodeHealth } from '@/store/entry-history'
import type { ProxyNodeView, ProxyViewV1 } from '@/types/proxy-view'
import { classifyDelay, compareByDelay } from '@/utils/delay'
import {
  automaticRegion,
  displayRegionLabel,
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
  const biLocal = useBi()
  const methods = [
    ['region', biLocal('多地区优选', 'Auto Region Pool')],
    ['node', biLocal('固定一个节点', 'Pin One Node')],
    ['group', biLocal('跟随策略组', 'Follow Group')],
  ] as const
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
      ? biLocal(
          '勾选地区可用全部节点，点击地区名可单独勾选。只在已选范围内自动切换，指定节点按完整名称匹配，改名需重选。',
          'Check a region to include all its nodes, or click a region name to pick individual nodes. Auto-failover stays strictly inside your selection.',
        )
      : mode === 'node'
        ? biLocal(
            '始终通过指定节点。节点更名或失效后，需要重新选择。',
            'Always relays through one pinned node. Reselect if the node is renamed or removed.',
          )
        : biLocal(
            '跟随组内选择。含直连、空成员或无法核对来源的组已禁用。',
            'Follows the active member of a safe policy group. Groups containing DIRECT or unverified entries are disabled.',
          )
  return (
    <section
      className="hop-picker"
      aria-label={biLocal('选择订阅入口', 'Select transit entry')}
    >
      <div
        className="hop-method"
        role="group"
        aria-label={biLocal('查找入口', 'Transit selection mode')}
      >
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
              label={biLocal('筛选地区', 'Region')}
              value={area}
              slotProps={{
                inputLabel: { shrink: true },
                select: { displayEmpty: true },
              }}
              onChange={(e) => changeFilter(e.target.value)}
              sx={{ flex: '0 1 150px', minWidth: 118 }}
            >
              <MenuItem value="">{biLocal('全部地区', 'All Regions')}</MenuItem>
              {manual.map((r) => (
                <MenuItem key={r} value={r}>
                  {displayRegionLabel(r)}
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
                ? biLocal(
                    '没有可固定的节点，请使用地区优选',
                    'No pinnable nodes available; use Auto Region Pool',
                  )
                : biLocal('没有匹配的选项', 'No matching options')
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
                      (label &&
                        displayRegionLabel(label).toLowerCase().includes(text)) ||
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
                      ? biLocal('组内调度', 'Group policy')
                      : memberName(view, name)
                    : biLocal('不可用于专线', 'Not allowed')
                  : (node?.region ? displayRegionLabel(node.region) : '') +
                    ' · ' +
                    (status === 'measured'
                      ? delay + ' ms'
                      : {
                          testing: biLocal('测速中', 'Testing'),
                          timeout: biLocal('超时', 'Timeout'),
                          error: biLocal('失败', 'Failed'),
                          untested: biLocal('未测', 'Untested'),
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
                label={
                  mode === 'group'
                    ? biLocal('选择安全策略组', 'Select Safe Group')
                    : biLocal('选择订阅节点', 'Select Transit Node')
                }
                placeholder={
                  mode === 'node'
                    ? biLocal('搜索节点名称，如东京 02', 'Search node name, e.g. Tokyo 02')
                    : biLocal('输入名称搜索', 'Search by name')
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
        <p>
          {biLocal(
            '没有识别出地区，请检查订阅或手动选择节点。',
            'No regions detected; check your subscription or pin a node manually.',
          )}
        </p>
      )}
      {mode === 'group' && !allowedGroups.size && (
        <p>
          {biLocal(
            '暂无可用策略组，请按地区优选或固定一个节点。',
            'No safe policy groups available; use Auto Region Pool or pin a node.',
          )}
        </p>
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
            <b>
              {defaultMissing
                ? biLocal('待选择', 'Not Selected')
                : biLocal('入口不可用', 'Transit Unavailable')}
            </b>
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
                {biLocal(`固定使用 ${member}`, `Pin ${member}`)}
              </button>
            )}
          </>
        ) : (
          <>
            <b>{biLocal('已选入口', 'Selected Transit')}</b>
            <span>
              {choices.length
                ? poolLabel(choices) +
                  ' · ' +
                  count +
                  (duplicates.size
                    ? biLocal(' 个候选名称', ' candidate name(s)')
                    : biLocal(' 个候选节点', ' candidate node(s)'))
                : target}
              {choices.length
                ? !history
                  ? biLocal(' · 应用后自动选择', ' · Auto-selected on apply')
                  : blocked
                    ? biLocal(' · 暂无有效入口', ' · No valid node')
                    : current
                      ? biLocal(' · 组内当前 ', ' · Active ') +
                        current +
                        (warning ? biLocal(' · 探测失败', ' · Probe failed') : '')
                      : biLocal(' · 等待内核确认', ' · Waiting for core')
                : group && member !== target
                  ? ' → ' + member
                  : ''}
            </span>
            {mode !== method ? (
              <small>
                {biLocal(
                  '点选后才会替换当前入口',
                  'Select an option to replace the current transit',
                )}
              </small>
            ) : (
              count === 1 && (
                <small>
                  {biLocal(
                    '仅一个候选，暂时无法自动切换',
                    'Only one candidate; failover unavailable',
                  )}
                </small>
              )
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
