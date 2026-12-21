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
      showNotice.error('进程名无效，请从应用调度选择具体应用')
      return
    }
    if (!config?.enabled || blockedLines.has(line.id)) {
      showNotice.error('专线未启用或中转已阻断，请先检查专线设置')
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
            throw new Error('专线配置已变化，请核对后重新选择')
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
      showNotice.success(name + ' 已绑定到' + line.name + '，新连接生效')
    } catch (e) {
      const detail = errorDetail(e)
      showNotice.error(detail || '未能保存绑定，请检查线路后重试')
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
      <DialogTitle>将整个应用绑定到{pending?.line.name}？</DialogTitle>
      <DialogContent>
        <b>{pending?.name}</b>
        {pending && !masked && (
          <p style={{ overflowWrap: 'anywhere' }}>
            <LivePath line={pending.line} />
          </p>
        )}
        <p>
          规则模式下，此进程的新连接优先走这条专线，不再只匹配已选网站。已有连接保持原路径，重开应用可重新建立连接。
        </p>
        <small>
          会替换同一进程的旧绑定。排除域名和独立端口仍优先，其他进程需分别绑定。
        </small>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setPending(undefined)}>
          取消
        </Button>
        <Button
          variant="contained"
          loading={busy}
          disabled={!!pending && blockedLines.has(pending.line.id)}
          onClick={() => void bind()}
        >
          确认绑定
        </Button>
      </DialogActions>
    </Dialog>
  )
  return { blockedLines, requestBinding, dialog }
}
