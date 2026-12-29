import { describe, expect, it } from 'vitest'
import { isPrivateHost, assertPublicHttpUrl } from '../../node/source/netGuard'
import { runSandboxExpression, runSandboxFunctionBody } from '../../node/source/exprSandbox'

describe('netGuard: 阻止书源访问内网/本机', () => {
  it('blocks localhost / 127.0.0.1 / private IPv4 / IPv6 / file:', () => {
    for (const u of [
      'http://localhost:8080/x',
      'http://127.0.0.1/',
      'http://10.0.0.1/',
      'http://192.168.1.1/',
      'http://172.16.0.1/',
      'http://169.254.169.254/',
      'http://[::1]/',
      'file:///C:/Windows/win.ini',
    ]) {
      expect(() => assertPublicHttpUrl(u), u).toThrow()
    }
    expect(() => assertPublicHttpUrl('https://example.com/')).not.toThrow()
    expect(isPrivateHost('example.com')).toBe(false)
  })
})

describe('exprSandbox: vm 沙箱', () => {
  it('does not expose process / require / module', () => {
    expect(runSandboxExpression("typeof process + ',' + typeof require + ',' + typeof module")).toBe('undefined,undefined,undefined')
  })

  it('evaluates expressions and function bodies', () => {
    expect(runSandboxExpression('1 + 1')).toBe(2)
    expect(runSandboxFunctionBody("return book_id.split('_')[1]", ['book_id'], ['a_123'])).toBe('123')
  })

  it('times out infinite loops', () => {
    expect(() => runSandboxFunctionBody('while (true) {}', [], [], 50)).toThrow(/timed out|Script execution/i)
  })
})
