import { ipv4, ipv6 } from 'cidr-block'

import type { FixedIpConfig, FixedIpRouteProfile } from '@/services/cmds'

import {
  configuredLines,
  connectionOutbound,
  connectionPort,
  indexLines,
  isExitCheck,
  isResidentialProxy,
  predatesBinding,
} from './connection-route'
import { processKey } from './process-bindings'

export type TrafficLane = 'residential' | 'airport' | 'direct' | 'reject'

export interface ClassifiedConnection {
  lane: TrafficLane
  groupLabel: string
}

export const classifyConnectionChains = (
  chains: readonly string[] | undefined,
): ClassifiedConnection => {
  const list = chains ?? []

  // Check REJECT first so Fail-Closed blocks under `固定住宅IP` count as protected rejections.
  const leaf = connectionOutbound(list)?.trim()
  if (leaf && /^REJECT(-DROP)?$/i.test(leaf)) {
    return { lane: 'reject', groupLabel: 'REJECT' }
  }

  // Only treat a connection as residential when it actually traversed a residential ISP proxy leaf.
  // Otherwise a fallback selection inside `固定住宅IP` (e.g. `['DIRECT', '固定住宅IP']` or
  // `['HK-01', '固定住宅IP']`) would be misclassified as protected residential traffic.
  if (!leaf || leaf.toUpperCase() === 'DIRECT') {
    return { lane: 'direct', groupLabel: 'DIRECT' }
  }
  const namedGroup = list.find(
    (item) => item === '固定住宅IP' || item.startsWith('固定IP·'),
  )
  if (isResidentialProxy(leaf)) {
    return { lane: 'residential', groupLabel: namedGroup ?? '固定住宅IP' }
  }

  const airportGroup =
    list.find(
      (item, idx) =>
        idx > 0 && item !== '固定住宅IP' && !item.startsWith('固定IP·'),
    ) ?? leaf
  return { lane: 'airport', groupLabel: airportGroup }
}

const SENSITIVE_FAMILIES: ReadonlyArray<{
  label: string
  suffixes: readonly string[]
}> = [
  {
    label: 'ChatGPT / OpenAI',
    suffixes: [
      'openai.com',
      'chatgpt.com',
      'oaistatic.com',
      'oaiusercontent.com',
      'sora.com',
    ],
  },
  {
    label: 'Claude / Anthropic',
    suffixes: [
      'claude.ai',
      'claude.com',
      'anthropic.com',
      'claudeusercontent.com',
    ],
  },
  {
    label: 'Google Gemini',
    suffixes: [
      'gemini.google.com',
      'aistudio.google.com',
      'generativelanguage.googleapis.com',
    ],
  },
  {
    label: 'Twitter / X',
    suffixes: ['twitter.com', 'x.com', 'twimg.com'],
  },
  {
    label: 'Instagram',
    suffixes: ['instagram.com', 'cdninstagram.com'],
  },
  {
    label: 'Facebook / Meta',
    suffixes: ['facebook.com', 'fbcdn.net', 'fb.com'],
  },
  {
    label: 'TikTok',
    suffixes: ['tiktok.com', 'tiktokcdn.com', 'tiktokv.com', 'byteoversea.com'],
  },
  {
    label: 'PayPal / Wise',
    suffixes: ['paypal.com', 'wise.com'],
  },
]

export const createDomainIndex = (families: typeof SENSITIVE_FAMILIES) => {
  const index = new Map<string, string>()
  for (const family of families) {
    for (const suffix of family.suffixes) {
      const domain = suffix
        .trim()
        .toLowerCase()
        .replace(/^\*\./, '')
        .replace(/\.$/, '')
      if (domain && !index.has(domain)) index.set(domain, family.label)
    }
  }
  return index
}
const fallbackFamilies = createDomainIndex(SENSITIVE_FAMILIES)
export const matchSensitiveFamily = (
  host: string,
  index = fallbackFamilies,
): string | null => {
  let domain = host.trim().toLowerCase().replace(/\.$/, '')
  while (domain) {
    const family = index.get(domain)
    if (family) return family
    const dot = domain.indexOf('.')
    if (dot < 0) break
    domain = domain.slice(dot + 1)
  }
  return null
}

