import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import iconv from 'iconv-lite'
import { decodeText, decompressBody, getCharsetFromContentType, getTransportOptions, httpGet, httpGetBuffer } from '../../node/source/http'

// 这些用例用本机 127.0.0.1 的临时 HTTP server 测底层 httpGet；SSRF 守卫默认拦内网，测试显式 allowPrivate。
const httpGetLocal = (url: string, options: any = {}) => httpGet(url, { allowPrivate: true, ...options })
const httpGetBufferLocal = (url: string, options: any = {}) => httpGetBuffer(url, { allowPrivate: true, ...options })

describe('getCharsetFromContentType', () => {
  it('extracts charset case-insensitively, with or without quotes', () => {
    expect(getCharsetFromContentType('text/html; charset=UTF-8')).toBe('utf-8')
    expect(getCharsetFromContentType("text/html; charset='gbk'")).toBe('gbk')
    expect(getCharsetFromContentType('text/html')).toBe('')
    expect(getCharsetFromContentType(undefined)).toBe('')
  })
})

describe('decodeText', () => {
  it('prefers the charset from Content-Type (gbk support)', () => {
    const buf = iconv.encode('中文目录测试', 'gbk')
    expect(decodeText(buf, 'text/html; charset=gbk')).toBe('中文目录测试')
  })

  it('falls back to jschardet for gbk when no charset is given', () => {
    const text = '中文目录测试，第一章 初入江湖，第二章 风起云涌，第三章 小试牛刀。'.repeat(3)
    expect(decodeText(iconv.encode(text, 'gbk'))).toContain('第一章 初入江湖')
  })

  it('decodes plain UTF-8 and returns empty string for an empty buffer', () => {
    expect(decodeText(Buffer.from('hello 你好', 'utf-8'))).toBe('hello 你好')
    expect(decodeText(Buffer.alloc(0))).toBe('')
  })
})

describe('decompressBody', () => {
  it('gunzips gzip bodies', () => {
    const gz = gzipSync(Buffer.from('目录内容', 'utf-8'))
    expect(decompressBody(gz, 'gzip').toString('utf-8')).toBe('目录内容')
  })

  it('returns the buffer unchanged when there is no encoding or it cannot decompress', () => {
    const buf = Buffer.from('abc')
    expect(decompressBody(buf, undefined)).toBe(buf)
    expect(decompressBody(buf, 'gzip')).toBe(buf)
  })
})

describe('getTransportOptions', () => {
  it('defaults to the original tolerant behavior: insecureHTTPParser on, TLS verification off', () => {
    expect(getTransportOptions()).toEqual({ insecureHTTPParser: true, rejectUnauthorized: false })
    expect(getTransportOptions({ insecureHTTPParser: false, strictSSL: true })).toEqual({
      insecureHTTPParser: false,
      rejectUnauthorized: true,
    })
  })
})

describe('httpGet (local node:http server)', () => {
  let server: Server
  let base = ''

  beforeAll(async () => {
    server = createServer((req, res) => {
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
      if (pathname === '/hello') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('hello 你好')
      } else if (pathname === '/redirect') {
        res.writeHead(302, { Location: '/hello' })
        res.end()
      } else if (pathname === '/gzip') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Encoding': 'gzip' })
        res.end(gzipSync(Buffer.from('gzip 内容', 'utf-8')))
      } else if (pathname === '/gbk') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=gbk' })
        res.end(iconv.encode('中文目录', 'gbk'))
      } else if (pathname === '/missing') {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('not found')
      } else if (pathname === '/img') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from([137, 80, 78, 71, 0, 255]))
      } else {
        res.writeHead(500)
        res.end()
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  })

  it('GETs a page: status / text / finalUrl', async () => {
    expect(await httpGetLocal(`${base}/hello`)).toEqual({
      ok: true,
      status: 200,
      text: 'hello 你好',
      finalUrl: `${base}/hello`,
    })
  })

  it('follows a 3xx redirect and reports the final URL', async () => {
    const res = await httpGetLocal(`${base}/redirect`)
    expect(res).toMatchObject({ ok: true, status: 200, text: 'hello 你好', finalUrl: `${base}/hello` })
  })

  it('decompresses a gzip response body', async () => {
    const res = await httpGetLocal(`${base}/gzip`)
    expect(res).toMatchObject({ ok: true, status: 200, text: 'gzip 内容' })
  })

  it('decodes the charset from Content-Type (gbk)', async () => {
    const res = await httpGetLocal(`${base}/gbk`)
    expect(res.text).toBe('中文目录')
  })

  it('returns ok:false for a non-2xx response', async () => {
    expect(await httpGetLocal(`${base}/missing`)).toMatchObject({ ok: false, status: 404 })
  })

  it('httpGetBuffer returns raw bytes unchanged (binary images)', async () => {
    const res = await httpGetBufferLocal(`${base}/img`)
    expect(res.ok).toBe(true)
    expect(res.status).toBe(200)
    expect([...res.buf]).toEqual([137, 80, 78, 71, 0, 255])
  })

  it('returns {ok:false,status:0} for a network error', async () => {
    const probe = createNetServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>((resolve, reject) => probe.close((err) => (err ? reject(err) : resolve())))
    expect(await httpGetLocal(`http://127.0.0.1:${port}/`)).toMatchObject({ ok: false, status: 0, text: '' })
  })

  it('tolerates a malformed (folded) response header by default, fails when insecureHTTPParser:false', async () => {
    const rawServer = createNetServer((socket) => {
      socket.once('data', () => {
        socket.write(
          'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 2\r\nX-Fold: first\r\n second\r\nConnection: close\r\n\r\nok',
        )
      })
    })
    await new Promise<void>((resolve) => rawServer.listen(0, '127.0.0.1', resolve))
    const port = (rawServer.address() as AddressInfo).port
    try {
    const tolerant = await httpGetLocal(`http://127.0.0.1:${port}/`)
      expect(tolerant).toMatchObject({ ok: true, status: 200, text: 'ok' })
    const strict = await httpGetLocal(`http://127.0.0.1:${port}/`, { insecureHTTPParser: false })
      expect(strict.ok).toBe(false)
      expect(strict.status).toBe(0)
    } finally {
      await new Promise<void>((resolve, reject) => rawServer.close((err) => (err ? reject(err) : resolve())))
    }
  })
})
