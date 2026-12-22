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
import { useBi } from '@/services/anchor-i18n'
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
  const biLocal = useBi()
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
      connection.chains.slice().reverse().join(' → ') || biLocal('未知路径', 'Unknown path')
    paths.add(
      matched
        ? biLocal(
            `已命中 ${matched.name} · 配置路径 ${pathFor(matched)}`,
            `Matched ${matched.name} · Path ${pathFor(matched)}`,
          )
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
      showNotice.warning(
        biLocal('请输入单个应用的进程名', 'Enter a single application process name'),
      )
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
      showNotice.error(
        biLocal('无法在本机保存场景', 'Unable to save scene locally'),
      )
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
            {biLocal('应用分流与场景', 'App Bindings & Routing Scenes')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {biLocal(
              '可选择正在联网的应用，或输入进程名。重新分配会移除该应用在其他专线的绑定。保存后对新连接生效。',
              'Pick an active process or enter an executable name. Reassigning moves the process from other lines and takes effect for new connections after saving.',
            )}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Autocomplete
              freeSolo
              options={[...active.values()]}
              inputValue={process}
              onInputChange={(_, value) => setProcess(value)}
              sx={{ flex: 1 }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  size="small"
                  label={biLocal('进程名或路径', 'Process name or path')}
                />
              )}
            />
            <TextField
              select
              size="small"
              label={biLocal('目标专线', 'Target Line')}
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
              {biLocal('分配', 'Assign')}
            </Button>
          </Stack>
          {[...paths].map((path) => (
            <Typography
              key={path}
              variant="caption"
              sx={{ overflowWrap: 'anywhere' }}
            >
              {biLocal('当前连接', 'Active connection')} · {path}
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
                    {(!config.enabled || !line.enabled) &&
                      biLocal('（暂停）', ' (Paused)')}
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
                    {dirty
                      ? biLocal('草稿路径', 'Draft path')
                      : biLocal('配置路径', 'Configured path')}{' '}
                    · {pathFor(line)}
                  </Typography>
                </Stack>
              ),
          )}
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              value={name}
              label={biLocal('新场景名称', 'New Scene Name')}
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
              {biLocal('保存当前分流方案', 'Save Current Scene')}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {biLocal(
              '场景仅在本机记录应用和域名规则。根据联网进程推荐，切换后立即应用，保留专线地址和凭据。',
              'Scenes store app and domain rules locally only. Switching applies immediately while preserving line endpoints and credentials.',
            )}
            {dirty &&
              biLocal(' 请先保存当前修改再切换。', ' Save pending changes before switching.')}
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
                  {!available &&
                    biLocal(' · 地区专线已变更', ' · Line topology changed')}
                  {available &&
                    matches.length > 0 &&
                    biLocal(
                      ` · 推荐（匹配 ${matches.length} 个应用）`,
                      ` · Suggested (${matches.length} active app(s))`,
                    )}
                </Typography>
                <Button
                  size="small"
                  disabled={busy || dirty || same || !available}
                  onClick={() => restored && apply(restored)}
                >
                  {same
                    ? dirty
                      ? biLocal('当前草稿', 'Current Draft')
                      : biLocal('当前方案', 'Active Scene')
                    : biLocal('切换并应用', 'Switch & Apply')}
                </Button>
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => persist(scenes.filter((s) => s !== scene))}
                >
                  {biLocal('移除', 'Remove')}
                </Button>
              </Stack>
            )
          })}
        </Stack>
      </CardContent>
    </Card>
  )
}
