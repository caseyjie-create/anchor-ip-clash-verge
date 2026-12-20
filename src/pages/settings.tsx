import { GitHub, HelpOutlineRounded } from '@mui/icons-material'
import { Box, ButtonGroup, IconButton, Grid } from '@mui/material'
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
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

const SettingPage = () => {
  const { t } = useTranslation()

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
              <ButtonGroup
                variant="contained"
                aria-label={t('settings.page.actionsGroupLabel')}
              >
                <IconButton
                  size="medium"
                  color="inherit"
                  title={t('settings.page.actions.manual')}
                  onClick={toGithubDoc}
                >
                  <HelpOutlineRounded fontSize="inherit" />
                </IconButton>

                <IconButton
                  size="medium"
                  color="inherit"
                  title={t('settings.page.actions.github')}
                  onClick={toGithubRepo}
                >
                  <GitHub fontSize="inherit" />
                </IconButton>
              </ButtonGroup>
            </Box>
          }
        >
          {results}
          <Grid
            container
            className="preference-columns"
            spacing={2}
            columns={{ xs: 6, sm: 6, md: 12 }}
            sx={{ display: hidden ? 'none' : undefined }}
          >
            <Grid size={6}>
              <Box>
                <SettingSystem onError={onError} />
              </Box>
              <Box>
                <SettingClash onError={onError} />
              </Box>
            </Grid>
            <Grid size={6}>
              <Box>
                <SettingVergeBasic onError={onError} />
              </Box>
              <Box>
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
