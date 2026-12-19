import type { HopProxyType } from '@/services/cmds'

export interface ParsedProxyEndpoint {
  proxyType?: HopProxyType
  server: string
  port: number
  username?: string
  password?: string
}

/**
 * Parses common residential/VPS proxy strings such as:
 * - `host:port:username:password`
 * - `host:port`
 * - `socks5://username:password@host:port`
 * - `http://host:port`
 */
export const parseProxyEndpointString = (
  raw: string,
): ParsedProxyEndpoint | null => {
  const input = raw.trim()
  if (!input) return null

  const schemeMatch = /^(socks5h?|socks|https?):\/\//i.exec(input)
  if (schemeMatch) {
    try {
      const normalized = input
        .replace(/^socks5h?:\/\//i, 'http://')
        .replace(/^socks:\/\//i, 'http://')
      const parsed = new URL(normalized)
      const port = Number.parseInt(parsed.port, 10)
      if (
        !parsed.hostname ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
      ) {
        return null
      }
      const rawScheme = schemeMatch[1].toLowerCase()
      const proxyType: HopProxyType = rawScheme.startsWith('http')
        ? 'http'
        : 'socks5'
      return {
        proxyType,
        server: parsed.hostname,
        port,
        username: parsed.username
          ? decodeURIComponent(parsed.username)
          : undefined,
        password: parsed.password
          ? decodeURIComponent(parsed.password)
          : undefined,
      }
    } catch {
      return null
    }
  }

  // Handle `user:pass@host:port` without scheme.
  if (input.includes('@')) {
    const atIndex = input.lastIndexOf('@')
    const creds = input.slice(0, atIndex)
    const hostPort = input.slice(atIndex + 1)
    const colonIdx = hostPort.lastIndexOf(':')
    if (colonIdx <= 0) return null
    const server = hostPort.slice(0, colonIdx).trim()
    const port = Number.parseInt(hostPort.slice(colonIdx + 1).trim(), 10)
    if (!server || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null
    }
    const [username, ...rest] = creds.split(':')
    const password = rest.length > 0 ? rest.join(':') : undefined
    return {
      server,
      port,
      username: username || undefined,
      password,
    }
  }

  const parts = input.split(':')
  if (parts.length >= 2) {
    const server = parts[0].trim()
    const port = Number.parseInt(parts[1].trim(), 10)
    if (!server || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null
    }
    const username = parts[2]?.trim() || undefined
    const password = parts.length >= 4 ? parts.slice(3).join(':') : undefined
    return {
      server,
      port,
      username,
      password,
    }
  }

  return null
}
