export type RecordedDomainCategory = 'core' | 'static' | 'thirdParty'

export interface RecordedDomainEntry {
  domain: string
  category: RecordedDomainCategory
  hits: number
  sampleHosts: string[]
  recommended: boolean
}

const THIRD_PARTY_PATTERNS = [
  /(?:^|\.)(?:google-analytics|googletagmanager|doubleclick|googlesyndication|googleadservices)\.com$/i,
  /(?:^|\.)(?:sentry|segment|mixpanel|amplitude|datadoghq|hotjar|intercom|fullstory|bugsnag|newrelic|launchdarkly|statsig|posthog|heap|braze)\.io$/i,
  /(?:^|\.)(?:sentry|segment|mixpanel|amplitude|datadoghq|hotjar|intercom|clarity|onesignal|appsflyer|adjust|branch|optimizely|taboola|outbrain|criteo)\.(?:com|ms|net|io)$/i,
  /^(?:analytics|telemetry|metrics|logging|logs|track|tracker|tracking|pixel|beacon|ad|ads|adservice|events|collect)\./i,
]

const STATIC_CDN_PATTERNS = [
  /(?:^|\.)(?:cloudfront\.net|akamaized\.net|akamaihd\.net|fastly\.net|fastlylb\.net|jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|gstatic\.com|googleapis\.com|fbcdn\.net|twimg\.com|ytimg\.com|azureedge\.net|r2\.dev)$/i,
  /^(?:cdn|static|assets|media|img|images|fonts|files|dl|download|downloads|pkg|uploads|storage)\d*\./i,
]

const CORE_SUBDOMAIN_PREFIX =
  /^(?:api|auth|login|signin|sso|oauth|id|account|accounts|app|console|dashboard|chat|claude|platform|gateway|rpc|ws|wss)\./i

const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'com.hk',
  'com.tw',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.au',
  'com.sg',
  'co.kr',
  'com.br',
])

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

export function normalizeRecordedHost(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/\.$/, '')
  if (!cleaned || cleaned.includes(':') || IPV4_RE.test(cleaned)) return null
  if (!cleaned.includes('.') || /\s/.test(cleaned)) return null
  if (cleaned === 'localhost' || cleaned.endsWith('.local')) return null
  return cleaned
}

export function registrableDomain(host: string): string {
  const parts = host.split('.').filter(Boolean)
  if (parts.length <= 2) return host
  const lastTwo = parts.slice(-2).join('.')
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return lastTwo
}

export function classifyRecordedHost(host: string): RecordedDomainCategory {
  if (THIRD_PARTY_PATTERNS.some((re) => re.test(host))) return 'thirdParty'
  if (STATIC_CDN_PATTERNS.some((re) => re.test(host))) return 'static'
  if (CORE_SUBDOMAIN_PREFIX.test(host)) return 'core'
  return 'core'
}

export function summarizeRecordedHosts(
  hostCounts: ReadonlyMap<string, number>,
): RecordedDomainEntry[] {
  const grouped = new Map<
    string,
    {
      category: RecordedDomainCategory
      hits: number
      sampleHosts: Set<string>
    }
  >()

  const priority: Record<RecordedDomainCategory, number> = {
    core: 0,
    static: 1,
    thirdParty: 2,
  }

  for (const [rawHost, count] of hostCounts.entries()) {
    const host = normalizeRecordedHost(rawHost)
    if (!host) continue
    const cat = classifyRecordedHost(host)
    // Keep subdomain specificity for static/third-party hosts so users don't accidentally
    // add broad CDN root domains, while rolling core service hosts up to registrable domain.
    const ruleDomain = cat === 'core' ? registrableDomain(host) : host
    const prev = grouped.get(ruleDomain)
    if (prev) {
      prev.hits += count
      prev.sampleHosts.add(host)
      if (priority[cat] < priority[prev.category]) {
        prev.category = cat
      }
    } else {
      grouped.set(ruleDomain, {
        category: cat,
        hits: count,
        sampleHosts: new Set([host]),
      })
    }
  }

  const list: RecordedDomainEntry[] = Array.from(grouped.entries()).map(
    ([domain, info]) => ({
      domain,
      category: info.category,
      hits: info.hits,
      sampleHosts: Array.from(info.sampleHosts).slice(0, 4),
      recommended: info.category === 'core',
    }),
  )

  list.sort((a, b) => {
    const catDiff = priority[a.category] - priority[b.category]
    if (catDiff !== 0) return catDiff
    return b.hits - a.hits || a.domain.localeCompare(b.domain)
  })
  return list
}

export function buildSanitizedRuleContribution(
  appName: string,
  selectedDomains: string[],
): string {
  const clean = Array.from(
    new Set(
      selectedDomains
        .map((d) => normalizeRecordedHost(d))
        .filter((d): d is string => Boolean(d)),
    ),
  ).sort()
  return JSON.stringify(
    {
      schema: 'anchor-ip-rule-suggestion-v1',
      appName: appName.trim(),
      domains: clean,
      note: '仅包含应用域名列表，不含个人 IP、代理凭据或访问路径。',
    },
    null,
    2,
  )
}
