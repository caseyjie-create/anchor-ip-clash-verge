import { DragDropProvider } from '@dnd-kit/react'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useLockFn } from 'ahooks'
import { throttle } from 'lodash-es'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import useSWR from 'swr'

import {
  BaseDialog,
  BaseEmpty,
  BaseLoading,
  StickyVirtualList,
  type StickyVirtualListHandle,
} from '@/components/base'
import { useProfiles } from '@/hooks/use-profiles'
import { useProxySelection } from '@/hooks/use-proxy-selection'
import { useVerge } from '@/hooks/use-verge'
import { useProxiesData, useSystemData } from '@/providers/app-data-context'
import { useBi } from '@/services/anchor-i18n'
import { getFixedIpConfig } from '@/services/cmds'
import delayManager from '@/services/delay'
import {
  isInteractableMember,
  resolveMember,
  type ProxyGroupView,
  type ResolvedProxyMember,
} from '@/types/proxy-view'
import { debugLog } from '@/utils/debug'

import type { ProxyChainItem } from './proxy-chain-model'
import { ProxyEmptyState } from './proxy-empty-state'
import {
  resolveEmptyListReason,
  resolveProxyListState,
} from './proxy-empty-state-model'
import {
  DEFAULT_HOVER_DELAY,
  ProxyGroupNavigator,
} from './proxy-group-navigator'
import { ProxyRegionFilter } from './proxy-region-filter'
import { ProxyRender } from './proxy-render'
import { dailyGroup, switchImpact } from './proxy-scope'
import type { HeadState } from './use-head-state'
import {
  PROXY_GROUP_HEADER_SENSORS,
  useProxyGroupHeaderLayout,
} from './use-proxy-group-header-layout'
import {
  hasRenderableItems,
  type IRenderItem,
  useRenderList,
} from './use-render-list'

const ProxyGroupsChain = lazy(() =>
  import('./proxy-groups-chain').then((m) => ({
    default: m.ProxyGroupsChain,
  })),
)

const SCROLL_POSITIONS_KEY = 'proxy-scroll-positions'
type ScrollPositions = Record<string, number>
let scrollPositionsCache: ScrollPositions | undefined

// Scroll handling runs per frame and is throttled to 500ms writes; keep the
// parsed object so saves do not re-read and re-parse localStorage each time.
const readScrollPositions = (): ScrollPositions | undefined => {
  if (scrollPositionsCache) return scrollPositionsCache
  try {
    const raw = localStorage.getItem(SCROLL_POSITIONS_KEY)
    if (raw) scrollPositionsCache = JSON.parse(raw) as ScrollPositions
  } catch (e) {
    console.error('Error restoring scroll position:', e)
  }
  return scrollPositionsCache
}

function useStableCallback<T extends (...args: any[]) => any>(fn: T): T {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args: Parameters<T>) => ref.current(...args), []) as T
}

interface Props {
  mode: string
  advanced: boolean
  isChainMode?: boolean
  chainConfigItems?: ProxyChainItem[] | null
  onExitChainMode: () => void
}

function useEmptyRenderList() {
  const { isProxyViewError } = useProxiesData()
  const { runningMode } = useSystemData()

  return (
    <ProxyEmptyState
      reason={resolveEmptyListReason({ runningMode, isProxyViewError })}
    />
  )
}

