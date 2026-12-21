import { Button } from '@mui/material'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import useSWR from 'swr'

import { BaseLoading } from '@/components/base'
import { useProxiesData } from '@/providers/app-data-context'
import { getFixedIpConfig } from '@/services/cmds'
import { isLineConfigured } from '@/utils/connection-route'

import {
  autoHopNode,
  entryRegions,
  firstHopIssue,
  type EntrySelection,
} from './first-hop-options'
import { FirstHopPicker } from './first-hop-picker'
import { useExitRoutes } from './line-status'

export function FirstHopSetup() {
  const navigate = useNavigate()
  const { proxyView, isProxyViewPending, isProxyViewError } = useProxiesData()
  const { data: routes } = useExitRoutes()
  const { data: config } = useSWR('getFixedIpConfig', getFixedIpConfig)
  const [choice, setChoice] = useState<EntrySelection>()
  const configured = !!config && isLineConfigured(config)
  if (isProxyViewPending && !proxyView) return <BaseLoading />
  const available =
    !isProxyViewError &&
    Object.values(proxyView?.records ?? {}).some(autoHopNode)
  const navigationState = choice ? { entryDraft: choice } : null
  const selection =
    choice ??
    (config?.useThreeHop
      ? {
          firstHopTarget: config.firstHopTarget,
          firstHopRegion: config.firstHopRegion,
          firstHopPool: config.firstHopPool,
        }
      : { firstHopTarget: '' })
  const problem = firstHopIssue(
    { ...selection, useThreeHop: true },
    proxyView,
    routes?.safeGroups,
  )
  return (
    <section className="hop-setup">
      <h2>主专线中转</h2>
      <p>
        {config && !config.useThreeHop
          ? '当前由本机直连 VPS。确认后将增加订阅中转。'
          : '本机 → 订阅节点 → 跳板 VPS → 固定 IP。这里只修改主专线中转。'}
      </p>
      {(available ||
        (!isProxyViewError &&
          proxyView &&
          entryRegions(selection).length > 0)) && (
        <>
          <FirstHopPicker
            view={proxyView}
            safeGroups={routes?.safeGroups}
            issue={problem}
            selection={selection}
            onChange={setChoice}
          />
          <div className="hop-continue">
            <Button
              size="small"
              variant="contained"
              disabled={!config || !!problem}
              onClick={() =>
                void navigate(
                  configured
                    ? '/fixed-ip?step=review&line=main'
                    : '/fixed-ip?step=airport',
                  { state: navigationState },
                )
              }
            >
              {choice
                ? configured
                  ? '预览中转修改'
                  : '继续设置专线'
                : problem
                  ? '请先选择入口'
                  : '查看主专线设置'}
            </Button>
            <span>确认应用后才改变线路。更换入口不会修改固定 IP 配置。</span>
          </div>
        </>
      )}
      {!available && (
        <>
          <p>
            {isProxyViewError
              ? '读取节点失败，请确认内核正在运行。'
              : '当前没有可用的订阅节点。请在订阅页导入并激活一份配置。'}
          </p>
          <Button
            size="small"
            component={Link}
            to="/profile"
            variant="contained"
          >
            管理订阅
          </Button>
        </>
      )}
      <div className="hop-links">
        <Link to="/fixed-ip?step=airport" state={navigationState}>
          设置中转方式
        </Link>
        <Link to="/fixed-ip?tab=multi">单独设置其他专线</Link>
      </div>
    </section>
  )
}
