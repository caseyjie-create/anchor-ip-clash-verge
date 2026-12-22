import { CloseRounded, SearchRounded } from '@mui/icons-material'

import { useBi } from '@/services/anchor-i18n'
import { displayRegionLabel } from '@/utils/proxy-region'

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
  const bi = useBi()
  if (!regions.length && !search) return null
  const more = regions.slice(5)
  return (
    <div className="node-filter">
      {search && (
        <div className="node-lookup">
          <div className="node-query">
            <SearchRounded fontSize="small" />
            <input
              aria-label={bi('跨策略组搜索节点', 'Search nodes across groups')}
              placeholder={bi(
                '搜索所有组的节点，如日本 02',
                'Search nodes across all groups, e.g. Japan 02',
              )}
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
                aria-label={bi('清空节点搜索', 'Clear node search')}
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
            title={bi(
              '只显示每个策略组正在使用的节点',
              'Show only the currently selected node in each group',
            )}
          >
            {bi('只看当前', 'Active Only')}
          </button>
        </div>
      )}
      {!!regions.length && (
        <div
          className="node-regions"
          role="group"
          aria-label={bi(
            '按国家或地区筛选列表，不切换节点',
            'Filter list by region without switching active node',
          )}
        >
          <span>{bi('筛选', 'Filter')}</span>
          {['', ...regions.slice(0, 5)].map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={region === name}
              onClick={() => onRegion(name)}
            >
              {name ? displayRegionLabel(name) : bi('全部地区', 'All Regions')}
              {name && <span>{counts.get(name)}</span>}
            </button>
          ))}
          {!!more.length && (
            <select
              aria-label={bi('更多地区', 'More regions')}
              data-active={more.includes(region)}
              value={more.includes(region) ? region : ''}
              onChange={(event) => onRegion(event.target.value)}
            >
              <option value="">{bi('更多地区', 'More regions')}</option>
              {more.map((name) => (
                <option key={name} value={name}>
                  {displayRegionLabel(name)} ({counts.get(name)})
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </div>
  )
}
