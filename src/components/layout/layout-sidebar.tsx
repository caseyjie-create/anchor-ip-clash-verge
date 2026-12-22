import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import {
  LanOutlined,
  RouteOutlined,
} from '@mui/icons-material'
import { Box, Chip, List, Menu, MenuItem, Tooltip, Typography, alpha } from '@mui/material'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { useResourceCatalog } from '@/hooks/use-resource-catalog'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useNavMenuOrder } from '@/pages/_layout/hooks'
import { navItems } from '@/pages/_navigation'
import { version as appVersion } from '@root/package.json'

import { SortableItem } from '../base'

import { CommandSearch } from './command-search'
import { LayoutItem } from './layout-item'
import { UpdateButton } from './update-button'
import { destinations } from './workspace-paths'

type MenuContextPosition = { top: number; left: number }

interface LayoutSidebarProps {
  isCollapsed: boolean
  isAutoCollapsed?: boolean
}

const sidebarItems = navItems.flatMap((item) =>
  item.path === '/fixed-ip'
    ? [
        item,
        {
          ...item,
          path: '/fixed-ip?tab=multi',
          icon: [
            <LanOutlined key="pool" />,
            <LanOutlined key="pool-color" color="primary" />,
          ],
        },
        {
          ...item,
          path: '/fixed-ip?tab=rules',
          icon: [
            <RouteOutlined key="route" />,
            <RouteOutlined key="route-color" color="primary" />,
          ],
        },
      ]
    : [item],
)
const order = [
  '/',
  '/fixed-ip',
  '/fixed-ip?tab=multi',
  '/fixed-ip?tab=rules',
  '/proxies',
  '/traffic',
  '/resources',
  '/settings',
]
const mainItems = sidebarItems
  .filter(
    (item) =>
      !destinations.some(
        (g) =>
          g.pages.some(([href]) => href === item.path) && g.root !== item.path,
      ),
  )
  .sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path))
const SENSORS = [PointerSensor, KeyboardSensor]

