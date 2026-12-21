import type { ChainDisplay } from './connection-row-view'

import './connection-chain.scss'

export function ConnectionChain({
  chain,
  inline = false,
}: {
  chain: ChainDisplay
  inline?: boolean
}) {
  return (
    <span className="connection-chain" data-inline={inline} title={chain.text}>
      <span className="connection-kind" data-kind={chain.kind}>
        {chain.kind}
      </span>
      <span className="connection-route-name">
        <strong>{chain.label}</strong>
        {chain.detail && <small>{chain.detail}</small>}
      </span>
    </span>
  )
}
