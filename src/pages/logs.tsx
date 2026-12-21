import {
  PlayCircleOutlineRounded,
  PauseCircleOutlineRounded,
  SwapVertRounded,
} from '@mui/icons-material'
import { Box, Button, IconButton, MenuItem } from '@mui/material'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import {
  BaseEmpty,
  BasePage,
  BaseSearchBox,
  BaseStyledSelect,
  VirtualList,
  type VirtualListHandle,
} from '@/components/base'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import LogItem from '@/components/log/log-item'
import { useClashLog } from '@/hooks/use-clash-log'
import { useLogData } from '@/hooks/use-log-data'
import { usePageSearch } from '@/hooks/use-page-search'
import { useVisibility } from '@/hooks/use-visibility'

const LogPage = () => {
  const { t } = useTranslation()
  const pageVisible = useVisibility()
  const [clashLog, setClashLog] = useClashLog()
  const enableLog = clashLog.enable
  const logState = clashLog.logFilter
  const logOrder = clashLog.logOrder ?? 'asc'
  const isDescending = logOrder === 'desc'

  const { searchState, match, onSearch } = usePageSearch('logs')
  const {
    response: { data: logData },
    refreshGetClashLog,
  } = useLogData({ enabled: pageVisible })

  const filterLogs = useMemo(() => {
    if (!logData || logData.length === 0) {
      return []
    }

    const hasSearch = searchState.text.length > 0
    if (!hasSearch && logState === 'all') return logData

    return logData.filter((data) => {
      if (logState !== 'all' && !data.type.includes(logState)) return false
      if (!hasSearch) return true

      const searchText =
        `${data.time || ''} ${data.type} ${data.payload}`.toLowerCase()
      return match(searchText)
    })
  }, [logData, logState, match, searchState.text])

  const scrollRef = useRef({ isNearBottom: true })
  const virtuosoRef = useRef<VirtualListHandle>(null)

  const handleScroll = useCallback((event: Event) => {
    const element = event.currentTarget as HTMLDivElement
    scrollRef.current.isNearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight <= 20
  }, [])

  useEffect(() => {
    if (!isDescending && scrollRef.current.isNearBottom) {
      virtuosoRef.current?.scrollToIndex(filterLogs.length - 1, {
        behavior: 'smooth',
      })
    }
  }, [isDescending, filterLogs.length])

  const handleLogLevelChange = (newLevel: LogFilter) => {
    setClashLog((pre) => ({ ...pre!, logFilter: newLevel }))
  }

  const handleToggleLog = async () => {
    setClashLog((pre) => ({ ...pre!, enable: !enableLog }))
  }

  const handleToggleOrder = () => {
    setClashLog((pre) => ({
      ...pre!,
      logOrder: pre!.logOrder === 'desc' ? 'asc' : 'desc',
    }))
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
      }}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <span
            className={
              enableLog
                ? 'v2-badge v2-badge-emerald'
                : 'v2-badge v2-badge-amber'
            }
          >
            {enableLog ? '● 实时采集中' : '○ 已暂停'}
          </span>
          <IconButton
            title={t(
              enableLog ? 'shared.actions.pause' : 'shared.actions.resume',
            )}
            aria-label={t(
              enableLog ? 'shared.actions.pause' : 'shared.actions.resume',
            )}
            size="small"
            color="inherit"
            onClick={handleToggleLog}
          >
            {enableLog ? (
              <PauseCircleOutlineRounded />
            ) : (
              <PlayCircleOutlineRounded />
            )}
          </IconButton>
          <IconButton
            title={t(
              isDescending
                ? 'logs.actions.showAscending'
                : 'logs.actions.showDescending',
            )}
            aria-label={t(
              isDescending
                ? 'logs.actions.showAscending'
                : 'logs.actions.showDescending',
            )}
            size="small"
            color="inherit"
            onClick={handleToggleOrder}
          >
            <SwapVertRounded
              sx={{
                transform: isDescending ? 'scaleY(-1)' : 'none',
                transition: 'transform 0.2s ease',
              }}
            />
          </IconButton>

          <Button
            size="small"
            variant="outlined"
            color="inherit"
            onClick={() => {
              refreshGetClashLog(true)
            }}
          >
            {t('shared.actions.clear')}
          </Button>
        </Box>
      }
    >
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
            gap: 1,
          }}
        >
          <BaseStyledSelect
            value={logState}
            onChange={(e) => handleLogLevelChange(e.target.value as LogFilter)}
          >
            <MenuItem value="all">{t('shared.filters.logLevels.all')}</MenuItem>
            <MenuItem value="debug">
              {t('shared.filters.logLevels.debug')}
            </MenuItem>
            <MenuItem value="info">{t('shared.filters.logLevels.info')}</MenuItem>
            <MenuItem value="warn">{t('shared.filters.logLevels.warn')}</MenuItem>
            <MenuItem value="err">{t('shared.filters.logLevels.error')}</MenuItem>
          </BaseStyledSelect>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <BaseSearchBox
              defaultValue={searchState.text}
              {...searchState}
              onSearch={onSearch}
            />
          </Box>
        </Box>

        {filterLogs.length > 0 ? (
          <VirtualList
            ref={virtuosoRef}
            count={filterLogs.length}
            estimateSize={48}
            renderItem={(i) => (
              <LogItem
                value={filterLogs[isDescending ? filterLogs.length - 1 - i : i]}
                searchState={searchState}
              />
            )}
            onScroll={handleScroll}
            style={{ flex: 1 }}
          />
        ) : (
          <BaseEmpty />
        )}
      </Box>
    </BasePage>
  )
}

export default LogPage
