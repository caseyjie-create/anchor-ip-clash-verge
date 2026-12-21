import { AnchorLocalClient } from '../../anchor-ip-cli/lib/client.mjs'

export const MCP_PROTOCOL_VERSION = '2024-11-05'

export const MCP_TOOLS = [
  {
    name: 'list_lines',
    description:
      'List all fixed residential IP lines configured in AnchorIP (redacted: no proxy passwords or credentials). Returns line IDs, names, readiness, dedicated ports, lock modes, and pause states.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_network_status',
    description:
      'Get AnchorIP runtime status including version, Clash routing mode (rule/global/direct), active fixed IP line count, paused line count, and mixed port.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_exit_ip',
    description:
      'Live-verify the actual public exit IP, geolocation, latency, and dual-source agreement for an AnchorIP fixed IP line.',
    inputSchema: {
      type: 'object',
      properties: {
        lineId: {
          type: 'string',
          description: 'Fixed IP line ID (e.g. "main" or an extra profile ID). Defaults to "main".',
        },
        family: {
          type: 'integer',
          enum: [4, 6],
          description: 'Optional IP family to verify (4 for IPv4, 6 for IPv6).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'explain_route',
    description:
      'Simulate how AnchorIP and Mihomo rules route a given domain/URL and optional process name, including rule conflicts, hop path summary, and lock-pause warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        host: {
          type: 'string',
          description: 'Target hostname or URL (e.g. "api.anthropic.com" or "https://chatgpt.com").',
        },
        process: {
          type: 'string',
          description: 'Optional application process name (e.g. "claude.exe", "chrome.exe", "Cursor").',
        },
        mode: {
          type: 'string',
          enum: ['rule', 'global', 'direct'],
          description: 'Optional override for Clash mode simulation.',
        },
      },
      required: ['host'],
      additionalProperties: false,
    },
  },
  {
    name: 'diagnose_connection',
    description:
      'Run a structured read-only network diagnosis for a target domain/app and optional fixed IP line: combines AnchorIP status, route explanation, lock-pause check, and optional live exit verification.',
    inputSchema: {
      type: 'object',
      properties: {
        host: {
          type: 'string',
          description: 'Target domain or URL to diagnose (e.g. "api.anthropic.com").',
        },
        process: {
          type: 'string',
          description: 'Optional process name (e.g. "claude.exe").',
        },
        verifyLiveExit: {
          type: 'boolean',
          description: 'When true, also performs a live exit IP probe on the matched fixed IP line.',
        },
      },
      required: ['host'],
      additionalProperties: false,
    },
  },
]

function toolTextResult(data, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  }
}

export async function handleMcpRequest(req, getClient = () => AnchorLocalClient.connect()) {
  if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id: req?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    }
  }

  // Notifications have no id and require no response.
  if (req.id === undefined) {
    return null
  }

  try {
    switch (req.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id: req.id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'anchor-ip-mcp', version: '2.3.0' },
          },
        }
      case 'ping':
        return { jsonrpc: '2.0', id: req.id, result: {} }
      case 'tools/list':
        return { jsonrpc: '2.0', id: req.id, result: { tools: MCP_TOOLS } }
      case 'tools/call': {
        const name = req.params?.name
        const args = req.params?.arguments || {}
        const client = getClient()

        if (name === 'list_lines') {
          const lines = await client.getLines()
          return { jsonrpc: '2.0', id: req.id, result: toolTextResult({ lines }) }
        }
        if (name === 'get_network_status') {
          const status = await client.getStatus()
          return { jsonrpc: '2.0', id: req.id, result: toolTextResult(status) }
        }
        if (name === 'get_exit_ip') {
          const res = await client.checkExit(args.lineId || 'main', args.family)
          return { jsonrpc: '2.0', id: req.id, result: toolTextResult(res) }
        }
        if (name === 'explain_route') {
          if (!args.host || typeof args.host !== 'string') {
            return {
              jsonrpc: '2.0',
              id: req.id,
              result: toolTextResult('Missing required parameter: host', true),
            }
          }
          const res = await client.explainRoute({
            host: args.host,
            process: args.process,
            mode: args.mode,
          })
          return { jsonrpc: '2.0', id: req.id, result: toolTextResult(res) }
        }
        if (name === 'diagnose_connection') {
          if (!args.host || typeof args.host !== 'string') {
            return {
              jsonrpc: '2.0',
              id: req.id,
              result: toolTextResult('Missing required parameter: host', true),
            }
          }
          const [status, lines, route] = await Promise.all([
            client.getStatus(),
            client.getLines(),
            client.explainRoute({ host: args.host, process: args.process }),
          ])
          const matchedLine = route.lineId ? lines.find((l) => l.id === route.lineId) : null
          let liveExit = null
          let liveExitError = null
          if (args.verifyLiveExit && matchedLine?.ready) {
            try {
              liveExit = await client.checkExit(matchedLine.id)
            } catch (err) {
              liveExitError = err.message
            }
          }
          return {
            jsonrpc: '2.0',
            id: req.id,
            result: toolTextResult({
              status,
              route,
              matchedLine,
              ...(liveExit ? { liveExit } : {}),
              ...(liveExitError ? { liveExitError } : {}),
            }),
          }
        }
        return {
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        }
      }
      default:
        return {
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        }
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: toolTextResult(`AnchorIP local API error: ${err.message}`, true),
    }
  }
}