function useProxyRenderState(
  mode: string,
  isChainMode: boolean,
  activeSelectedGroup: string | null,
  advanced = false,
) {
  const { verge } = useVerge()
  const { proxyView } = useProxiesData()
  const {
    renderList,
    regionFilter,
    chainOccurrences,
    onProxies,
    onHeadState: setListHeadState,
  } = useRenderList(mode, isChainMode, activeSelectedGroup, advanced)
  const scrollPositionKey = useMemo(
    () =>
      isChainMode
        ? `${mode}:chain:${activeSelectedGroup ?? 'all'}`
        : `${mode}:${advanced ? 'advanced' : 'normal'}`,
    [activeSelectedGroup, advanced, isChainMode, mode],
  )

  const onHeadState = useCallback(
    (groupName: string, patch: Partial<HeadState>) => {
      if (patch.open) onProxies()
      setListHeadState(groupName, patch)
    },
    [onProxies, setListHeadState],
  )

  const timeout = verge?.default_latency_timeout || 10000

  const handleCheckAll = useStableCallback(
    useLockFn(async (groupName: string) => {
      debugLog(`[ProxyGroups] 开始测试所有延迟，组: ${groupName}`)

      const rawGroup =
        proxyView?.groups.find(({ name }) => name === groupName) ??
        (proxyView?.global?.name === groupName ? proxyView.global : undefined)
      const group =
        rawGroup && !advanced && !isChainMode ? dailyGroup(rawGroup) : rawGroup
      const occurrences =
        proxyView && group
          ? group.members.map((member, memberIndex) => ({
              memberIndex,
              member: resolveMember(proxyView, member),
            }))
          : []
      const interactable = occurrences
        .map(({ member }) => member)
        .filter(isInteractableMember)

      debugLog(`[ProxyGroups] 找到代理数量: ${interactable.length}`)

      const url = delayManager.getUrl(groupName)
      debugLog(`[ProxyGroups] 测试URL: ${url}, 超时: ${timeout}ms`)

      try {
        await delayManager.checkListDelay(interactable, groupName, timeout)
        debugLog(`[ProxyGroups] 延迟测试完成，组: ${groupName}`)
      } catch (error) {
        console.error(`[ProxyGroups] 延迟测试出错，组: ${groupName}`, error)
      } finally {
        onProxies()
      }
    }),
  )

  const saveScrollPosition = useCallback(
    (scrollTop: number) => {
      const scrollPositions = readScrollPositions() ?? {}
      scrollPositions[scrollPositionKey] = scrollTop
      scrollPositionsCache = scrollPositions
      try {
        localStorage.setItem(
          SCROLL_POSITIONS_KEY,
          JSON.stringify(scrollPositions),
        )
      } catch (e) {
        console.error('Error saving scroll position:', e)
      }
    },
    [scrollPositionKey],
  )

  const getScrollPosition = useCallback(() => {
    const savedPositions = readScrollPositions()
    if (savedPositions) {
      const savedPosition = savedPositions[scrollPositionKey]
      return savedPosition ?? 0
    }
  }, [scrollPositionKey])

  return {
    verge,
    renderList,
    regionFilter,
    chainOccurrences,
    onProxies,
    onHeadState,
    setHeadState: setListHeadState,
    handleCheckAll,
    saveScrollPosition,
    getScrollPosition,
  }
}

