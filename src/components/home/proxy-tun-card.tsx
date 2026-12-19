import { useTranslation } from 'react-i18next'

import ProxyControlSwitches from '@/components/shared/proxy-control-switches'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { showNotice } from '@/services/notice-service'

export const ProxyTunCard = () => {
  const { t } = useTranslation()
  const { indicator } = useSystemProxyState()
  const { isTunModeAvailable } = useSystemState()
  const { verge } = useVerge()
  return (
    <>
      <div
        className="net-control"
        title={
          indicator
            ? t('home.components.proxyTun.status.systemProxyEnabled')
            : t('home.components.proxyTun.status.systemProxyDisabled')
        }
      >
        <ProxyControlSwitches
          compact
          label={t('settings.sections.system.toggles.systemProxy')}
          onError={(e) => showNotice.error(e)}
        />
      </div>
      <div
        className="net-control"
        title={
          !isTunModeAvailable
            ? t('home.components.proxyTun.status.tunModeServiceRequired')
            : verge?.enable_tun_mode
              ? t('home.components.proxyTun.status.tunModeEnabled')
              : t('home.components.proxyTun.status.tunModeDisabled')
        }
      >
        <ProxyControlSwitches
          compact
          label={t('settings.sections.system.toggles.tunMode')}
          onError={(e) => showNotice.error(e)}
        />
      </div>
    </>
  )
}
