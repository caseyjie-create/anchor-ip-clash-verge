# AnchorIP MCP Server (`anchor-ip-mcp`)

Read-only local [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for **AnchorIP V2.3+**.
Allows **Claude Code**, **Cursor**, and **Codex** to inspect your active fixed residential IP lines, verify live exit IPs, explain routing rules, and diagnose connection anomalies — without ever exposing proxy credentials, passwords, or browsing history.

## Available Tools (Read-Only)

| Tool | Description |
| --- | --- |
| `list_lines` | List configured fixed IP lines, ports, lock modes, and pause states |
| `get_network_status` | Query AnchorIP version, routing mode, active/paused counts |
| `get_exit_ip` | Verify real public exit IP, location, and latency for a line |
| `explain_route` | Simulate rule hit, conflicts, and hop path for a domain/process |
| `diagnose_connection` | Combined status + rule + optional live exit diagnosis |

## Claude Code / Cursor Configuration

```json
{
  "mcpServers": {
    "anchor-ip": {
      "command": "node",
      "args": ["<path-to-repo>/packages/anchor-ip-mcp/bin/anchor-ip-mcp.mjs"]
    }
  }
}
```

> Requires AnchorIP V2.3+ running locally. Automatically authenticates via AnchorIP's loopback-only instance token (`singleton-instance.json`).
