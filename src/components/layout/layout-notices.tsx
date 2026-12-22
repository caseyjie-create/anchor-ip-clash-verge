import { Alert } from '@mui/material'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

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
  const { t } = useTranslation()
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
      {t('layout.components.navigation.anchor.notices.portConflict', {
        ports: ports.join(', '),
      })}
    </Alert>
  )
}

const AnnouncementBar = () => {
  const { t } = useTranslation()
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
      <strong>
        {notice.kind === 'version'
          ? t('layout.components.navigation.anchor.notices.versionAlert')
          : t('layout.components.navigation.anchor.notices.announcement')}
      </strong>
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