export const LayoutSidebar = (props: LayoutSidebarProps) => {
  const { isCollapsed, isAutoCollapsed = false } = props
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { verge, mutateVerge, patchVerge } = useVerge()
  const { runningMode } = useSystemState()
  const { hasActiveCampaign, hasUnreadCampaign } = useResourceCatalog()
  const [menuUnlocked, setMenuUnlocked] = useState(false)
  const [menuContextPosition, setMenuContextPosition] =
    useState<MenuContextPosition | null>(null)

  const handleMenuOrderOptimisticUpdate = useCallback(
    (order: string[]) => {
      mutateVerge((prev) => (prev ? { ...prev, menu_order: order } : prev))
    },
    [mutateVerge],
  )

  const handleMenuOrderPersist = useCallback(
    (order: string[]) => patchVerge({ menu_order: order }),
    [patchVerge],
  )

  const {
    menuOrder,
    navItemMap,
    handleMenuDragEnd,
    isDefaultOrder,
    resetMenuOrder,
  } = useNavMenuOrder({
    enabled: menuUnlocked,
    items: mainItems,
    storedOrder: verge?.menu_order,
    onOptimisticUpdate: handleMenuOrderOptimisticUpdate,
    onPersist: handleMenuOrderPersist,
  })

  const handleMenuContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      setMenuContextPosition({ top: event.clientY, left: event.clientX })
    },
    [],
  )

  const handleMenuContextClose = useCallback(() => {
    setMenuContextPosition(null)
  }, [])

  const handleResetMenuOrder = useCallback(() => {
    setMenuContextPosition(null)
    void resetMenuOrder()
  }, [resetMenuOrder])

  const handleUnlockMenu = useCallback(() => {
    setMenuUnlocked(true)
    setMenuContextPosition(null)
  }, [])

  const handleLockMenu = useCallback(() => {
    setMenuUnlocked(false)
    setMenuContextPosition(null)
  }, [])

  const handleToggleNavCollapsed = useCallback(() => {
    setMenuContextPosition(null)
    if (isAutoCollapsed) return
    void patchVerge({ collapse_navbar: !(verge?.collapse_navbar ?? false) })
  }, [isAutoCollapsed, patchVerge, verge?.collapse_navbar])

  const labelFor = (item: (typeof navItems)[number]) => {
    if (item.path === '/') return t('layout.components.navigation.anchor.overview')
    if (item.path === '/fixed-ip') return t('layout.components.navigation.anchor.fixedIp')
    if (item.path === '/fixed-ip?tab=multi')
      return t('layout.components.navigation.anchor.portPool')
    if (item.path === '/fixed-ip?tab=rules')
      return t('layout.components.navigation.anchor.routing')
    if (item.path === '/proxies')
      return t('layout.components.navigation.anchor.dailyProxies')
    if (item.path === '/traffic')
      return t('layout.components.navigation.anchor.trafficMonitor')
    if (item.path === '/resources')
      return t('layout.components.navigation.anchor.providers')
    if (item.path === '/settings')
      return t('layout.components.navigation.anchor.settings')
    if (item.path === '/unlock')
      return t('layout.components.navigation.anchor.networkTest')
    const label = t(item.label)
    if (verge?.language !== 'zh') return label
    return label.replaceAll(' ', '')
  }
  const mixedPort = useDisplayedMixedPort()
  const coreReady = runningMode === 'Sidecar' || runningMode === 'Service'
  const statusLabel =
    runningMode === 'Sidecar'
      ? t('layout.components.navigation.anchor.sidebar.coexistSidecar', {
          port: mixedPort,
        })
      : runningMode === 'Service'
        ? t('layout.components.navigation.anchor.sidebar.serviceRunning', {
            port: mixedPort,
          })
        : t('layout.components.navigation.anchor.sidebar.coreStopped')
  const resourceBadge = hasUnreadCampaign
    ? {
        label: t('layout.components.navigation.anchor.sidebar.badgeNew'),
        color: 'error' as const,
      }
    : hasActiveCampaign
      ? {
          label: t('layout.components.navigation.anchor.sidebar.badgePromo'),
          color: 'warning' as const,
        }
      : undefined

  const navMenuItems = menuOrder.map((path, index) => {
    const item = navItemMap.get(path)
    if (!item) return null
    const dest = destinations.find((g) => g.root === item.path)
    const label = dest ? t(dest.nameKey) : labelFor(item)
    const badge = item.path === '/resources' ? resourceBadge : undefined

    // A registered sortable, even a disabled one, gets the drag-and-drop ARIA
    // attributes, so screen readers announce every item as a disabled draggable.
    if (!menuUnlocked) {
      return (
        <LayoutItem
          key={item.path}
          to={item.path}
          icon={item.icon}
          badge={badge}
          isCollapsed={isCollapsed}
        >
          {label}
        </LayoutItem>
      )
    }

    return (
      <SortableItem key={item.path} id={item.path} index={index}>
        {(sortable) => (
          <LayoutItem
            to={item.path}
            icon={item.icon}
            sortable={sortable}
            badge={badge}
            isCollapsed={isCollapsed}
          >
            {label}
          </LayoutItem>
        )}
      </SortableItem>
    )
  })

  return (
    <div className="layout-content__left">
      {/* Logo */}
      <div className="the-logo" data-tauri-drag-region="false">
        <div data-tauri-drag-region="true" className="anchor-brand">
          <svg
            viewBox="0 0 28 28"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="14" cy="5" r="3" />
            <path d="M14 8v16M8 12h12M3 16c1 6 7 8 11 10 4-2 10-4 11-10M2.5 20l.5-4 4 1M21 17l4-1 .5 4" />
          </svg>
          {!isCollapsed && (
            <>
              <strong>AnchorIP</strong>
              <Chip
                size="small"
                label={`V${appVersion}`}
                color="primary"
                variant="outlined"
                sx={{
                  height: 18,
                  fontSize: 10,
                  fontWeight: 700,
                  ml: 0.5,
                  '& .MuiChip-label': { px: 0.6 },
                }}
              />
            </>
          )}
        </div>
        <UpdateButton className="the-newbtn" />
      </div>

      <CommandSearch
        collapsed={isCollapsed}
        items={sidebarItems.map((item) => ({
          path: item.path,
          label: labelFor(item),
          icon: item.icon[0],
        }))}
      />
      {/* Edit navigation menu badge */}
      {menuUnlocked && (
        <Box
          sx={(theme) => ({
            px: 1.5,
            py: 0.75,
            mx: 'auto',
            mb: 1,
            maxWidth: 250,
            borderRadius: 1.5,
            fontSize: 12,
            fontWeight: 600,
            textAlign: 'center',
            color: theme.palette.warning.contrastText,
            bgcolor:
              theme.palette.mode === 'light'
                ? theme.palette.warning.main
                : theme.palette.warning.dark,
          })}
        >
          {t('layout.components.navigation.menu.reorderMode')}
        </Box>
      )}

      {/* Navigation menu */}
      <List className="the-menu" onContextMenu={handleMenuContextMenu}>
        <DragDropProvider sensors={SENSORS} onDragEnd={handleMenuDragEnd}>
          {navMenuItems}
        </DragDropProvider>
      </List>

      {/* Bottom isolated coexistence status pill */}
      <Tooltip
        title={`${statusLabel} — ${t('layout.components.navigation.anchor.sidebar.coexistTooltip')}`}
        placement="right"
      >
        <Box
          component="button"
          type="button"
          className="coexist-nav-pill"
          onClick={() => void navigate('/settings')}
          sx={(theme) => ({
            mx: isCollapsed ? 0.75 : 1.25,
            mb: 1.25,
            mt: 'auto',
            px: isCollapsed ? 0.75 : 1.25,
            py: 0.85,
            borderRadius: 2,
            border: `1px solid ${theme.palette.divider}`,
            bgcolor: alpha(
              coreReady
                ? theme.palette.success.main
                : theme.palette.warning.main,
              0.08,
            ),
            display: 'flex',
            alignItems: 'center',
            justifyContent: isCollapsed ? 'center' : 'flex-start',
            gap: 0.9,
            cursor: 'pointer',
            color: 'text.primary',
            transition: 'background-color .15s',
            '&:hover': {
              bgcolor: alpha(
                coreReady
                  ? theme.palette.success.main
                  : theme.palette.warning.main,
                0.15,
              ),
            },
          })}
        >
          <Box
            sx={(theme) => ({
              width: 8,
              height: 8,
              borderRadius: '50%',
              flexShrink: 0,
              bgcolor: coreReady
                ? theme.palette.success.main
                : theme.palette.warning.main,
              boxShadow: coreReady
                ? `0 0 0 3px ${alpha(theme.palette.success.main, 0.22)}`
                : 'none',
            })}
          />
          {!isCollapsed && (
            <Typography
              variant="caption"
              noWrap
              sx={{
                fontWeight: 600,
                fontSize: 11.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {statusLabel}
            </Typography>
          )}
        </Box>
      </Tooltip>

      {/* Context menu */}
      <Menu
        open={Boolean(menuContextPosition)}
        onClose={handleMenuContextClose}
        anchorReference="anchorPosition"
        anchorPosition={
          menuContextPosition
            ? {
                top: menuContextPosition.top,
                left: menuContextPosition.left,
              }
            : undefined
        }
        transitionDuration={200}
        slotProps={{
          list: {
            sx: { py: 0.5 },
          },
        }}
      >
        <MenuItem
          onClick={handleToggleNavCollapsed}
          dense
          disabled={isAutoCollapsed}
        >
          {isAutoCollapsed
            ? t('layout.components.navigation.menu.collapseNavBar')
            : isCollapsed
              ? t('layout.components.navigation.menu.expandNavBar')
              : t('layout.components.navigation.menu.collapseNavBar')}
        </MenuItem>
        <MenuItem
          onClick={menuUnlocked ? handleLockMenu : handleUnlockMenu}
          dense
        >
          {menuUnlocked
            ? t('layout.components.navigation.menu.lock')
            : t('layout.components.navigation.menu.unlock')}
        </MenuItem>
        <MenuItem
          onClick={handleResetMenuOrder}
          dense
          disabled={isDefaultOrder}
        >
          {t('layout.components.navigation.menu.restoreDefaultOrder')}
        </MenuItem>
      </Menu>
    </div>
  )
}
