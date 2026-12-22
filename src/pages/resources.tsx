import {
  ArrowBackRounded,
  ChevronRightRounded,
  ContentCopyRounded,
  LocalOfferRounded,
  OpenInNewRounded,
  RefreshRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Stack,
  Typography,
} from '@mui/material'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import useSWR from 'swr'

import { BasePage } from '@/components/base'
import {
  evaluateResourceAssets,
  useResourceAssets,
} from '@/components/fixed-ip/resource-assets'
import { ResourceAssetsPanel } from '@/components/fixed-ip/resource-assets-panel'
import { useProfiles } from '@/hooks/use-profiles'
import {
  inSetupOrder,
  useResourceCatalog,
} from '@/hooks/use-resource-catalog'
import { useBi } from '@/services/anchor-i18n'
import { getFixedIpConfig, trackResourceEvent } from '@/services/cmds'
import { errorDetail, showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

import './resources.scss'

type CategoryFilter =
  | 'all'
  | 'residential'
  | 'vps'
  | 'airport'
  | 'fingerprint'
  | 'assets'

const recommendationTags = ['稳定', '便宜', '国内友好'] as const

const VALID_FILTERS = new Set<CategoryFilter>([
  'all',
  'residential',
  'vps',
  'airport',
  'fingerprint',
  'assets',
])

const resolveTagColor = (style: string): 'success' | 'warning' | 'primary' => {
  if (style === 'success') return 'success'
  if (style === 'warning') return 'warning'
  return 'primary'
}

const featured: Record<string, string[]> = {
  residential: ['cliproxy'],
  vps: ['racknerd', 'bandwagonhost'],
  airport: ['wgetcloud', 'tag-internet'],
  fingerprint: ['adspower'],
}
const isFeatured = (group: string, id: string) =>
  featured[group]?.includes(id) ?? false

const ResourcesPage = ({
  initialCategory,
  onReturn,
}: {
  initialCategory?: CategoryFilter
  onReturn?: () => void
} = {}) => {
  const bi = useBi()
  const sourceLabels = {
    remote: bi('云端最新', 'Cloud Latest'),
    cache: bi('本地缓存', 'Local Cache'),
    embedded: bi('内置目录', 'Built-in'),
  } as const
  const tagLabel = (tag: string) =>
    tag === '稳定'
      ? bi('稳定', 'Stable')
      : tag === '便宜'
        ? bi('便宜', 'Budget')
        : tag === '国内友好'
          ? bi('国内友好', 'CN-Friendly')
          : tag
  const categoryHeading = (id: string, title: string) => {
    const clean = title.replace(/^[①②③]\s*/, '')
    if (id === 'residential') return bi(clean, 'Static Residential IP')
    if (id === 'vps') return bi(clean, 'Jump VPS')
    if (id === 'airport') return bi(clean, 'Transit Subscriptions')
    if (id === 'fingerprint') return bi(clean, 'Antidetect Browsers')
    return clean
  }
  const paymentLabel = (method: string) => {
    if (method === '支付宝') return bi('支付宝', 'Alipay')
    if (method === '微信支付') return bi('微信支付', 'WeChat Pay')
    if (method === '信用卡') return bi('信用卡', 'Credit Card')
    if (method === '虚拟币' || method === '加密货币') return bi(method, 'Crypto')
    return method
  }
  const providerCtaLabel = (ctaText: string) => {
    const clean = ctaText.replace(/\s*↗\s*$/, '')
    if (clean === '查看服务') return bi(clean, 'View Service')
    if (clean.startsWith('查看 ')) {
      return bi(clean, `View ${clean.slice(3)}`)
    }
    if (clean.startsWith('查看')) {
      return bi(clean, `View ${clean.slice(2)}`)
    }
    return clean
  }
  const [localCategory, setLocalCategory] = useState(initialCategory)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { data, isLoading, refresh, hasActiveCampaign, markCampaignSeen } =
    useResourceCatalog({ live: true })
  const { data: fixedIpConfig } = useSWR(
    'getFixedIpConfig',
    getFixedIpConfig,
    { revalidateOnFocus: false },
  )
  const manualAssets = useResourceAssets()
  const { profiles: allProfiles } = useProfiles()
  const assetSummary = useMemo(
    () =>
      evaluateResourceAssets(
        manualAssets,
        allProfiles?.items ?? undefined,
        fixedIpConfig,
      ),
    [manualAssets, allProfiles?.items, fixedIpConfig],
  )
  const urgentAssetCount = assetSummary.expiredCount + assetSummary.expiringCount
  const [refreshing, setRefreshing] = useState(false)
  const [preference, setPreference] = useState('')

  const queryCat = searchParams.get('cat') as CategoryFilter | null
  const activeFilter: CategoryFilter =
    localCategory ??
    (queryCat && VALID_FILTERS.has(queryCat) ? queryCat : 'all')

  useEffect(() => {
    if (hasActiveCampaign) {
      markCampaignSeen()
    }
  }, [hasActiveCampaign, markCampaignSeen])

  const handleFilterChange = (next: CategoryFilter) => {
    setPreference('')
    if (onReturn) {
      setLocalCategory(next)
      return
    }
    if (next === 'all') {
      setSearchParams({}, { replace: true })
    } else {
      setSearchParams({ cat: next }, { replace: true })
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      const fresh = await refresh()
      if (fresh.source !== 'remote') {
        showNotice.warning(
          bi(
            `暂时无法同步，继续显示${sourceLabels[fresh.source]}。`,
            `Unable to sync right now; continuing with ${sourceLabels[fresh.source]}.`,
          ),
        )
        return
      }
      showNotice.success(
        bi(
          `服务商目录已更新（版本 ${fresh.catalog.version} · ${sourceLabels[fresh.source]}）`,
          `Provider directory updated (v${fresh.catalog.version} · ${sourceLabels[fresh.source]})`,
        ),
      )
    } catch (err) {
      showNotice.error(
        bi(`刷新失败：${errorDetail(err)}`, `Refresh failed: ${errorDetail(err)}`),
      )
    } finally {
      setRefreshing(false)
    }
  }

  const handleOpenLink = (
    url: string,
    eventMeta?: {
      eventType: 'provider_click' | 'campaign_click'
      targetId: string
      categoryId?: string
    },
  ) => {
    if (eventMeta) {
      void trackResourceEvent(
        eventMeta.eventType,
        eventMeta.targetId,
        eventMeta.categoryId,
      ).catch(() => {})
    }
    void openExternalUrl(url).catch((err) => {
      showNotice.error(
        bi(`无法打开外部链接：${errorDetail(err)}`, `Cannot open URL: ${errorDetail(err)}`),
      )
    })
  }

  const handleCopyCoupon = (coupon: string, campaignId?: string) => {
    if (campaignId) {
      void trackResourceEvent('coupon_copy', campaignId, 'campaign').catch(
        () => {},
      )
    }
    void writeText(coupon)
      .then(() => {
        showNotice.success(bi(`已复制优惠码：${coupon}`, `Copied coupon: ${coupon}`))
      })
      .catch(() =>
        showNotice.error(
          bi('复制失败，请手动复制优惠码', 'Copy failed; please copy the coupon manually'),
        ),
      )
  }

  const catalog = data?.catalog
  const campaign =
    data?.campaignActive && !preference && activeFilter === 'all'
      ? catalog?.campaign
      : undefined

  const categories = useMemo(() => {
    const all = catalog?.categories ?? []
    if (activeFilter === 'all') return inSetupOrder(all)
    return all.filter((c) => c.id === activeFilter)
  }, [catalog, activeFilter])

  const matches = preference
    ? categories
        .map((category) => ({
          ...category,
          providers: category.providers.filter((provider) =>
            provider.tags.includes(preference),
          ),
        }))
        .filter((category) => category.providers.length)
    : categories
  const filteredCategories = matches.map((category) => ({
    ...category,
    providers: [...category.providers].sort(
      (a, b) =>
        Number(isFeatured(category.id, b.id)) -
        Number(isFeatured(category.id, a.id)),
    ),
  }))
  const tagged = categories.some((category) =>
    category.providers.some((provider) => provider.tags.length),
  )

  return (
    <BasePage
      title={bi('服务商推荐', 'Providers & Assets')}
      header={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant={activeFilter === 'assets' ? 'contained' : 'outlined'}
            color={
              activeFilter === 'assets'
                ? 'primary'
                : urgentAssetCount > 0
                  ? 'warning'
                  : 'primary'
            }
            onClick={() =>
              handleFilterChange(activeFilter === 'assets' ? 'all' : 'assets')
            }
          >
            {bi('已购资源与到期', 'My Resources & Expiry')}
            {urgentAssetCount > 0
              ? bi(` (${urgentAssetCount} 项临期)`, ` (${urgentAssetCount} due)`)
              : assetSummary.items.length > 0
                ? ` (${assetSummary.items.length})`
                : ''}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={
              refreshing ? (
                <CircularProgress size={14} />
              ) : (
                <RefreshRounded fontSize="small" />
              )
            }
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            {bi('刷新推荐', 'Refresh')}
          </Button>
          <Button
            size="small"
            variant="contained"
            startIcon={onReturn ? <ArrowBackRounded fontSize="small" /> : undefined}
            endIcon={onReturn ? undefined : <ChevronRightRounded fontSize="small" />}
            onClick={() =>
              onReturn
                ? onReturn()
                : void navigate(
                    activeFilter === 'airport'
                      ? '/profile?import=url'
                      : activeFilter === 'fingerprint'
                        ? '/fixed-ip?tab=multi'
                        : activeFilter === 'vps'
                          ? '/fixed-ip?mode=three&step=vps'
                          : activeFilter === 'residential'
                            ? '/fixed-ip?step=residential'
                            : '/fixed-ip?step=airport',
                  )
            }
          >
            {onReturn
              ? bi('返回继续填写', 'Back to Setup')
              : {
                  airport: bi('导入订阅', 'Import Sub'),
                  vps: bi('填写跳板', 'Configure VPS'),
                  residential: bi('填写住宅 IP', 'Add Static IP'),
                  fingerprint: bi('去端口池批量配置', 'Open Port Pool'),
                  assets: bi('管理固定专线', 'Manage Lines'),
                  all: bi('去配置固定专线', 'Configure Fixed IP'),
                }[activeFilter]}
          </Button>
        </Stack>
      }
    >
      <Stack className="provider-directory" spacing={2} sx={{ pb: 3 }}>
        {urgentAssetCount > 0 && activeFilter !== 'assets' && (
          <Alert
            severity={assetSummary.expiredCount > 0 ? 'error' : 'warning'}
            sx={{ borderRadius: 2 }}
            action={
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                onClick={() => handleFilterChange('assets')}
                sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                {bi('查看到期资源', 'View Expiring')}
              </Button>
            }
          >
            {assetSummary.expiredCount > 0
              ? bi(
                  `你有 ${assetSummary.expiredCount} 项已购资源已过期`,
                  `${assetSummary.expiredCount} tracked resource(s) expired`,
                )
              : bi(
                  `你有 ${assetSummary.expiringCount} 项已购资源将在 7 天内到期`,
                  `${assetSummary.expiringCount} tracked resource(s) expire within 7 days`,
                )}
            {assetSummary.expiredCount > 0 && assetSummary.expiringCount > 0
              ? bi(
                  `，另有 ${assetSummary.expiringCount} 项即将到期`,
                  ` and ${assetSummary.expiringCount} more expiring soon`,
                )
              : ''}
            {bi('，点击右侧直接管理与续费。', '. Manage and renew on the right.')}
          </Alert>
        )}
        <div className="provider-guide v2-surface-card">
          <div className="provider-guide-top">
            <div className="v2-segmented" role="group" aria-label={bi('按服务类型筛选', 'Filter by category')}>
              <button
                type="button"
                aria-pressed={activeFilter === 'all'}
                onClick={() => handleFilterChange('all')}
              >
                {bi('全部', 'All')}
              </button>
              {(
                [
                  ['residential', bi('静态住宅 IP', 'Static IP')],
                  ['fingerprint', bi('指纹浏览器', 'Browsers')],
                  ['airport', bi('机场订阅', 'Subscriptions')],
                  ['vps', bi('跳板 VPS', 'Jump VPS')],
                  ['assets', bi('已购资源与到期', 'My Resources')],
                ] as const
              ).map(([category, label]) => (
                <button
                  key={category}
                  type="button"
                  aria-pressed={activeFilter === category}
                  onClick={() => handleFilterChange(category)}
                >
                  {label}
                </button>
              ))}
            </div>
            {(tagged || preference) && (
              <div className="provider-filters" role="group" aria-label={bi('按服务商标签筛选', 'Filter by tag')}>
                {['', ...recommendationTags].map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={
                      tag === '稳定'
                        ? 'v2-badge v2-badge-emerald'
                        : tag === '便宜'
                          ? 'v2-badge v2-badge-amber'
                          : tag === '国内友好'
                            ? 'v2-badge v2-badge-cyan'
                            : 'v2-badge v2-badge-cobalt'
                    }
                    aria-pressed={preference === tag}
                    onClick={() => setPreference(tag)}
                  >
                    {tag ? tagLabel(tag) : bi('全部标签', 'All Tags')}
                  </button>
                ))}
                <span>
                  {filteredCategories.reduce(
                    (count, c) => count + c.providers.length,
                    0,
                  )}{' '}
                  {bi('家', 'listed')}
                </span>
              </div>
            )}
          </div>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {
              {
                residential: bi(
                  '支持「免 VPS 极简两跳」：直接购买账密型静态住宅 IP，粘贴进固定专线 1 分钟即用；白名单型可配合跳板 VPS。',
                  'Works with No-VPS Two-Hop: paste username/password static residential proxies directly, or pair IP-whitelisted proxies with a Jump VPS.',
                ),
                fingerprint: bi(
                  '多账号跨境店铺与海外社媒矩阵推荐配合独立指纹浏览器；在「端口池 · 指纹浏览器」批量生成 :18101+ 端口后一键导入。',
                  'Pair antidetect browsers with Port Pool (:18101+) for isolated multi-account sessions.',
                ),
                airport: bi(
                  '已有订阅可直接导入作为固定专线第一跳入口；国内访问海外住宅代理时优先选稳定低延迟节点。',
                  'Import an existing subscription as the first-hop transit entry for your Fixed IP line.',
                ),
                vps: bi(
                  '仅「三跳白名单架构」或需要自建固定跳板 IP 时按需选购，小白推荐的免 VPS 模式可跳过。',
                  'Only needed for 3-hop IP-whitelist setups; skip this if you use No-VPS Two-Hop.',
                ),
                assets: bi(
                  '集中管理你的静态住宅 IP、跳板 VPS 与机场订阅到期日和月度成本；到期前自动定位受影响专线与应用，服务商推荐与实际检测数据严格分离。',
                  'Track renewal dates and monthly costs across IPs, VPS, and subscriptions. Partner listings stay strictly separate from live probe metrics.',
                ),
                all: bi(
                  '推荐先备「机场订阅 + 静态住宅 IP」即可免 VPS 快速起跳；多账号运营可按需搭配指纹浏览器，白名单住宅再加购跳板 VPS。',
                  'Start with a subscription + static residential IP for No-VPS Two-Hop. Add antidetect browsers or a Jump VPS only if required.',
                ),
              }[activeFilter]
            }
          </Typography>
        </div>
        {activeFilter === 'assets' ? (
          <ResourceAssetsPanel
            config={fixedIpConfig}
            onCompareProviders={(kind) => handleFilterChange(kind)}
          />
        ) : (
          <>
            <div className="provider-meta">
          <span>
            {bi(
              catalog?.disclosure || '使用推荐链接购买可能为 AnchorIP 带来佣金。',
              'Partner links may earn a referral commission for AnchorIP; recommendations never influence live exit metrics.',
            )}
          </span>
          {data && (
            <span>
              v{data.catalog.version} · {sourceLabels[data.source]} ·{' '}
              {bi('自动同步', 'Auto-sync')}
            </span>
          )}
        </div>
        {isLoading && !catalog && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress />
          </Box>
        )}

        {/* Active limited-time campaign banner (auto-hidden when expired) */}
        {campaign && (
          <Card
            variant="outlined"
            sx={{
              borderRadius: '12px',
              borderColor: 'primary.main',
              backgroundColor: 'var(--v2-surface-tint)',
              '& .MuiCardContent-root:last-child': { p: 1.75 },
            }}
          >
            <CardContent>
              <Stack
                direction={{ xs: 'column', md: 'row' }}
                spacing={2}
                sx={{
                  justifyContent: 'space-between',
                  alignItems: { xs: 'flex-start', md: 'center' },
                }}
              >
                <Stack spacing={0.75} sx={{ flex: 1 }}>
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Chip
                      size="small"
                      color="warning"
                      icon={<LocalOfferRounded />}
                      label={campaign.badge.replace(/^[^\p{L}\p{N}]+/u, '')}
                    />
                    <Typography variant="caption" color="text.secondary">
                      {bi('有效期至 ', 'Valid until ')}
                      {new Date(campaign.expiresAt).toLocaleDateString()}
                    </Typography>
                  </Stack>

                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                    {campaign.title}
                  </Typography>
                  {campaign.desc && (
                    <Typography variant="body2" color="text.secondary">
                      {campaign.desc}
                    </Typography>
                  )}
                </Stack>

                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  {campaign.coupon && (
                    <Button
                      size="small"
                      variant="outlined"
                      color="warning"
                      startIcon={<ContentCopyRounded fontSize="small" />}
                      onClick={() =>
                        handleCopyCoupon(campaign.coupon ?? '', campaign.id)
                      }
                    >
                      {bi('优惠码：', 'Coupon: ')}
                      {campaign.coupon}
                    </Button>
                  )}
                  <Button
                    size="small"
                    variant="contained"
                    endIcon={<OpenInNewRounded fontSize="small" />}
                    onClick={() =>
                      handleOpenLink(campaign.url, {
                        eventType: 'campaign_click',
                        targetId: campaign.id,
                        categoryId: 'campaign',
                      })
                    }
                  >
                    {campaign.ctaText.replace(/\s*↗\s*$/, '')}
                  </Button>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        )}

        {!isLoading && !filteredCategories.length && (
          <Alert severity="info">
            {preference
              ? bi(
                  '没有符合此标签的服务商，请切换标签或选择「全部」。',
                  'No providers match this tag. Switch tag or select All.',
                )
              : bi(
                  '该分类暂无推荐，可以使用自己的服务或刷新目录。',
                  'No listings in this category yet; you can use your own provider or refresh.',
                )}
          </Alert>
        )}
        {filteredCategories.map((category) => (
          <section key={category.id} className="provider-list">
            <div className="provider-heading">
              <h2>{categoryHeading(category.id, category.title)}</h2>
              <span>{category.subtitle}</span>
            </div>
            {!category.providers.length && (
              <Alert severity="info">
                {bi(
                  '暂无服务商，可以使用已有服务继续配置。',
                  'No providers listed yet; continue with your own service.',
                )}
              </Alert>
            )}
            {category.providers.map((provider) => (
              <article
                key={provider.id}
                data-pick={
                  isFeatured(category.id, provider.id) ? category.id : undefined
                }
              >
                <div>
                  <div className="provider-identity">
                    <h3>{provider.name}</h3>
                    {isFeatured(category.id, provider.id) && (
                      <strong className="provider-pick">
                        {bi('推荐', 'Pick')}
                      </strong>
                    )}
                    {provider.tags.map((tag) => (
                      <span
                        key={tag}
                        className={
                          tag === '稳定'
                            ? 'v2-badge v2-badge-emerald'
                            : tag === '便宜'
                              ? 'v2-badge v2-badge-amber'
                              : tag === '国内友好'
                                ? 'v2-badge v2-badge-cyan'
                                : 'v2-badge v2-badge-cobalt'
                        }
                      >
                        {tagLabel(tag)}
                      </span>
                    ))}
                    {(!provider.tags.length ||
                      !provider.tags.some((tag) =>
                        provider.positionTag.includes(tag),
                      )) && (
                      <Typography
                        variant="caption"
                        color={resolveTagColor(provider.tagStyle) + '.main'}
                      >
                        {provider.positionTag.replace(/^[^\p{L}\p{N}]+/u, '')}
                      </Typography>
                    )}
                    {provider.promoBadge && (
                      <Typography variant="caption" color="warning.main">
                        {provider.promoBadge}
                      </Typography>
                    )}
                  </div>
                  <p>{provider.summary}</p>
                  <div className="provider-facts">
                    {provider.payments.map((method) => (
                      <span
                        key={method}
                        className="provider-payment"
                        data-payment={method}
                      >
                        {paymentLabel(method)}
                      </span>
                    ))}
                    {!!provider.highlights.length && (
                      <details>
                        <summary>{bi('服务详情', 'Details')}</summary>
                        <ul>
                          {provider.highlights.map((highlight) => (
                            <li key={highlight}>{highlight}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
                <div className="provider-action">
                  <strong>
                    {provider.price.replace(
                      /(\d) +(GB|TB|MB|IP|天|个月|月|年)/gi,
                      '$1\u00a0$2',
                    )}
                  </strong>
                  <Button
                    variant={
                      isFeatured(category.id, provider.id)
                        ? 'contained'
                        : 'outlined'
                    }
                    size="small"
                    endIcon={<OpenInNewRounded fontSize="small" />}
                    onClick={() =>
                      handleOpenLink(provider.url, {
                        eventType: 'provider_click',
                        targetId: provider.id,
                        categoryId: category.id,
                      })
                    }
                  >
                    {providerCtaLabel(provider.ctaText)}
                  </Button>
                </div>
              </article>
            ))}
          </section>
        ))}
          </>
        )}
      </Stack>
    </BasePage>
  )
}

export default ResourcesPage
