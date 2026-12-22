import { Box } from '@mui/material'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  BaseEmpty,
  BasePage,
  BaseSearchBox,
  VirtualList,
  type VirtualListHandle,
} from '@/components/base'
import { ScrollTopButton } from '@/components/layout/scroll-top-button'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { ProviderButton } from '@/components/rule/provider-button'
import { RouteSimulatorBar } from '@/components/rule/route-simulator-bar'
import RuleItem from '@/components/rule/rule-item'
import { usePageSearch } from '@/hooks/use-page-search'
import { useVisibility } from '@/hooks/use-visibility'
import { useAppRefreshers, useRulesData } from '@/providers/app-data-context'
import { useBi } from '@/services/anchor-i18n'

type RuleLaneFilter = 'all' | 'fixed' | 'proxy' | 'direct' | 'reject'

const RulesPage = () => {
  const bi = useBi()
  const { rules = [] } = useRulesData()
  const { refreshRules, refreshRuleProviders } = useAppRefreshers()
  const { searchState, match, onSearch } = usePageSearch('rules')
  const [lane, setLane] = useState<RuleLaneFilter>('all')
  const virtuosoRef = useRef<VirtualListHandle>(null)
  const [showScrollTop, setShowScrollTop] = useState(false)
  const pageVisible = useVisibility()

  // 页面可见时刷新规则数据：挂载时可见或从隐藏恢复可见各触发一次
  useEffect(() => {
    if (pageVisible) {
      refreshRules()
      refreshRuleProviders()
    }
  }, [refreshRules, refreshRuleProviders, pageVisible])

  const filteredRules = useMemo(() => {
    const indices: number[] = []
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]
      const proxy = rule.proxy ?? ''
      const isFixed = proxy === '固定住宅IP' || proxy.startsWith('固定IP·')
      const isReject = proxy === 'REJECT' || proxy === 'REJECT-DROP'
      const isDirect = proxy === 'DIRECT'
      if (lane === 'fixed' && !isFixed) continue
      if (lane === 'reject' && !isReject) continue
      if (lane === 'direct' && !isDirect) continue
      if (lane === 'proxy' && (isFixed || isReject || isDirect)) continue
      if (match(rule.payload ?? '') || match(proxy)) indices.push(i)
    }
    return indices
  }, [rules, match, lane])

  const handleScroll = useCallback((e: Event) => {
    setShowScrollTop((e.target as HTMLElement).scrollTop > 100)
  }, [])

  const scrollToTop = () => {
    virtuosoRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <BasePage
      full
      title={<WorkspaceTabs />}
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: '14px var(--page-gutter, 22px) 16px',
        boxSizing: 'border-box',
        gap: '12px',
      }}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <span className="v2-badge v2-badge-cobalt">
            {bi(
              `共 ${filteredRules.length} / ${rules.length} 条`,
              `${filteredRules.length} / ${rules.length} rules`,
            )}
          </span>
          <ProviderButton />
        </Box>
      }
    >
      <RouteSimulatorBar />
      <Box
        className="v2-surface-card"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <Box
          sx={{
            p: 1.25,
            borderBottom: '1px solid var(--v2-border, var(--divider-color))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1.25,
          }}
        >
          <div
            className="v2-segmented"
            role="group"
            aria-label={bi('按目标出口筛选', 'Filter by target outbound')}
          >
            {(
              [
                ['all', bi('全部', 'All')],
                ['fixed', bi('固定专线', 'Fixed Lines')],
                ['proxy', bi('机场代理', 'Proxy')],
                ['direct', bi('直连', 'Direct')],
                ['reject', bi('阻断', 'Blocked')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={lane === key}
                onClick={() => setLane(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <Box sx={{ flex: '1 1 240px', maxWidth: 420 }}>
            <BaseSearchBox
              defaultValue={searchState.text}
              {...searchState}
              onSearch={onSearch}
            />
          </Box>
        </Box>

        {filteredRules && filteredRules.length > 0 ? (
          <>
            <VirtualList
              ref={virtuosoRef}
              count={filteredRules.length}
              estimateSize={44}
              renderItem={(i) => (
                <RuleItem
                  value={rules[filteredRules[i]]}
                  lineNo={filteredRules[i] + 1}
                />
              )}
              style={{ flex: 1 }}
              onScroll={handleScroll}
            />
            <ScrollTopButton onClick={scrollToTop} show={showScrollTop} />
          </>
        ) : (
          <BaseEmpty />
        )}
      </Box>
    </BasePage>
  )
}

export default RulesPage
