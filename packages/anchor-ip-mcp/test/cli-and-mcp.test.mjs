import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { parsePairingCode } from '../../anchor-ip-cli/lib/client.mjs'
import {
  buildSpawnSpec,
  evaluateCliExitCheck,
  loadProjectConfig,
  matchLineBySelector,
  normalizeRegionCode,
  parseCliFlags,
  parseSimpleProjectYaml,
  resolveCliPolicy,
  resolveLineSelector,
} from '../../anchor-ip-cli/lib/project-config.mjs'
import { handleMcpRequest, MCP_TOOLS } from '../lib/server.mjs'

test('parsePairingCode parses valid pairing tokens and rejects malformed input', () => {
  assert.deepEqual(parsePairingCode('anchor-v1:18432:AbCdEf123456'), {
    port: 18432,
    token: 'AbCdEf123456',
    source: 'pairing',
  })
  assert.equal(parsePairingCode('anchor-v1:99999:AbCdEf123456'), null)
  assert.equal(parsePairingCode('invalid'), null)
})

test('loadProjectConfig discovers .anchor-ip.yaml in parent directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'anchor-cli-test-'))
  try {
    writeFileSync(
      join(root, '.anchor-ip.yaml'),
      'line: us-dev # dev line\nverify_exit: true\nstrict_mode: true\n',
    )
    const nested = join(root, 'packages', 'web')
    mkdirSync(nested, { recursive: true })
    const cfg = loadProjectConfig(nested)
    assert.equal(cfg?.line, 'us-dev')
    assert.equal(cfg?.verifyExit, true)
    assert.equal(cfg?.strictMode, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('parseSimpleProjectYaml and matchLineBySelector match by id or display name', () => {
  assert.deepEqual(parseSimpleProjectYaml('line: "jp-work"\nverify_exit: false'), {
    line: 'jp-work',
    verify_exit: false,
  })
  const lines = [
    { id: 'main', name: '主专线' },
    { id: 'jp-work', name: '日本工作专线' },
  ]
  assert.equal(matchLineBySelector(lines, 'jp-work')?.id, 'jp-work')
  assert.equal(matchLineBySelector(lines, '日本')?.id, 'jp-work')
})

test('MCP server handles initialize, tools/list, explain_route, and diagnose_connection', async () => {
  const fakeClient = {
    getStatus: async () => ({ version: '2.3.0', mode: 'rule', activeLineCount: 2, pausedCount: 0 }),
    getLines: async () => [{ id: 'main', name: '主专线', ready: true, localPort: 18101, paused: false }],
    explainRoute: async ({ host }) => ({
      normalizedHost: host,
      outcome: 'fixed_ip',
      lineId: 'main',
      lineName: '主专线',
      targetGroup: '固定住宅IP',
    }),
    checkExit: async () => ({ exitIp: '203.0.113.25', location: 'US · Los Angeles', latencyMs: 142 }),
  }

  const initRes = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, () => fakeClient)
  assert.equal(initRes.result.serverInfo.name, 'anchor-ip-mcp')

  const listRes = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, () => fakeClient)
  assert.equal(listRes.result.tools.length, MCP_TOOLS.length)

  const diagRes = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'diagnose_connection',
        arguments: { host: 'api.anthropic.com', process: 'claude.exe', verifyLiveExit: true },
      },
    },
    () => fakeClient,
  )
  const payload = JSON.parse(diagRes.result.content[0].text)
  assert.equal(payload.route.lineId, 'main')
  assert.equal(payload.liveExit.exitIp, '203.0.113.25')

  // Notifications must return null (no JSON-RPC reply)
  const notifRes = await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => fakeClient)
  assert.equal(notifRes, null)
})

test('resolveLineSelector rejects ambiguous abbreviations independent of list order', () => {
  const orderA = [
    { id: 'us-shop', name: 'US-shop' },
    { id: 'us-dev', name: 'US-dev' },
  ]
  const orderB = [...orderA].reverse()
  assert.equal(resolveLineSelector(orderA, 'US').match, null)
  assert.equal(resolveLineSelector(orderA, 'US').ambiguous.length, 2)
  assert.equal(resolveLineSelector(orderB, 'US').match, null)
  assert.equal(resolveLineSelector(orderB, 'us-dev').match?.id, 'us-dev')
})

