import { useCallback } from 'react'
import useSWR from 'swr'

import {
  getResourceCatalog,
  type ResourceCatalogResponse,
  type ResourceCategory,
} from '@/services/cmds'

const SEEN_CAMPAIGN_KEY = 'anchor_ip_seen_campaign_id'
const REFRESH_INTERVAL_MS = 15 * 60 * 1000

const readSeenCampaignId = (): string | null => {
  try {
    return localStorage.getItem(SEEN_CAMPAIGN_KEY)
  } catch {
    return null
  }
}

export const setupSteps = ['airport', 'vps', 'residential'] as const
export const inSetupOrder = (categories: ResourceCategory[]) => {
  const order: readonly string[] = setupSteps
  const rank = (id: string) =>
    order.includes(id) ? order.indexOf(id) : order.length
  return [...categories].sort((a, b) => rank(a.id) - rank(b.id))
}
export const useResourceCatalog = () => {
  const { data: seenCampaignId, mutate: setSeenCampaignId } = useSWR(
    SEEN_CAMPAIGN_KEY,
    readSeenCampaignId,
    { fallbackData: readSeenCampaignId(), revalidateOnFocus: false },
  )

  const { data, isLoading, isValidating, mutate } =
    useSWR<ResourceCatalogResponse>(
      ['getResourceCatalog'],
      () => getResourceCatalog(false),
      {
        revalidateOnFocus: false,
        refreshInterval: REFRESH_INTERVAL_MS,
      },
    )

  const refresh = useCallback(async () => {
    const fresh = await getResourceCatalog(true)
    await mutate(fresh, false)
    return fresh
  }, [mutate])

  const campaignId = data?.campaignActive
    ? (data.catalog.campaign?.id ?? null)
    : null
  const hasActiveCampaign = Boolean(campaignId)
  const hasUnreadCampaign = Boolean(campaignId && campaignId !== seenCampaignId)

  const markCampaignSeen = useCallback(() => {
    if (!campaignId) return
    try {
      localStorage.setItem(SEEN_CAMPAIGN_KEY, campaignId)
    } catch {
      // Ignore storage quota or private mode errors.
    }
    void setSeenCampaignId(campaignId, false)
  }, [campaignId, setSeenCampaignId])

  return {
    data,
    isLoading,
    isValidating,
    refresh,
    hasActiveCampaign,
    hasUnreadCampaign,
    markCampaignSeen,
  }
}
