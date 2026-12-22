import { Button } from '@mui/material'
import { Channel } from '@tauri-apps/api/core'
import { useLockFn } from 'ahooks'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { BaseEmpty, BasePage } from '@/components/base'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { AiSocialProbeCard } from '@/components/unlock/ai-social-probe-card'
import { useBi } from '@/services/anchor-i18n'
import {
  checkMediaUnlock,
  checkMediaUnlockItem,
  getUnlockItems,
  type UnlockItem,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

import './unlock.scss'

const UNLOCK_RESULTS_STORAGE_KEY = 'clash_verge_unlock_results'

const STATUS_LABEL_KEYS: Record<string, string> = {
  Pending: 'tests.statuses.test.pending',
  Yes: 'tests.statuses.test.yes',
  No: 'tests.statuses.test.no',
  Failed: 'tests.statuses.test.failed',
  Risky: 'tests.statuses.test.risky',
  Completed: 'tests.statuses.test.completed',
  'Disallowed ISP': 'tests.statuses.test.disallowedIsp',
  'Originals Only': 'tests.statuses.test.originalsOnly',
  'No (IP Banned By Disney+)': 'tests.statuses.test.noDisney',
  'Unsupported Country/Region': 'tests.statuses.test.unsupportedRegion',
  'Failed (Network Connection)': 'tests.statuses.test.failedNetwork',
}

const normalizeUnlockName = (name: string) => name.trim().toLowerCase()

const getStatusPriority = (status: string) => (status === 'Pending' ? 0 : 1)
const mergeOptionalFields = (preferred: UnlockItem, fallback: UnlockItem) => ({
  ...preferred,
  region: preferred.region ?? fallback.region,
  check_time: preferred.check_time ?? fallback.check_time,
})

const dedupeUnlockItems = (items: UnlockItem[]) => {
  const map = new Map<string, UnlockItem>()

  items.forEach((item) => {
    const key = normalizeUnlockName(item.name)
    const existing = map.get(key)

    if (!existing) {
      map.set(key, item)
      return
    }

    const existingPriority = getStatusPriority(existing.status)
    const itemPriority = getStatusPriority(item.status)

    if (itemPriority > existingPriority) {
      map.set(key, mergeOptionalFields(item, existing))
      return
    }

    if (itemPriority < existingPriority) {
      map.set(key, mergeOptionalFields(existing, item))
      return
    }

    map.set(key, mergeOptionalFields(item, existing))
  })

  return Array.from(map.values())
}

const UnlockPage = () => {
  const { t } = useTranslation()
  const bi = useBi()
  const [group, setGroup] = useState<'all' | 'social' | 'media'>('all')

  const [unlockItems, setUnlockItems] = useState<UnlockItem[]>([])
  const unlockItemsRef = useRef<UnlockItem[]>([])
  const [isCheckingAll, setIsCheckingAll] = useState(false)
  const [loadingItems, setLoadingItems] = useState<string[]>([])

  const saveResultsToStorage = (items: UnlockItem[]) => {
    try {
      localStorage.setItem(UNLOCK_RESULTS_STORAGE_KEY, JSON.stringify(items))
    } catch (err) {
      console.error('Failed to save results to storage:', err)
    }
  }

  useEffect(() => {
    let storedItems: UnlockItem[] = []
    try {
      const itemsJson = localStorage.getItem(UNLOCK_RESULTS_STORAGE_KEY)
      if (itemsJson) {
        storedItems = dedupeUnlockItems(JSON.parse(itemsJson) as UnlockItem[])
      }
    } catch (err) {
      console.error('Failed to load results from storage:', err)
    }

    void (async () => {
      try {
        const defaultItems = await getUnlockItems()
        const existingMap = new Map(
          storedItems.map((item) => [normalizeUnlockName(item.name), item]),
        )
        const mergedItems = defaultItems.map((item) => {
          const matchedItem = existingMap.get(normalizeUnlockName(item.name))
          return matchedItem ? { ...matchedItem, name: item.name } : item
        })

        const sortedItems = mergedItems.sort((a, b) =>
          a.name.localeCompare(b.name),
        )
        unlockItemsRef.current = sortedItems
        setUnlockItems(sortedItems)
      } catch (err: any) {
        console.error('Failed to get unlock items:', err)
      }
    })()
  }, [])

  // 执行全部项目检测
  const checkAllMedia = useLockFn(async () => {
    const onComplete = new Channel<UnlockItem>((result) => {
      const updatedItems = unlockItemsRef.current.map((item) =>
        item.name === result.name ? result : item,
      )
      unlockItemsRef.current = updatedItems
      setUnlockItems(updatedItems)
      setLoadingItems((items) => items.filter((name) => name !== result.name))
    })

    try {
      setIsCheckingAll(true)
      setLoadingItems(unlockItems.map((item) => item.name))
      const result = await checkMediaUnlock(onComplete)
      const sortedItems = result.sort((a, b) => a.name.localeCompare(b.name))

      unlockItemsRef.current = sortedItems
      setUnlockItems(sortedItems)
      saveResultsToStorage(sortedItems)
    } catch (err: any) {
      showNotice.error('tests.unlock.page.messages.detectionTimeout', err)
      console.error('Failed to check media unlock:', err)
    } finally {
      setLoadingItems([])
      setIsCheckingAll(false)
    }
  })

  // 检测单个流媒体服务
  const checkSingleMedia = async (name: string) => {
    setLoadingItems((items) => [...items, name])
    try {
      const result = await checkMediaUnlockItem(name)
      const updatedItems = unlockItemsRef.current.map((item) =>
        item.name === name ? result : item,
      )

      unlockItemsRef.current = updatedItems
      setUnlockItems(updatedItems)
      saveResultsToStorage(updatedItems)
    } catch (err: any) {
      showNotice.error(
        'tests.unlock.page.messages.detectionFailedWithName',
        { name },
        err,
      )
      console.error(`Failed to check ${name}:`, err)
    } finally {
      setLoadingItems((items) => items.filter((item) => item !== name))
    }
  }

  // 状态颜色
  const getStatusColor = (status: string) => {
    if (status === 'Pending') return 'default'
    if (status === 'Yes') return 'success'
    if (status === 'No') return 'error'
    if (status === 'Soon' || status === 'Risky') return 'warning'
    if (status.includes('Failed')) return 'error'
    if (status === 'Completed') return 'info'
    if (
      status === 'Disallowed ISP' ||
      status === 'Blocked' ||
      status === 'Unsupported Country/Region'
    ) {
      return 'error'
    }
    return 'default'
  }

  return (
    <BasePage
      title={<WorkspaceTabs />}
      header={
        <div className="network-test-tools">
          <Button component={Link} to="/fixed-ip?step=airport" size="small">
            {bi('节点评估', 'Node Quality')}
          </Button>
          <Button
            component={Link}
            to="/fixed-ip?step=review&diag=1"
            variant="outlined"
            size="small"
          >
            {bi('运行主专线诊断', 'Run Line Diagnostics')}
          </Button>
        </div>
      }
    >
      <div className="network-tests">
        <div className="network-tests-top">
          <div className="v2-segmented" role="group" aria-label={bi('测试类别', 'Test category')}>
            {(['all', 'social', 'media'] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={group === key}
                onClick={() => setGroup(key)}
              >
                {
                  {
                    all: bi('全部', 'All'),
                    social: bi('AI 与社媒', 'AI & Social'),
                    media: bi('流媒体与解锁', 'Streaming & Unlock'),
                  }[key]
                }
              </button>
            ))}
          </div>
          {unlockItems.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span className="v2-badge v2-badge-emerald">
                {bi('流媒体解锁 ', 'Unlocked ')}
                {unlockItems.filter((i) => i.status === 'Yes').length} /{' '}
                {unlockItems.length}
              </span>
              {unlockItems.some(
                (i) => i.status === 'No' || i.status === 'Blocked',
              ) && (
                <span className="v2-badge v2-badge-rose">
                  {bi('受限 ', 'Blocked ')}
                  {
                    unlockItems.filter(
                      (i) => i.status === 'No' || i.status === 'Blocked',
                    ).length
                  }
                </span>
              )}
            </div>
          )}
        </div>
        <section hidden={group === 'media'}>
          <AiSocialProbeCard />
        </section>
        <section className="v2-surface-card media-panel" hidden={group === 'social'}>
          <div className="test-heading">
            <div>
              <h2>{bi('流媒体与服务解锁', 'Streaming & Service Unlock')}</h2>
              <p>
                {bi(
                  '逐项检查流媒体、AI 等服务的地区限制。上次结果保存在本机，切换出口后请重新测试。',
                  'Checks regional availability across streaming and AI services. Results are cached locally; re-test after changing exits.',
                )}
              </p>
            </div>
            <Button
              size="small"
              variant="outlined"
              loading={isCheckingAll}
              disabled={!unlockItems.length || loadingItems.length > 0}
              onClick={checkAllMedia}
            >
              {isCheckingAll
                ? t('tests.unlock.page.actions.testing')
                : bi('测试全部解锁项', 'Test All Services')}
            </Button>
          </div>
          {unlockItems.length === 0 ? (
            <BaseEmpty textKey="tests.unlock.page.empty" />
          ) : (
            <div className="test-results">
              <table aria-label={bi('流媒体与服务解锁结果', 'Streaming unlock results')}>
                <thead>
                  <tr>
                    <th>{bi('服务', 'Service')}</th>
                    <th>{bi('状态', 'Status')}</th>
                    <th>{bi('地区', 'Region')}</th>
                    <th>{bi('上次测试', 'Last Checked')}</th>
                    <th>{bi('操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {unlockItems.map((item) => {
                    const loading = loadingItems.includes(item.name)
                    const color = getStatusColor(item.status)
                    return (
                      <tr key={item.name}>
                        <th scope="row">{item.name}</th>
                        <td>
                          <span
                            className={
                              color === 'success'
                                ? 'v2-badge v2-badge-emerald'
                                : color === 'warning'
                                  ? 'v2-badge v2-badge-amber'
                                  : color === 'error'
                                    ? 'v2-badge v2-badge-rose'
                                    : color === 'info'
                                      ? 'v2-badge v2-badge-cobalt'
                                      : 'route-tag neutral'
                            }
                          >
                            {loading
                              ? t('tests.unlock.page.actions.testing')
                              : t(
                                  STATUS_LABEL_KEYS[item.status] ?? item.status,
                                )}
                          </span>
                        </td>
                        <td>{item.region || '—'}</td>
                        <td>{item.check_time || '—'}</td>
                        <td>
                          <Button
                            size="small"
                            aria-label={
                              t('tests.components.item.actions.test') +
                              ' ' +
                              item.name
                            }
                            disabled={isCheckingAll}
                            loading={loading}
                            onClick={() => void checkSingleMedia(item.name)}
                          >
                            {t('tests.components.item.actions.test')}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </BasePage>
  )
}

export default UnlockPage
