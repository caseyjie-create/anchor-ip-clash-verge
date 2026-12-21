#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { AnchorLocalClient } from '../lib/client.mjs'
import { loadProjectConfig, matchLineBySelector } from '../lib/project-config.mjs'

function printHelp() {
  console.log(`AnchorIP CLI (V2.3) — Project-level fixed residential IP runner & diagnostics

Usage:
  anchor status                                    Show local AnchorIP status
  anchor lines                                     List configured fixed IP lines
  anchor explain <host> [--process <name>]         Explain how a domain/app is routed
  anchor check [line]                              Verify live public exit IP for a line
  anchor run [--line <id|name>] [--verify] [--] <cmd...>
                                                   Run a command inside a line's isolated proxy env

Project config:
  Place .anchor-ip.yaml in any project directory (no credentials stored):
    line: us-dev
    verify_exit: true
    strict_mode: true
`)
}

function parseFlags(argv) {
  const flags = {}
  const rest = []
  let afterSep = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!afterSep && arg === '--') {
      afterSep = true
      continue
    }
    if (!afterSep && arg.startsWith('--')) {
      const name = arg.slice(2)
      const next = argv[i + 1]
      if (name === 'verify' || name === 'strict' || name === 'json' || name === 'help') {
        flags[name] = true
      } else if (next !== undefined) {
        flags[name] = next
        i++
      }
    } else {
      rest.push(arg)
    }
  }
  return { flags, rest }
}

async function cmdRun(client, args) {
  const sepIdx = args.indexOf('--')
  const flagSlice = sepIdx >= 0 ? args.slice(0, sepIdx) : args
  const cmdSlice = sepIdx >= 0 ? args.slice(sepIdx + 1) : []
  const { flags, rest } = parseFlags(flagSlice)
  const command = sepIdx >= 0 ? cmdSlice : rest
  if (!command.length) {
    console.error('Error: missing command to execute. Example: anchor run --line main -- claude')
    process.exit(2)
  }

  const projectCfg = loadProjectConfig()
  const selector = flags.line || projectCfg?.line || 'main'
  const verify = Boolean(flags.verify || projectCfg?.verifyExit)
  const strict = flags.strict !== undefined ? Boolean(flags.strict) : (projectCfg?.strictMode ?? true)

  const lines = await client.getLines()
  const target = matchLineBySelector(lines, selector)
  if (!target) {
    console.error(`Error: fixed IP line "${selector}" not found. Run "anchor lines" to inspect available lines.`)
    process.exit(1)
  }
  if (!target.ready) {
    console.error(`Error: line "${target.name}" (${target.id}) is disabled or not ready.`)
    process.exit(1)
  }
  if (target.paused && strict) {
    console.error(
      `Blocked: line "${target.name}" is currently paused by Exit Lock (${target.pausedReason || 'exit mismatch'}).`,
    )
    process.exit(3)
  }
  if (!target.localPort) {
    console.error(
      `Error: line "${target.name}" has no dedicated local port assigned. Assign a port (e.g. 18101) in AnchorIP first.`,
    )
    process.exit(1)
  }
  if (target.localPortHasAuth) {
    console.error(
      `Notice: line "${target.name}" has local port auth enabled. Local API never exposes port passwords; disable local port auth or use AnchorIP's built-in isolated terminal.`,
    )
    process.exit(1)
  }

  if (verify) {
    process.stderr.write(`[anchor] Verifying exit IP for "${target.name}" (:${target.localPort})...\n`)
    const check = await client.checkExit(target.id)
    process.stderr.write(
      `[anchor] Verified exit: ${check.exitIp}${check.location ? ` (${check.location})` : ''} · ${check.latencyMs}ms\n`,
    )
    if (strict && target.lockedExitIp && check.exitIp !== target.lockedExitIp) {
      console.error(
        `Blocked: live exit ${check.exitIp} does not match locked IP ${target.lockedExitIp}.`,
      )
      process.exit(3)
    }
  }

  const proxyUrl = `http://127.0.0.1:${target.localPort}`
  const childEnv = {
    ...process.env,
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    ALL_PROXY: `socks5h://127.0.0.1:${target.localPort}`,
    http_proxy: proxyUrl,
    https_proxy: proxyUrl,
    all_proxy: `socks5h://127.0.0.1:${target.localPort}`,
    NO_PROXY: process.env.NO_PROXY || 'localhost,127.0.0.1,::1',
    ANCHOR_IP_LINE: target.id,
    ANCHOR_IP_PORT: String(target.localPort),
  }

  const child = spawn(command[0], command.slice(1), {
    stdio: 'inherit',
    env: childEnv,
    shell: process.platform === 'win32',
  })
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    process.exit(code ?? 0)
  })
}

async function main() {
  const [sub, ...rest] = process.argv.slice(2)
  if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
    printHelp()
    return
  }

  const client = AnchorLocalClient.connect()
  if (sub === 'status') {
    const status = await client.getStatus()
    console.log(JSON.stringify(status, null, 2))
    return
  }
  if (sub === 'lines') {
    const lines = await client.getLines()
    if (rest.includes('--json')) {
      console.log(JSON.stringify(lines, null, 2))
      return
    }
    for (const line of lines) {
      const state = line.paused ? 'PAUSED' : line.ready ? 'READY' : 'OFF'
      const port = line.localPort ? `:${line.localPort}` : 'no-port'
      console.log(`${line.id.padEnd(16)} ${line.name.padEnd(18)} ${state.padEnd(8)} ${port.padEnd(8)} lock=${line.exitLockMode}`)
    }
    return
  }
  if (sub === 'explain') {
    const { flags, rest: pos } = parseFlags(rest)
    const host = flags.host || pos[0]
    if (!host) {
      console.error('Usage: anchor explain <host> [--process chrome.exe]')
      process.exit(2)
    }
    const result = await client.explainRoute({
      host,
      process: flags.process,
      mode: flags.mode,
    })
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (sub === 'check') {
    const { flags, rest: pos } = parseFlags(rest)
    const lines = await client.getLines()
    const target = matchLineBySelector(lines, flags.line || pos[0] || 'main')
    if (!target) {
      console.error('Line not found.')
      process.exit(1)
    }
    const result = await client.checkExit(target.id)
    console.log(JSON.stringify({ line: target.name, ...result }, null, 2))
    return
  }
  if (sub === 'run') {
    await cmdRun(client, rest)
    return
  }

  console.error(`Unknown subcommand: ${sub}`)
  printHelp()
  process.exit(2)
}

main().catch((err) => {
  console.error(`[anchor] ${err.message}`)
  process.exit(1)
})
