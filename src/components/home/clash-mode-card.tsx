import { MenuItem, Select } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { CLASH_MODES, type ClashMode } from '@/hooks/clash-mode'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import type { TranslationKey } from '@/types/generated/i18n-keys'

const MODE_META: Record<
  ClashMode,
  { label: TranslationKey; description: TranslationKey }
> = {
  rule: {
    label: 'home.components.clashMode.labels.rule',
    description: 'home.components.clashMode.descriptions.rule',
  },
  global: {
    label: 'home.components.clashMode.labels.global',
    description: 'home.components.clashMode.descriptions.global',
  },
  direct: {
    label: 'home.components.clashMode.labels.direct',
    description: 'home.components.clashMode.descriptions.direct',
  },
}

export const ClashModeCard = () => {
  const { t } = useTranslation()
  const { currentMode, isPending, onChangeMode } = useClashModeController()

  const modeDescription = currentMode
    ? t(MODE_META[currentMode].description)
    : isPending
      ? '\u00A0'
      : t('home.components.clashMode.errors.communication')

  return (
    <div className="mode-strip" title={modeDescription}>
      <Select
        value={currentMode ?? ''}
        size="small"
        disabled={isPending}
        displayEmpty
        inputProps={{ 'aria-label': t('home.page.settings.cards.proxyMode') }}
        onChange={(e) => void onChangeMode(e.target.value as ClashMode)}
      >
        {!currentMode && (
          <MenuItem disabled value="">
            —
          </MenuItem>
        )}
        {CLASH_MODES.map((mode) => (
          <MenuItem
            key={mode}
            value={mode}
            title={t(MODE_META[mode].description)}
          >
            {t(MODE_META[mode].label)}
          </MenuItem>
        ))}
      </Select>
    </div>
  )
}
