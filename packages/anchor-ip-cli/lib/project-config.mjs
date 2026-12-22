import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'

const CONFIG_FILENAMES = ['.anchor-ip.yaml', '.anchor-ip.yml', '.anchor-ip.json']

function stripYamlComment(rawLine) {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i]
    if (inDouble) {
      if (ch === '\\' && i + 1 < rawLine.length) {
        i++
        continue
      }
      if (ch === '"') inDouble = false
      continue
    }
    if (inSingle) {
      if (ch === "'" && rawLine[i + 1] === "'") {
        i++
        continue
      }
      if (ch === "'") inSingle = false
      continue
    }
    if (ch === '"') {
      inDouble = true
    } else if (ch === "'") {
      inSingle = true
    } else if (ch === '#' && (i === 0 || /\s/.test(rawLine[i - 1]))) {
      return rawLine.slice(0, i)
    }
  }
  return rawLine
}

export function parseSimpleProjectYaml(text) {
  const result = {}
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = stripYamlComment(rawLine).trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    let wasQuoted = false
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
      wasQuoted = true
      val = val.slice(1, -1).replace(/\\(["\\])/g, '$1')
    } else if (val.length >= 2 && val.startsWith("'") && val.endsWith("'")) {
      wasQuoted = true
      val = val.slice(1, -1).replace(/''/g, "'")
    }
    if (!wasQuoted && val === 'true') result[key] = true
    else if (!wasQuoted && val === 'false') result[key] = false
    else result[key] = val
  }
  return result
}

const BOOL_CLI_FLAGS = new Set(['verify', 'strict', 'exact-ip', 'json', 'help'])

function parseBoolLiteral(raw) {
  const lowered = String(raw).trim().toLowerCase()
  if (lowered === 'false' || lowered === '0' || lowered === 'no') return false
  return true
}

export function parseCliFlags(argv, opts = {}) {
  const stopAtPositional = Boolean(opts.stopAtPositional)
  const flags = {}
  const rest = []
  let afterSep = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!afterSep && arg === '--') {
      afterSep = true
      continue
    }
    if (!afterSep && arg.startsWith('--') && arg.length > 2) {
      const body = arg.slice(2)
      const eqIdx = body.indexOf('=')
      const rawName = eqIdx >= 0 ? body.slice(0, eqIdx) : body
      const inlineVal = eqIdx >= 0 ? body.slice(eqIdx + 1) : undefined

      if (rawName.startsWith('no-') && BOOL_CLI_FLAGS.has(rawName.slice(3))) {
        flags[rawName.slice(3)] = false
        continue
      }
      if (BOOL_CLI_FLAGS.has(rawName)) {
        flags[rawName] = inlineVal === undefined ? true : parseBoolLiteral(inlineVal)
        continue
      }
      if (inlineVal !== undefined) {
        flags[rawName] = inlineVal
        continue
      }
      const next = argv[i + 1]
      if (next !== undefined) {
        flags[rawName] = next
        i++
      }
    } else {
      rest.push(arg)
      if (stopAtPositional && !afterSep) {
        rest.push(...argv.slice(i + 1))
        break
      }
    }
  }
  return { flags, rest }
}

