import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'
import ExploreOutlinedIcon from '@mui/icons-material/ExploreOutlined'
import ForkRightOutlinedIcon from '@mui/icons-material/ForkRightOutlined'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import ShowChartOutlinedIcon from '@mui/icons-material/ShowChartOutlined'
import SpeedOutlinedIcon from '@mui/icons-material/SpeedOutlined'
import SubjectOutlinedIcon from '@mui/icons-material/SubjectOutlined'
import VpnLockOutlinedIcon from '@mui/icons-material/VpnLockOutlined'
import { type ComponentType, type ReactNode } from 'react'

import ConnectionsSvg from '@/assets/image/itemicon/connections.svg?react'
import HomeSvg from '@/assets/image/itemicon/home.svg?react'
import LogsSvg from '@/assets/image/itemicon/logs.svg?react'
import ProfilesSvg from '@/assets/image/itemicon/profiles.svg?react'
import ProxiesSvg from '@/assets/image/itemicon/proxies.svg?react'
import RulesSvg from '@/assets/image/itemicon/rules.svg?react'
import SettingsSvg from '@/assets/image/itemicon/settings.svg?react'
import UnlockSvg from '@/assets/image/itemicon/unlock.svg?react'

import { navigationItems } from './_navigation-meta'
import ConnectionsPage from './connections'
import FixedIpPage from './fixed-ip'
import HomePage from './home'
import LogsPage from './logs'
import ProfilePage from './profiles'
import ProxyPage from './proxies'
import ResourcesPage from './resources'
import RulesPage from './rules'
import SettingPage from './settings'
import TrafficLedgerPage from './traffic'
import UnlockPage from './unlock'

type NavigationItem = {
  label: (typeof navigationItems)[keyof typeof navigationItems]['label']
  path: string
  icon: ReactNode[]
  Component: ComponentType
}

export const navItems: NavigationItem[] = [
  {
    ...navigationItems.home,
    icon: [<DashboardOutlinedIcon key="mui" />, <HomeSvg key="svg" />],
    Component: HomePage,
  },
  {
    ...navigationItems.proxies,
    icon: [<HubOutlinedIcon key="mui" />, <ProxiesSvg key="svg" />],
    Component: ProxyPage,
  },
  {
    ...navigationItems.profiles,
    icon: [<LayersOutlinedIcon key="mui" />, <ProfilesSvg key="svg" />],
    Component: ProfilePage,
  },
  {
    ...navigationItems.fixedIp,
    icon: [
      <VpnLockOutlinedIcon key="mui" />,
      <VpnLockOutlinedIcon key="svg" color="primary" />,
    ],
    Component: FixedIpPage,
  },
  {
    ...navigationItems.traffic,
    icon: [
      <BarChartOutlinedIcon key="mui" />,
      <BarChartOutlinedIcon key="svg" color="success" />,
    ],
    Component: TrafficLedgerPage,
  },
  {
    ...navigationItems.resources,
    icon: [
      <ExploreOutlinedIcon key="mui" />,
      <ExploreOutlinedIcon key="svg" color="warning" />,
    ],
    Component: ResourcesPage,
  },
  {
    ...navigationItems.connections,
    icon: [<ShowChartOutlinedIcon key="mui" />, <ConnectionsSvg key="svg" />],
    Component: ConnectionsPage,
  },
  {
    ...navigationItems.rules,
    icon: [<ForkRightOutlinedIcon key="mui" />, <RulesSvg key="svg" />],
    Component: RulesPage,
  },
  {
    ...navigationItems.logs,
    icon: [<SubjectOutlinedIcon key="mui" />, <LogsSvg key="svg" />],
    Component: LogsPage,
  },
  {
    ...navigationItems.unlock,
    icon: [<SpeedOutlinedIcon key="mui" />, <UnlockSvg key="svg" />],
    Component: UnlockPage,
  },
  {
    ...navigationItems.settings,
    icon: [<SettingsOutlinedIcon key="mui" />, <SettingsSvg key="svg" />],
    Component: SettingPage,
  },
]
