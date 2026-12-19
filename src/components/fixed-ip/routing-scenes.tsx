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

import { configuredPath } from '@/components/fixed-ip/line-status'
import { useConnectionData } from '@/hooks/use-connection-data'
import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import {
  configuredLines,
  indexLines,
  routeForConnection,
} from '@/utils/connection-route'
import {
  processBasename as basename,
  processKey as normalize,
  resolveProcessBindings,
} from '@/utils/process-bindings'

const KEY = 'anchor_ip_routing_scenes_v1'
const PRIMARY = 'main'
const pathFor = (line: FixedIpRouteProfile) =>
  configuredPath(line)
    .slice(1)
    .map(([label, value]) => label + ' ' + value)
    .join(' → ')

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
  savedConfig,
  initialProcess,
  initialTarget,
  updateProcesses,
  apply,
  busy,
  dirty,
}: {
  config: FixedIpConfig
  savedConfig?: FixedIpConfig
  initialProcess?: string
  initialTarget?: string
  updateProcesses: (id: string, names: string[]) => void
  apply: (config: FixedIpConfig) => void
  busy: boolean
  dirty: boolean
}) => {
  const { response } = useConnectionData({ enabled: true })
  const [process, setProcess] = useState(initialProcess ?? '')
  const [target, setTarget] = useState(initialTarget ?? PRIMARY)
  const [name, setName] = useState('')
  const [scenes, setScenes] = useState(readScenes)
  const active = new Map<string, string>()
  const paths = new Set<string>()
  const selected = normalize(process)
  const saved = indexLines(
    configuredLines(savedConfig?.enabled ? savedConfig : undefined),
  )
  for (const connection of response.data?.activeConnections ?? []) {
    const app = basename(
      connection.metadata.process || connection.metadata.processPath || '',
    )
    if (!app || connection.metadata.type === 'Inner') continue
    const key = normalize(app)
    active.set(key, app)
    if (key !== selected) continue
    const { matched, note } = routeForConnection(connection, saved, false)
    const recorded =
      connection.chains.slice().reverse().join(' → ') || '未知路径'
    paths.add(
      matched
        ? '已命中 ' + matched.name + ' · 配置路径 ' + pathFor(matched)
        : recorded + (note ? ' · ' + note : ''),
    )
  }
  const lines = configuredLines(config)
  const selectedTarget = lines.some(
    (p) => (p.id === PRIMARY || p.enabled) && p.id === target,
  )
    ? target
    : PRIMARY
  const assign = (raw: string) => {
    const app = basename(raw)
    if (!app || /[,，\r\n]/.test(app) || app.startsWith('#')) {
      showNotice.warning('请输入单个应用的进程名')
      return
    }
    const line = lines.find((p) => p.id === selectedTarget)
    if (line) updateProcesses(line.id, [...line.processNames, app])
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
  const restore = (routes: Scene['routes']) =>
    resolveProcessBindings({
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
  const current = routing(resolveProcessBindings(config))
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
              options={[...active.values()]}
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
                <MenuItem
                  key={p.id}
                  value={p.id}
                  disabled={p.id !== PRIMARY && !p.enabled}
                >
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <Button
              disabled={busy || !process.trim()}
              onClick={() => assign(process)}
            >
              分配
            </Button>
          </Stack>
          {[...paths].map((path) => (
            <Typography
              key={path}
              variant="caption"
              sx={{ overflowWrap: 'anywhere' }}
            >
              当前连接 · {path}
            </Typography>
          ))}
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
                    {(!config.enabled || !line.enabled) && '（暂停）'}
                  </Typography>
                  {[...new Set(line.processNames)].map((p) => (
                    <Chip
                      key={p}
                      label={basename(p)}
                      size="small"
                      onClick={() => {
                        setProcess(basename(p))
                        setTarget(line.id)
                      }}
                      onDelete={() =>
                        updateProcesses(
                          line.id,
                          line.processNames.filter(
                            (name) => normalize(name) !== normalize(p),
                          ),
                        )
                      }
                      color={active.has(normalize(p)) ? 'primary' : 'default'}
                    />
                  ))}
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ width: '100%', overflowWrap: 'anywhere' }}
                  >
                    {dirty ? '草稿路径' : '配置路径'} · {pathFor(line)}
                  </Typography>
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
            const available = compatible(scene.routes)
            const restored = available ? restore(scene.routes) : undefined
            const same =
              restored &&
              JSON.stringify(routing(restored)) === JSON.stringify(current)
            const matches = (
              restored
                ? [
                    restored,
                    ...restored.extraProfiles.filter((line) => line.enabled),
                  ]
                : []
            )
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
                  onClick={() => restored && apply(restored)}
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
