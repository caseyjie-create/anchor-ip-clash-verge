import { CloseRounded, SearchRounded } from '@mui/icons-material'

import './proxy-region-filter.scss'

interface Props {
  regions: readonly string[]
  counts: ReadonlyMap<string, number>
  region: string
  onRegion: (region: string) => void
  search?: {
    query: string
    currentOnly: boolean
    onQuery: (query: string) => void
    onCurrent: () => void
    reset: () => void
  }
}

export function ProxyRegionFilter({
  regions,
  counts,
  region,
  onRegion,
  search,
}: Props) {
  if (!regions.length && !search) return null
  const more = regions.slice(5)
  return (
    <div className="node-filter">
      {search && (
        <div className="node-lookup">
          <div className="node-query">
            <SearchRounded fontSize="small" />
            <input
              aria-label="跨策略组搜索节点"
              placeholder="搜索所有组的节点，如日本 02"
              value={search.query}
              onChange={(event) => search.onQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing)
                  search.onQuery('')
              }}
            />
            {search.query && (
              <button
                type="button"
                aria-label="清空节点搜索"
                onClick={() => search.onQuery('')}
              >
                <CloseRounded fontSize="small" />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-pressed={search.currentOnly}
            onClick={search.onCurrent}
            title="只显示每个策略组正在使用的节点"
          >
            只看当前
          </button>
        </div>
      )}
      {!!regions.length && (
        <div
          className="node-regions"
          role="group"
          aria-label="按国家或地区筛选列表，不切换节点"
        >
          <span>筛选</span>
          {['', ...regions.slice(0, 5)].map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={region === name}
              onClick={() => onRegion(name)}
            >
              {name || '全部地区'}
              {name && <span>{counts.get(name)}</span>}
            </button>
          ))}
          {!!more.length && (
            <select
              aria-label="更多地区"
              data-active={more.includes(region)}
              value={more.includes(region) ? region : ''}
              onChange={(event) => onRegion(event.target.value)}
            >
              <option value="">更多地区</option>
              {more.map((name) => (
                <option key={name} value={name}>
                  {name} ({counts.get(name)})
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </div>
  )
}
