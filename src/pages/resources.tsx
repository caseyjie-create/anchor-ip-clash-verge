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

const SOURCE_LABELS = {
  remote: '云端最新',
  cache: '本地缓存',
  embedded: '内置目录',
} as const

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
          `暂时无法同步，继续显示${SOURCE_LABELS[fresh.source]}。`,
        )
        return
      }
      showNotice.success(
        `服务商目录已更新（版本 ${fresh.catalog.version} · ${SOURCE_LABELS[fresh.source]}）`,
      )
    } catch (err) {
      showNotice.error(`刷新失败：${errorDetail(err)}`)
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
      showNotice.error(`无法打开外部链接：${errorDetail(err)}`)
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
        showNotice.success(`已复制优惠码：${coupon}`)
      })
      .catch(() => showNotice.error('复制失败，请手动复制优惠码'))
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
      title="服务商推荐"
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
            已购资源与到期
            {urgentAssetCount > 0
              ? ` (${urgentAssetCount} 项临期)`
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
            刷新推荐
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
                        : activeFilter === 'all' || activeFilter === 'assets'
                          ? '/fixed-ip'
                          : '/fixed-ip?step=' + activeFilter,
                  )
            }
          >
            {onReturn
              ? '返回继续填写'
              : {
                  airport: '导入订阅',
                  vps: '填写跳板',
                  residential: '填写住宅 IP',
                  fingerprint: '去端口池批量配置',
                  assets: '管理固定专线',
                  all: '去配置固定专线',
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
                查看到期资源
              </Button>
            }
          >
            {assetSummary.expiredCount > 0
              ? `你有 ${assetSummary.expiredCount} 项已购资源已过期`
              : `你有 ${assetSummary.expiringCount} 项已购资源将在 7 天内到期`}
            {assetSummary.expiredCount > 0 && assetSummary.expiringCount > 0
              ? `，另有 ${assetSummary.expiringCount} 项即将到期`
              : ''}
            ，点击右侧直接管理与续费。
          </Alert>
        )}
        <div className="provider-guide v2-surface-card">
          <div className="provider-guide-top">
            <div className="v2-segmented" role="group" aria-label="按服务类型筛选">
              <button
                type="button"
                aria-pressed={activeFilter === 'all'}
                onClick={() => handleFilterChange('all')}
              >
                全部
              </button>
              {(
                [
                  ['residential', '静态住宅 IP'],
                  ['fingerprint', '指纹浏览器'],
                  ['airport', '机场订阅'],
                  ['vps', '跳板 VPS'],
                  ['assets', '已购资源与到期'],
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
              <div className="provider-filters" role="group" aria-label="按服务商标签筛选">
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
                    {tag || '全部标签'}
                  </button>
                ))}
                <span>
                  {filteredCategories.reduce(
                    (count, c) => count + c.providers.length,
                    0,
                  )}{' '}
                  家
                </span>
              </div>
            )}
          </div>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {
              {
                residential:
                  '支持「免 VPS 极简两跳」：直接购买账密型静态住宅 IP，粘贴进固定专线 1 分钟即用；白名单型可配合跳板 VPS。',
                fingerprint:
                  '多账号跨境店铺与海外社媒矩阵推荐配合独立指纹浏览器；在「端口池 · 指纹浏览器」批量生成 :18101+ 端口后一键导入。',
                airport:
                  '已有订阅可直接导入作为固定专线第一跳入口；国内访问海外住宅代理时优先选稳定低延迟节点。',
                vps: '仅「三跳白名单架构」或需要自建固定跳板 IP 时按需选购，小白推荐的免 VPS 模式可跳过。',
                assets:
                  '集中管理你的静态住宅 IP、跳板 VPS 与机场订阅到期日和月度成本；到期前自动定位受影响专线与应用，服务商推荐与实际检测数据严格分离。',
                all: '推荐先备「机场订阅 + 静态住宅 IP」即可免 VPS 快速起跳；多账号运营可按需搭配指纹浏览器，白名单住宅再加购跳板 VPS。',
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
            {catalog?.disclosure ||
              '使用推荐链接购买可能为 AnchorIP 带来佣金。'}
          </span>
          {data && (
            <span>
              v{data.catalog.version} · {SOURCE_LABELS[data.source]} · 自动同步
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
                      有效期至{' '}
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
                      优惠码：{campaign.coupon}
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
              ? '没有符合此标签的服务商，请切换标签或选择「全部」。'
              : '该分类暂无推荐，可以使用自己的服务或刷新目录。'}
          </Alert>
        )}
        {filteredCategories.map((category) => (
          <section key={category.id} className="provider-list">
            <div className="provider-heading">
              <h2>{category.title.replace(/^[①②③]\s*/, '')}</h2>
              <span>{category.subtitle}</span>
            </div>
            {!category.providers.length && (
              <Alert severity="info">
                暂无服务商，可以使用已有服务继续配置。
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
                      <strong className="provider-pick">推荐</strong>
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
                        {tag}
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
                        {method}
                      </span>
                    ))}
                    {!!provider.highlights.length && (
                      <details>
                        <summary>服务详情</summary>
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
                    {provider.ctaText.replace(/\s*↗\s*$/, '')}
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
