import {
  DeleteForeverRounded,
  TableChartRounded,
  TableRowsRounded,
  ViewColumnRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  IconButton,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import useSWR from 'swr'
import { closeAllConnections } from 'tauri-plugin-mihomo-api'

import {
  BaseEmpty,
  BasePage,
  BaseSearchBox,
  BaseStyledSelect,
  VirtualList,
} from '@/components/base'
import {
  ConnectionDetail,
  ConnectionDetailRef,
} from '@/components/connection/connection-detail'
import { VisibleConnectionRowItem } from '@/components/connection/connection-row-item'
import {
  connectionChainFormatter,
  getConnectionStartTime,
} from '@/components/connection/connection-row-view'
import type { ConnectionRuleKind } from '@/components/connection/connection-rule'
import { ConnectionTable } from '@/components/connection/connection-table'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useConnectionData } from '@/hooks/use-connection-data'
import { useConnectionSetting } from '@/hooks/use-connection-setting'
import { usePageSearch } from '@/hooks/use-page-search'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVisibility } from '@/hooks/use-visibility'
import { getFixedIpConfig } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import parseTraffic from '@/utils/parse-traffic'
import { classifyConnectionChains } from '@/utils/traffic-classifier'

type OrderFunc = (list: IConnectionsItem[]) => IConnectionsItem[]

const ORDER_OPTIONS = [
  {
    id: 'default',
    labelKey: 'connections.components.order.default',
    fn: (list: IConnectionsItem[]) =>
      list
        .map((item) => ({ item, startTime: getConnectionStartTime(item) }))
        .sort((a, b) => b.startTime - a.startTime)
        .map(({ item }) => item),
  },
  {
    id: 'uploadSpeed',
    labelKey: 'connections.components.order.uploadSpeed',
    fn: (list: IConnectionsItem[]) =>
      list.sort((a, b) => (b.curUpload ?? 0) - (a.curUpload ?? 0)),
  },
  {
    id: 'downloadSpeed',
    labelKey: 'connections.components.order.downloadSpeed',
    fn: (list: IConnectionsItem[]) =>
      list.sort((a, b) => (b.curDownload ?? 0) - (a.curDownload ?? 0)),
  },
] as const

type OrderKey = (typeof ORDER_OPTIONS)[number]['id']

type NetworkFilter = 'all' | 'tcp' | 'udp'
type LaneFilter = 'all' | 'residential' | 'airport' | 'direct' | 'reject'

let savedNetworkFilter: NetworkFilter = 'all'

const orderFunctionMap = ORDER_OPTIONS.reduce<Record<OrderKey, OrderFunc>>(
  (acc, option) => {
    acc[option.id] = option.fn
    return acc
  },
  {} as Record<OrderKey, OrderFunc>,
)

