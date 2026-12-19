export const destinations = [
  {
    root: '/proxies',
    name: '代理与专线',
    pages: [
      ['/proxies', '代理节点'],
      ['/fixed-ip', '固定专线'],
      ['/fixed-ip?tab=multi', '多地区'],
      ['/fixed-ip?tab=preview', '配置预览'],
    ],
  },
  {
    root: '/fixed-ip?tab=rules',
    name: '分流规则',
    pages: [
      ['/fixed-ip?tab=rules', '规则库'],
      ['/fixed-ip?tab=apps', '应用与场景'],
      ['/rules', '内核规则'],
    ],
  },
  {
    root: '/connections',
    name: '网络活动',
    pages: [
      ['/connections', '连接'],
      ['/traffic', '流量账本'],
      ['/logs', '日志'],
    ],
  },
] as const

export function workspaceFor(pathname: string, search: string) {
  const tab = new URLSearchParams(search).get('tab')
  const path =
    pathname === '/fixed-ip' &&
    tab &&
    ['rules', 'apps', 'multi', 'preview'].includes(tab)
      ? pathname + '?tab=' + tab
      : pathname
  const group = destinations.find((g) =>
    g.pages.some(([href]) => href === path),
  )
  return { group, path }
}
