import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from '@mui/material'
import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

import { useBlockedLines } from '@/components/fixed-ip/line-status'
import { LivePath } from '@/components/fixed-ip/live-exit'
import { useBi } from '@/services/anchor-i18n'
import {
  type FixedIpConfig,
  type FixedIpRouteProfile,
  getFixedIpConfig,
  saveFixedIpConfig,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import { configuredLines, indexLines } from '@/utils/connection-route'
import { editProcessBindings, processBasename } from '@/utils/process-bindings'

export function useProcessBinding(
  lines: FixedIpRouteProfile[],
  masked = false,
) {
  const t = useBi()
  const { data: config, mutate: publish } = useSWR<FixedIpConfig>(
    'getFixedIpConfig',
    null,
  )
  const { mutate: refresh } = useSWRConfig()
  const [pending, setPending] = useState<{
    name: string
    line: FixedIpRouteProfile
    config: FixedIpConfig
  }>()
  const [busy, setBusy] = useState(false)
  const blockedLines = useBlockedLines(lines)
  const requestBinding = (process: string, line: FixedIpRouteProfile) => {
    const name = processBasename(process)
    if (!name || /[,，\r\n]|^#/.test(name)) {
      showNotice.error(
        t(
          '进程名无效，请从应用调度选择具体应用',
          'Invalid process name. Choose a specific app in Application Dispatch.',
        ),
      )
      return
    }
    if (!config?.enabled || blockedLines.has(line.id)) {
      showNotice.error(
        t(
          '专线未启用或中转已阻断，请先检查专线设置',
          'Line is disabled or entry hop is blocked. Check line settings first.',
        ),
      )
      return
    }
    setPending({ name, line, config })
  }
  const bind = async () => {
    if (!pending || busy) return
    const { name, line } = pending
    setBusy(true)
    try {
      const result = await mutate(
        async () => {
          const latest = await getFixedIpConfig()
          const active = indexLines(configuredLines(latest))
          const target = [...active.values()].find((l) => l.id === line.id)
          if (
            !latest.enabled ||
            blockedLines.has(line.id) ||
            !target ||
            JSON.stringify(latest) !== JSON.stringify(pending.config) ||
            JSON.stringify(target) !== JSON.stringify(line)
          ) {
            setPending(undefined)
            await publish(latest, false)
            throw new Error(
              t(
                '专线配置已变化，请核对后重新选择',
                'Line configuration changed. Review and try again.',
              ),
            )
          }
          return saveFixedIpConfig(
            editProcessBindings(latest, line.id, [
              ...target.processNames,
              name,
            ]),
          )
        },
        { id: 'save-fixed-ip', errorNotice: false },
      )
      if (!result.ok) return
      await publish(result.value, false)
      void refresh('getExitRoutes')
      void refresh('getFixedIpDiagnostics')
      setPending(undefined)
      showNotice.success(
        t(
          `${name} 已绑定到${line.name}，新连接生效`,
          `Bound ${name} to ${line.name}; applies to new connections`,
        ),
      )
    } catch (e) {
      const detail = errorDetail(e)
      showNotice.error(
        detail ||
          t(
            '未能保存绑定，请检查线路后重试',
            'Failed to save binding. Check line settings and retry.',
          ),
      )
    } finally {
      setBusy(false)
    }
  }
  const dialog = (
    <Dialog
      open={!!pending}
      onClose={() => !busy && setPending(undefined)}
      fullWidth
      maxWidth="xs"
    >
      <DialogTitle>
        {t(
          `将整个应用绑定到${pending?.line.name ?? ''}？`,
          `Bind entire app to ${pending?.line.name ?? ''}?`,
        )}
      </DialogTitle>
      <DialogContent>
        <b>{pending?.name}</b>
        {pending && !masked && (
          <p style={{ overflowWrap: 'anywhere' }}>
            <LivePath line={pending.line} />
          </p>
        )}
        <p>
          {t(
            '规则模式下，此进程的新连接优先走这条专线，不再只匹配已选网站。已有连接保持原路径，重开应用可重新建立连接。',
            'In Rule mode, new connections from this process prefer this line instead of matching only selected sites. Existing connections keep their current route until reopened.',
          )}
        </p>
        <small>
          {t(
            '将替换此进程的旧绑定。独立端口优先于进程绑定，进程绑定优先于域名排除。其他进程需分别绑定。',
            'This replaces the previous binding for this process. Dedicated ports override process bindings, which override domain exclusions. Bind other processes separately.',
          )}
        </small>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setPending(undefined)}>
          {t('取消', 'Cancel')}
        </Button>
        <Button
          variant="contained"
          loading={busy}
          disabled={!!pending && blockedLines.has(pending.line.id)}
          onClick={() => void bind()}
        >
          {t('确认绑定', 'Confirm Binding')}
        </Button>
      </DialogActions>
    </Dialog>
  )
  return { blockedLines, requestBinding, dialog }
}
