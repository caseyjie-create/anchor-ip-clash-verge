export type RecordedDomainCategory = 'core' | 'static' | 'thirdParty'

export interface RecordedDomainEntry {
  domain: string
  category: RecordedDomainCategory
  hits: number
  sampleHosts: string[]
  recommended: boolean
  /** Optional safe parent domain (never a public/shared suffix); only used if the user opts in. */
  suggestedParentDomain?: string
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

/**
 * Multi-label public suffixes (ccTLDs and multi-tenant hosting platforms) that
 * must NEVER be rolled up into a shared wildcard/suffix rule.
 */
const PUBLIC_SUFFIXES = new Set([
  // Common multi-part ccTLDs
  'co.uk',
  'org.uk',
  'ac.uk',
  'me.uk',
  'gov.uk',
  'co.nz',
  'org.nz',
  'net.nz',
  'govt.nz',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'co.za',
  'co.in',
  'org.in',
  'net.in',
  'co.id',
  'or.id',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.hk',
  'org.hk',
  'com.tw',
  'org.tw',
  'net.tw',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'com.sg',
  'org.sg',
  'co.kr',
  'or.kr',
  'com.my',
  'com.ph',
  'com.vn',
  'com.tr',
  'com.br',
  'net.br',
  'org.br',
  'com.mx',
  'com.ar',
  'com.co',
  'com.pe',
  'com.ua',
  'com.pl',
  'co.il',
  'com.sa',
  'com.eg',
  'com.ng',
  'com.pk',
  'com.bd',
  // Shared multi-tenant hosting suffixes (PSL private section)
  'github.io',
  'gitlab.io',
  'pages.dev',
  'workers.dev',
  'vercel.app',
  'netlify.app',
  'herokuapp.com',
  'appspot.com',
  'web.app',
  'firebaseapp.com',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  's3.amazonaws.com',
  'fly.dev',
  'railway.app',
  'onrender.com',
  'surge.sh',
  'repl.co',
  'r2.dev',
  'myshopify.com',
  'wordpress.com',
  'blogspot.com',
  'tumblr.com',
  'medium.com',
  'substack.com',
  'notion.site',
  'deno.dev',
  'ngrok.io',
  'ngrok-free.app',
  'trycloudflare.com',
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
  if (parts.length >= 4) {
    const lastThree = parts.slice(-3).join('.')
    if (PUBLIC_SUFFIXES.has(lastThree)) {
      return parts.slice(-4).join('.')
    }
  }
  const lastTwo = parts.slice(-2).join('.')
  if (PUBLIC_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join('.')
  }
  return lastTwo
}

const SHARED_CLOUD_SUFFIX_PATTERNS = [
  /(?:^|\.)amazonaws\.com$/i,
  /(?:^|\.)core\.windows\.net$/i,
  /(?:^|\.)cloudapp\.azure\.com$/i,
  /(?:^|\.)azurecontainerapps\.io$/i,
  /(?:^|\.)azurewebsites\.net$/i,
  /(?:^|\.)run\.app$/i,
  /(?:^|\.)cloudfunctions\.net$/i,
  /(?:^|\.)googleapis\.com$/i,
  /(?:^|\.)cloudfront\.net$/i,
  /(?:^|\.)aliyuncs\.com$/i,
  /(?:^|\.)myqcloud\.com$/i,
]

/**
 * Returns a broader parent domain ONLY when widening is safe (i.e. the host is
 * a subdomain of a private registrable domain and the parent is NOT a public
 * suffix or shared multi-tenant cloud hosting domain).
 */
export function safeParentDomain(host: string): string | undefined {
  const norm = normalizeRecordedHost(host)
  if (!norm) return undefined
  if (SHARED_CLOUD_SUFFIX_PATTERNS.some((re) => re.test(norm))) {
    return undefined
  }
  const parent = registrableDomain(norm)
  if (parent === norm || PUBLIC_SUFFIXES.has(parent)) return undefined
  return parent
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
      suggestedParentDomain?: string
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
    // Always default to the exact observed hostname so shared/public domains or
    // unrelated sibling subdomains are never widened without explicit user consent.
    const ruleDomain = host
    const suggestedParentDomain =
      cat === 'core' ? safeParentDomain(host) : undefined
    const prev = grouped.get(ruleDomain)
    if (prev) {
      prev.hits += count
      prev.sampleHosts.add(host)
      if (priority[cat] < priority[prev.category]) {
        prev.category = cat
      }
      if (!prev.suggestedParentDomain && suggestedParentDomain) {
        prev.suggestedParentDomain = suggestedParentDomain
      }
    } else {
      grouped.set(ruleDomain, {
        category: cat,
        hits: count,
        sampleHosts: new Set([host]),
        suggestedParentDomain,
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
      suggestedParentDomain: info.suggestedParentDomain,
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
