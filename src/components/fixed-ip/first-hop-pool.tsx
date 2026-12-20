import { useState } from 'react'

import { classifyDelay } from '@/utils/delay'
import { proxyRegion, regionLabel } from '@/utils/proxy-region'

import type { RegionChoice } from './first-hop-options'

type Props = {
  regions: Map<string, Map<string, number>>
  duplicates: Map<string, number>
  choices: RegionChoice[]
  onChange: (next: RegionChoice[]) => void
}

export function FirstHopPool({
  regions,
  choices,
  duplicates,
  onChange,
}: Props) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState('')
  const normalized = query.trim().toLowerCase()
  const allRegions = [
    ...new Set([...regions.keys(), ...choices.map((c) => c.region)]),
  ]
  const result = normalized && proxyRegion(normalized)
  const visible = allRegions.filter((code) => {
    const label = regionLabel(code)
    return (
      !normalized ||
      label.includes(normalized) ||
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
            aria-label="搜索地区"
            placeholder="搜索地区或代码"
          />
          <div role="group" aria-label="可选地区">
            {visible.map((region) => {
              const selected = choices.find((c) => c.region === region)
              const total = regions.get(region)?.size ?? 0
              const label = regionLabel(region)
              return (
                <div key={region} data-current={region === code}>
                  <input
                    type="checkbox"
                    checked={!!selected}
                    aria-label={(selected ? '移除' : '选择') + label}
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
            {!visible.length && <p>未找到地区</p>}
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
              <b>{regionLabel(code)}全部节点</b>
              <small>含后续新增</small>
            </label>
            <div role="group" aria-label={regionLabel(code) + '节点'}>
              {names.map((name) => {
                const copies = duplicates.get(name)
                const delay = available?.get(name)
                const status = classifyDelay(delay ?? -1)
                return (
                  <div key={name}>
                    <label>
                      <input
                        type="checkbox"
                        checked={
                          !!choice &&
                          (!choice.nodes.length || choice.nodes.includes(name))
                        }
                        onChange={(e) => toggleNode(name, e.target.checked)}
                      />
                      <span>{name}</span>
                      <small
                        data-warn={
                          !!copies ||
                          delay === undefined ||
                          status === 'timeout' ||
                          status === 'error'
                        }
                      >
                        {delay === undefined
                          ? '已移除'
                          : copies
                            ? copies + ' 个同名节点'
                            : status === 'measured'
                              ? delay + ' ms'
                              : {
                                  testing: '测速中',
                                  error: '失败',
                                  timeout: '超时',
                                  untested: '未测',
                                }[status]}
                      </small>
                    </label>
                    {delay !== undefined && (
                      <button
                        type="button"
                        aria-label={regionLabel(code) + '仅选' + name}
                        onClick={() => replace(code, [name])}
                      >
                        {copies ? '仅选此名称' : '仅选此项'}
                      </button>
                    )}
                  </div>
                )
              })}
              {!names.length && <p>订阅中暂时没有该地区的节点。</p>}
            </div>
          </div>
        ) : (
          <p>请换个名称或清除筛选。</p>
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
              {regionLabel(region)} ·{' '}
              {nodes.length ? '指定 ' + nodes.length + ' 个' : '全部'}
            </button>
          ))}
          <button type="button" onClick={() => onChange([])}>
            清空选择
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <p className="entry-missing">
          订阅中暂缺 {missing.join('、')}。已保留选择，恢复后自动加入。
        </p>
      )}
      {duplicates.size > 0 && (
        <p className="entry-missing">
          同名节点会一起参与优选。要单独指定，请先在订阅中区分名称。
        </p>
      )}
    </>
  )
}
