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
  for (const item of list) {
    const upper = item.toUpperCase()
    if (upper === 'REJECT' || upper === 'REJECT-DROP') {
      return { lane: 'reject', groupLabel: 'REJECT' }
    }
  }

  // Only treat a connection as residential when it actually traversed a residential ISP proxy leaf.
  // Otherwise a fallback selection inside `固定住宅IP` (e.g. `['DIRECT', '固定住宅IP']` or
  // `['HK-01', '固定住宅IP']`) would be misclassified as protected residential traffic.
  const hasResidentialLeaf = list.some(
    (item) => item === 'Residential_ISP' || item.startsWith('AnchorIP_ISP_'),
  )
  const namedGroup = list.find(
    (item) => item === '固定住宅IP' || item.startsWith('固定IP·'),
  )
  if (hasResidentialLeaf) {
    return { lane: 'residential', groupLabel: namedGroup ?? '固定住宅IP' }
  }

  const leaf = list[0]?.trim()
  if (!leaf || leaf.toUpperCase() === 'DIRECT') {
    return { lane: 'direct', groupLabel: 'DIRECT' }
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

export interface SensitiveAuditItem {
  id: string
  host: string
  family: string
  process: string
  lane: TrafficLane
  chainSummary: string
  bytes: number
}

export const auditSensitiveConnections = (
  connections: readonly IConnectionsItem[],
  index = fallbackFamilies,
): SensitiveAuditItem[] => {
  const results: SensitiveAuditItem[] = []
  for (const conn of connections) {
    const host = conn.metadata?.host?.trim() || ''
    const family = matchSensitiveFamily(host, index)
    if (!family) continue
    const { lane } = classifyConnectionChains(conn.chains)
    results.push({
      id: conn.id,
      host,
      family,
      process: conn.metadata?.process || '-',
      lane,
      chainSummary: (conn.chains ?? []).join(' → ') || 'DIRECT',
      bytes: (conn.upload ?? 0) + (conn.download ?? 0),
    })
  }
  // Surface leaked connections first, then fail-closed blocks, then protected ones.
  const rank: Record<TrafficLane, number> = {
    direct: 0,
    airport: 1,
    reject: 2,
    residential: 3,
  }
  results.sort((a, b) => rank[a.lane] - rank[b.lane] || b.bytes - a.bytes)
  return results
}
