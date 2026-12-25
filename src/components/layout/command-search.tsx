import SearchRounded from '@mui/icons-material/SearchRounded'
import {
  Autocomplete,
  Dialog,
  TextField,
  type PopperProps,
} from '@mui/material'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import useSWR from 'swr'

import { searchSettings } from '@/components/setting/settings-catalog'
import { getFixedIpPresetCatalog } from '@/services/cmds'
import getSystem from '@/utils/get-system'

function SearchResults({ open, children }: PopperProps) {
  return open && typeof children !== 'function' ? <div>{children}</div> : null
}

type Destination = { label: string; path: string; icon?: ReactNode }
const keywords: Record<string, string> = {
  '/': '首页 驾驶舱 dashboard 网络总览 航线视图',
  '/?view=apps': '应用追踪 应用级分流 进程路径',
  '/profile':
    '多机场 订阅迁移 本地文件 Merge Script 脚本 覆写 预检 更新 自动回滚',
  '/proxies': '节点 测速 代理组 临时链式代理',
  '/unlock': '解锁 流媒体 测试',
  '/fixed-ip': 'VPS IP 住宅 部署 诊断 加密备份 端口',
  '/fixed-ip?tab=rules': 'AI 社媒 预设 规则库',
  '/resources': '资源中心 推荐 服务商 VPS 住宅 IP 指纹浏览器',
  '/traffic': '流量 审计',
  '/connections': '进程 连接详情',
}
export function CommandSearch({
  items,
  collapsed,
}: {
  items: Destination[]
  collapsed: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !e.altKey &&
        !e.shiftKey &&
        !e.defaultPrevented &&
        !document.querySelector('[role="dialog"]') &&
        !(
          e.target instanceof HTMLElement &&
          e.target.closest('input, textarea, [contenteditable],.monaco-editor')
        )
      ) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])
  const { data: library } = useSWR(
    open ? ['getFixedIpPresetCatalog'] : null,
    () => getFixedIpPresetCatalog(false),
    { revalidateOnFocus: false },
  )
  const options: Destination[] = [
    ...items,
    {
      path: '/fixed-ip?tab=apps',
      label: t('layout.components.navigation.anchor.search.appsScenes'),
    },
    {
      path: '/fixed-ip?tab=multi',
      label: t('layout.components.navigation.anchor.search.portPool'),
    },
    {
      path: '/fixed-ip?step=airport',
      label: t('layout.components.navigation.anchor.search.wizardEntry'),
    },
    {
      path: '/fixed-ip?step=vps',
      label: t('layout.components.navigation.anchor.search.vpsDeploy'),
    },
    {
      path: '/fixed-ip?step=review',
      label: t('layout.components.navigation.anchor.search.chainDiag'),
    },
    {
      path: '/?view=lines',
      label: t('layout.components.navigation.anchor.search.lineStatus'),
    },
    {
      path: '/?view=tools',
      label: t('layout.components.navigation.anchor.search.networkTools'),
    },
    {
      path: '/?view=traffic',
      label: t('layout.components.navigation.anchor.search.liveTraffic'),
    },
    {
      path: '/profile?import=verge',
      label: t('layout.components.navigation.anchor.search.importVerge'),
    },
    {
      path: '/fixed-ip?tab=preview',
      label: t('layout.components.navigation.anchor.search.yamlPreview'),
    },
  ]
  const matches = options.filter(({ path, label }) =>
    (label + ' ' + path + ' ' + (keywords[path] ?? ''))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  if (open && query.trim()) {
    const term = query.trim().toLowerCase()
    for (const category of library?.categories ?? []) {
      const path = '/fixed-ip?tab=rules&q='
      if (category.title.toLowerCase().includes(term)) {
        matches.push({
          label:
            t('layout.components.navigation.anchor.search.ruleCatalogPrefix') +
            category.title,
          path: path + encodeURIComponent(category.title),
        })
      }
      for (const item of category.items) {
        if (
          item.name.toLowerCase().includes(term) ||
          item.domains.some((domain) => domain.toLowerCase().includes(term))
        ) {
          matches.push({
            label: category.title + ' / ' + item.name,
            path: path + encodeURIComponent(item.name),
          })
        }
      }
    }
    for (const { name, section } of searchSettings(
      query,
      getSystem(),
      (k) => t(k),
      (k) => t(k, { lng: 'en' }),
    )) {
      matches.push({
        label: t(section) + ' / ' + t(name),
        path: '/settings?q=' + encodeURIComponent(t(name)),
      })
    }
  }
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  return (
    <>
      <button
        className="anchor-find"
        onClick={() => setOpen(true)}
        title={`${t('layout.components.navigation.anchor.search.trigger')} · Ctrl K`}
        aria-label={t('layout.components.navigation.anchor.search.trigger')}
      >
        <SearchRounded fontSize="small" />
        {!collapsed && (
          <>
            {t('layout.components.navigation.anchor.search.trigger')}
            <kbd>Ctrl K</kbd>
          </>
        )}
      </button>
      <Dialog
        fullWidth
        maxWidth="xs"
        open={open}
        onClose={close}
        slotProps={{ paper: { sx: { alignSelf: 'flex-start', mt: '10vh' } } }}
      >
        <Autocomplete<Destination>
          slots={{ popper: SearchResults }}
          slotProps={{
            listbox: { sx: { maxHeight: '55vh' } },
            paper: { elevation: 0 },
          }}
          openOnFocus
          autoHighlight
          options={matches}
          filterOptions={(rows) => rows}
          noOptionsText={t('layout.components.navigation.anchor.search.empty')}
          getOptionKey={(o) => o.label + o.path}
          onInputChange={(_, v) => setQuery(v)}
          onChange={(_, v) => {
            if (v) {
              close()
              void navigate(v.path)
            }
          }}
          renderOption={({ key, ...props }, o) => (
            <li key={key} {...props} style={{ gap: 12, fontSize: 14 }}>
              {o.icon ?? <SearchRounded fontSize="small" />}
              {o.label}
            </li>
          )}
          renderInput={(params) => (
            <TextField
              {...params}
              autoFocus
              placeholder={t(
                'layout.components.navigation.anchor.search.placeholder',
              )}
            />
          )}
        />
      </Dialog>
    </>
  )
}
