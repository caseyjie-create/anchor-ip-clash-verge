export const destinations = [
  {
    root: '/fixed-ip',
    name: '固定专线',
    pages: [
      ['/fixed-ip', '主专线配置'],
      ['/fixed-ip?tab=preview', '配置预览'],
    ],
  },
  {
    root: '/fixed-ip?tab=multi',
    name: '端口池 · 指纹浏览器',
    pages: [['/fixed-ip?tab=multi', '端口池 · 指纹浏览器']],
  },
  {
    root: '/fixed-ip?tab=rules',
    name: '分流与防封',
    pages: [
      ['/fixed-ip?tab=rules', '网站规则库'],
      ['/fixed-ip?tab=apps', '应用与场景'],
      ['/rules', '内核规则'],
      ['/?view=apps', '应用调度'],
    ],
  },
  {
    root: '/proxies',
    name: '日常代理与订阅',
    pages: [
      ['/proxies', '机场节点'],
      ['/profile', '订阅管理'],
    ],
  },
  {
    root: '/traffic',
    name: '流量与监测',
    pages: [
      ['/traffic', '流量账本'],
      ['/connections', '实时连接'],
      ['/unlock', '网络测试'],
      ['/logs', '运行日志'],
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