export function isAuthorizedBackup(
  chains: readonly string[],
  bound: FixedIpRouteProfile,
  byLeaf: ReadonlyMap<string, FixedIpRouteProfile>,
) {
  if (!bound.backupProfileId) return false
  const outbound = connectionOutbound(chains)
  if (byLeaf.get(outbound)?.id !== bound.backupProfileId) return false
  const groups = chains.filter(
    (name) => name === '固定住宅IP' || name.startsWith('固定IP·'),
  )
  if (groups.length !== 1 || chains.filter(isResidentialProxy).length !== 1)
    return false
  if (bound.id === 'main')
    return byLeaf.has('Residential_ISP') && groups[0] === '固定住宅IP'

  // Match the renderer's name allocation order, including duplicate display names.
  const used = new Set<string>()
  for (const line of byLeaf.values()) {
    if (line.id === 'main') continue
    const slug = line.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'extra'
    const base = '固定IP·' + (line.name.trim() || slug)
    let name = base
    for (let n = 2; used.has(name); n++) name = base + ' #' + n
    if (line.id === bound.id) return groups[0] === name
    used.add(name)
  }
  return false
}

type PresetDomains = ReadonlyMap<
  string,
  string[] | { domains: string[]; cidrs?: string[] }
>

export function protectedRoutes(
  config: FixedIpConfig | undefined,
  presets: PresetDomains,
) {
  return protectionRules(
    indexLines(config?.enabled ? configuredLines(config) : []),
    presets,
    config?.excludedDomains ?? [],
  )
}