test('evaluateCliExitCheck aligns with desktop alertOnly, regionLock, and exactIpLock modes', () => {
  const sameCountryDifferentIp = {
    exitIp: '203.0.113.89',
    location: 'United States · New York',
    confirmed: true,
  }
  // alertOnly warns but allows
  const alertVerdict = evaluateCliExitCheck(
    { exitLockMode: 'alertOnly', lockedExitIp: '203.0.113.25' },
    sameCountryDifferentIp,
    { strict: true },
  )
  assert.equal(alertVerdict.allowed, true)
  assert.ok(alertVerdict.warning)

  // regionLock allows same country IP rotation, blocks cross-region and unknown region
  const regionOk = evaluateCliExitCheck(
    { exitLockMode: 'regionLock', lockedExitIp: '203.0.113.25', lockedExitRegion: 'US' },
    sameCountryDifferentIp,
    { strict: true },
  )
  assert.equal(regionOk.allowed, true)

  const regionUnknown = evaluateCliExitCheck(
    { exitLockMode: 'regionLock', lockedExitRegion: 'US' },
    { exitIp: '203.0.113.89', location: '', confirmed: true },
    { strict: true },
  )
  assert.equal(regionUnknown.allowed, false)

  // exactIpLock blocks different IP
  const exactBlocked = evaluateCliExitCheck(
    { exitLockMode: 'exactIpLock', lockedExitIp: '203.0.113.25' },
    sameCountryDifferentIp,
    { strict: true },
  )
  assert.equal(exactBlocked.allowed, false)
})

test('parseCliFlags handles --exact-ip, --no-strict, inline values, and preserves child flags without --', () => {
  const res = parseCliFlags(
    ['--line=us-dev', '--verify', '--exact-ip', '--no-strict', 'curl', '--silent', '-I', 'https://example.com'],
    { stopAtPositional: true },
  )
  assert.deepEqual(res.flags, {
    line: 'us-dev',
    verify: true,
    'exact-ip': true,
    strict: false,
  })
  assert.deepEqual(res.rest, ['curl', '--silent', '-I', 'https://example.com'])
})

test('parseSimpleProjectYaml preserves # inside quotes and normalizeRegionCode resolves global ISO countries', () => {
  const parsed = parseSimpleProjectYaml('line: "US #2" # trailing comment\nverify_exit: true\n')
  assert.equal(parsed.line, 'US #2')
  assert.equal(parsed.verify_exit, true)

  assert.equal(normalizeRegionCode('Malaysia · Kuala Lumpur'), 'MY')
  assert.equal(normalizeRegionCode('MY'), 'MY')
  assert.equal(normalizeRegionCode('Brazil'), 'BR')
})

test('buildSpawnSpec never enables shell:true and rejects newlines for Windows batch shims', () => {
  const spec = buildSpawnSpec(['node', '-e', 'console.log("a & b")'], 'win32', {
    PATH: '',
    PATHEXT: '.EXE;.CMD',
  })
  assert.equal(spec.options.shell, false)
  assert.deepEqual(spec.args, ['-e', 'console.log("a & b")'])
})

test('loadProjectConfig parses exact_ip and resolveCliPolicy forces verification when --exact-ip or exact_ip is set', () => {
  const root = mkdtempSync(join(tmpdir(), 'anchor-cli-exact-'))
  try {
    writeFileSync(
      join(root, '.anchor-ip.yaml'),
      'line: main\nverify_exit: true\nexact_ip: true\n',
    )
    const cfg = loadProjectConfig(root)
    assert.equal(cfg?.exactIp, true)

    // Explicit --exact-ip without --verify must force verify + strict exact IP enforcement
    assert.deepEqual(resolveCliPolicy({ 'exact-ip': true }, null), {
      verify: true,
      strict: true,
      forceExactIp: true,
    })

    // Project exact_ip: true enforces exact IP even on an alertOnly line
    const fromYaml = resolveCliPolicy({}, cfg)
    assert.equal(fromYaml.verify, true)
    assert.equal(fromYaml.forceExactIp, true)
    const verdict = evaluateCliExitCheck(
      { exitLockMode: 'alertOnly', lockedExitIp: '203.0.113.18' },
      { exitIp: '198.51.100.88', location: 'United States', confirmed: true },
      fromYaml,
    )
    assert.equal(verdict.allowed, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
