import { describe, expect, it } from 'vitest'

import type { FixedIpRouteProfile, ProcessTreeEntry } from '@/services/cmds'

import { inspectChildProcessRoutes } from './process-tree'

const makeLine = (id: string, name: string): FixedIpRouteProfile => ({
  id,
  name,
  enabled: true,
  useThreeHop: true,
  skipVpsHop: true,
  firstHopTarget: 'PROXY',
  vps: {
    proxyType: 'socks5',
    server: '',
    port: 0,
    udp: true,
  },
  residential: {
    proxyType: 'socks5',
    server: '203.0.113.25',
    port: 1080,
    udp: true,
  },
  localPort: 18101,
  localPortAllowLan: false,
  failClosed: true,
  exitLockMode: 'exactIpLock',
  lockedExitIp: '203.0.113.25',
  lockedExitRegion: 'US',
  presetIds: [],
  customDomains: [],
  processNames: ['Cursor.exe'],
})

const makeConn = (
  process: string,
  chains: string[],
  host = 'api.example.com',
): IConnectionsItem => ({
  id: `${process}-${host}`,
  metadata: {
    network: 'tcp',
    type: 'HTTP',
    sourceIP: '127.0.0.1',
    destinationIP: '203.0.113.1',
    sourcePort: '50000',
    destinationPort: '443',
    host,
    process,
    processPath: `C:\\Apps\\${process}`,
  },
  upload: 100,
  download: 200,
  start: '2026-12-21T00:00:00Z',
  chains,
  rule: 'MATCH',
  rulePayload: '',
})

describe('inspectChildProcessRoutes', () => {
  it('flags child processes whose live outbound drifts from the bound parent line', () => {
    const usLine = makeLine('main', '美国开发专线')
    const linesByLeaf = new Map<string, FixedIpRouteProfile>([
      ['Residential_ISP', usLine],
    ])
    const tree: ProcessTreeEntry[] = [
      { pid: 100, parentPid: 1, name: 'Cursor.exe' },
      { pid: 101, parentPid: 100, name: 'node.exe' },
      { pid: 102, parentPid: 101, name: 'python.exe' },
      { pid: 103, parentPid: 100, name: 'git.exe' },
    ]
    const connections = [
      makeConn('node.exe', ['Residential_ISP', '固定住宅IP']),
      makeConn('python.exe', ['JP-Node', 'PROXY']),
    ]

    const rows = inspectChildProcessRoutes(
      'Cursor.exe',
      usLine,
      tree,
      connections,
      linesByLeaf,
    )

    expect(rows.map((r) => [r.name, r.status, r.actualOutbound])).toEqual([
      ['python.exe', 'drifted', 'JP-Node'],
      ['node.exe', 'matched', '美国开发专线'],
      ['git.exe', 'idle', '当前无活动连接'],
    ])
  })

  it('marks same-name child processes as ambiguous when another unrelated instance exists outside the parent tree', () => {
    const usLine = makeLine('main', '美国开发专线')
    const linesByLeaf = new Map<string, FixedIpRouteProfile>([
      ['Residential_ISP', usLine],
    ])
    const tree: ProcessTreeEntry[] = [
      { pid: 100, parentPid: 1, name: 'Cursor.exe' },
      { pid: 101, parentPid: 100, name: 'node.exe' },
      // Unrelated parent also running node.exe
      { pid: 200, parentPid: 1, name: 'OtherApp.exe' },
      { pid: 201, parentPid: 200, name: 'node.exe' },
    ]
    const connections = [makeConn('node.exe', ['DIRECT'])]

    const rows = inspectChildProcessRoutes(
      'Cursor.exe',
      usLine,
      tree,
      connections,
      linesByLeaf,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('ambiguous')
    expect(rows[0].actualOutbound).toBe('同名进程，待确认')
  })

  it('marks active unbound children as active (not idle) and tracks depth-5 descendants inside the same parent tree', () => {
    const usLine = makeLine('main', '美国开发专线')
    const linesByLeaf = new Map<string, FixedIpRouteProfile>([
      ['Residential_ISP', usLine],
    ])
    const deepTree: ProcessTreeEntry[] = [
      { pid: 100, parentPid: 1, name: 'Cursor.exe' },
      { pid: 101, parentPid: 100, name: 'cmd.exe' },
      { pid: 102, parentPid: 101, name: 'powershell.exe' },
      { pid: 103, parentPid: 102, name: 'node.exe' },
      { pid: 104, parentPid: 103, name: 'claude.exe' },
      { pid: 105, parentPid: 104, name: 'node.exe' },
    ]
    const connWithPathOnly: IConnectionsItem = {
      ...makeConn('', ['DIRECT']),
      metadata: {
        ...makeConn('', ['DIRECT']).metadata,
        process: '',
        processPath: 'C:\\Program Files\\nodejs\\node.exe',
      },
    }

    // Unbound parent -> active non-residential child gets 'active', depth-5 node.exe is NOT ambiguous
    const unboundRows = inspectChildProcessRoutes(
      'Cursor.exe',
      undefined,
      deepTree,
      [connWithPathOnly],
      linesByLeaf,
    )
    const nodeRow = unboundRows.find((r) => r.name === 'node.exe')
    expect(nodeRow?.status).toBe('active')
    expect(nodeRow?.actualOutbound).toBe('DIRECT')
    expect(nodeRow?.pids).toEqual([103, 105])
  })
})
