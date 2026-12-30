// 墨玉 · 在线书源：最小 HTTP 客户端（node:http / node:https）
// 只做在线书源抓取需要的部分 —— GET（可带 method/body）、
// 3xx 重定向、超时、gzip/deflate/br 解压、字符集识别（Content-Type → jschardet → utf-8/gbk 兜底）。
// 后续 Task 的正文/图片下载可以复用同一入口。
import { request as httpRequest, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import iconv from 'iconv-lite'
import jschardet from 'jschardet'
import { assertPublicHttpUrl } from './netGuard'

export interface HttpGetOptions {
  /** 请求头（不区分大小写由 Node 处理） */
  headers?: Record<string, string>
  /** 超时毫秒（默认 10000） */
  timeout?: number
  /** 默认 GET（传了 body 也可是 POST） */
  method?: string
  /** 请求体（字符串） */
  body?: string
  /** 最多跟随几次 3xx 重定向（默认 5） */
  maxRedirects?: number
  /**
   * Node 宽松响应头解析（默认 true）。原版 servicesRequest 未指定时默认开启，
   * 用来容忍第三方小说站不规范的响应头（如行首空格的 obs-fold）。
   */
  insecureHTTPParser?: boolean
  /** TLS 证书校验：true=校验，false=跳过（默认 false，对齐原版目录请求的 strictSSL:false） */
  strictSSL?: boolean
  /** 仅受信任的本地服务（如 Legado 同步 / 单测本地 server）设为 true；书源抓取永远不要传 */
  allowPrivate?: boolean
}

export interface HttpResponse {
  ok: boolean
  status: number
  text: string
  finalUrl: string
}

const DEFAULT_TIMEOUT = 10_000
const DEFAULT_MAX_REDIRECTS = 5
export const HTTP_MAX_RESPONSE_BYTES = 8 * 1024 * 1024
export const HTTP_MAX_CONCURRENCY = 8

/** 从 Content-Type 里取 charset（大小写不敏感；没有就返回 ''）。 */
export function getCharsetFromContentType(contentType?: string): string {
  if (!contentType) return ''
  const m = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType)
  return m ? m[1].trim().toLowerCase() : ''
}

/** 按 Content-Encoding 解压响应体（gzip / deflate / br）；解压失败按原样返回。 */
export function decompressBody(buf: Buffer, contentEncoding?: string | string[]): Buffer {
  const enc = String(Array.isArray(contentEncoding) ? contentEncoding[0] : contentEncoding || '').toLowerCase()
  if (!enc) return buf
  try {
    if (enc.includes('gzip')) return gunzipSync(buf)
    if (enc.includes('deflate')) return inflateSync(buf)
    if (enc.includes('br')) return brotliDecompressSync(buf)
  } catch {
    // 服务器标了编码但实际不是压缩数据：按原样当文本处理
  }
  return buf
}

/**
 * 响应 Buffer → 文本。
 * 1) Content-Type 带 charset 优先（如 gbk / gb2312 / utf-8）；
 * 2) 否则 jschardet 探测，置信度 >= 0.6 且不是 ascii 时采信；
 * 3) 否则 utf-8 解码；若出现两个以上 U+FFFD（乱码）再按 gbk 解一遍（原版 getOkText 的兜底）。
 */
export function decodeText(buf: Buffer, contentType?: string): string {
  if (!buf || buf.length <= 0) return ''
  const charset = getCharsetFromContentType(contentType)
  if (charset) {
    try {
      return iconv.decode(buf, charset)
    } catch {
      // 未知 charset：继续走探测
    }
  }
  try {
    const detected = jschardet.detect(buf)
    if (detected?.encoding && (detected.confidence ?? 0) >= 0.6 && String(detected.encoding).toLowerCase() !== 'ascii') {
      return iconv.decode(buf, detected.encoding)
    }
  } catch {
    // 探测失败：走 utf-8/gbk 兜底
  }
  const str = iconv.decode(buf, 'utf-8')
  const first = str.indexOf('\uFFFD')
  if (first !== -1 && str.indexOf('\uFFFD', first + 1) !== -1) return iconv.decode(buf, 'gbk')
  return str
}

interface RawResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  buf: Buffer
}

/**
 * HttpGetOptions 的两个容错开关 → node http(s).request 的选项。
 * 默认值对齐原版行为：insecureHTTPParser 默认 true（servicesRequest），strictSSL 默认 false（目录请求）。
 */
export function getTransportOptions(options: HttpGetOptions = {}): {
  insecureHTTPParser: boolean
  rejectUnauthorized: boolean
} {
  return {
    insecureHTTPParser: options.insecureHTTPParser !== false,
    rejectUnauthorized: options.strictSSL === true,
  }
}

