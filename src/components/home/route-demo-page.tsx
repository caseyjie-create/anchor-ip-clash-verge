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
import { useBi } from '@/services/anchor-i18n'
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
  const t = useBi()
  const [selection, setSelection] = useState<EntrySelection>({
    firstHopTarget: line.firstHopTarget,
    firstHopRegion: line.firstHopRegion,
    firstHopPool: line.firstHopPool,
  })
  const entry = demoEntry(selection, line.id, failures)
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={close}>
      <DialogTitle>
        {t('选择入口', 'Select Entry Hop')} · {line.name}
      </DialogTitle>
      <DialogContent>
        <p className="demo-help">
          {t(
            '选择地区后自动比较入口延迟。更换入口时，住宅出口 IP 保持不变。',
            'Select a region to compare entry latency automatically. Switching entries keeps your residential exit IP unchanged.',
          )}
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
              ? t(
                  '该地区暂无可用的示例节点',
                  'No demo nodes available in this region',
                )
              : t(
                  '请选择一个示例节点或策略组',
                  'Select a demo node or proxy group',
                )}
        </p>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} color="inherit">
          {t('取消', 'Cancel')}
        </Button>
        <Button
          disabled={!entry}
          variant="contained"
          onClick={() => apply(selection)}
        >
          {t('应用到演示', 'Apply to Demo')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export default function RouteDemoPage() {
  const t = useBi()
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
              aria-label={t('返回概览', 'Back to Cockpit')}
              onClick={() => void navigate('/?demo=1')}
            >
              <ArrowBackRounded fontSize="small" />
            </IconButton>
          )}
          {apps ? t('应用调度', 'Application Dispatch') : t('概览', 'Cockpit')}{' '}
          <span className="demo-label">{t('多 IP 演示', 'Multi-IP Demo')}</span>
        </div>
      }
      header={
        <div className="network-controls">
          <span className="demo-count">
            {t('4 条专线 · 4 个出口 IP', '4 Lines · 4 Exit IPs')}
          </span>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            onClick={() =>
              void navigate(apps ? '/?view=apps' : '/', { replace: true })
            }
          >
            {t('退出演示', 'Exit Demo')}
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
                ? region +
                  (line.entry.switched
                    ? t('已切换', ' switched')
                    : t('优选', ' best'))
                : t('模拟入口', 'Demo entry'),
              line.entry.name,
              line.entry.delay + ' ms',
            ].join(' · ')}
            description={t(
              `出口 ${line.exitIp} · 端口 ${line.localPort}`,
              `Exit ${line.exitIp} · Port ${line.localPort}`,
            )}
            controls={
              <>
                <Button
                  variant="contained"
                  endIcon={<ExpandMoreRounded />}
                  onClick={(e) => setAnchor(e.currentTarget)}
                >
                  {t('查看线路', 'View Lines')}
                </Button>
                <Button onClick={() => setPicker(true)}>
                  {t('地区优选', 'Region Pool')}
                </Button>
                {region && line.entry.canFailOver && (
                  <Button onClick={() => demo.toggleFailure(line.id)}>
                    {line.entry.switched
                      ? t('恢复节点', 'Restore Node')
                      : t('模拟故障', 'Simulate Outage')}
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
                    {t(
                      `${l.exitIp} · 端口 ${l.localPort} · ${l.processNames.length} 个应用`,
                      `${l.exitIp} · Port ${l.localPort} · ${l.processNames.length} app(s)`,
                    )}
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
