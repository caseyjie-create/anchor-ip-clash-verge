import { ArrowBackRounded, ExpandMoreRounded } from '@mui/icons-material'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
} from '@mui/material'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { BasePage } from '@/components/base'
import {
  entryRegions,
  type EntrySelection,
} from '@/components/fixed-ip/first-hop-options'
import { FirstHopPicker } from '@/components/fixed-ip/first-hop-picker'
import { poolLabel } from '@/utils/proxy-region'

import { ApplicationDispatch } from './application-dispatch'
import { ProcessRows, RouteScene, RouteTabs } from './cockpit'
import {
  demoEntry,
  demoProxyView,
  useRouteDemo,
  type DemoLine,
} from './route-demo'
import { inferPlace } from './route-geo'

function HopExample({
  line,
  failures,
  close,
  apply,
}: {
  line: DemoLine
  failures: string[]
  close: () => void
  apply: (selection: EntrySelection) => void
}) {
  const [selection, setSelection] = useState<EntrySelection>({
    firstHopTarget: line.firstHopTarget,
    firstHopRegion: line.firstHopRegion,
    firstHopPool: line.firstHopPool,
  })
  const entry = demoEntry(selection, line.id, failures)
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={close}>
      <DialogTitle>选择入口 · {line.name}</DialogTitle>
      <DialogContent>
        <p className="demo-help">
          选择地区后自动比较入口延迟。更换入口时，住宅出口 IP 保持不变。
        </p>
        <FirstHopPicker
          demo
          view={demoProxyView}
          safeGroups={demoProxyView.groups.map((g) => g.name)}
          selection={selection}
          onChange={setSelection}
        />
        <p className="demo-route-note">
          {entry
            ? entry.name +
              ' · ' +
              entry.delay +
              ' ms → ' +
              line.name +
              ' · ' +
              line.exitIp
            : entryRegions(selection).length
              ? '该地区暂无可用的示例节点'
              : '请选择一个示例节点或策略组'}
        </p>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} color="inherit">
          取消
        </Button>
        <Button
          disabled={!entry}
          variant="contained"
          onClick={() => apply(selection)}
        >
          应用到演示
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export default function RouteDemoPage() {
  const { state, search } = useLocation()
  const navigate = useNavigate()
  const apps = new URLSearchParams(search).get('view') === 'apps'
  const demo = useRouteDemo()
  const [selected, setSelected] = useState('main')
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [picker, setPicker] = useState(false)
  const line = demo.lines.find((l) => l.id === selected) ?? demo.lines[0]
  const region = poolLabel(entryRegions(line))
  const from = inferPlace(line.entry.name)
  const to = inferPlace(line.name)
  const openApp = (processName?: string) =>
    void navigate('/?view=apps&demo=1', { state: { processName } })
  return (
    <BasePage
      className="flight-home flight-demo"
      title={
        <div className="flight-page-title">
          {apps && (
            <IconButton
              size="small"
              aria-label="返回概览"
              onClick={() => void navigate('/?demo=1')}
            >
              <ArrowBackRounded fontSize="small" />
            </IconButton>
          )}
          {apps ? '应用调度' : '概览'}{' '}
          <span className="demo-label">多 IP 演示</span>
        </div>
      }
      header={
        <div className="network-controls">
          <span className="demo-count">4 条专线 · 4 个出口 IP</span>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            onClick={() =>
              void navigate(apps ? '/?view=apps' : '/', { replace: true })
            }
          >
            退出演示
          </Button>
        </div>
      }
    >
      {apps ? (
        <ApplicationDispatch
          key={state?.processName}
          demo={demo}
          initialProcess={state?.processName}
        />
      ) : (
        <>
          <RouteScene
            from={from}
            to={to}
            ready
            name={line.name}
            status={[
              region
                ? region + (line.entry.switched ? '已切换' : '优选')
                : '模拟入口',
              line.entry.name,
              line.entry.delay + ' ms',
            ].join(' · ')}
            description={'出口 ' + line.exitIp + ' · 端口 ' + line.localPort}
            controls={
              <>
                <Button
                  variant="contained"
                  endIcon={<ExpandMoreRounded />}
                  onClick={(e) => setAnchor(e.currentTarget)}
                >
                  查看线路
                </Button>
                <Button onClick={() => setPicker(true)}>地区优选</Button>
                {region && line.entry.canFailOver && (
                  <Button onClick={() => demo.toggleFailure(line.id)}>
                    {line.entry.switched ? '恢复节点' : '模拟故障'}
                  </Button>
                )}
              </>
            }
          />
          <Menu
            open={!!anchor}
            anchorEl={anchor}
            onClose={() => setAnchor(null)}
          >
            {demo.lines.map((l) => (
              <MenuItem
                key={l.id}
                selected={l.id === selected}
                onClick={() => {
                  setSelected(l.id)
                  setAnchor(null)
                }}
              >
                <div className="demo-option">
                  <strong>
                    {inferPlace(l.entry.name)?.name} → {l.name}
                  </strong>
                  <span>
                    {l.exitIp} · 端口 {l.localPort} · {l.processNames.length}{' '}
                    个应用
                  </span>
                </div>
              </MenuItem>
            ))}
          </Menu>
          <RouteTabs
            lines={demo.lines}
            selected={line.id}
            select={setSelected}
          />
          <ProcessRows
            lines={demo.lines}
            open={openApp}
            connections={demo.activeConnections}
            demo={demo}
          />
          {picker && (
            <HopExample
              line={line}
              failures={demo.failures}
              close={() => setPicker(false)}
              apply={(selection) => {
                demo.choose(line.id, selection)
                setPicker(false)
              }}
            />
          )}
        </>
      )}
    </BasePage>
  )
}
