import { GitHub, HelpOutlineRounded } from '@mui/icons-material'
import { Box, IconButton, Grid, Stack, Tooltip, Typography } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'

import { BasePage } from '@/components/base'
import { RecoveryCenter } from '@/components/setting/mods/recovery-center'
import SettingClash from '@/components/setting/setting-clash'
import SettingSystem from '@/components/setting/setting-system'
import SettingVergeAdvanced from '@/components/setting/setting-verge-advanced'
import SettingVergeBasic from '@/components/setting/setting-verge-basic'
import { SettingsSearch } from '@/components/setting/settings-search'
import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { useSystemState } from '@/hooks/use-system-state'
import { useBi } from '@/services/anchor-i18n'
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'
import { version } from '@root/package.json'

const SettingPage = () => {
  const { t } = useTranslation()
  const bi = useBi()
  const { runningMode } = useSystemState()
  const mixedPort = useDisplayedMixedPort()

  const onError = (err: any) => {
    showNotice.error(err)
  }

  const toGithubRepo = useLockFn(() =>
    openExternalUrl(
      'https://github.com/caseyjie-create/anchor-ip-clash-verge',
    ).catch(onError),
  )

  const toGithubDoc = useLockFn(() =>
    openExternalUrl(
      'https://github.com/caseyjie-create/social-fixed-ip-guide',
    ).catch(onError),
  )

  const location = useLocation()
  return (
    <SettingsSearch
      key={location.key}
      initialQuery={new URLSearchParams(location.search).get('q') ?? ''}
    >
      {(searchHeader, results, hidden) => (
        <BasePage
          className="anchor-settings"
          title={t('settings.page.title')}
          header={
            <Box
              sx={{
                display: 'flex',
                gap: 1,
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              {searchHeader}
              <RecoveryCenter
                initialOpen={
                  new URLSearchParams(location.search).get('recovery') === '1'
                }
              />
              <Tooltip title={t('settings.page.actions.manual')}>
                <IconButton
                  size="small"
                  color="inherit"
                  aria-label={t('settings.page.actions.manual')}
                  onClick={toGithubDoc}
                >
                  <HelpOutlineRounded fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={t('settings.page.actions.github')}>
                <IconButton
                  size="small"
                  color="inherit"
                  aria-label={t('settings.page.actions.github')}
                  onClick={toGithubRepo}
                >
                  <GitHub fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          }
        >
          {results}
          {!hidden && (
            <Box
              className="v2-surface-card"
              sx={{
                p: 2,
                mb: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1.5,
              }}
            >
              <Stack spacing={0.5}>
                <Stack
                  direction="row"
                  spacing={0.85}
                  useFlexGap
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
                    {bi(
                      'AnchorIP 运行状态与共存隔离',
                      'AnchorIP Runtime & Coexistence Isolation',
                    )}
                  </Typography>
                  <span
                    className={
                      runningMode === 'Sidecar'
                        ? 'v2-badge v2-badge-emerald'
                        : runningMode === 'Service'
                          ? 'v2-badge v2-badge-cobalt'
                          : 'v2-badge v2-badge-amber'
                    }
                  >
                    {runningMode === 'Sidecar'
                      ? bi(
                          '安全共存 · 独立 Sidecar 内核',
                          'Safe Coexist · Isolated Sidecar',
                        )
                      : runningMode === 'Service'
                        ? bi('系统服务模式 (TUN)', 'System Service Mode (TUN)')
                        : bi('内核待就绪', 'Core Not Ready')}
                  </span>
                  <span className="v2-badge v2-badge-violet">
                    {bi(`混合端口 :${mixedPort}`, `Mixed Port :${mixedPort}`)}
                  </span>
                  <span className="v2-badge v2-badge-cyan">v{version}</span>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {runningMode === 'Sidecar'
                    ? bi(
                        '当前以独立命名管道与独立端口运行，与本机原版 Clash Verge Rev 零冲突共存，不抢占其服务或系统代理。',
                        'Running on an isolated IPC pipe and port alongside original Clash Verge Rev without claiming its service or system proxy.',
                      )
                    : bi(
                        '当前正在使用系统服务模式运行核心；如需与原版 Clash Verge 共存，关闭 TUN 模式即可自动切回独立 Sidecar。',
                        'Core is running in System Service mode. Turn off TUN mode to switch back to isolated Sidecar for coexistence.',
                      )}
                </Typography>
              </Stack>
            </Box>
          )}
          <Grid
            container
            className="preference-columns"
            spacing={2}
            columns={{ xs: 6, sm: 6, md: 12 }}
            sx={{ display: hidden ? 'none' : undefined }}
          >
            <Grid size={6}>
              <Box className="v2-settings-card">
                <SettingSystem onError={onError} />
              </Box>
              <Box className="v2-settings-card">
                <SettingClash onError={onError} />
              </Box>
            </Grid>
            <Grid size={6}>
              <Box className="v2-settings-card">
                <SettingVergeBasic onError={onError} />
              </Box>
              <Box className="v2-settings-card">
                <SettingVergeAdvanced onError={onError} />
              </Box>
            </Grid>
          </Grid>
        </BasePage>
      )}
    </SettingsSearch>
  )
}

export default SettingPage
