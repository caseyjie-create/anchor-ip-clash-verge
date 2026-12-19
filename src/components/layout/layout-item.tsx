import {
  Chip,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from '@mui/material'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'

import type { SortableItemRenderProps } from '@/components/base/sortable-item'
import { useVerge } from '@/hooks/use-verge'

import { workspaceFor } from './workspace-paths'

interface NavBadge {
  label: string
  color: 'warning' | 'error'
}

interface Props {
  to: string
  children: string
  icon: ReactNode[]
  sortable?: SortableItemRenderProps
  badge?: NavBadge
}
export const LayoutItem = (props: Props) => {
  const { to, children, icon, sortable, badge } = props
  const { verge } = useVerge()
  const { menu_icon } = verge ?? {}
  const navCollapsed = verge?.collapse_navbar ?? false
  const { pathname, search } = useLocation()
  const { group } = workspaceFor(pathname, search)
  const inDemo =
    pathname === '/' && new URLSearchParams(search).get('demo') === '1'
  const selected =
    (pathname === '/' && new URLSearchParams(search).get('view') === 'apps'
      ? '/?view=apps'
      : (group?.root ?? pathname)) === to
  const navigate = useNavigate()

  const effectiveMenuIcon =
    navCollapsed && menu_icon === 'disable' ? 'monochrome' : menu_icon
  return (
    <ListItem ref={sortable?.ref} style={sortable?.style} sx={{ p: 0.25 }}>
      <ListItemButton
        ref={sortable?.handleRef}
        selected={selected}
        sx={{
          borderRadius: 1.5,
          px: 1.25,
          py: 0.4,
          minHeight: 36,
          color: 'text.secondary',
          '&.Mui-selected': {
            color: 'primary.main',
            bgcolor: 'var(--nav-selection)',
          },
          '& .MuiListItemText-primary': {
            fontSize: 13,
            fontWeight: selected ? 650 : 500,
          },
          '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 30 },
          '& svg': { height: 18, width: 18 },
        }}
        title={navCollapsed ? children : undefined}
        aria-label={navCollapsed ? children : undefined}
        onClick={() =>
          navigate(
            inDemo && (to === '/' || to === '/?view=apps')
              ? to === '/'
                ? '/?demo=1'
                : '/?view=apps&demo=1'
              : pathname === '/fixed-ip' &&
                  to === '/proxies' &&
                  group?.root !== to
                ? '/fixed-ip'
                : to,
          )
        }
      >
        {(effectiveMenuIcon === 'monochrome' || !effectiveMenuIcon) && (
          <ListItemIcon>{icon[0]}</ListItemIcon>
        )}
        {effectiveMenuIcon === 'colorful' && (
          <ListItemIcon sx={{ cursor: 'inherit' }}>{icon[1]}</ListItemIcon>
        )}
        <ListItemText sx={{ overflowWrap: 'anywhere' }} primary={children} />
        {badge && !navCollapsed && (
          <Chip
            size="small"
            color={badge.color}
            label={badge.label}
            sx={{
              height: 18,
              fontSize: 10,
              fontWeight: 700,
              ml: 0.25,
              '& .MuiChip-label': { px: 0.75 },
            }}
          />
        )}
      </ListItemButton>
    </ListItem>
  )
}
