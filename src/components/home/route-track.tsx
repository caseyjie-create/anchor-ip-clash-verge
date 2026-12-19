import {
  AnchorOutlined,
  ComputerOutlined,
  DnsOutlined,
  HubOutlined,
} from '@mui/icons-material'

export function RouteTrack({ steps }: { steps: string[][] }) {
  return (
    <div className="route-track">
      {steps.map(([label, value], i) => {
        const Glyph =
          i === 0
            ? ComputerOutlined
            : i === steps.length - 1
              ? AnchorOutlined
              : label === '跳板 VPS'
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
            <strong title={value}>{value}</strong>
          </div>
        )
      })}
    </div>
  )
}
