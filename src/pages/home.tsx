import {
  ArrowBackRounded,
  MoreHorizRounded,
  VisibilityOffOutlined,
  VisibilityOutlined,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Grid,
  IconButton,
  Menu,
  MenuItem,
  Divider,
  Skeleton,
  Tooltip,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { Suspense, lazy, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'

import '@/assets/styles/flight.scss'
import '@/components/home/route-demo.scss'
import { BasePage } from '@/components/base'
import { ApplicationDispatch } from '@/components/home/application-dispatch'
import { ClashModeCard } from '@/components/home/clash-mode-card'
import { NetworkOverview } from '@/components/home/cockpit'
import { CurrentProxyCard } from '@/components/home/current-proxy-card'
import { EnhancedTrafficStats } from '@/components/home/enhanced-traffic-stats'
import { FixedIpStatusCard } from '@/components/home/fixed-ip-status-card'
import { HomeProfileCard } from '@/components/home/home-profile-card'
import { ProxyTunCard } from '@/components/home/proxy-tun-card'
import { useRoutePrivacy } from '@/components/home/use-route-privacy'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { useProfiles } from '@/hooks/use-profiles'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { useBi } from '@/services/anchor-i18n'
import { entry_lightweight_mode, exitApp } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import getSystem from '@/utils/get-system'
import { openExternalUrl } from '@/utils/open-external-url'

const trayExitOnly = getSystem() === 'windows'

const preloadTestCard = () =>
  import('@/components/home/test-card').then((module) => ({
    default: module.TestCard,
  }))
const preloadIpInfoCard = () =>
  import('@/components/home/ip-info-card').then((module) => ({
    default: module.IpInfoCard,
  }))
const preloadClashInfoCard = () =>
  import('@/components/home/clash-info-card').then((module) => ({
    default: module.ClashInfoCard,
  }))
const preloadSystemInfoCard = () =>
  import('@/components/home/system-info-card').then((module) => ({
    default: module.SystemInfoCard,
  }))

const LazyTestCard = lazy(preloadTestCard)
const LazyIpInfoCard = lazy(preloadIpInfoCard)
const LazyClashInfoCard = lazy(preloadClashInfoCard)
const LazySystemInfoCard = lazy(preloadSystemInfoCard)

// Used by bootstrap to initiate optional card imports without blocking render.
// eslint-disable-next-line react-refresh/only-export-components
export const preloadHomePageCards = () =>
  Promise.all([
    preloadTestCard().catch(() => {}),
    preloadIpInfoCard().catch(() => {}),
    preloadClashInfoCard().catch(() => {}),
    preloadSystemInfoCard().catch(() => {}),
  ])

// 定义首页卡片设置接口
interface HomeCardsSettings {
  profile: boolean
  proxy: boolean
  network: boolean
  mode: boolean
  traffic: boolean
  info: boolean
  clashinfo: boolean
  systeminfo: boolean
  test: boolean
  ip: boolean
  [key: string]: boolean
}

const DEFAULT_HOME_CARDS: HomeCardsSettings = {
  info: false,
  profile: true,
  proxy: true,
  network: true,
  mode: true,
  traffic: true,
  clashinfo: true,
  systeminfo: true,
  test: true,
  ip: true,
}

const serializeCardFlags = (cards: HomeCardsSettings) =>
  Object.keys(cards)
    .sort()
    .map((key) => `${key}:${cards[key] ? 1 : 0}`)
    .join('|')

// 首页设置对话框组件接口
interface HomeSettingsDialogProps {
  onClose: () => void
  homeCards: HomeCardsSettings
}

// 首页设置对话框组件
const HomeSettingsDialog = ({
  onClose,
  homeCards,
}: HomeSettingsDialogProps) => {
  const { t } = useTranslation()
  const [cards, setCards] = useState<HomeCardsSettings>(homeCards)
  const { patchVerge } = useVerge()

  const handleToggle = (key: string) => {
    setCards((prev: HomeCardsSettings) => ({
      ...prev,
      [key]: !prev[key],
    }))
  }

  const handleSave = async () => {
    await patchVerge({ home_cards: cards })
    onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('home.page.settings.title')}</DialogTitle>
      <DialogContent>
        <FormGroup>
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.profile || false}
                onChange={() => handleToggle('profile')}
              />
            }
            label={t('home.page.settings.cards.profile')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.proxy || false}
                onChange={() => handleToggle('proxy')}
              />
            }
            label={t('home.page.settings.cards.currentProxy')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.network || false}
                onChange={() => handleToggle('network')}
              />
            }
            label={t('home.page.settings.cards.network')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.mode || false}
                onChange={() => handleToggle('mode')}
              />
            }
            label={t('home.page.settings.cards.proxyMode')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.traffic || false}
                onChange={() => handleToggle('traffic')}
              />
            }
            label={t('home.page.settings.cards.traffic')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.test || false}
                onChange={() => handleToggle('test')}
              />
            }
            label={t('home.page.settings.cards.tests')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.ip || false}
                onChange={() => handleToggle('ip')}
              />
            }
            label={t('home.page.settings.cards.ip')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.clashinfo || false}
                onChange={() => handleToggle('clashinfo')}
              />
            }
            label={t('home.page.settings.cards.clashInfo')}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={cards.systeminfo || false}
                onChange={() => handleToggle('systeminfo')}
              />
            }
            label={t('home.page.settings.cards.systemInfo')}
          />
        </FormGroup>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('shared.actions.cancel')}</Button>
        <Button onClick={handleSave} color="primary">
          {t('shared.actions.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

const DemoPage = lazy(() => import('@/components/home/route-demo-page'))

const HomePage = () => {
  const { search } = useLocation()
  return new URLSearchParams(search).get('demo') === '1' ? (
    <Suspense fallback={<Skeleton variant="rectangular" height={220} />}>
      <DemoPage />
    </Suspense>
  ) : (
    <LiveHome />
  )
}

const LiveHome = () => {
  const { t } = useTranslation()
  const bi = useBi()
  const { verge } = useVerge()
  const { current, mutateProfiles } = useProfiles()
  const { runningMode } = useSystemState()
  const mixedPort = useDisplayedMixedPort()
  const navigate = useNavigate()
  const { search, state } = useLocation()
  const searchParams = useMemo(() => new URLSearchParams(search), [search])
  const view = searchParams.get('view') || 'network'
  const navState = state as
    | { processName?: string; connectionId?: string; lineId?: string }
    | null
  const targetProcess = searchParams.get('process') || navState?.processName
  const targetConnectionId =
    searchParams.get('conn') || navState?.connectionId
  const targetLineId = searchParams.get('line') || navState?.lineId
  const [selected, setSelected] = useState('')
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const { masked, toggle } = useRoutePrivacy()
  const [confirmExit, setConfirmExit] = useState(false)
  const go = (
    target: string,
    opts?:
      | string
      | { processName?: string; connectionId?: string; lineId?: string },
  ) => {
    setMenu(null)
    const detail = typeof opts === 'string' ? { processName: opts } : opts
    if (target === 'network') {
      void navigate('/')
      return
    }
    const params = new URLSearchParams({ view: target })
    if (detail?.processName) params.set('process', detail.processName)
    if (detail?.connectionId) params.set('conn', detail.connectionId)
    if (detail?.lineId) params.set('line', detail.lineId)
    void navigate('/?' + params.toString(), {
      state: detail,
    })
  }
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 卡片显示状态
  const homeCards =
    (verge?.home_cards as HomeCardsSettings | undefined) ?? DEFAULT_HOME_CARDS

  // 文档链接函数
  const toGithubDoc = useLockFn(() =>
    openExternalUrl(
      'https://github.com/caseyjie-create/social-fixed-ip-guide',
    ).catch(showNotice.error),
  )

  // 新增：打开设置弹窗
  const openSettings = useCallback(() => {
    setSettingsOpen(true)
  }, [])

  const renderCard = useCallback(
    (cardKey: string, component: React.ReactNode, size: number = 6) => {
      if (!homeCards[cardKey]) return null

      return (
        <Grid size={size} key={cardKey}>
          {component}
        </Grid>
      )
    },
    [homeCards],
  )

  const criticalCards = useMemo(
    () => [
      renderCard(
        'profile',
        <HomeProfileCard current={current} onProfileUpdated={mutateProfiles} />,
      ),
      renderCard('proxy', <CurrentProxyCard />),
    ],
    [current, mutateProfiles, renderCard],
  )

  const nonCriticalCards = useMemo(
    () => [
      renderCard(
        'test',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyTestCard />
        </Suspense>,
      ),
      renderCard(
        'ip',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyIpInfoCard />
        </Suspense>,
      ),
      renderCard(
        'clashinfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazyClashInfoCard />
        </Suspense>,
      ),
      renderCard(
        'systeminfo',
        <Suspense fallback={<Skeleton variant="rectangular" height={200} />}>
          <LazySystemInfoCard />
        </Suspense>,
      ),
    ],
    [renderCard],
  )
  const localizedPageTitles: Record<string, string> = {
    network: bi('概览', 'Overview'),
    apps: bi('应用调度', 'App Dispatch'),
    lines: bi('专线与出口', 'Lines & Exits'),
    nodes: bi('订阅与节点', 'Subscriptions & Nodes'),
    traffic: bi('流量统计', 'Traffic Stats'),
    tools: bi('工具与信息', 'Tools & Info'),
  }
  return (
    <BasePage
      className="flight-home"
      title={
        view === 'apps' ? (
          <WorkspaceTabs />
        ) : (
          <div className="flight-page-title">
            {view !== 'network' && (
              <IconButton
                size="small"
                aria-label={bi('返回总览驾驶舱', 'Back to Cockpit')}
                onClick={() => go('network')}
              >
                <ArrowBackRounded fontSize="small" />
              </IconButton>
            )}
            <span>
              {view === 'network'
                ? t('layout.components.navigation.anchor.overview')
                : (localizedPageTitles[view] ??
                  t('layout.components.navigation.anchor.overview'))}
            </span>
            {view === 'network' && runningMode === 'Sidecar' && (
              <span
                className="coexist-pill"
                title={t(
                  'layout.components.navigation.anchor.sidebar.coexistTooltip',
                )}
              >
                {bi(
                  `独立运行 :${mixedPort} · 不干扰原版 Clash`,
                  `Isolated :${mixedPort} · Coexists with Clash`,
                )}
              </span>
            )}
          </div>
        )
      }
      header={
        <Box className="network-controls">
          {['network', 'apps', 'lines'].includes(view) && (
            <Tooltip
              title={
                masked
                  ? bi('显示地址和端口', 'Show addresses & ports')
                  : bi(
                      '截图隐私 · 隐藏概览和应用调度中的地址与端口',
                      'Screenshot privacy · Mask IPs and ports in Overview & App Dispatch',
                    )
              }
            >
              <IconButton
                size="small"
                aria-label={bi('截图隐私', 'Screenshot privacy')}
                aria-pressed={masked}
                onClick={toggle}
                color={masked ? 'primary' : 'default'}
              >
                {masked ? (
                  <VisibilityOffOutlined fontSize="small" />
                ) : (
                  <VisibilityOutlined fontSize="small" />
                )}
              </IconButton>
            </Tooltip>
          )}
          {homeCards.mode && <ClashModeCard />}
          {homeCards.network && <ProxyTunCard />}
          <Tooltip title={bi('更多操作', 'More actions')}>
            <IconButton
              size="small"
              aria-label={bi('更多操作', 'More actions')}
              onClick={(e) => setMenu(e.currentTarget)}
            >
              <MoreHorizRounded fontSize="small" />
            </IconButton>
          </Tooltip>
          <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
            {Object.entries(localizedPageTitles)
              .filter(([key]) => key !== view)
              .map(([key, label]) => (
                <MenuItem key={key} onClick={() => go(key)}>
                  {label}
                </MenuItem>
              ))}
            <MenuItem onClick={() => void navigate('/?demo=1')}>
              {bi('体验多 IP 演示', 'Try Multi-IP Demo')}
            </MenuItem>
            <Divider />
            <MenuItem
              onClick={() => {
                setMenu(null)
                openSettings()
              }}
            >
              {t('home.page.tooltips.settings')}
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMenu(null)
                void toGithubDoc()
              }}
            >
              {t('home.page.tooltips.manual')}
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMenu(null)
                void mutate(() => entry_lightweight_mode(), {
                  id: 'entry-lightweight-mode',
                }).catch(() => {})
              }}
            >
              {t('home.page.tooltips.lightweightMode')}
            </MenuItem>
            {!trayExitOnly && <Divider />}
            {!trayExitOnly && (
              <MenuItem
                onClick={() => {
                  setMenu(null)
                  setConfirmExit(true)
                }}
              >
                {bi('退出 AnchorIP', 'Quit AnchorIP')}
              </MenuItem>
            )}
          </Menu>
        </Box>
      }
    >
      <Dialog
        open={!trayExitOnly && confirmExit}
        onClose={() => setConfirmExit(false)}
        maxWidth="xs"
      >
        <DialogTitle>{bi('退出 AnchorIP？', 'Quit AnchorIP?')}</DialogTitle>
        <DialogContent>
          {bi(
            '退出会停止代理和专线，正在使用它们的应用可能断网。只想在后台继续运行，请关闭主窗口。',
            'Quitting stops the proxy core and Fixed IP lines, which may disconnect protected apps. Close the window instead to keep running in the background.',
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmExit(false)}>
            {t('shared.actions.cancel')}
          </Button>
          <Button
            color="error"
            onClick={() => {
              setConfirmExit(false)
              void mutate(() => exitApp(), {
                id: 'exit-app',
                errorNotice: false,
              }).catch(showNotice.error)
            }}
          >
            {bi('退出 AnchorIP', 'Quit AnchorIP')}
          </Button>
        </DialogActions>
      </Dialog>
      {view === 'apps' ? (
        <ApplicationDispatch
          initialProcess={targetProcess}
          initialConnectionId={targetConnectionId}
          initialLineId={targetLineId}
          key={`${targetProcess ?? ''}|${targetConnectionId ?? ''}|${targetLineId ?? ''}`}
        />
      ) : view === 'lines' ? (
        <FixedIpStatusCard selected={selected} select={setSelected} />
      ) : view === 'traffic' ? (
        <>
          <EnhancedTrafficStats />
          <div className="flight-links">
            <Button onClick={() => void navigate('/traffic')}>
              {bi('流量账本', 'Traffic Ledger')}
            </Button>
            <Button onClick={() => void navigate('/connections')}>
              {bi('活动连接', 'Live Connections')}
            </Button>
            <Button onClick={() => go('apps')}>
              {bi('应用调度', 'App Dispatch')}
            </Button>
          </div>
        </>
      ) : view === 'tools' || view === 'nodes' ? (
        <Grid container spacing={2} columns={{ xs: 6, sm: 12 }}>
          {view === 'nodes' && (
            <Grid size={12}>
              <div className="nodes-purpose">
                <div>
                  <b>{bi('这里调整日常代理', 'Daily Proxy Selection')}</b>
                  <span>
                    {bi(
                      '只影响跟随对应策略组的流量。固定专线的第一跳请在专线入口单独选择。',
                      'Affects regular traffic following these groups. Fixed IP first-hop transit is configured separately.',
                    )}
                  </span>
                </div>
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => void navigate('/proxies?purpose=entry')}
                >
                  {bi('选择专线中转节点', 'Select Fixed IP Transit')}
                </Button>
              </div>
            </Grid>
          )}
          {view === 'nodes' ? criticalCards : nonCriticalCards}
          {!(view === 'nodes' ? criticalCards : nonCriticalCards).some(
            Boolean,
          ) && (
            <Button onClick={openSettings}>
              {bi('选择显示的工具', 'Choose Visible Tools')}
            </Button>
          )}
          {view === 'nodes' && (
            <Grid size={12}>
              <Button onClick={() => void navigate('/profile')}>
                {bi('管理订阅', 'Manage Subscriptions')}
              </Button>
              <Button onClick={() => void navigate('/proxies')}>
                {bi('管理日常代理组', 'Manage Daily Proxy Groups')}
              </Button>
              <Button onClick={() => void navigate('/fixed-ip?step=airport')}>
                {bi('专线入口与质量评估', 'Line Entry & Quality')}
              </Button>
            </Grid>
          )}
        </Grid>
      ) : (
        <NetworkOverview
          selected={selected}
          select={setSelected}
          openApp={(target) => go('apps', target)}
          showLines={() => go('lines')}
          showNodes={() => go('nodes')}
        />
      )}
      {settingsOpen && (
        <HomeSettingsDialog
          key={serializeCardFlags(homeCards)}
          onClose={() => setSettingsOpen(false)}
          homeCards={homeCards}
        />
      )}
    </BasePage>
  )
}

export default HomePage
