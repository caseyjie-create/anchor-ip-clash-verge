import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const APP_ID = 'io.github.caseyjie-create.anchor-ip'
const RECORD_FILE = 'singleton-instance.json'

export function parsePairingCode(raw) {
  const trimmed = String(raw || '').trim()
  const match = /^anchor-v1:(\d{1,5}):([A-Za-z0-9_-]{8,})$/.exec(trimmed)
  if (!match) return null
  const port = Number(match[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { port, token: match[2], source: 'pairing' }
}

export function defaultInstancePaths(platform = process.platform, env = process.env, home = homedir()) {
  const paths = []
  if (env.ANCHOR_IP_INSTANCE_FILE) {
    paths.push(env.ANCHOR_IP_INSTANCE_FILE)
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming')
    paths.push(join(appData, APP_ID, RECORD_FILE))
  } else if (platform === 'darwin') {
    paths.push(join(home, 'Library', 'Application Support', APP_ID, RECORD_FILE))
  } else {
    const xdg = env.XDG_DATA_HOME || join(home, '.local', 'share')
    paths.push(join(xdg, APP_ID, RECORD_FILE))
  }
  return paths
}

export function discoverLocalInstance(options = {}) {
  const env = options.env || process.env
  if (env.ANCHOR_IP_PAIRING) {
    const parsed = parsePairingCode(env.ANCHOR_IP_PAIRING)
    if (parsed) return parsed
  }
  for (const candidate of defaultInstancePaths(options.platform, env, options.home)) {
    if (!existsSync(candidate)) continue
    let data
    try {
      data = JSON.parse(readFileSync(candidate, 'utf8'))
    } catch {
      continue
    }
    if (Number.isInteger(data?.port) && typeof data?.token === 'string' && data.token.length >= 8) {
      return { port: data.port, token: data.token, source: candidate }
    }
  }
  throw new Error(
    'AnchorIP desktop instance not found. Please start AnchorIP (V2.3+) or set ANCHOR_IP_PAIRING.',
  )
}

export class AnchorLocalClient {
  constructor(instance) {
    this.port = instance.port
    this.token = instance.token
    this.baseUrl = `http://127.0.0.1:${instance.port}`
  }

  static connect(options) {
    return new AnchorLocalClient(discoverLocalInstance(options))
  }

  async request(path, init = {}) {
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(init.timeoutMs || 15000),
    })
    const text = await res.text()
    let payload = {}
    if (text) {
      try {
        payload = JSON.parse(text)
      } catch {
        if (!res.ok) {
          const err = new Error(text.trim().slice(0, 200) || `HTTP ${res.status}`)
          err.status = res.status
          throw err
        }
        throw new Error(`Invalid JSON response from AnchorIP local API (HTTP ${res.status})`)
      }
    }
    if (!res.ok) {
      const msg = payload?.error || `HTTP ${res.status}`
      const err = new Error(msg)
      err.code = payload?.code
      err.status = res.status
      throw err
    }
    return payload
  }

  getStatus() {
    return this.request('/api/v1/status')
  }

  async getLines() {
    const data = await this.request('/api/v1/lines')
    return data.lines || []
  }

  explainRoute({ host, process: processName, mode, network, port }) {
    const params = new URLSearchParams()
    if (host) params.set('host', host)
    if (processName) params.set('process', processName)
    if (mode) params.set('mode', mode)
    if (network) params.set('network', network)
    if (port) params.set('port', String(port))
    return this.request(`/api/v1/explain?${params.toString()}`)
  }

  checkExit(lineId = 'main', family) {
    return this.request('/api/v1/check-exit', {
      method: 'POST',
      body: JSON.stringify({ lineId, ...(family ? { family } : {}) }),
      timeoutMs: 25000,
    })
  }

  bindDomain(domain, lineId = 'main', processName) {
    return this.request('/api/v1/bind-domain', {
      method: 'POST',
      body: JSON.stringify({
        domain,
        lineId,
        ...(processName ? { process: processName } : {}),
      }),
      timeoutMs: 20000,
    })
  }
}
