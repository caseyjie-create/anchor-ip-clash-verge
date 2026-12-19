import { Link, useLocation } from 'react-router'

import { workspaceFor } from './workspace-paths'

export function WorkspaceTabs() {
  const { pathname, search } = useLocation()
  const { group, path } = workspaceFor(pathname, search)
  return (
    <nav className="work-tabs" aria-label={group?.name}>
      {group?.pages.map(([href, label]) => (
        <Link
          key={href}
          to={href}
          aria-current={href === path ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
