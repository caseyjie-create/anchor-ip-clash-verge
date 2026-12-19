import {
  Autocomplete,
  Box,
  Button,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import type { ProxyViewV1 } from '@/types/proxy-view'
import { classifyDelay, compareByDelay } from '@/utils/delay'
import {
  automaticRegion,
  proxyRegion,
  regionCode,
  regionLabel,
} from '@/utils/proxy-region'

import { autoHopNode, firstHopGroup } from './first-hop-options'

interface FirstHopPickerProps {
  view?: ProxyViewV1
  value: string
  onChange: (value: string) => void
  autoRegion?: string
  onAutoRegionChange: (code: string | undefined) => void
  disabled?: boolean
  onRegionChange?: (region: string) => void
}

function collectOptions(view?: ProxyViewV1) {
  const groups = new Set(
    (view?.groups ?? []).filter(firstHopGroup).map((g) => g.name),
  )
  const delays = new Map<string, number>()
  const byName = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const name of groups) byName.set(name, proxyRegion(name) ?? '其他')
  for (const node of Object.values(view?.records ?? {})) {
    if (!autoHopNode(node)) continue
    const region = automaticRegion(node.name)
    if (region) counts.set(region, (counts.get(region) ?? 0) + 1)
    if (node.source.kind === 'core' && !node.hidden) {
      byName.set(node.name, region ?? proxyRegion(node.name) ?? '其他')
      delays.set(node.name, node.history.at(-1)?.delay ?? -1)
    }
  }
  const regions = [...new Set([...counts.keys(), ...byName.values()])].sort(
    (a, b) =>
      a === '其他'
        ? 1
        : b === '其他'
          ? -1
          : (counts.get(b) ?? 0) - (counts.get(a) ?? 0),
  )
  return { groups, byName, counts, regions, delays }
}

