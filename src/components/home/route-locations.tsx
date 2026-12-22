import {
  Autocomplete,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogActions,
  TextField,
  Stack,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'

import { useBi } from '@/services/anchor-i18n'
import { showNotice } from '@/services/notice-service'

import {
  type Labels,
  type MapRoute,
  type Place,
  places,
  placeKey,
  routePlaces,
} from './route-geo'

function locationKey(route: MapRoute) {
  return 'anchor:route-places:' + (route.id || 'main')
}
function read(key: string): Labels {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
function CityPicker({
  label,
  city,
  choose,
}: {
  label: string
  city?: string
  choose: (key?: string) => void
}) {
  const bi = useBi()
  return (
    <Autocomplete
      options={places}
      value={places.find((p) => placeKey(p) === city) ?? null}
      getOptionKey={placeKey}
      getOptionLabel={(p) => p.name + ' / ' + p.english + ' (' + p.region + ')'}
      filterOptions={(values, { inputValue }) =>
        values
          .filter((p) =>
            (p.name + ' ' + p.english + ' ' + p.region)
              .toLowerCase()
              .includes(inputValue.trim().toLowerCase()),
          )
          .slice(0, 60)
      }
      onChange={(_, p) => choose(p ? placeKey(p) : undefined)}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          placeholder={bi(
            '自动识别，或搜索城市、地区',
            'Auto-detect, or search city/region',
          )}
          size="small"
        />
      )}
    />
  )
}
export function RouteLocationEditor({ route }: { route: MapRoute }) {
  const bi = useBi()
  const key = locationKey(route)
  const { data, mutate } = useSWR(key, read)
  const { mutate: globalMutate } = useSWRConfig()
  const [draft, setDraft] = useState<Labels | null>(null)
  return (
    <>
      <Button size="small" onClick={() => setDraft(data ?? read(key))}>
        {bi('标注线路地区', 'Pin Map Locations')}
      </Button>
      {draft && (
        <Dialog fullWidth maxWidth="xs" open onClose={() => setDraft(null)}>
          <DialogTitle>{bi('标注线路地区', 'Pin Map Locations')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2.5} sx={{ pt: 1 }}>
              <CityPicker
                label={
                  route.useThreeHop
                    ? bi('订阅节点地区', 'Transit Node Location')
                    : bi('跳板地区', 'Jump VPS Location')
                }
                city={draft.from}
                choose={(from) => setDraft({ ...draft, from })}
              />
              <CityPicker
                label={bi('住宅出口地区', 'Residential Exit Location')}
                city={draft.to}
                choose={(to) => setDraft({ ...draft, to })}
              />
              <Typography variant="body2" color="text.secondary">
                {bi(
                  '标注保存在本机，仅影响首页示意图。留空时按节点和线路名称识别。实际出口请在专线状态中检测。',
                  'Saved locally for the cockpit map only. Leave blank to auto-detect from nodes and line names.',
                )}
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDraft({})}>
              {bi('清空标注', 'Clear')}
            </Button>
            <Button color="inherit" onClick={() => setDraft(null)}>
              {bi('取消', 'Cancel')}
            </Button>
            <Button
              variant="contained"
              onClick={() => {
                try {
                  localStorage.setItem(key, JSON.stringify(draft))
                  void mutate(draft, false)
                  void globalMutate(
                    'anchor:route-places:rev',
                    (prev: number | undefined) => (prev ?? 0) + 1,
                    false,
                  )
                  setDraft(null)
                } catch {
                  showNotice.error(
                    bi('无法保存本机地区标注', 'Failed to save local map pins'),
                  )
                }
              }}
            >
              {bi('保存标注', 'Save Pins')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
export function LabeledRoute({
  route,
  node,
  children,
}: {
  route: MapRoute
  node: string
  children: (from?: Place, to?: Place) => React.ReactNode
}) {
  const { data } = useSWR(locationKey(route), read)
  const { from, to } = routePlaces(route, data, node)
  return children(from, to)
}