const EMPTY_CONNECTIONS: IConnectionsItem[] = []
const ConnectionsPage = () => {
  const { t } = useTranslation()
  const pageVisible = useVisibility()
  const { searchState, match, onSearch } = usePageSearch('connections')
  const hasSearch = searchState.text.length > 0
  const [curOrderOpt, setCurOrderOpt] = useState<OrderKey>('default')
  const [networkFilter, setNetworkFilter] =
    useState<NetworkFilter>(savedNetworkFilter)
  const [laneFilter, setLaneFilter] = useState<LaneFilter>('all')
  const hasFilter = networkFilter !== 'all' || laneFilter !== 'all'
  const [connectionsType, setConnectionsType] = useState<'active' | 'closed'>(
    'active',
  )

  const {
    response: { data: connections },
    clearClosedConnections,
  } = useConnectionData({ enabled: pageVisible })
  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible })

  const [setting, setSetting] = useConnectionSetting()

  const isTableLayout = setting.layout === 'table'

  const [isColumnManagerOpen, setIsColumnManagerOpen] = useState(false)

  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const formatChains = useMemo(() => connectionChainFormatter(config), [config])
  const selectedConnections =
    connectionsType === 'active'
      ? (connections?.activeConnections ?? EMPTY_CONNECTIONS)
      : (connections?.closedConnections ?? EMPTY_CONNECTIONS)

  const filterConn = useMemo(() => {
    const orderFunc = orderFunctionMap[curOrderOpt]

    if (isTableLayout && !hasSearch && !hasFilter) return selectedConnections
    if (!hasSearch && !hasFilter) return orderFunc([...selectedConnections])

    const matchConns = selectedConnections.filter((conn) => {
      const { host, destinationIP, process, network } = conn.metadata
      if (networkFilter !== 'all' && network !== networkFilter) return false
      if (
        laneFilter !== 'all' &&
        classifyConnectionChains(conn.chains).lane !== laneFilter
      )
        return false
      return (
        !hasSearch ||
        match(host || '') ||
        match(destinationIP || '') ||
        match(process || conn.metadata.processPath || '') ||
        match(conn.rule || '') ||
        match(conn.rulePayload || '') ||
        match(formatChains(conn).text)
      )
    })

    return orderFunc ? orderFunc(matchConns) : matchConns
  }, [
    selectedConnections,
    formatChains,
    isTableLayout,
    hasSearch,
    hasFilter,
    networkFilter,
    laneFilter,
    match,
    curOrderOpt,
  ])

  const detailRef = useRef<ConnectionDetailRef>(null!)
  const filterConnRef = useRef(filterConn)
  filterConnRef.current = filterConn
  const connectionsTypeRef = useRef(connectionsType)
  connectionsTypeRef.current = connectionsType

  const selectConnectionsType = useCallback(
    (type: 'active' | 'closed') => {
      if (type === connectionsType) return
      detailRef.current?.close()
      setIsColumnManagerOpen(false)
      setConnectionsType(type)
    },
    [connectionsType],
  )

  const showDetailById = useCallback(
    (id: string, preferredKind: ConnectionRuleKind = 'domain') => {
      const connection = filterConnRef.current.find((item) => item.id === id)
      if (connection) {
        detailRef.current?.open(
          connection,
          connectionsTypeRef.current === 'closed',
          preferredKind,
        )
      }
    },
    [],
  )

  const onCloseAll = useLockFn(() =>
    mutate(() => closeAllConnections(), {
      id: 'close-all-connections',
      errorNotice: false,
    }),
  )

  const hasTableData = filterConn.length > 0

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
        minHeight: 0,
      }}
      header={
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            fontSize: 13,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span className="v2-badge v2-badge-emerald">
            ↓ {parseTraffic(traffic?.downTotal || 0)}
          </span>
          <span className="v2-badge v2-badge-cobalt">
            ↑ {parseTraffic(traffic?.upTotal || 0)}
          </span>
          <IconButton
            color="inherit"
            size="small"
            onClick={() =>
              setSetting((o) =>
                o?.layout !== 'table'
                  ? { ...o, layout: 'table' }
                  : { ...o, layout: 'list' },
              )
            }
          >
            {isTableLayout ? (
              <TableRowsRounded titleAccess={t('shared.actions.listView')} />
            ) : (
              <TableChartRounded titleAccess={t('shared.actions.tableView')} />
            )}
          </IconButton>
          <Button
            size="small"
            variant="outlined"
            color="error"
            onClick={onCloseAll}
          >
            <span style={{ whiteSpace: 'nowrap' }}>
              {t('shared.actions.closeAll')}
            </span>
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
            flexWrap: 'wrap',
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            userSelect: 'text',
          }}
        >
          <div className="v2-segmented" role="group" aria-label="连接状态">
            <button
              type="button"
              aria-pressed={connectionsType === 'active'}
              onClick={() => selectConnectionsType('active')}
            >
              {t('connections.components.actions.active')}{' '}
              {connections?.activeConnections.length ?? 0}
            </button>
            <button
              type="button"
              aria-pressed={connectionsType === 'closed'}
              onClick={() => selectConnectionsType('closed')}
            >
              {t('connections.components.actions.closed')}{' '}
              {connections?.closedConnections.length ?? 0}
            </button>
          </div>
          <div className="v2-segmented" role="group" aria-label="按出口通道筛选">
            {(
              [
                ['all', '全部通道'],
                ['residential', '固定专线'],
                ['airport', '机场'],
                ['direct', '直连'],
                ['reject', '拦截'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={laneFilter === key}
                onClick={() => setLaneFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {!isTableLayout && (
            <BaseStyledSelect
              value={curOrderOpt}
              onChange={(e) => setCurOrderOpt(e.target.value as OrderKey)}
            >
              {ORDER_OPTIONS.map((option) => (
                <MenuItem key={option.id} value={option.id}>
                  <span style={{ fontSize: 13.5 }}>{t(option.labelKey)}</span>
                </MenuItem>
              ))}
            </BaseStyledSelect>
          )}
          <BaseStyledSelect
            style={{ width: 78 }}
            value={networkFilter}
            onChange={(e) => {
              savedNetworkFilter = e.target.value as NetworkFilter
              setNetworkFilter(savedNetworkFilter)
            }}
          >
            <MenuItem value="all">
              <span style={{ fontSize: 13.5 }}>All</span>
            </MenuItem>
            <MenuItem value="tcp">
              <span style={{ fontSize: 13.5 }}>TCP</span>
            </MenuItem>
            <MenuItem value="udp">
              <span style={{ fontSize: 13.5 }}>UDP</span>
            </MenuItem>
          </BaseStyledSelect>
          <Box
            sx={{
              flex: '1 1 160px',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              '& > *': {
                flex: 1,
              },
            }}
          >
            <BaseSearchBox
              defaultValue={searchState.text}
              {...searchState}
              onSearch={onSearch}
            />
          </Box>
          {connectionsType === 'closed' && filterConn.length > 0 && (
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              startIcon={<DeleteForeverRounded fontSize="small" />}
              onClick={() => clearClosedConnections()}
            >
              清空已关闭
            </Button>
          )}
          {(hasSearch || hasFilter) && (
            <span className="v2-badge v2-badge-cobalt">
              {filterConn.length} / {selectedConnections.length}
            </span>
          )}
          {isTableLayout && hasTableData && (
            <Tooltip title={t('connections.components.columnManager.title')}>
              <IconButton
                size="small"
                aria-label={t('connections.components.columnManager.title')}
                onClick={() => setIsColumnManagerOpen(true)}
                sx={{ flex: '0 0 auto' }}
              >
                <ViewColumnRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>

        {!hasTableData ? (
          <BaseEmpty />
        ) : isTableLayout ? (
          <ConnectionTable
            formatChains={formatChains}
            connections={filterConn}
            onShowDetail={showDetailById}
            columnManagerOpen={isColumnManagerOpen}
            onCloseColumnManager={() => setIsColumnManagerOpen(false)}
          />
        ) : (
          <VirtualList
            key={connectionsType}
            count={filterConn.length}
            estimateSize={76}
            renderItem={(i) => (
              <VisibleConnectionRowItem
                formatChains={formatChains}
                connection={filterConn[i]}
                closed={connectionsType === 'closed'}
                onShowDetail={showDetailById}
              />
            )}
            style={{
              flex: 1,
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
            }}
          />
        )}
      </Box>
      <ConnectionDetail ref={detailRef} />
    </BasePage>
  )
}

export default ConnectionsPage
