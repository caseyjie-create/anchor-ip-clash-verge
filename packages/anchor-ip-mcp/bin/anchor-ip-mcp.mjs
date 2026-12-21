#!/usr/bin/env node
import { createInterface } from 'node:readline'
import { handleMcpRequest } from '../lib/server.mjs'

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      })}\n`,
    )
    return
  }
  const response = await handleMcpRequest(parsed)
  if (response !== null) {
    process.stdout.write(`${JSON.stringify(response)}\n`)
  }
})
