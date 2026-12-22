import { useState } from 'react'

import { useBi } from '@/services/anchor-i18n'
import { nodeHealth, type EntryTrace } from '@/store/entry-history'
import type { ProxyNodeView } from '@/types/proxy-view'
import { classifyDelay } from '@/utils/delay'
import { displayRegionLabel, proxyRegion, regionLabel } from '@/utils/proxy-region'

import {
  entryHealthLabel,
  poolMatches,
  type RegionChoice,
} from './first-hop-options'

export function EntryHistory({
  history,
  passed,
  failures,
  pending,
}: {
  history: EntryTrace
  passed: number
  failures: number
  pending: number
}) {
  const biLocal = useBi()
  const { changes } = history
  return (
    <details className="entry-history">
      <summary>
        {biLocal('入口切换记录', 'Transit Switch History')}
        <span>
          {changes.length
            ? biLocal(`最近 ${changes.length} 次`, `Last ${changes.length}`)
            : biLocal('本次运行暂无切换', 'No switches this session')}
        </span>
        <span className="entry-counts">
          {biLocal(
            `可达 ${passed} · 失败 ${failures} · 待确认 ${pending}`,
            `OK ${passed} · Fail ${failures} · Pending ${pending}`,
          )}
        </span>
      </summary>
      <p>
        {biLocal(
          '内核每分钟探测入口，延迟相差 10 ms 以内可能保留原节点。超过三分钟未更新时显示待复测。公网出口请看专线实测。本次运行仅保留当前优选范围最近 20 条记录，时间为发现切换的时刻，后台可能漏记。',
          'The core probes transit nodes every minute and keeps the current node within a 10 ms tolerance. Keeps up to 20 recent switches in this session; check line exit probes for public IP verification.',
        )}
      </p>
      {changes.length > 0 && (
        <ol>
          {changes.map(({ at, from, to, detail }) => (
            <li key={at}>
              <time dateTime={new Date(at).toISOString()}>
                {new Date(at).toLocaleString()}
              </time>
              <span>
                {from} → {to}
              </span>
              <small>{detail}</small>
            </li>
          ))}
        </ol>
      )}
    </details>
  )
}

type Props = {
  regions: Map<string, Map<string, ProxyNodeView>>
  duplicates: Map<string, number>
  choices: RegionChoice[]
  current?: string
  now?: number
  onChange: (next: RegionChoice[]) => void
}

