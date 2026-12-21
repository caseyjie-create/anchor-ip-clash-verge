import { describe, expect, it } from 'vitest'

import { parseProxyEndpointString } from './parse-proxy-string'

describe('parseProxyEndpointString', () => {
  it('parses host:port:user:pass format', () => {
    expect(
      parseProxyEndpointString('104.222.58.14:8443:cliproxy_us9:k9m2p8q4'),
    ).toEqual({
      server: '104.222.58.14',
      port: 8443,
      username: 'cliproxy_us9',
      password: 'k9m2p8q4',
    })
  })

  it('parses socks5 URI with credentials', () => {
    expect(
      parseProxyEndpointString('socks5://user%401:p%3Ass@198.23.214.88:20880'),
    ).toEqual({
      proxyType: 'socks5',
      server: '198.23.214.88',
      port: 20880,
      username: 'user@1',
      password: 'p:ss',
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