function requestOnce(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  timeout: number,
  insecureHTTPParser: boolean,
  rejectUnauthorized: boolean,
  allowPrivate: boolean = false,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      reject(new Error('无效的 URL: ' + url))
      return
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      reject(new Error('不支持的协议: ' + u.protocol))
      return
    }
    if (!allowPrivate) {
      try {
        assertPublicHttpUrl(url)
      } catch (e: any) {
        reject(e)
        return
      }
    }
    // node:http 的 RequestOptions 类型没有 rejectUnauthorized（node:https 才有）：交叉补上。
    const requestOptions: RequestOptions & { rejectUnauthorized?: boolean } = { method, headers, insecureHTTPParser }
    if (u.protocol === 'https:') requestOptions.rejectUnauthorized = rejectUnauthorized
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(u, requestOptions, (res) => {
      const chunks: Buffer[] = []
      let total = 0
      res.on('data', (chunk: Buffer | string) => {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += b.length
        if (total > HTTP_MAX_RESPONSE_BYTES) {
          res.destroy(new Error('响应过大（超过 ' + HTTP_MAX_RESPONSE_BYTES + ' 字节）'))
          return
        }
        chunks.push(b)
      })
      res.on('end', () => {
        resolve({ status: res.statusCode || 0, headers: res.headers, buf: Buffer.concat(chunks) })
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    if (timeout > 0) {
      req.setTimeout(timeout, () => {
        req.destroy(new Error('请求超时: ' + timeout + 'ms'))
      })
    }
    if (body !== undefined) req.write(body)
    req.end()
  })
}

interface HttpRawResult {
  ok: boolean
  status: number
  buf: Buffer
  contentType?: string
  finalUrl: string
}

/** httpGet / httpGetBuffer 共用：GET（可 method/body）→ 3xx 重定向 → 超时的请求循环。 */
let activeHttp = 0
const httpWaiters: Array<() => void> = []
function acquireHttpSlot(): Promise<void> {
  if (activeHttp < HTTP_MAX_CONCURRENCY) {
    activeHttp++
    return Promise.resolve()
  }
  return new Promise((resolve) => httpWaiters.push(() => { activeHttp++; resolve() }))
}
function releaseHttpSlot(): void {
  activeHttp--
  const next = httpWaiters.shift()
  if (next) next()
}

async function httpRequestRaw(url: string, options: HttpGetOptions = {}): Promise<HttpRawResult> {
  await acquireHttpSlot()
  try {
    return await httpRequestRawInner(url, options)
  } finally {
    releaseHttpSlot()
  }
}

async function httpRequestRawInner(url: string, options: HttpGetOptions = {}): Promise<HttpRawResult> {
  let currentUrl = String(url ?? '').trim()
  let method = String(options.method || 'GET').toUpperCase()
  let body = options.body
  const maxRedirects = options.maxRedirects === undefined ? DEFAULT_MAX_REDIRECTS : options.maxRedirects
  const timeout = options.timeout === undefined ? DEFAULT_TIMEOUT : options.timeout
  const headers = options.headers || {}
  // 原版 servicesRequest 默认 insecureHTTPParser:true；目录请求还传了 strictSSL:false。
  const { insecureHTTPParser, rejectUnauthorized } = getTransportOptions(options)

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let raw: RawResponse
    try {
      raw = await requestOnce(currentUrl, method, headers, body, timeout, insecureHTTPParser, rejectUnauthorized, options.allowPrivate === true)
    } catch {
      return { ok: false, status: 0, buf: Buffer.alloc(0), finalUrl: currentUrl }
    }

    if (raw.status >= 300 && raw.status < 400 && raw.headers.location) {
      const location = Array.isArray(raw.headers.location) ? raw.headers.location[0] : raw.headers.location
      let nextUrl = ''
      try {
        nextUrl = new URL(location, currentUrl).href
      } catch {
        nextUrl = ''
      }
      if (!nextUrl || hop === maxRedirects) {
        return { ok: false, status: raw.status, buf: Buffer.alloc(0), finalUrl: currentUrl }
      }
      if (raw.status === 301 || raw.status === 302 || raw.status === 303) {
        method = 'GET'
        body = undefined
      }
      currentUrl = nextUrl
      continue
    }

    const buf = decompressBody(raw.buf, raw.headers['content-encoding'])
    const contentType = Array.isArray(raw.headers['content-type'])
      ? raw.headers['content-type'][0]
      : raw.headers['content-type']
    return { ok: raw.status >= 200 && raw.status < 300, status: raw.status, buf, contentType, finalUrl: currentUrl }
  }

  return { ok: false, status: 0, buf: Buffer.alloc(0), finalUrl: currentUrl }
}

/**
 * 发一个 HTTP(S) GET（可带 method/body 变成 POST）→ `{ok, status, text, finalUrl}`。
 * 3xx 的 Location 会继续跟（相对地址按当前 URL 解析，301/302/303 转 GET）；网络错误不抛，
 * 返回 `{ok:false,status:0,text:'',finalUrl}`（调用方按失败处理即可）。
 */
export async function httpGet(url: string, options: HttpGetOptions = {}): Promise<HttpResponse> {
  const raw = await httpRequestRaw(url, options)
  return { ok: raw.ok, status: raw.status, text: decodeText(raw.buf, raw.contentType), finalUrl: raw.finalUrl }
}

export interface HttpBufferResponse {
  ok: boolean
  status: number
  buf: Buffer
  finalUrl: string
}

/**
 * 同 httpGet，但返回原始字节（不经过 decodeText）—— 二进制响应下载用（仅 node 内部使用，不直接暴露给渲染层）。
 */
export async function httpGetBuffer(url: string, options: HttpGetOptions = {}): Promise<HttpBufferResponse> {
  const raw = await httpRequestRaw(url, options)
  return { ok: raw.ok, status: raw.status, buf: raw.buf, finalUrl: raw.finalUrl }
}