export const FirstHopPicker = ({
  view,
  value,
  onChange,
  autoRegion,
  onAutoRegionChange,
  disabled,
  onRegionChange,
}: FirstHopPickerProps) => {
  const { groups, byName, counts, regions, delays } = useMemo(
    () => collectOptions(view),
    [view],
  )
  const [filter, setFilter] = useState('')
  const [typing, setTyping] = useState(false)
  const region = autoRegion ? regionLabel(autoRegion) : filter
  const count = counts.get(region) ?? 0
  const changeMode = (label: string, automatic: boolean) => {
    const code = automatic ? regionCode(label) : undefined
    if (autoRegion !== code) onAutoRegionChange(code)
    const next = code ? '' : label
    setFilter(next)
    onRegionChange?.(next)
  }
  const options = useMemo(
    () =>
      [...byName.keys()]
        .filter((name) => !region || byName.get(name) === region)
        .sort((a, b) => {
          if (groups.has(a) || groups.has(b))
            return Number(groups.has(b)) - Number(groups.has(a))
          return compareByDelay(delays.get(a) ?? -1, delays.get(b) ?? -1)
        }),
    [byName, region, groups, delays],
  )
  const type = (name: string) => (groups.has(name) ? '策略组' : '节点')
  const outside = region && value && byName.get(value) !== region
  return (
    <Box sx={{ flex: '1 1 360px', minWidth: 0 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField
          select
          size="small"
          label="国家 / 地区"
          value={region}
          disabled={disabled}
          sx={{ width: '36%', minWidth: 116, maxWidth: 168 }}
          slotProps={{
            inputLabel: { shrink: true },
            select: {
              displayEmpty: true,
              renderValue: () => region || '手动指定',
            },
          }}
          onChange={(e) => changeMode(e.target.value, true)}
        >
          <MenuItem value="">手动指定 · 全部地区</MenuItem>
          {region && !regions.includes(region) && (
            <MenuItem value={region}>{region} · 暂无节点</MenuItem>
          )}
          {regions.map((r) => (
            <MenuItem key={r} value={r}>
              <Box component="span" sx={{ flex: 1, mr: 2 }}>
                {r}
              </Box>
              <span className="route-tag">
                {regionCode(r) ? `优选 ${counts.get(r) ?? 0} 个` : '手动筛选'}
              </span>
            </MenuItem>
          ))}
        </TextField>
        {autoRegion ? (
          <>
            <Typography variant="body2" sx={{ flex: 1 }}>
              <span
                className={count ? 'route-tag positive' : 'route-tag caution'}
              >
                自动优选
              </span>{' '}
              {count} 个节点
            </Typography>
            <Button
              size="small"
              disabled={disabled}
              onClick={() => changeMode(region, false)}
            >
              手动指定
            </Button>
          </>
        ) : (
          <Autocomplete<string, false, false, true>
            sx={{ flex: 1, minWidth: 0 }}
            size="small"
            freeSolo
            openOnFocus
            selectOnFocus
            clearOnBlur={false}
            forcePopupIcon
            disabled={disabled}
            options={options}
            groupBy={type}
            value={value || null}
            inputValue={value}
            onClose={() => setTyping(false)}
            onInputChange={(_, next, reason) => {
              if (reason === 'input') {
                setTyping(true)
                onChange(next)
              }
            }}
            onChange={(_, next) => {
              if ((next ?? '') !== value) onChange(next ?? '')
            }}
            filterOptions={(items, { inputValue }) => {
              if (!typing) return items
              const query = inputValue.trim().toLowerCase()
              const lookup = /^(?:[a-z]{2}|[\u{1f1e6}-\u{1f1ff}]{2})$/iu.test(
                query,
              )
                ? proxyRegion(query)
                : undefined
              return query
                ? items.filter(
                    (name) =>
                      name.toLowerCase().includes(query) ||
                      byName.get(name)?.includes(query) ||
                      (!!lookup && lookup === byName.get(name)),
                  )
                : items
            }}
            renderOption={({ key, ...props }, name) => {
              const delay = delays.get(name) ?? -1
              const status = classifyDelay(delay)
              return (
                <li key={key} {...props}>
                  <Box sx={{ flex: 1, overflowWrap: 'anywhere', fontSize: 13 }}>
                    {name}
                  </Box>
                  <Box
                    sx={{
                      display: 'flex',
                      gap: 0.5,
                      ml: 1,
                      alignItems: 'center',
                    }}
                  >
                    {name === value && !typing && (
                      <span className="route-tag">当前</span>
                    )}
                    {byName.get(name) !== '其他' && (
                      <span className="route-tag neutral">
                        {byName.get(name)}
                      </span>
                    )}
                    {!groups.has(name) && (
                      <span
                        title="最近一次测速"
                        className={`route-tag ${status === 'measured' ? 'positive' : status === 'untested' ? 'neutral' : 'caution'}`}
                      >
                        {status === 'measured'
                          ? `${delay} ms`
                          : {
                              timeout: '超时',
                              error: '失败',
                              untested: '未测',
                              testing: '测速中',
                            }[status]}
                      </span>
                    )}
                  </Box>
                </li>
              )
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="策略组或节点"
                placeholder="搜索或手动填写"
              />
            )}
          />
        )}
      </Stack>
      {!disabled && (
        <Typography
          component="p"
          variant="caption"
          color={
            autoRegion && view && !count ? 'warning.main' : 'text.secondary'
          }
          sx={{ mt: 0.5 }}
        >
          {autoRegion
            ? view && !count
              ? `暂无${region}节点，暂停此入口。订阅更新后自动重试，不跨区、不直连。`
              : `每分钟测速，优先低延迟节点。故障时只在${region}切换，订阅更新后自动匹配。全部不可用时不直连。`
            : outside
              ? '筛选仅改变候选列表，当前入口已保留。'
              : value.trim() && byName.has(value)
                ? type(value) + ' · ' + byName.get(value) + '　地区按名称识别。'
                : '留空或名称未匹配时，自动选用首个策略组。没有可用组时直连 VPS。'}
          {!autoRegion && regionCode(region) && (
            <Button size="small" onClick={() => changeMode(region, true)}>
              改为自动优选
            </Button>
          )}
        </Typography>
      )}
    </Box>
  )
}
