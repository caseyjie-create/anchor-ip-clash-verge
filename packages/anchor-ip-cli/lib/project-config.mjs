import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const CONFIG_FILENAMES = ['.anchor-ip.yaml', '.anchor-ip.yml', '.anchor-ip.json']

export function parseSimpleProjectYaml(text) {
  const result = {}
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (val === 'true') result[key] = true
    else if (val === 'false') result[key] = false
    else result[key] = val
  }
  return result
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
      }
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

export function matchLineBySelector(lines, selector) {
  const query = String(selector || 'main').trim().toLowerCase()
  return (
    lines.find((l) => l.id.toLowerCase() === query) ||
    lines.find((l) => l.name.toLowerCase() === query) ||
    lines.find((l) => l.name.toLowerCase().includes(query))
  )
}
