import {
  AddRounded,
  ContentPasteGoRounded,
  DeleteOutlineRounded,
  DevicesRounded,
  PlaylistAddRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Card,
  CardContent,
  Autocomplete,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { useState } from 'react'

import { FirstHopPicker } from '@/components/fixed-ip/first-hop-picker'
import { LocalPortField } from '@/components/fixed-ip/local-ports'
import { ProtectionChoice } from '@/components/fixed-ip/protection-choice'
import { RouteLocationEditor } from '@/components/home/route-locations'
import type {
  FixedIpRouteProfile,
  HopProxyType,
  PresetCategory,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import type { ProxyViewV1 } from '@/types/proxy-view'
import getSystem from '@/utils/get-system'
import { parseProxyEndpointString } from '@/utils/parse-proxy-string'
import { processKey } from '@/utils/process-bindings'

interface ExtraProfilesPanelProps {
  view?: ProxyViewV1
  safeGroups?: readonly string[]
  profiles: FixedIpRouteProfile[]
  openPrimary?: () => void
  openVps: (id: string, activity: 'deploy' | 'maintain') => void
  presets: PresetCategory[]
  processPresets: string[]
  updateProcesses: (id: string, names: string[], editing?: boolean) => void
  defaultFirstHop: string
  defaultRegion?: string
  defaultPool?: FixedIpRouteProfile['firstHopPool']
  defaultSkipVpsHop?: boolean
  onOpenBatchModal?: () => void
  onOpenMultiDevice?: (line: FixedIpRouteProfile) => void
  onOpenCliGuard?: (line: FixedIpRouteProfile) => void
  onChange: (next: FixedIpRouteProfile[]) => void
}

const createEmptyProfile = (
  existing: readonly FixedIpRouteProfile[],
  defaultFirstHop: string,
  firstHopRegion?: string,
  firstHopPool?: FixedIpRouteProfile['firstHopPool'],
  skipVpsHop = true,
): FixedIpRouteProfile => {
  const usedNames = new Set(existing.map((p) => p.name.trim()))
  let num = existing.length + 1
  while (usedNames.has(`地区专线 ${num}`)) {
    num += 1
  }
  return {
    id: `region-${Date.now().toString(36).slice(-4)}-${num}`,
    name: `地区专线 ${num}`,
    enabled: true,
    localPortAllowLan: false,
    useThreeHop: true,
    skipVpsHop,
    firstHopTarget:
      firstHopRegion || firstHopPool ? '' : defaultFirstHop || 'PROXY',
    firstHopRegion,
    firstHopPool,
    vps: {
      proxyType: 'socks5',
      server: '',
      port: 20880,
      username: '',
      password: '',
      udp: true,
    },
    residential: {
      proxyType: 'socks5',
      server: '',
      port: 8443,
      username: '',
      password: '',
      udp: true,
    },
    failClosed: true,
    exitLockMode: 'alertOnly',
    presetIds: [],
    customDomains: [],
    processNames: [],
  }
}

export const ListField = ({
  label,
  placeholder,
  values,
  update,
  commit,
}: {
  label: string
  placeholder: string
  values: string[]
  update: (values: string[]) => void
  commit?: () => void
}) => {
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <TextField
      size="small"
      fullWidth
      multiline
      maxRows={4}
      label={label}
      placeholder={placeholder}
      value={editing ?? values.join(', ')}
      onBlur={() => {
        if (editing !== null) commit?.()
        setEditing(null)
      }}
      onChange={(event) => {
        const raw = event.target.value
        setEditing(raw)
        update(
          raw
            .split(/[,，\r\n]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        )
      }}
    />
  )
}

export const ExtraProfilesPanel = (props: ExtraProfilesPanelProps) => {
  const { profiles, presets, defaultFirstHop, onChange } = props

  const sites = new Map(
    presets.flatMap((c) =>
      c.items.map((item) => [item.id, { ...item, category: c.title }] as const),
    ),
  )

  const handleAdd = () => {
    onChange([
      ...profiles,
      createEmptyProfile(
        profiles,
        defaultFirstHop,
        props.defaultRegion,
        props.defaultPool,
        props.defaultSkipVpsHop ?? true,
      ),
    ])
  }

  const handleUpdate = (
    idx: number,
    updater: (prev: FixedIpRouteProfile) => FixedIpRouteProfile,
  ) => {
    onChange(profiles.map((p, i) => (i === idx ? updater(p) : p)))
  }

  const handleRemove = (idx: number) => {
    onChange(profiles.filter((_, i) => i !== idx))
  }

  const handlePasteResidential = async (idx: number) => {
    try {
      const text = await readText()
      const parsed = parseProxyEndpointString(text)
      if (!parsed) {
        showNotice.error(
          '未能识别剪贴板内容，请复制 IP:端口:用户:密码 或 socks5:// 链接',
        )
        return
      }
      handleUpdate(idx, (prev) => ({
        ...prev,
        residential: {
          ...prev.residential,
          proxyType: parsed.proxyType ?? prev.residential.proxyType,
          server: parsed.server,
          port: parsed.port,
          username: parsed.username ?? '',
          password: parsed.password ?? '',
        },
      }))
      showNotice.success(`已智能填充住宅代理：${parsed.server}:${parsed.port}`)
    } catch {
      showNotice.error('读取剪贴板失败')
    }
  }

  return (
    <Stack spacing={2}>
      <div className="extra-line-head">
        <div>
          <strong>
            {profiles.length
              ? `附加专线 · ${profiles.length}`
              : '添加另一个固定 IP'}
          </strong>
          <p>
            每个应用只绑定一条专线。重新分配会移除旧绑定，保存后对新连接生效。
          </p>
          {props.openPrimary && (
            <p>
              多 IP 需要先配置并启用主专线。
              <Button size="small" onClick={props.openPrimary}>
                设置主专线
              </Button>
            </p>
          )}
        </div>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {props.onOpenBatchModal && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<PlaylistAddRounded />}
              onClick={props.onOpenBatchModal}
            >
              批量导入住宅 IP / 导出指纹浏览器
            </Button>
          )}
          <Button
            size="small"
            variant="contained"
            startIcon={<AddRounded />}
            onClick={handleAdd}
          >
            添加专线
          </Button>
        </Stack>
      </div>

      {profiles.map((profile, idx) => (
        <Card key={profile.id} variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardContent>
            <Stack spacing={1.75}>
              <Stack
                direction="row"
                useFlexGap
                spacing={1}
                sx={{
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ alignItems: 'center', flex: 1, flexWrap: 'wrap' }}
                >
                  <TextField
                    size="small"
                    label="专线名称"
                    value={profile.name}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                    sx={{ minWidth: 240 }}
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={profile.enabled}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            enabled: e.target.checked,
                          }))
                        }
                      />
                    }
                    label="启用"
                  />
                </Stack>

                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ flexWrap: 'wrap' }}
                >
                  <RouteLocationEditor route={profile} />
                  {props.onOpenMultiDevice && profile.residential.server.trim() && (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DevicesRounded fontSize="small" />}
                      onClick={() => props.onOpenMultiDevice?.(profile)}
                    >
                      多设备导出
                    </Button>
                  )}
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ContentPasteGoRounded fontSize="small" />}
                    onClick={() => void handlePasteResidential(idx)}
                  >
                    粘贴解析住宅 IP
                  </Button>
                  <IconButton
                    size="small"
                    aria-label={`删除${profile.name}`}
                    color="error"
                    onClick={() => handleRemove(idx)}
                  >
                    <DeleteOutlineRounded fontSize="small" />
                  </IconButton>
                </Stack>
              </Stack>

              <Grid container spacing={1.25}>
                <Grid size={{ xs: 12 }}>
                  <LocalPortField
                    profileId={profile.id}
                    port={profile.localPort}
                    allowLan={profile.localPortAllowLan}
                    username={profile.localPortUsername ?? ''}
                    password={profile.localPortPassword ?? ''}
                    onChange={(localPort) =>
                      handleUpdate(idx, (prev) => ({ ...prev, localPort }))
                    }
                    onChangeSettings={(patch) =>
                      handleUpdate(idx, (prev) => ({ ...prev, ...patch }))
                    }
                    onOpenCliGuard={
                      props.onOpenCliGuard
                        ? () => props.onOpenCliGuard?.(profile)
                        : undefined
                    }
                  />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <TextField
                      select
                      size="small"
                      label="链路模式"
                      value={
                        profile.useThreeHop && profile.skipVpsHop
                          ? 'novps'
                          : profile.useThreeHop
                            ? 'three'
                            : 'direct_vps'
                      }
                      onChange={(e) => {
                        const mode = e.target.value
                        handleUpdate(idx, (prev) => ({
                          ...prev,
                          useThreeHop: mode !== 'direct_vps',
                          skipVpsHop: mode === 'novps',
                        }))
                      }}
                      sx={{ minWidth: 230 }}
                    >
                      <MenuItem value="novps">
                        免 VPS 极简两跳（订阅 → 住宅 IP）
                      </MenuItem>
                      <MenuItem value="three">
                        三跳白名单（订阅 → VPS → 住宅 IP）
                      </MenuItem>
                      <MenuItem value="direct_vps">
                        直连跳板两跳（本机 → VPS → 住宅 IP）
                      </MenuItem>
                    </TextField>
                    {!profile.skipVpsHop && (
                      <>
                        <Button
                          size="small"
                          onClick={() => props.openVps(profile.id, 'deploy')}
                        >
                          一键部署 VPS
                        </Button>
                        <Button
                          size="small"
                          onClick={() => props.openVps(profile.id, 'maintain')}
                        >
                          VPS 运维
                        </Button>
                      </>
                    )}
                  </Stack>
                  {profile.useThreeHop && (
                    <FirstHopPicker
                      view={props.view}
                      safeGroups={props.safeGroups}
                      selection={profile}
                      onChange={(choice) =>
                        handleUpdate(idx, (prev) => ({ ...prev, ...choice }))
                      }
                    />
                  )}
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 1 }}
                  >
                    {profile.skipVpsHop
                      ? '免 VPS 模式直接由订阅节点链式连接账密静态住宅代理，无需购买或维护中转 VPS。'
                      : '多条专线可共用一台 VPS。填写已有跳板的地址、端口和凭据即可，重复部署可能让其他专线断开。'}
                  </Typography>
                  <ProtectionChoice
                    line={profile}
                    profiles={profiles}
                    view={props.view}
                    safeGroups={props.safeGroups}
                    onChange={(patch) =>
                      handleUpdate(idx, (prev) => ({ ...prev, ...patch }))
                    }
                  />
                </Grid>
                {!profile.skipVpsHop && (
                  <>
                    <Grid size={{ xs: 4, sm: 2 }}>
                      <TextField
                        select
                        size="small"
                        fullWidth
                        label="跳板协议"
                        value={profile.vps.proxyType}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            vps: {
                              ...prev.vps,
                              proxyType: e.target.value as HopProxyType,
                            },
                          }))
                        }
                      >
                        <MenuItem value="socks5">SOCKS5</MenuItem>
                        <MenuItem value="http">HTTP</MenuItem>
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 8, sm: 4 }}>
                      <TextField
                        size="small"
                        fullWidth
                        label="跳板地址"
                        value={profile.vps.server}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            vps: { ...prev.vps, server: e.target.value },
                          }))
                        }
                      />
                    </Grid>
                    <Grid size={{ xs: 4, sm: 2 }}>
                      <TextField
                        size="small"
                        fullWidth
                        type="number"
                        label="VPS 端口"
                        value={profile.vps.port || ''}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            vps: {
                              ...prev.vps,
                              port: Number.parseInt(e.target.value, 10) || 0,
                            },
                          }))
                        }
                      />
                    </Grid>
                    <Grid size={{ xs: 4, sm: 2 }}>
                      <TextField
                        size="small"
                        fullWidth
                        label="VPS 用户"
                        value={profile.vps.username ?? ''}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            vps: { ...prev.vps, username: e.target.value },
                          }))
                        }
                      />
                    </Grid>
                    <Grid size={{ xs: 4, sm: 2 }}>
                      <TextField
                        size="small"
                        fullWidth
                        type="password"
                        label="VPS 密码"
                        value={profile.vps.password ?? ''}
                        onChange={(e) =>
                          handleUpdate(idx, (prev) => ({
                            ...prev,
                            vps: { ...prev.vps, password: e.target.value },
                          }))
                        }
                      />
                    </Grid>
                  </>
                )}

                <Grid size={{ xs: 4, sm: 2 }}>
                  <TextField
                    select
                    size="small"
                    fullWidth
                    label="住宅协议"
                    value={profile.residential.proxyType}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        residential: {
                          ...prev.residential,
                          proxyType: e.target.value as HopProxyType,
                        },
                      }))
                    }
                  >
                    <MenuItem value="socks5">SOCKS5</MenuItem>
                    <MenuItem value="http">HTTP</MenuItem>
                  </TextField>
                </Grid>
                <Grid size={{ xs: 8, sm: 4 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label="静态住宅 IP"
                    value={profile.residential.server}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        residential: {
                          ...prev.residential,
                          server: e.target.value,
                        },
                      }))
                    }
                  />
                </Grid>
                <Grid size={{ xs: 4, sm: 2 }}>
                  <TextField
                    size="small"
                    fullWidth
                    type="number"
                    label="住宅端口"
                    value={profile.residential.port || ''}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        residential: {
                          ...prev.residential,
                          port: Number.parseInt(e.target.value, 10) || 0,
                        },
                      }))
                    }
                  />
                </Grid>
                <Grid size={{ xs: 4, sm: 2 }}>
                  <TextField
                    size="small"
                    fullWidth
                    label="住宅用户"
                    value={profile.residential.username ?? ''}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        residential: {
                          ...prev.residential,
                          username: e.target.value,
                        },
                      }))
                    }
                  />
                </Grid>
                <Grid size={{ xs: 4, sm: 2 }}>
                  <TextField
                    size="small"
                    fullWidth
                    type="password"
                    label="住宅密码"
                    value={profile.residential.password ?? ''}
                    onChange={(e) =>
                      handleUpdate(idx, (prev) => ({
                        ...prev,
                        residential: {
                          ...prev.residential,
                          password: e.target.value,
                        },
                      }))
                    }
                  />
                </Grid>
              </Grid>

              <Box>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mb: 0.75, fontWeight: 600 }}
                >
                  选择使用此出口的网站
                </Typography>
                <Autocomplete
                  multiple
                  size="small"
                  disableCloseOnSelect
                  options={[...sites.keys()]}
                  value={profile.presetIds}
                  groupBy={(id) => sites.get(id)?.category ?? ''}
                  getOptionLabel={(id) => sites.get(id)?.name ?? id}
                  filterOptions={(ids, { inputValue }) =>
                    ids.filter((id) => {
                      const item = sites.get(id)
                      return [
                        item?.name,
                        item?.category,
                        ...(item?.domains ?? []),
                        ...(item?.cidrs ?? []),
                      ]
                        .join(' ')
                        .toLowerCase()
                        .includes(inputValue.trim().toLowerCase())
                    })
                  }
                  onChange={(_, presetIds) =>
                    handleUpdate(idx, (prev) => ({ ...prev, presetIds }))
                  }
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      placeholder="搜索分类、网站、域名或网段"
                    />
                  )}
                />
              </Box>

              <ListField
                label="附加自定义域名（逗号或换行分隔）"
                placeholder="例如：shop.uk.tiktok.com, amazon.co.uk"
                values={profile.customDomains}
                update={(customDomains) =>
                  handleUpdate(idx, (prev) => ({ ...prev, customDomains }))
                }
              />

              <TextField
                select
                size="small"
                value=""
                label="快捷添加进程"
                onChange={(event) =>
                  props.updateProcesses(profile.id, [
                    ...profile.processNames,
                    event.target.value,
                  ])
                }
              >
                {props.processPresets.map((name) => (
                  <MenuItem
                    key={name}
                    value={name}
                    disabled={profile.processNames.some(
                      (p) => processKey(p) === processKey(name),
                    )}
                  >
                    {name}
                  </MenuItem>
                ))}
              </TextField>
              <ListField
                label="绑定进程 / 指纹浏览器（PROCESS-NAME，逗号分隔）"
                placeholder={
                  getSystem() === 'windows'
                    ? '例如：BitBrowser.exe, AdsPower Global.exe, Chrome.exe'
                    : '例如：BitBrowser, AdsPower Global, Google Chrome'
                }
                values={profile.processNames}
                update={(names) =>
                  props.updateProcesses(profile.id, names, true)
                }
                commit={() =>
                  props.updateProcesses(profile.id, profile.processNames)
                }
              />
            </Stack>
          </CardContent>
        </Card>
      ))}
    </Stack>
  )
}
