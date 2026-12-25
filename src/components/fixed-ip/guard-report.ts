import type { ClashMode } from '@/hooks/clash-mode'
import type { FixedIpRouteProfile } from '@/services/cmds'
import type { GuardIssue, GuardObservation } from '@/store/guard-history'
import type { GuardProbe } from '@/store/guard-probes'
import {
  isExitCheck,
  predatesBinding,
  recordedEntry,
  residentialLine,
} from '@/utils/connection-route'
import { processBasename, processKey } from '@/utils/process-bindings'

import { evaluateExitLock } from './exit-lock'
import {
  buildRuleLookup,
  evaluateLineProbeReading,
  resolveLinePinnedIp,
  type ExitTruthContext,
} from './exit-truth'
import { linePolicy } from './line-evidence'
import { entryMatchesTarget } from './line-status'
import { businessOutcome } from './protection-scope'

export type GuardLineState =
  | GuardIssue['kind']
  | 'checking'
  | 'retrying'
  | 'unavailable'
  | 'unconfirmed'
  | 'off'
  | 'pending'
  | 'backup'
  | 'verified'
  | 'stale'

interface GuardInput {
  ctx: ExitTruthContext
  probes: ReadonlyMap<string, GuardProbe>
  fresh: boolean
  ready: boolean
  mode?: ClashMode
  connections: readonly IConnectionsItem[]
}

function assessLine(
  line: FixedIpRouteProfile,
  leaf: string,
  { ctx, probes, mode, ready }: GuardInput,
) {
  const lineId = line.id
  const probe = probes.get(lineId)
  const pin = resolveLinePinnedIp(line, ctx.pinnedIpForLine)
  const sample = ctx.purities?.[lineId]
  const reading = evaluateLineProbeReading(line, sample, {
    currentEntry: ctx.currentEntryByLine?.get(lineId),
    proxyView: ctx.proxyView,
    nowMs: ctx.nowMs,
    pinnedIp: pin,
  })
  const lock = reading.freshConfirmed
    ? evaluateExitLock(line, sample, pin)
    : undefined
  const pause = ctx.lockPauses?.[lineId]
  const policy = linePolicy(ctx.proxyView, leaf, mode === 'rule')
  const usesRules = !!(
    line.presetIds.length ||
    line.customDomains.length ||
    line.processNames.some(
      (name) => name.trim() && !name.trim().startsWith('#'),
    )
  )
  const policyError =
    ready &&
    !!mode &&
    usesRules &&
    !pause &&
    (policy.state === 'direct' ||
      policy.state === 'ordinary' ||
      policy.state === 'inactive' ||
      (policy.state === 'backup' &&
        (!policy.now ||
          ctx.byLeaf.get(policy.now)?.id !== line.backupProfileId)))
  const aligned =
    reading.freshConfirmed &&
    reading.baselineStatus === 'aligned' &&
    lock?.status === 'compliant'
  const drift =
    reading.freshConfirmed &&
    (reading.baselineStatus === 'drifted' || lock?.violated)
  const issues: GuardObservation[] = []
  const resolved: GuardObservation[] = []
  if (ctx.enforcementFailures?.[lineId])
    issues.push({ kind: 'enforcement', lineId })
  else if (ready && (pause || (aligned && !probe?.checking)))
    resolved.push({
      kind: 'enforcement',
      lineId,
      observedAt: pause?.pausedAt ?? reading.checkedAt,
    })
  if (pause?.recoveryPending) issues.push({ kind: 'pause', lineId })
  else if (ready && !pause && aligned && !probe?.checking)
    resolved.push({ kind: 'pause', lineId, observedAt: reading.checkedAt })
  if (drift || (pause && !pause.recoveryPending))
    issues.push({ kind: 'drift', lineId })
  else if (
    (aligned ||
      (reading.freshConfirmed &&
        !pin &&
        sample?.observedBaseline === sample?.exitIp &&
        lock?.status === 'compliant')) &&
    ready &&
    !pause &&
    !probe?.checking
  )
    resolved.push({ kind: 'drift', lineId, observedAt: reading.checkedAt })
  if (ctx.blockedLines?.has(lineId) && !pause && ready)
    issues.push({ kind: 'transit', lineId })
  else if (
    aligned &&
    ready &&
    !pause &&
    !probe?.checking &&
    !ctx.blockedLines?.has(lineId)
  )
    resolved.push({ kind: 'transit', lineId, observedAt: reading.checkedAt })
  if (policyError) issues.push({ kind: 'policy', lineId })
  else if (mode === 'rule' && policy.state === 'primary' && ready)
    resolved.push({ kind: 'policy', lineId })

  function status(): GuardLineState {
    if (issues.length) return issues[0].kind
    if (
      ctx.blockedLines?.has(lineId) ||
      (usesRules && policy.state === 'blocked')
    )
      return 'unavailable'
    if (probe?.checking) return 'checking'
    if (!probe) return 'pending'
    if (!probe.active && !sample) return 'off'
    if (
      !ready ||
      !probe?.key ||
      (usesRules && (!mode || policy.state === 'pending'))
    )
      return 'pending'
    if (probe.failures)
      return probe.active && probe.failures < 3 ? 'retrying' : 'unavailable'
    if (!sample) return probe.result ? 'unavailable' : 'checking'
    if (!reading.freshConfirmed) return 'stale'
    if (!aligned) return 'unconfirmed'
    if (usesRules && policy.state === 'backup') return 'backup'
    return probe.active ? 'verified' : 'off'
  }
  return {
    line,
    state: status(),
    issues,
    resolved,
    reading,
    pin: pin ?? sample?.observedBaseline,
    pause,
    active: !!probe?.active,
    policy: policy.state,
  }
}