function ChainProxyGroups(props: {
  mode: string
  chainConfigItems?: ProxyChainItem[] | null
  onExitChainMode: () => void
}) {
  const { mode, chainConfigItems, onExitChainMode } = props
  const { proxyView } = useProxiesData()
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)

  const availableGroups = useMemo(() => {
    const groups = proxyView?.groups
    if (!groups) return []
    return groups.filter(
      (group) => group.type === 'Selector' || group.type === 'URLTest',
    )
  }, [proxyView?.groups])

  const defaultRuleGroup = useMemo(() => {
    if (mode === 'rule' && availableGroups.length > 0) {
      return availableGroups[0].name
    }
    return null
  }, [availableGroups, mode])

  const activeSelectedGroup = selectedGroup ?? defaultRuleGroup
  const {
    renderList,
    regionFilter,
    chainOccurrences,
    onHeadState,
    handleCheckAll,
    getScrollPosition,
    saveScrollPosition,
  } = useProxyRenderState(mode, true, activeSelectedGroup)
  const emptyList = useEmptyRenderList()

  const parentRef = useRef<HTMLDivElement>(null)
  const scrollTopRef = useRef(0)
  const showScrollTopRef = useRef(false)
  const activeStickyIndexRef = useRef<number | null>(null)
  const [showScrollTop, setShowScrollTop] = useState(false)
  const stickyGroupIndexes = useMemo(
    () =>
      renderList.flatMap((item, index) =>
        item.type === 0 && !item.group.hidden ? [index] : [],
      ),
    [renderList],
  )

  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      let activeStickyIndex: number | undefined
      for (let i = stickyGroupIndexes.length - 1; i >= 0; i--) {
        if (stickyGroupIndexes[i] <= range.startIndex) {
          activeStickyIndex = stickyGroupIndexes[i]
          break
        }
      }
      activeStickyIndexRef.current = activeStickyIndex ?? null

      const indexes = defaultRangeExtractor(range)
      return activeStickyIndex == null || indexes.includes(activeStickyIndex)
        ? indexes
        : [activeStickyIndex, ...indexes]
    },
    [stickyGroupIndexes],
  )

  const virtualizer = useVirtualizer({
    count: renderList.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 56,
    overscan: 15,
    getItemKey: (index) => renderList[index]?.key ?? index,
    rangeExtractor,
  })
  const virtualItems = virtualizer.getVirtualItems()
  const activeStickyIndex = activeStickyIndexRef.current

  useLayoutEffect(() => {
    if (renderList.length === 0) return
    const node = parentRef.current
    if (!node) return

    const savedPosition = getScrollPosition()
    if (savedPosition !== undefined) {
      node.scrollTop = savedPosition
      scrollTopRef.current = savedPosition
      const nextShowScrollTop = savedPosition > 100
      showScrollTopRef.current = nextShowScrollTop
      queueMicrotask(() => setShowScrollTop(nextShowScrollTop))
    }
  }, [renderList.length, getScrollPosition])

  const saveScrollPositionThrottled = useMemo(
    () => throttle(saveScrollPosition, 500),
    [saveScrollPosition],
  )

  const handleScroll = useCallback(
    (event: Event) => {
      const target = event.target as HTMLElement | null
      const nextScrollTop = target?.scrollTop ?? 0
      const nextShowScrollTop = nextScrollTop > 100
      scrollTopRef.current = nextScrollTop

      if (showScrollTopRef.current !== nextShowScrollTop) {
        showScrollTopRef.current = nextShowScrollTop
        setShowScrollTop(nextShowScrollTop)
      }

      saveScrollPositionThrottled(nextScrollTop)
    },
    [saveScrollPositionThrottled],
  )

  useEffect(() => {
    const node = parentRef.current
    if (!node) return

    const listener = handleScroll as EventListener
    const options: AddEventListenerOptions = { passive: true }

    node.addEventListener('scroll', listener, options)

    return () => {
      saveScrollPosition(scrollTopRef.current)
      node.removeEventListener('scroll', listener, options)
    }
  }, [handleScroll, saveScrollPosition])

  const scrollToTop = useCallback(() => {
    parentRef.current?.scrollTo?.({
      top: 0,
      behavior: 'smooth',
    })
    scrollTopRef.current = 0
  }, [])

  const handleLocation = useStableCallback((groupName: string) => {
    // Flat (type 1) headers such as GLOBAL carry the same live group.
    const headerIndex = renderList.findIndex(
      (e) => (e.type === 0 || e.type === 1) && e.group?.name === groupName,
    )
    const now = renderList[headerIndex]?.group?.now
    if (!now) return

    const index = renderList.findIndex(
      (e) =>
        e.group?.name === groupName &&
        ((e.type === 2 && e.member?.member.ref.name === now) ||
          (e.type === 4 &&
            e.memberCol?.some(({ member }) => member.ref.name === now))),
    )

    if (index >= 0) {
      virtualizer.scrollToIndex(index, {
        align: 'center',
        behavior: 'smooth',
      })
    }
  })

  if (!hasRenderableItems(renderList)) return emptyList

  return (
    <Suspense fallback={<BaseLoading />}>
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <ProxyRegionFilter {...regionFilter} />
        <div style={{ flex: 1, minHeight: 0 }}>
          <ProxyGroupsChain
            chainOccurrences={chainOccurrences}
            mode={mode}
            chainConfigItems={chainConfigItems}
            onExitChainMode={onExitChainMode}
            availableGroups={availableGroups}
            activeSelectedGroup={activeSelectedGroup}
            showScrollTop={showScrollTop}
            parentRef={parentRef}
            totalSize={virtualizer.getTotalSize()}
            virtualItems={virtualItems}
            renderList={renderList}
            activeStickyIndex={activeStickyIndex}
            measureElement={virtualizer.measureElement}
            onCheckAll={handleCheckAll}
            onHeadState={onHeadState}
            onLocation={handleLocation}
            onGroupSelect={setSelectedGroup}
            onScrollToTop={scrollToTop}
          />
        </div>
      </div>
    </Suspense>
  )
}

