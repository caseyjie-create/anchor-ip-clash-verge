import { describe, expect, it } from 'vitest'

import { parseProxyEndpointString } from './parse-proxy-string'

describe('parseProxyEndpointString', () => {
  it('parses host:port:user:pass format', () => {
    expect(
      parseProxyEndpointString('192.0.2.24:8443:sample-isp:example-pass'),
    ).toEqual({
      server: '192.0.2.24',
      port: 8443,
      username: 'sample-isp',
      password: 'example-pass',
    })
  })

  it('parses socks5 URI with credentials', () => {
    expect(
      parseProxyEndpointString('socks5://demo%40x:a%3Abc@198.51.100.18:20880'),
    ).toEqual({
      proxyType: 'socks5',
      server: '198.51.100.18',
      port: 20880,
      username: 'demo@x',
      password: 'a:bc',
    })
  })

  it('parses http URI without credentials', () => {
    expect(parseProxyEndpointString('http://isp.example.com:8080')).toEqual({
      proxyType: 'http',
      server: 'isp.example.com',
      port: 8080,
      username: undefined,
      password: undefined,
    })
  })

  it('rejects malformed or out-of-range ports', () => {
    expect(parseProxyEndpointString('')).toBeNull()
    expect(parseProxyEndpointString('1.2.3.4:99999')).toBeNull()
    expect(parseProxyEndpointString('not-a-proxy')).toBeNull()
  })
})
