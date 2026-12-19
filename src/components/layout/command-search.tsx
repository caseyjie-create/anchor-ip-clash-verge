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
  '/resources': '资源中心 推荐 服务商 机场 VPS 住宅 IP',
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
    { path: '/fixed-ip?tab=apps', label: '应用分流 · 场景切换' },
    { path: '/fixed-ip?tab=multi', label: '多地区分流 · 多 IP 独立代理端口' },
    {
      path: '/fixed-ip?step=airport',
      label: '固定 IP 设置向导 · 节点质量评估',
    },
    { path: '/fixed-ip?step=vps', label: '设置跳板 VPS · SSH 部署' },
    { path: '/fixed-ip?step=review', label: '专线故障诊断与修复' },
    { path: '/?view=lines', label: '专线状态 · 固定 IP 出口监控' },
    { path: '/?view=tools', label: '网络工具 · 内核与系统信息' },
    { path: '/?view=traffic', label: '实时流量统计' },
    { path: '/profile?import=verge', label: '从 Clash Verge 导入订阅' },
    { path: '/fixed-ip?tab=preview', label: 'YAML 注入预览' },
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
          label: '规则库 / ' + category.title,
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
        title="查找功能 · Ctrl K"
        aria-label="查找功能"
      >
        <SearchRounded fontSize="small" />
        {!collapsed && (
          <>
            查找功能<kbd>Ctrl K</kbd>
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
          noOptionsText="没有匹配的功能"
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
              placeholder="搜索页面、分类、应用、域名或设置…"
            />
          )}
        />
      </Dialog>
    </>
  )
}
