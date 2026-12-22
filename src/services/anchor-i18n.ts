import i18n from 'i18next'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Returns true when the active UI language should render English copy for
 * AnchorIP modules (any initialized non-Chinese language; defaults to Chinese
 * when uninitialized in unit tests so existing zh assertions remain stable).
 */
export function isEnglishUi(): boolean {
  const lang = (i18n.resolvedLanguage || i18n.language || '').toLowerCase()
  if (!lang) return false
  return !lang.startsWith('zh')
}

export function bi(zh: string, en: string): string {
  return isEnglishUi() ? en : zh
}

export function useIsEnglish(): boolean {
  const { i18n: instance } = useTranslation()
  const lang = (
    instance.resolvedLanguage ||
    instance.language ||
    ''
  ).toLowerCase()
  if (!lang) return false
  return !lang.startsWith('zh')
}

export function useBi() {
  const isEn = useIsEnglish()
  return useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn],
  )
}