function isRegularFile(filePath) {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

export function resolveWindowsExecutable(cmd, env = process.env) {
  if (!cmd) return cmd
  const pathext = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((e) => e.trim())
    .filter(Boolean)
  const hasSep = /[\\/:]/.test(cmd)
  const hasExt = Boolean(extname(cmd))

  const probeDir = (base) => {
    if (hasExt && isRegularFile(base)) return base
    for (const ext of pathext) {
      const candidate = `${base}${ext}`
      if (isRegularFile(candidate)) return candidate
    }
    if (!hasExt && isRegularFile(base)) return base
    return null
  }

  if (hasSep) {
    return probeDir(cmd) || cmd
  }
  const pathDirs = (env.PATH || env.Path || '').split(';').filter(Boolean)
  for (const dir of pathDirs) {
    const found = probeDir(join(dir, cmd))
    if (found) return found
  }
  return cmd
}

function escapeWinCmdArg(arg) {
  const s = String(arg)
  if (/[\r\n\0]/.test(s)) {
    throw new Error('Arguments passed to Windows .cmd/.bat scripts cannot contain newlines or NUL bytes.')
  }
  // Quote for Windows CRT argument splitting, then prefix cmd.exe metacharacters outside
  // double-quoted segments (and % / ! everywhere) so cmd.exe cannot split or inject commands.
  let crt = s
  if (crt.length === 0 || /[\s"&|<>^()%!]/.test(crt)) {
    crt = `"${crt.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
  }
  return crt.replace(/([()%!^"<>&|])/g, '^$1')
}

export function buildSpawnSpec(command, platform = process.platform, env = process.env) {
  const [rawBin, ...rawArgs] = command
  if (platform !== 'win32') {
    return {
      file: rawBin,
      args: rawArgs,
      options: { shell: false },
    }
  }
  const resolved = resolveWindowsExecutable(rawBin, env)
  if (/\.(cmd|bat)$/i.test(resolved)) {
    const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe'
    const escapedCmd = [escapeWinCmdArg(resolved), ...rawArgs.map(escapeWinCmdArg)].join(' ')
    return {
      file: comspec,
      args: ['/d', '/s', '/c', `"${escapedCmd}"`],
      options: { shell: false, windowsVerbatimArguments: true },
    }
  }
  return {
    file: resolved,
    args: rawArgs,
    options: { shell: false },
  }
}

export function loadProjectConfig(startDir = process.cwd()) {
  let current = resolve(startDir)
  for (let depth = 0; depth < 24; depth++) {
    for (const filename of CONFIG_FILENAMES) {
      const fullPath = join(current, filename)
      if (!existsSync(fullPath)) continue
      const content = readFileSync(fullPath, 'utf8')
      const parsed = filename.endsWith('.json')
        ? JSON.parse(content)
        : parseSimpleProjectYaml(content)
      return {
        path: fullPath,
        line: typeof parsed.line === 'string' && parsed.line.trim() ? parsed.line.trim() : undefined,
        verifyExit: Boolean(parsed.verify_exit ?? parsed.verifyExit),
        strictMode: parsed.strict_mode === undefined && parsed.strictMode === undefined
          ? true
          : Boolean(parsed.strict_mode ?? parsed.strictMode),
        exactIp: Boolean(parsed.exact_ip ?? parsed.exactIp),
      }
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

const REGION_ALIASES = {
  us: 'US',
  usa: 'US',
  'united states': 'US',
  'united states of america': 'US',
  美国: 'US',
  jp: 'JP',
  japan: 'JP',
  日本: 'JP',
  gb: 'GB',
  uk: 'GB',
  'united kingdom': 'GB',
  britain: 'GB',
  'great britain': 'GB',
  英国: 'GB',
  sg: 'SG',
  singapore: 'SG',
  新加坡: 'SG',
  hk: 'HK',
  'hong kong': 'HK',
  'hong kong sar china': 'HK',
  香港: 'HK',
  mo: 'MO',
  macau: 'MO',
  macao: 'MO',
  澳门: 'MO',
  tw: 'TW',
  taiwan: 'TW',
  台湾: 'TW',
  de: 'DE',
  germany: 'DE',
  德国: 'DE',
  nl: 'NL',
  netherlands: 'NL',
  'the netherlands': 'NL',
  荷兰: 'NL',
  fr: 'FR',
  france: 'FR',
  法国: 'FR',
  ca: 'CA',
  canada: 'CA',
  加拿大: 'CA',
  au: 'AU',
  australia: 'AU',
  澳大利亚: 'AU',
  kr: 'KR',
  'south korea': 'KR',
  'republic of korea': 'KR',
  korea: 'KR',
  韩国: 'KR',
  cn: 'CN',
  china: 'CN',
  中国: 'CN',
  ru: 'RU',
  russia: 'RU',
  'russian federation': 'RU',
  俄罗斯: 'RU',
  tr: 'TR',
  turkey: 'TR',
  türkiye: 'TR',
  turkiye: 'TR',
  土耳其: 'TR',
  vn: 'VN',
  vietnam: 'VN',
  'viet nam': 'VN',
  越南: 'VN',
  cz: 'CZ',
  czechia: 'CZ',
  'czech republic': 'CZ',
  捷克: 'CZ',
}

let cachedRegionMap = null

function getRegionLookupMap() {
  if (cachedRegionMap) return cachedRegionMap
  const map = new Map(Object.entries(REGION_ALIASES))
  try {
    const locales = ['en', 'zh-Hans']
    for (const locale of locales) {
      const dn = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' })
      for (let a = 65; a <= 90; a++) {
        for (let b = 65; b <= 90; b++) {
          const code = String.fromCharCode(a, b)
          const label = dn.of(code)
          if (label && label !== code) {
            const key = label.trim().toLowerCase()
            if (!map.has(key)) map.set(key, code)
          }
        }
      }
    }
  } catch {
    // Environments without full ICU still keep REGION_ALIASES.
  }
  cachedRegionMap = map
  return map
}

export function normalizeRegionCode(raw) {
  if (!raw || typeof raw !== 'string') return null
  const primary = raw
    .split(/[·,/|]/)
    .map((s) => s.trim())
    .find(Boolean)
  if (!primary) return null
  const cleaned = primary.replace(/\s*\([^)]*\)\s*$/, '').trim()
  const lookup = getRegionLookupMap()
  const matched = lookup.get(primary.toLowerCase()) || lookup.get(cleaned.toLowerCase())
  if (matched) return matched
  if (/^[a-z]{2}$/i.test(cleaned)) return cleaned.toUpperCase()
  return cleaned.toUpperCase()
}

export function resolveLineSelector(lines, selector) {
  const query = String(selector || 'main').trim().toLowerCase()
  const exactId = lines.find((l) => String(l.id || '').toLowerCase() === query)
  if (exactId) return { match: exactId, ambiguous: [] }

  const exactName = lines.filter((l) => String(l.name || '').toLowerCase() === query)
  if (exactName.length === 1) return { match: exactName[0], ambiguous: [] }
  if (exactName.length > 1) return { match: null, ambiguous: exactName }

  const partial = lines.filter(
    (l) =>
      String(l.id || '').toLowerCase().includes(query) ||
      String(l.name || '').toLowerCase().includes(query),
  )
  if (partial.length === 1) return { match: partial[0], ambiguous: [] }
  if (partial.length > 1) return { match: null, ambiguous: partial }
  return { match: null, ambiguous: [] }
}

export function matchLineBySelector(lines, selector) {
  return resolveLineSelector(lines, selector).match
}

export function resolveCliPolicy(flags = {}, projectCfg = null) {
  const forceExactIp =
    flags['exact-ip'] !== undefined
      ? Boolean(flags['exact-ip'])
      : Boolean(projectCfg?.exactIp)
  const strict =
    flags.strict !== undefined
      ? Boolean(flags.strict)
      : flags['exact-ip'] === true
        ? true
        : (projectCfg?.strictMode ?? true)
  const verify =
    forceExactIp ||
    (flags.verify !== undefined
      ? Boolean(flags.verify)
      : Boolean(projectCfg?.verifyExit))
  return { verify, strict, forceExactIp }
}

/**
 * Evaluates a live exit probe using the same lock mode semantics as the desktop app.
 * Returns `{ allowed, warning, reason }`.
 */
export function evaluateCliExitCheck(target, check, opts = {}) {
  const strict = opts.strict !== false
  const forceExactIp = Boolean(opts.forceExactIp)
  const mode = forceExactIp
    ? 'exactIpLock'
    : (target?.exitLockMode || 'alertOnly')
  const observedIp = String(check?.exitIp || '').trim()
  const confirmed = check?.confirmed !== false

  if (!strict) {
    return { allowed: true, mode, warning: null, reason: null }
  }

  if (mode === 'alertOnly') {
    const expectedIp = String(target?.lockedExitIp || '').trim()
    const warning =
      expectedIp && observedIp && expectedIp !== observedIp
        ? `Notice (alertOnly): live exit ${observedIp} differs from baseline ${expectedIp}. Pass --exact-ip or enable Exact IP Lock in AnchorIP to block.`
        : null
    return { allowed: true, mode, warning, reason: null }
  }

  if (!confirmed || !observedIp) {
    return {
      allowed: false,
      mode,
      warning: null,
      reason: `Blocked (${mode}): exit probe lacks dual-source confirmation.`,
    }
  }

  if (mode === 'exactIpLock') {
    const expectedIp = String(target?.lockedExitIp || '').trim()
    if (!expectedIp) {
      return {
        allowed: false,
        mode,
        warning: null,
        reason: 'Blocked (exactIpLock): no locked baseline IP configured on this line.',
      }
    }
    if (observedIp !== expectedIp) {
      return {
        allowed: false,
        mode,
        warning: null,
        reason: `Blocked (exactIpLock): live exit ${observedIp} does not match locked IP ${expectedIp}.`,
      }
    }
    return { allowed: true, mode, warning: null, reason: null }
  }

  // regionLock
  const expectedRegion = normalizeRegionCode(target?.lockedExitRegion)
  const observedRegion = normalizeRegionCode(check?.location)
  if (!expectedRegion || !observedRegion) {
    return {
      allowed: false,
      mode,
      warning: null,
      reason: !expectedRegion
        ? 'Blocked (regionLock): no locked region configured on this line.'
        : 'Blocked (regionLock): live exit probe did not return a verifiable region.',
    }
  }
  if (expectedRegion !== observedRegion) {
    return {
      allowed: false,
      mode,
      warning: null,
      reason: `Blocked (regionLock): live exit region ${observedRegion} does not match locked region ${expectedRegion}.`,
    }
  }
  return { allowed: true, mode, warning: null, reason: null }
}
