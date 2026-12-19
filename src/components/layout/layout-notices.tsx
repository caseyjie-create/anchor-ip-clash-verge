import { Alert } from '@mui/material'
import { useEffect, useState } from 'react'

import { useResourceCatalog } from '@/hooks/use-resource-catalog'
import { getProxyConflictPorts } from '@/services/cmds'

const DISMISSED_KEY = 'anchor_ip_dismissed_announcement'
const bannerStyle = {
  py: 0,
  borderRadius: 0,
  overflowWrap: 'anywhere',
  maxHeight: '20vh',
  overflowY: 'auto',
} as const

const ProxyWarning = () => {
  const [ports, setPorts] = useState<number[]>([])
  useEffect(() => {
    let active = true
    void getProxyConflictPorts()
      .then((found) => {
        if (active) setPorts(found)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  if (!ports.length) return null
  return (
    <Alert severity="warning" sx={bannerStyle} onClose={() => setPorts([])}>
      本机端口 {ports.join('、')} 正在使用。若同时运行了其他 Clash
      客户端，请关闭其系统代理，避免代理设置被覆盖。
    </Alert>
  )
}

const AnnouncementBar = () => {
  const { data } = useResourceCatalog()
  const notice = data?.catalog.announcement
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED_KEY)
    } catch {
      return null
    }
  })
  const [now, setNow] = useState(Date.now)
  const expiry = notice?.expiresAt ? Date.parse(notice.expiresAt) : undefined
  useEffect(() => {
    if (!expiry || expiry <= now) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(expiry - Date.now(), 2_147_483_647),
    )
    return () => clearTimeout(timer)
  }, [expiry, now])
  if (!notice || dismissed === notice.id || (expiry && expiry <= now))
    return null

  const dismiss = () => {
    setDismissed(notice.id)
    try {
      localStorage.setItem(DISMISSED_KEY, notice.id)
    } catch {
      // Session dismissal still works when storage is unavailable.
    }
  }
  return (
    <Alert severity="info" role="status" sx={bannerStyle} onClose={dismiss}>
      <strong>{notice.kind === 'version' ? '版本提醒' : '公告'}</strong>
      {' · '}
      {notice.message}
    </Alert>
  )
}

export const LayoutNotices = ({ checkProxy }: { checkProxy: boolean }) => (
  <>
    {checkProxy && <ProxyWarning />}
    <AnnouncementBar />
  </>
)
