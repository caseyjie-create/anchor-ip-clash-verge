import {
  Autocomplete,
  Button,
  Card,
  CardContent,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { useConnectionData } from '@/hooks/use-connection-data'
import type { FixedIpConfig } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { isResidentialProxy } from '@/utils/connection-route'

const KEY = 'anchor_ip_routing_scenes_v1'
const PRIMARY = 'main'
const basename = (name: string) =>
  name.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()?.trim() ?? ''
const normalize = (name: string) => basename(name).toLowerCase()

const routing = (config: FixedIpConfig) => ({
  processNames: config.processNames,
  presetIds: config.presetIds,
  customDomains: config.customDomains,
  excludedDomains: config.excludedDomains,
  extra: config.extraProfiles.map(
    ({ id, processNames, presetIds, customDomains }) => ({
      id,
      processNames,
      presetIds,
      customDomains,
    }),
  ),
})

type Scene = { name: string; routes: ReturnType<typeof routing> }

const readScenes = (): Scene[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export const RoutingScenes = ({
  config,
  initialProcess,
  initialTarget,
  edit,
  apply,
  busy,
  dirty,
}: {
  config: FixedIpConfig
  initialProcess?: string
  initialTarget?: string
  edit: (config: FixedIpConfig) => void
  apply: (config: FixedIpConfig) => void
  busy: boolean
  dirty: boolean
}) => {
  const { response } = useConnectionData({ enabled: true })
  const [process, setProcess] = useState(initialProcess ?? '')
  const [target, setTarget] = useState(initialTarget ?? PRIMARY)
  const [name, setName] = useState('')
  const [scenes, setScenes] = useState(readScenes)
  const live = new Map<string, Set<string>>()
  for (const connection of response.data?.activeConnections ?? []) {
    const app = basename(
      connection.metadata.process || connection.metadata.processPath || '',
    )
    if (!app || connection.metadata.type === 'Inner') continue
    const paths = live.get(app) ?? new Set<string>()
    const leaf = connection.chains[0]
    paths.add(
      isResidentialProxy(leaf)
        ? (connection.chains[1] || leaf) + ' → 住宅代理'
        : connection.chains.slice().reverse().join(' → ') || '未知路径',
    )
    live.set(app, paths)
  }
  const lines = [
    {
      id: PRIMARY,
      name: '主专线',
      processNames: config.processNames,
      enabled: true,
    },
    ...config.extraProfiles,
  ]
  const selectedTarget = lines.some((p) => p.enabled && p.id === target)
    ? target
    : PRIMARY
  const assign = (raw: string, id?: string) => {
    const app = basename(raw)
    if (!app || /[,，\r\n]/.test(app) || app.startsWith('#')) {
      showNotice.warning('请输入单个应用的进程名')
      return
    }
    const update = (list: string[], line: string) => {
      const next = list.filter((p) => normalize(p) !== normalize(app))
      if (line === id) next.push(app)
      return next
    }
    edit({
      ...config,
      processNames: update(config.processNames, PRIMARY),
      extraProfiles: config.extraProfiles.map((p) => ({
        ...p,
        processNames: update(p.processNames, p.id),
      })),
    })
    setProcess('')
  }
  const persist = (next: Scene[]) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
      setScenes(next)
      setName('')
    } catch {
      showNotice.error('无法在本机保存场景')
    }
  }
  const compatible = (routes: Scene['routes']) =>
    routes.extra.length === config.extraProfiles.length &&
    config.extraProfiles.every((p) =>
      routes.extra.some((line) => line.id === p.id),
    )
  const load = (routes: Scene['routes']) => {
    if (!compatible(routes)) {
      showNotice.warning('地区专线列表已变化，请重新保存场景')
      return
    }
    apply({
      ...config,
      processNames: routes.processNames,
      presetIds: routes.presetIds,
      customDomains: routes.customDomains,
      excludedDomains: routes.excludedDomains,
      extraProfiles: config.extraProfiles.map((p) => {
        const line = routes.extra.find((entry) => entry.id === p.id)
        if (!line) return p
        return {
          ...p,
          processNames: line.processNames,
          presetIds: line.presetIds,
          customDomains: line.customDomains,
        }
      }),
    })
  }
  const active = new Set([...live.keys()].map(normalize))
  const current = routing(config)
  return (
    <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            应用分流与场景
          </Typography>
          <Typography variant="caption" color="text.secondary">
            可选择正在联网的应用，或输入进程名。重新分配会移除该应用在其他专线的绑定。保存后对新连接生效。
          </Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Autocomplete
              freeSolo
              options={[...live.keys()]}
              inputValue={process}
              onInputChange={(_, value) => setProcess(value)}
              sx={{ flex: 1 }}
              renderInput={(params) => (
                <TextField {...params} size="small" label="进程名或路径" />
              )}
            />
            <TextField
              select
              size="small"
              label="目标专线"
              value={selectedTarget}
              onChange={(e) => setTarget(e.target.value)}
              sx={{ minWidth: 120 }}
            >
              {lines.map((p) => (
                <MenuItem key={p.id} value={p.id} disabled={!p.enabled}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <Button
              disabled={!process.trim()}
              onClick={() => assign(process, selectedTarget)}
            >
              分配
            </Button>
          </Stack>
          {live.get(process) && (
            <Typography variant="caption">
              当前连接经过 {Array.from(live.get(process) ?? []).join('、')}
            </Typography>
          )}
          {lines.map(
            (line) =>
              line.processNames.length > 0 && (
                <Stack
                  key={line.id}
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ flexWrap: 'wrap', alignItems: 'center' }}
                >
                  <Typography variant="body2">
                    {line.name}
                    {!line.enabled && '（暂停）'}
                  </Typography>
                  {[...new Set(line.processNames)].map((p) => (
                    <Chip
                      key={p}
                      label={basename(p)}
                      size="small"
                      onClick={() => setProcess(basename(p))}
                      onDelete={() => assign(p)}
                      color={active.has(normalize(p)) ? 'primary' : 'default'}
                    />
                  ))}
                </Stack>
              ),
          )}
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              value={name}
              label="新场景名称"
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              disabled={
                !name.trim() || scenes.some((s) => s.name === name.trim())
              }
              onClick={() =>
                persist([...scenes, { name: name.trim(), routes: current }])
              }
            >
              保存当前分流方案
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            场景仅在本机记录应用和域名规则。根据联网进程推荐，切换后立即应用，保留专线地址和凭据。
            {dirty && ' 请先保存当前修改再切换。'}
          </Typography>
          {scenes.map((scene) => {
            const same =
              JSON.stringify(scene.routes) === JSON.stringify(current)
            const available = compatible(scene.routes)
            const matches = [
              scene.routes,
              ...scene.routes.extra.filter((line) =>
                config.extraProfiles.some((p) => p.id === line.id && p.enabled),
              ),
            ]
              .flatMap((p) => p.processNames)
              .filter((p) => active.has(normalize(p)))
            return (
              <Stack
                key={scene.name}
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center' }}
              >
                <Typography variant="body2" sx={{ flex: 1 }}>
                  {scene.name}
                  {!available && ' · 地区专线已变更'}
                  {available &&
                    matches.length > 0 &&
                    ` · 推荐（匹配 ${matches.length} 个应用）`}
                </Typography>
                <Button
                  size="small"
                  disabled={busy || dirty || same || !available}
                  onClick={() => load(scene.routes)}
                >
                  {same ? (dirty ? '当前草稿' : '当前方案') : '切换并应用'}
                </Button>
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => persist(scenes.filter((s) => s !== scene))}
                >
                  移除
                </Button>
              </Stack>
            )
          })}
        </Stack>
      </CardContent>
    </Card>
  )
}