export function guardReport(input: GuardInput) {
  const { connections, ctx, fresh } = input
  const rules = ctx.rules ?? buildRuleLookup(ctx)
  const lines = Array.from(ctx.byLeaf, ([leaf, line]) =>
    assessLine(line, leaf, input),
  )
  const issues = lines.flatMap((line) => line.issues)
  const resolved = lines.flatMap((line) => line.resolved)
  const checks = lines.flatMap(({ line, reading }) =>
    reading.freshConfirmed && reading.checkedAt
      ? [{ lineId: line.id, checkedAt: reading.checkedAt }]
      : [],
  )
  const protectedApps = new Set<string>()
  const routes = []
  let unresolved = 0
  let previous = 0
  let beforeBinding = 0
  let blocked = 0
  let backups = 0

  for (const conn of fresh ? connections : []) {
    const meta = conn.metadata
    if (meta.type === 'Inner' || isExitCheck(meta)) continue
    const app = processBasename(meta.process || meta.processPath || '')
    const rule = rules.expectedRuleOf(conn)
    const expected = rule?.line
    const outcome = businessOutcome(conn, rule)
    const oldRule = !!expected && predatesBinding(conn, expected.id)
    const entry = recordedEntry(conn.chains)
    const entryChanged =
      !!expected &&
      outcome === 'hits' &&
      !entryMatchesTarget(
        entry,
        ctx.currentEntryByLine?.get(expected.id),
        ctx.proxyView,
      )
    routes.push({
      conn,
      app,
      outcome,
      expected,
      oldRule,
      entryChanged,
      actualLine: residentialLine(conn, ctx.byLeaf),
    })
    if (!expected) continue
    if (oldRule) {
      beforeBinding++
      continue
    }
    if (app) protectedApps.add(processKey(app))
    const target = (meta.host || meta.destinationIP || '')
      .toLowerCase()
      .replace(/\.$/, '')
    const issue = {
      kind: 'miss' as const,
      lineId: expected.id,
      app: app || undefined,
      target,
    }
    if (outcome === 'misses')
      issues.push({ ...issue, observedAt: Date.parse(conn.start) })
    if (outcome === 'unresolved') unresolved++
    if (entryChanged) previous++
    if (outcome === 'blocked') blocked++
    if (outcome === 'backup') backups++
    if (outcome === 'hits' && app && target && !entryChanged && conn.start)
      resolved.push({ ...issue, observedAt: Date.parse(conn.start) })
  }
  const unknown = routes.filter(
    ({ app, outcome, oldRule }) =>
      outcome === 'unknown' && !oldRule && app && protectedApps.has(processKey(app)),
  ).length
  const observing = fresh && input.ready && lines.some(({ active }) => active)
  return {
    lines,
    routes,
    issues,
    resolved,
    checks,
    observing,
    fresh,
    rulesComplete: rules.complete,
    appCount: protectedApps.size,
    unresolved,
    previous,
    beforeBinding,
    blocked,
    backups,
    unknown,
  }
}

export type GuardReport = ReturnType<typeof guardReport>
