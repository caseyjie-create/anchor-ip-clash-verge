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

const pageTitles: Record<string, string> = {
  network: '概览',
  apps: '应用调度',
  lines: '专线与出口',
  nodes: '订阅与节点',
  traffic: '流量统计',
  tools: '工具与信息',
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
  const { verge } = useVerge()
  const { current, mutateProfiles } = useProfiles()
  const { runningMode } = useSystemState()
  const mixedPort = useDisplayedMixedPort()
  const navigate = useNavigate()
  const { search, state } = useLocation()
  const view = new URLSearchParams(search).get('view') || 'network'
  const [selected, setSelected] = useState('')
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const { masked, toggle } = useRoutePrivacy()
  const [confirmExit, setConfirmExit] = useState(false)
  const go = (target: string, processName?: string) => {
    setMenu(null)
    void navigate(target === 'network' ? '/' : '/?view=' + target, {
      state: { processName },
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
                aria-label="返回总览驾驶舱"
                onClick={() => go('network')}
              >
                <ArrowBackRounded fontSize="small" />
              </IconButton>
            )}
            <span>
              {view === 'network'
                ? '总览驾驶舱'
                : (pageTitles[view] ?? '总览驾驶舱')}
            </span>
            {view === 'network' && runningMode === 'Sidecar' && (
              <span
                className="coexist-pill"
                title="AnchorIP 运行在独立内核与独立端口，与原版 Clash Verge 安全共存"
              >
                独立运行 :{mixedPort} · 不干扰原版 Clash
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
                  ? '显示地址和端口'
                  : '截图隐私 · 隐藏概览和应用调度中的地址与端口'
              }
            >
              <IconButton
                size="small"
                aria-label="截图隐私"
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
          <Tooltip title="更多操作">
            <IconButton
              size="small"
              aria-label="更多操作"
              onClick={(e) => setMenu(e.currentTarget)}
            >
              <MoreHorizRounded fontSize="small" />
            </IconButton>
          </Tooltip>
          <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
            {Object.entries(pageTitles)
              .filter(([key]) => key !== view)
              .map(([key, label]) => (
                <MenuItem key={key} onClick={() => go(key)}>
                  {label}
                </MenuItem>
              ))}
            <MenuItem onClick={() => void navigate('/?demo=1')}>
              体验多 IP 演示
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
                退出 AnchorIP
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
        <DialogTitle>退出 AnchorIP？</DialogTitle>
        <DialogContent>
          退出会停止代理和专线，正在使用它们的应用可能断网。只想在后台继续运行，请关闭主窗口。
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmExit(false)}>取消</Button>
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
            退出 AnchorIP
          </Button>
        </DialogActions>
      </Dialog>
      {view === 'apps' ? (
        <ApplicationDispatch
          initialProcess={state?.processName}
          key={state?.processName}
        />
      ) : view === 'lines' ? (
        <FixedIpStatusCard selected={selected} select={setSelected} />
      ) : view === 'traffic' ? (
        <>
          <EnhancedTrafficStats />
          <div className="flight-links">
            <Button onClick={() => void navigate('/traffic')}>流量账本</Button>
            <Button onClick={() => void navigate('/connections')}>
              活动连接
            </Button>
            <Button onClick={() => go('apps')}>应用调度</Button>
          </div>
        </>
      ) : view === 'tools' || view === 'nodes' ? (
        <Grid container spacing={2} columns={{ xs: 6, sm: 12 }}>
          {view === 'nodes' && (
            <Grid size={12}>
              <div className="nodes-purpose">
                <div>
                  <b>这里调整日常代理</b>
                  <span>
                    只影响跟随对应策略组的流量。固定专线的第一跳请在专线入口单独选择。
                  </span>
                </div>
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => void navigate('/proxies?purpose=entry')}
                >
                  选择专线中转节点
                </Button>
              </div>
            </Grid>
          )}
          {view === 'nodes' ? criticalCards : nonCriticalCards}
          {!(view === 'nodes' ? criticalCards : nonCriticalCards).some(
            Boolean,
          ) && <Button onClick={openSettings}>选择显示的工具</Button>}
          {view === 'nodes' && (
            <Grid size={12}>
              <Button onClick={() => void navigate('/profile')}>
                管理订阅
              </Button>
              <Button onClick={() => void navigate('/proxies')}>
                管理日常代理组
              </Button>
              <Button onClick={() => void navigate('/fixed-ip?step=airport')}>
                专线入口与质量评估
              </Button>
            </Grid>
          )}
        </Grid>
      ) : (
        <NetworkOverview
          selected={selected}
          select={setSelected}
          openApp={(name) => go('apps', name)}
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
