#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { AnchorLocalClient } from '../lib/client.mjs'
import {
  buildSpawnSpec,
  evaluateCliExitCheck,
  loadProjectConfig,
  parseCliFlags,
  resolveCliPolicy,
  resolveLineSelector,
} from '../lib/project-config.mjs'

function printHelp() {
  console.log(`AnchorIP CLI (V2.3) — Project-level fixed residential IP runner & diagnostics

Usage:
  anchor status                                    Show local AnchorIP status
  anchor lines                                     List configured fixed IP lines
  anchor explain <host> [--process <name>]         Explain how a domain/app is routed
  anchor check [line] [--exact-ip] [--no-strict]   Verify live public exit IP for a line
  anchor run [--line <id|name>] [--verify] [--exact-ip] [--no-strict] [--] <cmd...>
                                                   Run a command inside a line's isolated proxy env

Project config:
  Place .anchor-ip.yaml in any project directory (no credentials stored):
    line: us-dev
    verify_exit: true
    strict_mode: true
    exact_ip: true
`)
}

function selectLineOrExit(lines, selector) {
  const resolved = resolveLineSelector(lines, selector)
  if (resolved.ambiguous.length > 1) {
    console.error(`Error: line selector "${selector}" is ambiguous and matches multiple lines:`)
    for (const candidate of resolved.ambiguous) {
      console.error(`  - ${candidate.id}  (${candidate.name})`)
    }
    console.error('Please specify an exact line ID with --line <id>.')
    process.exit(2)
  }
  if (!resolved.match) {
    console.error(`Error: fixed IP line "${selector}" not found. Run "anchor lines" to inspect available lines.`)
    process.exit(1)
  }
  return resolved.match
}

async function cmdRun(client, args) {
  const sepIdx = args.indexOf('--')
  const { flags, rest } =
    sepIdx >= 0
      ? parseCliFlags(args.slice(0, sepIdx))
      : parseCliFlags(args, { stopAtPositional: true })
  const command = sepIdx >= 0 ? args.slice(sepIdx + 1) : rest
  if (!command.length) {
    console.error('Error: missing command to execute. Example: anchor run --line main -- claude')
    process.exit(2)
  }

  const projectCfg = loadProjectConfig()
  const selector = flags.line || projectCfg?.line || 'main'
  const { verify, strict, forceExactIp } = resolveCliPolicy(flags, projectCfg)

  const lines = await client.getLines()
  const target = selectLineOrExit(lines, selector)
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
    process.stderr.write(`[anchor] Verifying exit IP for "${target.name}" (:${target.localPort}, mode=${target.exitLockMode || 'alertOnly'})...\n`)
    const check = await client.checkExit(target.id)
    process.stderr.write(
      `[anchor] Verified exit: ${check.exitIp}${check.location ? ` (${check.location})` : ''} · ${check.latencyMs}ms${check.confirmed === false ? ' [single-source]' : ''}\n`,
    )
    const verdict = evaluateCliExitCheck(target, check, { strict, forceExactIp })
    if (verdict.warning) {
      process.stderr.write(`[anchor] ${verdict.warning}\n`)
    }
    if (!verdict.allowed) {
      console.error(verdict.reason)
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

  const spec = buildSpawnSpec(command, process.platform, childEnv)
  const child = spawn(spec.file, spec.args, {
    ...spec.options,
    stdio: 'inherit',
    env: childEnv,
  })
  child.on('error', (err) => {
    console.error(`[anchor] Failed to launch "${command[0]}": ${err.message}`)
    process.exit(127)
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
    const { flags, rest: pos } = parseCliFlags(rest)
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
    const { flags, rest: pos } = parseCliFlags(rest)
    const projectCfg = loadProjectConfig()
    const { strict, forceExactIp } = resolveCliPolicy(flags, projectCfg)
    const lines = await client.getLines()
    const target = selectLineOrExit(lines, flags.line || pos[0] || projectCfg?.line || 'main')
    const result = await client.checkExit(target.id)
    const verdict =
      target.paused && strict
        ? {
            allowed: false,
            mode: forceExactIp ? 'exactIpLock' : (target.exitLockMode || 'alertOnly'),
            warning: null,
            reason: `Blocked: line "${target.name}" is currently paused by Exit Lock (${target.pausedReason || 'exit mismatch'}).`,
          }
        : evaluateCliExitCheck(target, result, { strict, forceExactIp })
    console.log(JSON.stringify({ line: target.name, ...result, verdict }, null, 2))
    if (verdict.warning) {
      process.stderr.write(`[anchor] ${verdict.warning}\n`)
    }
    if (!verdict.allowed) {
      console.error(verdict.reason)
      process.exit(3)
    }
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
