import type { TranslationKey } from '@/types/generated/i18n-keys'

export interface WorkspaceDestination {
  readonly root: string
  readonly nameKey: TranslationKey
  readonly pages: ReadonlyArray<readonly [string, TranslationKey]>
}

export const destinations: readonly WorkspaceDestination[] = [
  {
    root: '/fixed-ip',
    nameKey: 'layout.components.navigation.anchor.fixedIp',
    pages: [
      ['/fixed-ip', 'layout.components.navigation.anchor.subTabs.mainLine'],
      [
        '/fixed-ip?tab=preview',
        'layout.components.navigation.anchor.subTabs.yamlPreview',
      ],
    ],
  },
  {
    root: '/fixed-ip?tab=multi',
    nameKey: 'layout.components.navigation.anchor.portPool',
    pages: [
      [
        '/fixed-ip?tab=multi',
        'layout.components.navigation.anchor.subTabs.portPool',
      ],
    ],
  },
  {
    root: '/fixed-ip?tab=rules',
    nameKey: 'layout.components.navigation.anchor.routing',
    pages: [
      [
        '/fixed-ip?tab=rules',
        'layout.components.navigation.anchor.subTabs.ruleCatalog',
      ],
      [
        '/fixed-ip?tab=apps',
        'layout.components.navigation.anchor.subTabs.appsScenes',
      ],
      ['/rules', 'layout.components.navigation.anchor.subTabs.coreRules'],
      [
        '/?view=apps',
        'layout.components.navigation.anchor.subTabs.appDispatch',
      ],
    ],
  },
  {
    root: '/proxies',
    nameKey: 'layout.components.navigation.anchor.dailyProxies',
    pages: [
      ['/proxies', 'layout.components.navigation.anchor.subTabs.nodes'],
      [
        '/profile',
        'layout.components.navigation.anchor.subTabs.subscriptions',
      ],
    ],
  },
  {
    root: '/traffic',
    nameKey: 'layout.components.navigation.anchor.trafficMonitor',
    pages: [
      [
        '/traffic',
        'layout.components.navigation.anchor.subTabs.trafficLedger',
      ],
      [
        '/connections',
        'layout.components.navigation.anchor.subTabs.liveConnections',
      ],
      ['/unlock', 'layout.components.navigation.anchor.subTabs.networkTest'],
      ['/logs', 'layout.components.navigation.anchor.subTabs.runtimeLogs'],
    ],
  },
] as const

export function workspaceFor(pathname: string, search: string) {
  const params = new URLSearchParams(search)
  const tab = params.get('tab')
  const view = params.get('view')
  const path =
    pathname === '/' && view === 'apps'
      ? '/?view=apps'
      : pathname === '/fixed-ip' &&
          tab &&
          ['rules', 'apps', 'multi', 'preview'].includes(tab)
        ? pathname + '?tab=' + tab
        : pathname
  const group = destinations.find((g) =>
    g.pages.some(([href]) => href === path),
  )
  return { group, path }
}
