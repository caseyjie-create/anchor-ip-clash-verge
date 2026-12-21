import { LanOutlined, LanRounded, WarningRounded } from '@mui/icons-material'
import { Box, Button, ButtonGroup, Typography } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import useSWR from 'swr'

import {
  BaseDialog,
  BaseEmpty,
  BaseLoading,
  BasePage,
  TooltipIcon,
} from '@/components/base'
import { FirstHopSetup } from '@/components/fixed-ip/first-hop-setup'
import {
  memberName,
  resolveEntry,
  useExitRoutes,
} from '@/components/fixed-ip/line-status'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { ProviderButton } from '@/components/proxy/provider-button'
import {
  parseChainConfigItems,
  type ProxyChainItem,
} from '@/components/proxy/proxy-chain-model'
import { ProxyGroups } from '@/components/proxy/proxy-groups'
import { CLASH_MODES } from '@/hooks/clash-mode'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import { useProfiles } from '@/hooks/use-profiles'
import { useProxiesData, useRulesData } from '@/providers/app-data-context'
import {
  getFixedIpConfig,
  getRuntimeProxyChainConfig,
  updateProxyChainConfigInRuntime,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { isLineConfigured } from '@/utils/connection-route'
import { debugLog } from '@/utils/debug'
import { regionLabel } from '@/utils/proxy-region'

const ProxyPage = () => {
  const { t } = useTranslation()
  const { current } = useProfiles()
  const [searchParams, setSearchParams] = useSearchParams()
  const choosingEntry = searchParams.get('purpose') === 'entry'

  // 从 localStorage 恢复链式代理按钮状态
  const [isChainMode, setIsChainMode] = useState(() => {
    try {
      const saved = localStorage.getItem('proxy-chain-mode-enabled')
      return saved === 'true'
    } catch {
      return false
    }
  })
  const advanced =
    !choosingEntry &&
    (isChainMode || searchParams.get('purpose') === 'advanced')
  const [chainConfirmOpen, setChainConfirmOpen] = useState(false)

  const [chainConfigItems, setChainConfigItems] = useState<
    ProxyChainItem[] | null
  >(null)

  const { currentMode, isPending, onChangeMode } = useClashModeController()
  const { proxyView, isProxyViewError } = useProxiesData()
  const currentGlobal = !isProxyViewError && proxyView?.global?.now
  const { rules } = useRulesData()
  const { data: line } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const { data: routes } = useExitRoutes()
  const daily =
    currentMode === 'direct'
      ? 'DIRECT'
      : currentMode === 'global'
        ? currentGlobal
        : rules.find((rule) => rule.type === 'Match')?.proxy
  const normal =
    !isProxyViewError && daily ? memberName(proxyView, daily) : '按网站规则分流'
  const area = line?.firstHopPool?.length
    ? line.firstHopPool.length + ' 地区'
    : line?.firstHopRegion
      ? regionLabel(line.firstHopRegion)
      : ''
  const entry =
    line &&
    resolveEntry(
      line,
      'Residential_ISP',
      routes,
      isProxyViewError ? undefined : proxyView,
    )
  const dedicated = !line
    ? '读取中'
    : !isLineConfigured(line)
      ? '设置固定 IP'
      : !line.enabled
        ? '已暂停'
        : !line.useThreeHop
          ? line.skipVpsHop
            ? '本机直连住宅'
            : '本机直连 VPS'
          : !proxyView || isProxyViewError
            ? '等待内核'
            : entry + (area ? ' · ' + area + '优选' : '')
  const chainWarning = t('proxies.page.chain.warning')

  const applyChainMode = (enabled: boolean) => {
    setIsChainMode(enabled)
    if (!enabled) setChainConfigItems(null)
    localStorage.setItem('proxy-chain-mode-enabled', enabled.toString())
  }

  const onExitChainMode = useLockFn(async () => {
    // 退出链式代理模式时，清除链式代理配置
    try {
      debugLog('Exiting chain mode, clearing chain configuration')
      const result = await mutate(() => updateProxyChainConfigInRuntime(null), {
        id: 'update-proxy-chain-runtime',
        errorNotice: false,
      })
      if (!result.ok) return
      debugLog('Chain configuration cleared successfully')
    } catch (error) {
      console.error('Failed to clear chain configuration:', error)
      showNotice.error(error)
      return
    }
    applyChainMode(false)
  })

  const onToggleChainMode = () => {
    if (isChainMode) onExitChainMode().catch(() => {})
    else setChainConfirmOpen(true)
  }

  // 当开启链式代理模式时，获取配置数据
  useEffect(() => {
    if (!isChainMode) return

    let cancelled = false

    const fetchChainConfig = async () => {
      try {
        const exitNode = localStorage.getItem('proxy-chain-exit-node')

        if (!exitNode) {
          console.error('No proxy chain exit node found in localStorage')
          if (!cancelled) {
            setChainConfigItems([])
          }
          return
        }

        const configData = await getRuntimeProxyChainConfig(exitNode)
        if (!cancelled) {
          setChainConfigItems(
            configData ? parseChainConfigItems(configData) : [],
          )
        }
      } catch (error) {
        console.error('Failed to get runtime proxy chain config:', error)
        if (!cancelled) {
          setChainConfigItems([])
        }
      }
    }

    fetchChainConfig().catch(() => {})

    return () => {
      cancelled = true
    }
  }, [isChainMode])

  return (
    <BasePage
      full
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
      title={<WorkspaceTabs />}
      header={
        !choosingEntry && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              flexWrap: 'wrap',
            }}
          >
            {isChainMode && (
              <TooltipIcon
                title={chainWarning}
                icon={WarningRounded}
                color="warning"
                sx={{ p: 0.25 }}
              />
            )}
            <ProviderButton />

            <ButtonGroup size="small" disableElevation>
              {CLASH_MODES.map((mode) => (
                <Button
                  key={mode}
                  aria-pressed={mode === currentMode}
                  variant={mode === currentMode ? 'contained' : 'outlined'}
                  onClick={() => onChangeMode(mode)}
                  sx={{ textTransform: 'capitalize' }}
                >
                  {t(`proxies.page.modes.${mode}`)}
                </Button>
              ))}
            </ButtonGroup>

            {isChainMode ? (
              <Button
                size="small"
                variant="contained"
                onClick={onToggleChainMode}
                startIcon={<LanRounded fontSize="small" />}
              >
                关闭临时链式代理
              </Button>
            ) : (
              advanced && (
                <Button
                  size="small"
                  onClick={onToggleChainMode}
                  startIcon={<LanOutlined fontSize="small" />}
                >
                  临时链式代理
                </Button>
              )
            )}
          </Box>
        )
      }
    >
      <div className="proxy-purpose">
        <div className="purpose-row">
          <div
            className="purpose-options"
            role="group"
            aria-label="选择节点用途"
          >
            <button
              type="button"
              aria-pressed={!choosingEntry && !advanced}
              disabled={isChainMode}
              title={isChainMode ? '请先关闭临时链式代理' : undefined}
              onClick={() => setSearchParams({}, { replace: true })}
            >
              日常上网
              <small title={normal}>{normal}</small>
            </button>
            <button
              type="button"
              aria-pressed={choosingEntry}
              onClick={() =>
                setSearchParams({ purpose: 'entry' }, { replace: true })
              }
            >
              专线中转
              <small title={dedicated}>{dedicated}</small>
            </button>
            <button
              type="button"
              aria-pressed={advanced}
              onClick={() =>
                setSearchParams({ purpose: 'advanced' }, { replace: true })
              }
            >
              高级策略组
              <small>查看所有策略</small>
            </button>
          </div>
          <span className="v2-badge v2-badge-cobalt" title={current?.name ?? undefined}>
            {current?.name || '未激活订阅'}
          </span>
        </div>
        {!choosingEntry &&
          (currentMode === 'direct' ||
            isChainMode ||
            advanced ||
            currentMode === 'global') && (
            <p>
              {currentMode === 'direct'
                ? '直连模式会跳过分流规则。要使用应用专线，请切换到规则模式。'
                : isChainMode
                  ? '当前正在编辑临时代理链。配置固定 IP 时，请切换到上方「专线中转」。'
                  : advanced
                    ? '管理订阅和专线策略组。切换固定 IP 策略可能改变应用出口，日常换节点请使用「日常上网」。'
                    : (currentGlobal
                        ? '当前全局出口为「' + currentGlobal + '」。'
                        : '等待全局出口信息。') +
                      '专线策略可在高级策略组查看，按应用分流请切回规则模式。'}
            </p>
          )}
      </div>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: choosingEntry ? 'auto' : undefined,
        }}
      >
        {choosingEntry ? (
          <FirstHopSetup />
        ) : currentMode ? (
          <ProxyGroups
            mode={currentMode}
            advanced={advanced}
            isChainMode={isChainMode}
            chainConfigItems={chainConfigItems}
            onExitChainMode={onExitChainMode}
          />
        ) : isPending ? (
          <BaseLoading />
        ) : (
          <BaseEmpty textKey="home.components.clashMode.errors.communication" />
        )}
      </Box>
      <BaseDialog
        open={chainConfirmOpen}
        title={t('proxies.page.actions.toggleChain')}
        okBtn={t('proxies.page.chain.confirmEnable')}
        cancelBtn={t('proxies.page.chain.keepDisabled')}
        contentSx={{ width: { xs: 320, sm: 420 } }}
        onCancel={() => setChainConfirmOpen(false)}
        onClose={() => setChainConfirmOpen(false)}
        onOk={() => {
          setChainConfirmOpen(false)
          applyChainMode(true)
        }}
      >
        <Typography variant="body2">
          这里手动串联临时节点。固定 IP 和 VPS
          请在「固定专线」中配置，无需打开此功能。
        </Typography>
        <Typography variant="body2">{chainWarning}</Typography>
      </BaseDialog>
    </BasePage>
  )
}

export default ProxyPage
