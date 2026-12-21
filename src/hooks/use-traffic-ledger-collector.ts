import { useEffect, useRef } from 'react'

import { useConnectionData } from '@/hooks/use-connection-data'
import {
  recordTrafficLedgerDelta,
  type BucketBytes,
  type TrafficLedgerDelta,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { revalidateQueries } from '@/services/query-client'
import { classifyConnectionChains } from '@/utils/traffic-classifier'

const FLUSH_INTERVAL_MS = 5000
const BUDGET_WARN_KEY = 'anchor_ip_budget_warn_state'
const SEEN_WATERMARK_KEY = 'anchor_ip_conn_watermarks_v1'

interface TrackedConn {
  upload: number
  download: number
  countedReject: boolean
}

const loadPersistedWatermarks = (): Map<string, TrackedConn> => {
  try {
    const raw = localStorage.getItem(SEEN_WATERMARK_KEY)
    if (!raw) return new Map()
    const parsed = JSON.parse(raw) as Record<string, [number, number, 0 | 1]>
    const map = new Map<string, TrackedConn>()
    for (const [id, tuple] of Object.entries(parsed)) {
      if (
        Array.isArray(tuple) &&
        tuple.length === 3 &&
        typeof tuple[0] === 'number' &&
        typeof tuple[1] === 'number'
      ) {
        map.set(id, {
          upload: tuple[0],
          download: tuple[1],
          countedReject: tuple[2] === 1,
        })
      }
    }
    return map
  } catch {
    return new Map()
  }
}

const savePersistedWatermarks = (seen: Map<string, TrackedConn>) => {
  try {
    const entries = Array.from(seen.entries()).slice(-500)
    const compact: Record<string, [number, number, 0 | 1]> = {}
    for (const [id, item] of entries) {
      compact[id] = [item.upload, item.download, item.countedReject ? 1 : 0]
    }
    localStorage.setItem(SEEN_WATERMARK_KEY, JSON.stringify(compact))
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

const emptyDelta = (): TrafficLedgerDelta => ({
  residentialUp: 0,
  residentialDown: 0,
  airportUp: 0,
  airportDown: 0,
  directUp: 0,
  directDown: 0,
  rejectedCount: 0,
  byGroup: {},
  residentialDomains: {},
  residentialProcesses: {},
})

const hasNonZeroDelta = (d: TrafficLedgerDelta): boolean =>
  (d.residentialUp ?? 0) > 0 ||
  (d.residentialDown ?? 0) > 0 ||
  (d.airportUp ?? 0) > 0 ||
  (d.airportDown ?? 0) > 0 ||
  (d.directUp ?? 0) > 0 ||
  (d.directDown ?? 0) > 0 ||
  (d.rejectedCount ?? 0) > 0

const checkBudgetAlert = (
  month: string,
  usedBytes: number,
  limitMb: number,
) => {
  if (limitMb <= 0) return
  const ratio = usedBytes / (limitMb * 1024 * 1024)
  const threshold = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0
  if (threshold === 0) return

  const marker = `${month}:${threshold}`
  try {
    const prev = localStorage.getItem(BUDGET_WARN_KEY)
    if (prev === marker || (threshold === 80 && prev === `${month}:100`)) {
      return
    }
    localStorage.setItem(BUDGET_WARN_KEY, marker)
  } catch {
    return
  }

  if (threshold === 100) {
    showNotice.error(
      `本月固定住宅 IP 流量已达到预算上限（${limitMb} MB），建议前往「流量账本」排查高耗域名！`,
    )
  } else {
    showNotice.info(
      `本月固定住宅 IP 流量已使用超过 80%（上限 ${limitMb} MB），可在「流量账本」查看消耗明细。`,
    )
  }
}

/**
 * Mounted once in Layout: incrementally classifies active Mihomo connections into
 * Residential / Airport / Direct / Reject buckets and flushes deltas to Rust persistence.
 */
export const useTrafficLedgerCollector = () => {
  const { response } = useConnectionData({ enabled: true })
  const seenRef = useRef<Map<string, TrackedConn> | null>(null)
  if (seenRef.current === null) {
    seenRef.current = loadPersistedWatermarks()
  }
  const pendingRef = useRef<TrafficLedgerDelta>(emptyDelta())

  useEffect(() => {
    const data = response.data
    if (!data) return
    const connections = [...data.activeConnections, ...data.closedConnections]
    if (connections.length === 0) return

    const seen = seenRef.current
    if (!seen) return
    const pending = pendingRef.current
    const activeIds = new Set<string>()

    for (const conn of connections) {
      // A dialer-proxy socket carries bytes already counted on the application connection.
      if (conn.metadata?.type === 'Inner') continue
      activeIds.add(conn.id)
      const prev = seen.get(conn.id)
      const up = conn.upload ?? 0
      const down = conn.download ?? 0
      const dUp = prev ? Math.max(0, up - prev.upload) : up
      const dDown = prev ? Math.max(0, down - prev.download) : down

      const { lane, groupLabel } = classifyConnectionChains(conn.chains)
      const isNewReject = lane === 'reject' && !prev?.countedReject

      // Refresh Map recency on every update so active long-lived connections are never
      // evicted ahead of short-lived closed connections when saving the 500-entry watermark window.
      seen.delete(conn.id)
      seen.set(conn.id, {
        upload: up,
        download: down,
        countedReject: Boolean(prev?.countedReject || isNewReject),
      })

      if (isNewReject) {
        pending.rejectedCount = (pending.rejectedCount ?? 0) + 1
      }
      if (dUp === 0 && dDown === 0) continue

      if (lane === 'residential') {
        pending.residentialUp = (pending.residentialUp ?? 0) + dUp
        pending.residentialDown = (pending.residentialDown ?? 0) + dDown
        const byGroup = (pending.byGroup ??= {})
        const cur: BucketBytes = byGroup[groupLabel] ?? {
          upload: 0,
          download: 0,
        }
        byGroup[groupLabel] = {
          upload: cur.upload + dUp,
          download: cur.download + dDown,
        }
        const host = conn.metadata?.host?.trim().toLowerCase()
        if (host) {
          const domains = (pending.residentialDomains ??= {})
          domains[host] = (domains[host] ?? 0) + dUp + dDown
        }
        const proc = conn.metadata?.process?.trim()
        if (proc) {
          const procs = (pending.residentialProcesses ??= {})
          procs[proc] = (procs[proc] ?? 0) + dUp + dDown
        }
      } else if (lane === 'direct') {
        pending.directUp = (pending.directUp ?? 0) + dUp
        pending.directDown = (pending.directDown ?? 0) + dDown
      } else if (lane === 'airport') {
        pending.airportUp = (pending.airportUp ?? 0) + dUp
        pending.airportDown = (pending.airportDown ?? 0) + dDown
      }
    }

    // Prune closed connections from tracking map so memory stays bounded.
    if (seen.size > activeIds.size + 64) {
      for (const id of seen.keys()) {
        if (!activeIds.has(id)) seen.delete(id)
      }
    }
  }, [response.data])

  useEffect(() => {
    let sending = false
    let retry:
      | { payload: TrafficLedgerDelta; seen: Map<string, TrackedConn> }
      | undefined
    const flush = () => {
      if (sending || !seenRef.current) return
      if (!retry && !hasNonZeroDelta(pendingRef.current)) return
      const batch = retry ?? {
        payload: pendingRef.current,
        seen: new Map(seenRef.current),
      }
      if (!retry) pendingRef.current = emptyDelta()
      sending = true
      void mutate(() => recordTrafficLedgerDelta(batch.payload), {
        id: 'traffic-ledger',
        errorNotice: false,
      })
        .then(
          ({ value: snap }) => {
            retry = undefined
            savePersistedWatermarks(batch.seen)
            void revalidateQueries(['getTrafficLedger'])
            const used =
              snap.monthly.residential.upload +
              snap.monthly.residential.download
            checkBudgetAlert(snap.month, used, snap.monthlyResidentialLimitMb)
          },
          () => {
            if (!retry)
              showNotice.warning(
                '流量账本未能保存，将自动重试。请检查磁盘空间与文件权限。',
              )
            retry = batch
          },
        )
        .finally(() => {
          sending = false
        })
    }

    const timer = setInterval(flush, FLUSH_INTERVAL_MS)
    return () => {
      clearInterval(timer)
      flush()
    }
  }, [])
}
