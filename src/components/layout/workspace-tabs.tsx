import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'

import { workspaceFor } from './workspace-paths'

export function WorkspaceTabs() {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const { group, path } = workspaceFor(pathname, search)
  return (
    <nav className="work-tabs" aria-label={group ? t(group.nameKey) : undefined}>
      {group?.pages.map(([href, labelKey]) => (
        <Link
          key={href}
          to={href}
          aria-current={href === path ? 'page' : undefined}
        >
          {t(labelKey)}
        </Link>
      ))}
    </nav>
  )
}