export function ruleDomain(raw: string) {
  const domain = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split(/[/?#:]/)[0]
    .replace(/^(?:\*\.)+/, '')
    .replace(/^\.+|\.+$/g, '')
  return domain.includes('.') && /^[a-z0-9.-]+$/.test(domain) ? domain : ''
}

export function boundProcesses(line: FixedIpRouteProfile) {
  return new Set(
    line.processNames
      .filter((raw) => !raw.trim().replace(/^"+/, '').startsWith('#'))
      .map(processKey)
      .filter((name) => name && !/[,\r\n]/.test(name)),
  )
}

export function protectionRules(
  lines: ReadonlyMap<string, FixedIpRouteProfile>,
  presets: PresetDomains,
  exclusions: string[],
) {
  const excluded = createDomainIndex([
    {
      label: 'excluded',
      suffixes: exclusions.map(ruleDomain),
    },
  ])
  // Network rules are ordered globally by specificity, with extra lines
  // preceding the main line for ties. Ports and processes take precedence.
  const rules = [...lines]
    .sort((a, b) => Number(a[1].id === 'main') - Number(b[1].id === 'main'))
    .map(([leaf, line]) => ({
      leaf,
      line,
      lines,
      processes: boundProcesses(line),
    }))
  const domains = new Map<string, string>()
  const overrides = new Map<string, string>()
  const ranges: {
    leaf: string
    bits: number
    includes: (ip: string) => boolean
  }[] = []
  let complete = true
  for (const { line, leaf } of rules) {
    const add = (raw: string) => {
      const domain = ruleDomain(raw)
      if (!domain || domains.has(domain)) return
      if (line.id === 'main' && excluded.has(domain)) return
      domains.set(domain, leaf)
      // The renderer emits protected children and extra-line exact claims before bypass rules.
      if (excluded.size && matchSensitiveFamily(domain, excluded))
        overrides.set(domain, leaf)
    }
    line.customDomains?.forEach(add)
    for (const id of line.presetIds ?? []) {
      const preset = presets.get(id)
      if (!preset) {
        complete = false
        continue
      }
      if (Array.isArray(preset)) {
        preset.forEach(add)
        continue
      }
      preset.domains.forEach(add)
      for (const raw of preset.cidrs ?? []) {
        const [address, width] = raw.split('/')
        const bits = Number(width)
        if (bits >= 8 && ipv4.isValidCIDR(raw)) {
          const ip = ipv4.address(address)
          if (
            ip.isPrivateAddress() ||
            ip.isLoopbackAddress() ||
            ip.isMulticastAddress() ||
            address.startsWith('169.254.') ||
            address === '0.0.0.0'
          )
            continue
          const block = ipv4.cidr(raw)
          ranges.push({
            leaf,
            bits,
            includes: (value) =>
              ipv4.isValidAddress(value) && block.includes(ipv4.address(value)),
          })
        } else if (bits >= 16 && ipv6.isValidCIDR(raw)) {
          const ip = ipv6.address(address)
          if (
            ip.isLoopbackAddress() ||
            ip.isMulticastAddress() ||
            ip.isUnspecifiedAddress()
          )
            continue
          const block = ipv6.cidr(raw)
          ranges.push({
            leaf,
            bits,
            includes: (value) =>
              ipv6.isValidAddress(value) && block.includes(ipv6.address(value)),
          })
        }
      }
    }
  }
  ranges.sort((a, b) => b.bits - a.bits)
  // undefined means outside the configured scope. null means scope is unknown.
  return (conn: IConnectionsItem) => {
    const meta = conn.metadata
    const port = connectionPort(meta)
    if (port)
      return rules.find((r) => String(r.line.localPort) === port) ?? null
    const proc = processKey(meta.process || meta.processPath || '')
    const bound = rules.find((r) => r.processes.has(proc))
    if (bound) return bound
    if (!complete && !presets.size) return null
    const host = (meta.host ?? '').trim().replace(/^\[|\]$|\.$/g, '')
    const literal = ipv4.isValidAddress(host) || ipv6.isValidAddress(host)
    if (!literal && excluded.size && matchSensitiveFamily(host, excluded)) {
      const override = matchSensitiveFamily(host, overrides)
      return override ? rules.find((r) => r.leaf === override) : undefined
    }
    let leaf = literal ? null : matchSensitiveFamily(host, domains)
    if (!leaf && ranges.length) {
      const ip = meta.destinationIP || host
      leaf = ranges.find((r) => r.includes(ip))?.leaf ?? null
    }
    if (leaf) return rules.find((r) => r.leaf === leaf)
    if (!complete || !host || literal) return null
  }
}

export interface SensitiveAuditItem {
  id: string
  host: string
  family: string
  process: string
  lane: TrafficLane
  chainSummary: string
  bytes: number
  count: number
  unexpected: boolean
  backup?: string
}

export const auditSensitiveConnections = (
  connections: readonly IConnectionsItem[],
  index = fallbackFamilies,
  expected?: ReturnType<typeof protectedRoutes>,
): SensitiveAuditItem[] => {
  const merged = new Map<string, SensitiveAuditItem>()
  for (const conn of connections) {
    if (conn.metadata?.type === 'Inner' || isExitCheck(conn.metadata)) continue
    const match = expected?.(conn)
    if (match && predatesBinding(conn, match.line.id)) continue
    const host = (conn.metadata?.host || conn.metadata?.destinationIP || '')
      .trim()
      .toLowerCase()
    const family = match
      ? match.line.name.trim() || '附加专线'
      : matchSensitiveFamily(host, index)
    if (!family || (expected && !match)) continue
    const { lane } = classifyConnectionChains(conn.chains)
    const process = conn.metadata?.process || conn.metadata?.processPath || '-'
    const key = JSON.stringify([
      host,
      process,
      conn.chains,
      match?.line.id,
      connectionPort(conn.metadata),
    ])
    const bytes = (conn.upload ?? 0) + (conn.download ?? 0)
    const prior = merged.get(key)
    if (prior) {
      prior.bytes += bytes
      prior.count++
      continue
    }
    const outbound = connectionOutbound(conn.chains ?? [])
    const backup =
      match &&
      !connectionPort(conn.metadata) &&
      isAuthorizedBackup(conn.chains ?? [], match.line, match.lines)
        ? match.lines.get(outbound)?.name.trim() || '备用专线'
        : undefined
    merged.set(key, {
      id: conn.id,
      host: host || '地址未知',
      family,
      process,
      lane,
      chainSummary:
        [...(conn.chains ?? [])].reverse().join(' → ') || '未知出站',
      bytes,
      count: 1,
      backup,
      unexpected:
        lane !== 'reject' &&
        !backup &&
        (match ? outbound !== match.leaf : lane !== 'residential'),
    })
  }
  const results = [...merged.values()]
  // Surface leaked connections first, then fail-closed blocks, then protected ones.
  const rank: Record<TrafficLane, number> = {
    direct: 0,
    airport: 1,
    reject: 2,
    residential: 3,
  }
  results.sort(
    (a, b) =>
      Number(b.unexpected) - Number(a.unexpected) ||
      rank[a.lane] - rank[b.lane] ||
      b.bytes - a.bytes,
  )
  return results
}