export function FirstHopPool({
  regions,
  choices,
  duplicates,
  current,
  now,
  onChange,
}: Props) {
  const biLocal = useBi()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(() =>
    current
      ? (choices.find((choice) => poolMatches([choice], current))?.region ?? '')
      : '',
  )
  const normalized = query.trim().toLowerCase()
  const allRegions = [
    ...new Set([...regions.keys(), ...choices.map((c) => c.region)]),
  ]
  const result = normalized && proxyRegion(normalized)
  const visible = allRegions.filter((code) => {
    const label = regionLabel(code)
    const display = displayRegionLabel(label)
    return (
      !normalized ||
      label.includes(normalized) ||
      display.toLowerCase().includes(normalized) ||
      code.toLowerCase() === normalized ||
      result === label
    )
  })
  const code = visible.includes(active)
    ? active
    : (choices.find((c) => visible.includes(c.region))?.region ?? visible[0])
  const available = regions.get(code)
  const choice = choices.find((c) => c.region === code)
  const names = [
    ...new Set([...(available?.keys() ?? []), ...(choice?.nodes ?? [])]),
  ]
  const replace = (region: string, nodes?: string[]) => {
    const rest = choices.filter((c) => c.region !== region)
    if (!nodes) onChange(rest)
    else if (rest.length === choices.length)
      onChange([...choices, { region, nodes }])
    else
      onChange(
        choices.map((c) => (c.region === region ? { region, nodes } : c)),
      )
  }
  const toggleNode = (name: string, checked: boolean) => {
    const members =
      choice && !choice.nodes.length ? names : (choice?.nodes ?? [])
    const next = checked
      ? [...members, name]
      : members.filter((n) => n !== name)
    replace(code, next.length ? next : undefined)
  }
  const missing = choices.flatMap((c) =>
    c.nodes.length
      ? c.nodes.filter((name) => !regions.get(c.region)?.has(name))
      : regions.has(c.region)
        ? []
        : [regionLabel(c.region)],
  )
  return (
    <>
      <div className="entry-pool">
        <div className="entry-area">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={biLocal('搜索地区', 'Search region')}
            placeholder={biLocal('搜索地区或代码', 'Search region or code')}
          />
          <div role="group" aria-label={biLocal('可选地区', 'Available regions')}>
            {visible.map((region) => {
              const selected = choices.find((c) => c.region === region)
              const total = regions.get(region)?.size ?? 0
              const label = displayRegionLabel(regionLabel(region))
              return (
                <div key={region} data-current={region === code}>
                  <input
                    type="checkbox"
                    checked={!!selected}
                    aria-label={
                      (selected ? biLocal('移除', 'Remove ') : biLocal('选择', 'Select ')) +
                      label
                    }
                    onChange={() => {
                      setActive(region)
                      replace(region, selected ? undefined : [])
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={region === code}
                    onClick={() => setActive(region)}
                  >
                    <span>{label}</span>
                    <small>
                      {selected?.nodes.length
                        ? selected.nodes.length + '/'
                        : ''}
                      {total}
                    </small>
                  </button>
                </div>
              )
            })}
            {!visible.length && <p>{biLocal('未找到地区', 'No matching regions')}</p>}
          </div>
        </div>
        {code ? (
          <div className="entry-members">
            <label>
              <input
                type="checkbox"
                checked={!!choice && !choice.nodes.length}
                onChange={(e) =>
                  replace(code, e.target.checked ? [] : undefined)
                }
              />
              <b>
                {biLocal(
                  `${regionLabel(code)}全部节点`,
                  `All ${displayRegionLabel(regionLabel(code))} Nodes`,
                )}
              </b>
              <small>{biLocal('含后续新增', 'Includes future nodes')}</small>
            </label>
            <div
              role="group"
              aria-label={
                displayRegionLabel(regionLabel(code)) + biLocal('节点', ' nodes')
              }
            >
              {names.map((name) => {
                const copies = duplicates.get(name)
                const record = available?.get(name)
                const sample = record?.history.at(-1)
                const status =
                  now === undefined
                    ? classifyDelay(sample?.delay ?? -1)
                    : nodeHealth(sample, now)
                const selected = name === current
                return (
                  <div key={name} data-active={selected}>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={name}
                        checked={
                          !!choice &&
                          (!choice.nodes.length || choice.nodes.includes(name))
                        }
                        onChange={(e) => toggleNode(name, e.target.checked)}
                      />
                      <span>{name}</span>
                      {selected && (
                        <b className="entry-current">{biLocal('当前', 'Active')}</b>
                      )}
                      <small
                        title={
                          now !== undefined &&
                          !copies &&
                          sample &&
                          Number.isFinite(Date.parse(sample.time))
                            ? biLocal('内核最近探测 ', 'Last core probe ') +
                              new Date(sample.time).toLocaleString()
                            : undefined
                        }
                        data-passed={!copies && status === 'measured'}
                        data-warn={
                          !!copies ||
                          !record ||
                          status === 'timeout' ||
                          status === 'error'
                        }
                      >
                        {!record
                          ? biLocal('未找到', 'Missing')
                          : copies
                            ? biLocal(`${copies} 个同名节点`, `${copies} duplicate names`)
                            : status === 'measured'
                              ? (now === undefined
                                  ? biLocal('示例 · ', 'Demo · ')
                                  : biLocal('可达 · ', 'OK · ')) +
                                sample?.delay +
                                ' ms'
                              : entryHealthLabel[status]}
                      </small>
                    </label>
                    {!!record && (
                      <button
                        type="button"
                        aria-label={
                          displayRegionLabel(regionLabel(code)) +
                          biLocal('仅选', ' only ') +
                          name
                        }
                        onClick={() => replace(code, [name])}
                      >
                        {copies
                          ? biLocal('仅选此名称', 'Only Name')
                          : biLocal('仅选此项', 'Only')}
                      </button>
                    )}
                  </div>
                )
              })}
              {!names.length && (
                <p>
                  {biLocal(
                    '订阅中暂时没有该地区的节点。',
                    'No nodes for this region in your current subscription.',
                  )}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p>
            {biLocal(
              '请换个名称或清除筛选。',
              'Try another search term or clear the filter.',
            )}
          </p>
        )}
      </div>
      {choices.length > 0 && (
        <div className="entry-picks">
          {choices.map(({ region, nodes }) => (
            <button
              type="button"
              key={region}
              onClick={() => {
                setQuery('')
                setActive(region)
              }}
            >
              {displayRegionLabel(regionLabel(region))} ·{' '}
              {nodes.length
                ? biLocal(`指定 ${nodes.length} 个`, `${nodes.length} pinned`)
                : biLocal('全部', 'All')}
            </button>
          ))}
          <button type="button" onClick={() => onChange([])}>
            {biLocal('清空选择', 'Clear')}
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <p className="entry-missing">
          {biLocal(
            `订阅中暂缺 ${missing.join('、')}。已保留选择，恢复后自动加入。`,
            `Currently missing from subscription: ${missing.join(', ')}. Selection preserved and restored automatically when available.`,
          )}
        </p>
      )}
      {duplicates.size > 0 && (
        <p className="entry-missing">
          {biLocal(
            '同名节点会一起参与优选。要单独指定，请先在订阅中区分名称。',
            'Duplicate node names join auto-selection together. Rename them in your subscription to pin individually.',
          )}
        </p>
      )}
    </>
  )
}
