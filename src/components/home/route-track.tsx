import {
  AnchorOutlined,
  BlockOutlined,
  ComputerOutlined,
  DnsOutlined,
  HubOutlined,
} from '@mui/icons-material'

import { useRoutePrivacy } from './use-route-privacy'

export function RouteTrack({
  steps,
  blocked = false,
}: {
  steps: string[][]
  blocked?: boolean
}) {
  const { masked } = useRoutePrivacy()
  return (
    <div className="route-track" data-blocked={blocked}>
      {steps.map(([label, value], i) => {
        const text =
          masked &&
          label !== '应用' &&
          label !== 'App' &&
          value !== '规则分流' &&
          value !== 'Rule routing' &&
          !['本地直连', 'Direct', 'DIRECT', 'REJECT'].includes(value)
            ? '••••••'
            : value
        const Glyph =
          blocked && i === 1
            ? BlockOutlined
            : i === 0
              ? ComputerOutlined
              : i === steps.length - 1
                ? AnchorOutlined
                : label === '跳板 VPS' || label === 'Jump VPS'
                  ? DnsOutlined
                  : HubOutlined
        return (
          <div key={label} className="station">
            <div>
              <span>
                <Glyph fontSize="small" />
              </span>
            </div>
            <small>{label}</small>
            <strong title={text}>{text}</strong>
          </div>
        )
      })}
    </div>
  )
}
