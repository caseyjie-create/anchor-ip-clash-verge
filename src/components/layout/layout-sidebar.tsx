import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import { AppsOutlined } from '@mui/icons-material'
import RouteOutlined from '@mui/icons-material/RouteOutlined'
import { Box, List, Menu, MenuItem } from '@mui/material'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useResourceCatalog } from '@/hooks/use-resource-catalog'
import { useVerge } from '@/hooks/use-verge'
import { useNavMenuOrder } from '@/pages/_layout/hooks'
import { navItems } from '@/pages/_navigation'

import { SortableItem } from '../base'

import { CommandSearch } from './command-search'
import { LayoutItem } from './layout-item'
import { UpdateButton } from './update-button'
import { destinations } from './workspace-paths'

type MenuContextPosition = { top: number; left: number }

interface LayoutSidebarProps {
  isCollapsed: boolean
}

const sidebarItems = navItems.flatMap((item) =>
  item.path === '/fixed-ip'
    ? [
        item,
        {
          ...item,
          path: '/fixed-ip?tab=rules',
          icon: [
            <RouteOutlined key="route" />,
            <RouteOutlined key="route-color" color="primary" />,
          ],
        },
        {
          ...item,
          path: '/?view=apps',
          icon: [
            <AppsOutlined key="apps" />,
            <AppsOutlined key="apps-color" color="primary" />,
          ],
        },
      ]
    : [item],
)
const order = [
  '/',
  '/proxies',
  '/profile',
  '/fixed-ip?tab=rules',
  '/?view=apps',
  '/connections',
  '/unlock',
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
  const { isCollapsed } = props
  const { t } = useTranslation()
  const { verge, mutateVerge, patchVerge } = useVerge()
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
    void patchVerge({ collapse_navbar: !isCollapsed })
  }, [isCollapsed, patchVerge])

  const labelFor = (item: (typeof navItems)[number]) => {
    if (item.path === '/?view=apps') return '应用调度'
    if (item.path === '/unlock') return '网络测试'
    if (item.path === '/fixed-ip?tab=rules') return '规则库'
    const label = t(item.label)
    if (item.path === '/resources') return '服务商推荐'
    if (verge?.language !== 'zh') return label
    return item.path === '/' ? '概览' : label.replaceAll(' ', '')
  }
  const resourceBadge = hasUnreadCampaign
    ? { label: '新', color: 'error' as const }
    : hasActiveCampaign
      ? { label: '活动', color: 'warning' as const }
      : undefined

  const navMenuItems = menuOrder.map((path, index) => {
    const item = navItemMap.get(path)
    if (!item) return null
    const label =
      destinations.find((g) => g.root === item.path)?.name ?? labelFor(item)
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
          {!isCollapsed && <strong>AnchorIP</strong>}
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
        <MenuItem onClick={handleToggleNavCollapsed} dense>
          {isCollapsed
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