function NormalProxyGroups({
  mode,
  advanced,
}: Pick<Props, 'mode' | 'advanced'>) {
  const bi = useBi()
  const stickyListRef = useRef<StickyVirtualListHandle>(null)
  const {
    verge,
    renderList,
    regionFilter,
    onProxies,
    onHeadState,
    setHeadState,
    handleCheckAll,
    getScrollPosition,
    saveScrollPosition,
  } = useProxyRenderState(mode, false, null, advanced)
  const emptyList = useEmptyRenderList()
  const { onDragEnd: onHeaderDragEnd } = useProxyGroupHeaderLayout()
  const { proxyView } = useProxiesData()
  const globalGroupName = proxyView?.global?.name
  // The revealed group sits below GLOBAL's rows, so a click must bring it into view.
  const pendingRevealRef = useRef<string | null>(null)
  const renderFirstRef = useRef(true)
  // Do not persist intermediate positions produced while restoring virtual scroll.
  const isRestoringRef = useRef(false)

  useLayoutEffect(() => {
    if (renderList.length === 0) return
    if (!renderFirstRef.current) return
    const node = stickyListRef.current?.getScrollElement()
    if (!node) return

    const savedPosition = getScrollPosition()
    if (!savedPosition) {
      renderFirstRef.current = false
      return
    }

    // Retry across frames until virtual-list measurements can reach the saved offset.
    isRestoringRef.current = true
    let rafId = 0
    let attempts = 0
    const maxAttempts = 30

    const step = () => {
      const el = stickyListRef.current?.getScrollElement()
      if (!el) {
        isRestoringRef.current = false
        return
      }

      el.scrollTop = savedPosition
      attempts += 1

      const reached = Math.abs(el.scrollTop - savedPosition) <= 1
      if (reached || attempts >= maxAttempts) {
        renderFirstRef.current = false
        isRestoringRef.current = false
        return
      }

      rafId = requestAnimationFrame(step)
    }

    rafId = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(rafId)
      isRestoringRef.current = false
    }
  }, [renderList.length, getScrollPosition])

  const saveScrollPositionThrottled = useMemo(
    () => throttle(saveScrollPosition, 500),
    [saveScrollPosition],
  )

  const handleScroll = useCallback(
    (event: Event) => {
      if (isRestoringRef.current) return
      const target = event.target as HTMLElement | null
      const nextScrollTop = target?.scrollTop ?? 0

      saveScrollPositionThrottled(nextScrollTop)
    },
    [saveScrollPositionThrottled],
  )

  useEffect(() => {
    const node = stickyListRef.current?.getScrollElement()
    if (!node) return

    const listener = handleScroll as EventListener
    const options: AddEventListenerOptions = { passive: true }

    node.addEventListener('scroll', listener, options)

    return () => {
      node.removeEventListener('scroll', listener, options)
    }
  }, [handleScroll])

  const onSelectionError = useCallback(
    (error: unknown) => {
      console.error('代理切换失败', error)
      onProxies()
    },
    [onProxies],
  )
  const { select } = useProxySelection({ onError: onSelectionError })
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const [pending, setPending] = useState<{ group: string; target: string }>()
  const pendingGroup =
    pending && proxyView?.groups.find((group) => group.name === pending.group)
  const impact =
    pendingGroup && proxyView && switchImpact(proxyView, pendingGroup, config)

  const handleChangeProxy = useCallback(
    (group: ProxyGroupView, member: ResolvedProxyMember) => {
      if (!['Selector', 'URLTest', 'Fallback'].includes(group.type)) return
      if (!isInteractableMember(member)) return
      if (proxyView && switchImpact(proxyView, group, config)) {
        setPending({ group: group.name, target: member.ref.name })
        return
      }

      if (group.name === globalGroupName) {
        pendingRevealRef.current =
          member.kind === 'group' ? member.ref.name : null
        // The backend selection event refreshes the view.
        if (member.kind === 'group') {
          setHeadState(member.ref.name, { open: true })
        }
      }
      select(group.name, member.ref.name, group.fixed!)
    },
    [globalGroupName, proxyView, config, select, setHeadState],
  )

  const handleLocation = useStableCallback((groupName: string) => {
    // Flat (type 1) headers such as GLOBAL carry the same live group.
    const headerIndex = renderList.findIndex(
      (e) => (e.type === 0 || e.type === 1) && e.group?.name === groupName,
    )
    const now = renderList[headerIndex]?.group?.now
    if (!now) return

    const index = renderList.findIndex(
      (e) =>
        e.group?.name === groupName &&
        ((e.type === 2 && e.member?.member.ref.name === now) ||
          (e.type === 4 &&
            e.memberCol?.some(({ member }) => member.ref.name === now))),
    )

    if (index >= 0) {
      stickyListRef.current?.scrollToIndex(index, {
        align: 'center',
        behavior: 'smooth',
      })
    }
  })

  // Stable identity: this feeds the sticky-header render callback; a
  // [renderList] dep would re-create it on every list rebuild.
  const handleGroupLocationByName = useStableCallback((groupName: string) => {
    const index = renderList.findIndex(
      (item) => item.type === 0 && item.group?.name === groupName,
    )

    if (index >= 0) {
      stickyListRef.current?.scrollToIndex(index, {
        align: 'start',
        behavior: 'smooth',
      })
    }
  })

  const proxyGroupNames = useMemo(() => {
    const names = renderList
      .filter((item) => item.type === 0 && item.group?.name)
      .map((item) => item.group!.name)
    return Array.from(new Set(names))
  }, [renderList])

  useEffect(() => {
    if (mode !== 'global') {
      pendingRevealRef.current = null
      return
    }
    const groupName = pendingRevealRef.current
    if (!groupName || !proxyGroupNames.includes(groupName)) return
    pendingRevealRef.current = null
    handleGroupLocationByName(groupName)
  }, [handleGroupLocationByName, mode, proxyGroupNames])

  const handleGroupToggle = useCallback(
    async (group: ProxyGroupView) => {
      const index = renderList.findIndex(
        (item) => item.type === 0 && item.group.name === group.name,
      )
      if (index < 0) return

      if (!stickyListRef.current?.isItemScrolledPastStart(index, 1)) return

      stickyListRef.current.scrollToIndex(index, {
        align: 'start',
        behavior: 'auto',
      })

      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve())
      })
    },
    [renderList],
  )

  const onStickyHeadState = useCallback(
    async (groupName: string, patch: Partial<HeadState>) => {
      if (patch.filterText !== undefined) {
        handleGroupLocationByName(groupName)
        await stickyListRef.current?.waitForScrollEnd()
      }
      onHeadState(groupName, patch)
    },
    [handleGroupLocationByName, onHeadState],
  )

  const renderGroupItem = useCallback(
    (item: IRenderItem, _index: number, stickyed: boolean) => (
      <ProxyRender
        item={item}
        stickyed={stickyed}
        onLocation={handleLocation}
        onCheckAll={handleCheckAll}
        onHeadState={stickyed ? onStickyHeadState : onHeadState}
        onChangeProxy={handleChangeProxy}
        onGroupToggle={handleGroupToggle}
      />
    ),
    [
      handleChangeProxy,
      handleCheckAll,
      onHeadState,
      handleLocation,
      handleGroupToggle,
      onStickyHeadState,
    ],
  )

  const renderProxyItem = useCallback(
    (item: IRenderItem) => (
      <ProxyRender
        key={item.key}
        item={item}
        onLocation={handleLocation}
        onCheckAll={handleCheckAll}
        onHeadState={onHeadState}
        onChangeProxy={handleChangeProxy}
      />
    ),
    [handleChangeProxy, handleCheckAll, onHeadState, handleLocation],
  )

  if (!hasRenderableItems(renderList)) {
    const search = regionFilter.search
    if (
      !search ||
      !(search.query.trim() || search.currentOnly || regionFilter.region)
    )
      return emptyList
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <ProxyRegionFilter {...regionFilter} />
        <div className="node-search-empty" role="status">
          {bi('当前筛选下没有匹配的节点', 'No nodes match the current filter')}
          <button type="button" onClick={search.reset}>
            {bi('清空筛选', 'Clear Filters')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {pending && pendingGroup && (
        <BaseDialog
          open
          title={bi('此次切换会影响专线', 'This Switch Affects a Fixed IP Line')}
          okBtn={
            pending.target === pendingGroup.fixed
              ? bi('恢复自动选择', 'Restore Auto')
              : bi('确认切换', 'Confirm Switch')
          }
          cancelBtn={bi('保持原样', 'Keep Current')}
          contentSx={{ width: { xs: 320, sm: 440 }, overflowWrap: 'anywhere' }}
          onCancel={() => setPending(undefined)}
          onClose={() => setPending(undefined)}
          onOk={() => {
            if (
              pendingGroup.members.some(
                (m) => m.name === pending.target && m.kind !== 'unresolved',
              )
            )
              select(pending.group, pending.target, pendingGroup.fixed)
            setPending(undefined)
          }}
        >
          {pending.target === pendingGroup.fixed
            ? bi(
                `「${pending.group}」将恢复自动选择。`,
                `"${pending.group}" will return to automatic selection. `,
              )
            : bi(
                `「${pending.group}」将切换到「${pending.target}」。`,
                `"${pending.group}" will switch to "${pending.target}". `,
              )}
          {pending.target === 'REJECT'
            ? bi(
                '匹配的应用与网站将无法连接。',
                'Matching apps and sites will be blocked.',
              )
            : pendingGroup.type !== 'Selector' &&
                pending.target !== pendingGroup.fixed
              ? bi(
                  '手动指定会暂停自动选择。再次点击该节点可恢复。',
                  'Pinning a node pauses auto-selection. Click it again to restore.',
                )
              : bi(
                  '请核对专线的新连接和出口。',
                  'Verify new connections and exits on the affected line.',
                )}
          {impact?.map((line) => (
            <p key={line.id}>
              <strong>{line.name}</strong>{' '}
              {line.processNames.join(', ') || bi('未绑定应用', 'No bound apps')}
              {line.presetIds.length + line.customDomains.length > 0 &&
                bi('，以及匹配的站点', ', plus matching websites')}
            </p>
          ))}
        </BaseDialog>
      )}
      <ProxyRegionFilter {...regionFilter} />
      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          paddingRight: mode === 'rule' && proxyGroupNames.length > 1 ? 36 : 0,
        }}
      >
        <DragDropProvider
          sensors={PROXY_GROUP_HEADER_SENSORS}
          onDragEnd={onHeaderDragEnd}
        >
          <StickyVirtualList
            ref={stickyListRef}
            items={renderList}
            isGroupItem={(item) => item.type === 0}
            getItemKey={(item) => item.key}
            estimateGroupItemHeight={76}
            estimateItemHeight={64}
            renderGroupItem={renderGroupItem}
            renderItem={renderProxyItem}
          />
        </DragDropProvider>

        {mode === 'rule' && proxyGroupNames.length > 1 && (
          <ProxyGroupNavigator
            proxyGroupNames={proxyGroupNames}
            onGroupLocation={handleGroupLocationByName}
            enableHoverJump={verge?.enable_hover_jump_navigator ?? true}
            hoverDelay={
              verge?.hover_jump_navigator_delay ?? DEFAULT_HOVER_DELAY
            }
          />
        )}
      </div>
    </div>
  )
}

export const ProxyGroups = (props: Props) => {
  const { mode, isChainMode = false, chainConfigItems, onExitChainMode } = props
  const { profiles, isLoading: isProfilesLoading } = useProfiles()
  const { isProxyViewPending } = useProxiesData()
  const { isRunningModePending } = useSystemData()

  const listState = resolveProxyListState({
    mode,
    profiles,
    isProfilesPending: !profiles && isProfilesLoading,
    isProxyViewPending,
    isRunningModePending,
  })

  switch (listState.kind) {
    case 'direct':
      return <BaseEmpty textKey="proxies.page.messages.directMode" />
    case 'loading':
      return <BaseLoading />
    case 'empty':
      return <ProxyEmptyState reason={listState.reason} />
    case 'render':
      return isChainMode ? (
        <ChainProxyGroups
          mode={mode}
          chainConfigItems={chainConfigItems}
          onExitChainMode={onExitChainMode}
        />
      ) : (
        <NormalProxyGroups
          key={props.advanced ? 'advanced' : 'daily'}
          mode={mode}
          advanced={props.advanced}
        />
      )
  }
}
