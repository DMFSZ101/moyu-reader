// 墨玉 · Legado JS 书源
// 规范参照 Legado Tauri「书源文件结构」：一个 .js 文件 = 头部 // @name/@url 元数据 +
// 核心函数 search(keyword,page) / bookInfo(bookUrl) / chapterList(tocUrl) /
// chapterContent(chapterUrl) / explore(page,category)。
//
// 执行模型（2026-12-17 复审后）：每次调用在独立的 worker_threads Worker 里跑（resourceLimits 限内存，
// 超时统一 worker.terminate()，连 async 死循环也能打断）；Worker 内再建 node:vm 上下文跑用户脚本，
// 只注入 fetch/Headers/... 与 legado.* 宿主 API，codeGeneration 关掉字符串 eval。
//
// ⚠ 实话实说：Node 官方文档明说 node:vm 不是安全边界，worker_threads 也不是安全沙箱。
// 这里防的是误触和失控（死循环可终止 / 内存有上限），不是对抗恶意代码的边界 ——
// 因此只从用户自己挑选的本地 .js 文件加载书源（不加载远程 URL），不要加载来源不明的脚本。
import { Worker, MessageChannel } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import * as cheerio from 'cheerio'
import iconv from 'iconv-lite'
import type { BookSource, SearchResultItem } from '../../src/shared/source-types'
import type { ChapterItem } from '../../src/shared/types'
import { httpGet, type HttpGetOptions, type HttpResponse } from './http'
import {
  isLegadoJsSource,
  legadoScriptToSource,
  parseLegadoMeta,
  LEGADO_JS_SOURCE_TYPE,
} from '../../src/shared/legado-meta'

export { isLegadoJsSource, legadoScriptToSource, parseLegadoMeta, LEGADO_JS_SOURCE_TYPE }

/** 一段 Legado JS 脚本（单次函数调用）的默认执行超时（毫秒）。 */
export const DEFAULT_LEGADO_TIMEOUT = 15_000
/** legado.http.* 默认请求超时（毫秒）。 */
const LEGADO_HTTP_TIMEOUT = 10_000
const LEGADO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** Legado JS 书源 Worker 执行的可注入依赖（测试用 mock 替身）。 */
export interface LegadoRunDeps {
  /** legado.http.get/post 的底层实现（默认 httpGet）；测试可注入 */
  get?: (url: string, options?: HttpGetOptions) => Promise<HttpResponse>
  /** 单次调用超时（毫秒；默认 source.time_out，其次 DEFAULT_LEGADO_TIMEOUT）；超时直接 terminate Worker */
  timeout?: number
  /** legado.log 的输出回调（默认丢弃） */
  onLog?: (message: string) => void
}

/** Legado `BookItem`（bookInfo 的返回，可直接是原文对象）。 */
export interface LegadoBookInfo {
  name?: string
  bookUrl?: string
  tocUrl?: string
  author?: string
  coverUrl?: unknown
  intro?: string
  latestChapter?: string
  latestChapterUrl?: string
  wordCount?: string
  chapterCount?: number
  updateTime?: string
  status?: string
  kind?: string
  [key: string]: unknown
}

/** fetchOnlineMenus / fetchOnlineChapter 只用到 book 的这几个字段（Book 可直接传入）。 */
export interface LegadoBookLike {
  path?: string
  source?: BookSource
  progress?: number
  name?: string
  book_id?: string
}

function str(v: unknown): string {
  if (v === null || v === undefined) return ''
  return String(v).trim()
}

/** 封面兼容字符串或 `{ url, referer, ... }` 对象（Legado BookItem.coverUrl 两种都支持）。 */
function pickCover(v: unknown): string {
  if (typeof v === 'string') return v.trim()
  if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).url === 'string') {
    return String((v as Record<string, unknown>).url).trim()
  }
  return ''
}

function resolveLegadoUrl(url: string, source: BookSource): string {
  if (!url) return ''
  if (/^https?:\/\//i.test(url)) return url
  const base = String(source?.source_url || '')
  if (!base) return url
  try {
    return new URL(url, base).href
  } catch {
    return url
  }
}

function toArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (v && typeof v === 'object' && typeof (v as ArrayLike<unknown>).length === 'number') {
    try {
      return Array.from(v as ArrayLike<unknown>)
    } catch {
      return []
    }
  }
  return []
}

/**
 * Legado BookItem → SearchResultItem（跨源搜索结果统一结构）。
 * 字段名兼容：bookUrl / url，coverUrl（字符串或 {url}）/ cover，
 * latestChapter / lastChapter / updateTime → newest，intro / kind → remark。
 */
export function normalizeLegadoBookItem(item: unknown, source: BookSource): SearchResultItem | null {
  if (!item || typeof item !== 'object') return null
  const it = item as Record<string, unknown>
  const name = str(it.name ?? it.title)
  const rawUrl = str(it.bookUrl ?? it.url ?? it.link)
  if (!name || !rawUrl) return null
  const url = resolveLegadoUrl(rawUrl, source)
  const cover = pickCover(it.coverUrl ?? it.cover)
  const newest = str(it.latestChapter ?? it.lastChapter ?? it.updateTime)
  const remark = str(it.intro ?? it.kind)

  const out: SearchResultItem = {
    source: source.source_name,
    name,
    author: str(it.author),
    newest,
    remark,
    url,
    isAdd: false,
    sourceSnapshot: source,
  }
  if (cover) out.cover = cover
  const bookId = str(it.bookId ?? it.book_id)
  if (bookId) out.book_id = bookId
  return out
}

/** Legado ChapterInfo[] → ChapterItem[]（index 按顺序 0..n-1；可选 isCur；相对 URL 按 source_url 解析）。 */
export function normalizeLegadoChapterList(raw: unknown, progress?: number, source?: BookSource): ChapterItem[] | null {
  const list = toArray(raw)
  const out: ChapterItem[] = []
  for (const one of list) {
    let name = ''
    let url = ''
    if (typeof one === 'string') {
      url = one.trim()
    } else if (one && typeof one === 'object') {
      const it = one as Record<string, unknown>
      name = str(it.name ?? it.title)
      url = str(it.url ?? it.link)
    }
    if (!url) continue
    if (source) url = resolveLegadoUrl(url, source)
    const index = out.length
    const item: ChapterItem = { name: name || '第' + (index + 1) + '章', url, index }
    if (typeof progress === 'number') item.isCur = progress === index
    out.push(item)
  }
  return out.length ? out : null
}

/** 正文文本统一成阅读器习惯：每段 trim 后加 3 个空格前缀、段尾换行（同 parseChapterContent）。 */
export function formatLegadoContent(text: string): string {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return ''
  const paragraphs = normalized
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean)
  let out = ''
  for (const p of paragraphs) out += '   ' + p + '\n'
  return out + '\n'
}

// ─────────────────────────── legado.dom（cheerio 实现）───────────────────────────

interface DomEntry {
  $?: any
  sel?: any
}

function createLegadoDom() {
  const store = new Map<string, DomEntry>()
  let seq = 0

  const add = (entry: DomEntry): string => {
    const id = 'ld' + ++seq
    store.set(id, entry)
    return id
  }
  const entryOf = (handle: unknown): DomEntry | null => store.get(String(handle ?? '')) ?? null

  const query = (handle: unknown, selector: unknown): any | null => {
    const e = entryOf(handle)
    if (!e) return null
    try {
      if (e.$) return e.$(String(selector))
      return e.sel.find(String(selector))
    } catch {
      return null
    }
  }

  const select = (handle: unknown, selector: unknown): string | null => {
    const sel = query(handle, selector)
    if (!sel || sel.length === 0) return null
    return add({ sel: sel.eq(0) })
  }

  const selectAll = (handle: unknown, selector: unknown): string[] => {
    const sel = query(handle, selector)
    if (!sel) return []
    const ids: string[] = []
    for (let i = 0; i < sel.length; i++) ids.push(add({ sel: sel.eq(i) }))
    return ids
  }

  const text = (handle: unknown): string => {
    const e = entryOf(handle)
    if (!e) return ''
    try {
      if (e.sel) return String(e.sel.text() ?? '').trim()
      return String(e.$.root().text() ?? '').trim()
    } catch {
      return ''
    }
  }

  const html = (handle: unknown): string => {
    const e = entryOf(handle)
    if (!e) return ''
    try {
      if (e.sel) return String(e.sel.html() ?? '')
      return String(e.$.html() ?? '')
    } catch {
      return ''
    }
  }

  const attr = (handle: unknown, name: unknown): string | null => {
    const e = entryOf(handle)
    if (!e || !e.sel) return null
    const v = e.sel.attr(String(name))
    return v === undefined ? null : String(v)
  }

  const selectText = (handle: unknown, selector: unknown): string | null => {
    const sel = query(handle, selector)
    if (!sel || sel.length === 0) return null
    return String(sel.eq(0).text() ?? '').trim()
  }

  const selectAttr = (handle: unknown, selector: unknown, name: unknown): string | null => {
    const sel = query(handle, selector)
    if (!sel || sel.length === 0) return null
    const v = sel.eq(0).attr(String(name))
    return v === undefined ? null : String(v)
  }

  const selectAllTexts = (handle: unknown, selector: unknown): string[] => {
    const sel = query(handle, selector)
    const out: string[] = []
    if (!sel) return out
    for (let i = 0; i < sel.length; i++) out.push(String(sel.eq(i).text() ?? '').trim())
    return out
  }

  const selectAllAttrs = (handle: unknown, selector: unknown, name: unknown): string[] => {
    const sel = query(handle, selector)
    const out: string[] = []
    if (!sel) return out
    for (let i = 0; i < sel.length; i++) out.push(String(sel.eq(i).attr(String(name)) ?? ''))
    return out
  }

  const selectAllOuterHtmls = (handle: unknown, selector: unknown): string[] => {
    const sel = query(handle, selector)
    const out: string[] = []
    if (!sel) return out
    for (let i = 0; i < sel.length; i++) out.push(String(sel.eq(i).toString() ?? ''))
    return out
  }

  const remove = (handle: unknown, selector: unknown): string => {
    const e = entryOf(handle)
    if (!e) return ''
    try {
      if (e.$) {
        e.$(String(selector)).remove()
        return String(e.$.html() ?? '')
      }
      e.sel.find(String(selector)).remove()
      return String(e.sel.html() ?? '')
    } catch {
      return ''
    }
  }

  const selectByText = (handle: unknown, needle: unknown): string | null => {
    const e = entryOf(handle)
    if (!e) return null
    const wanted = String(needle ?? '')
    try {
      const all = e.$ ? e.$.root().find('*') : e.sel.find('*')
      for (let i = 0; i < all.length; i++) {
        const one = all.eq(i)
        if (String(one.text() ?? '').trim().includes(wanted)) return add({ sel: one })
      }
    } catch {
      // ignore
    }
    return null
  }

  const free = (handle: unknown): void => {
    store.delete(String(handle ?? ''))
  }

  const parse = (source: unknown): string => {
    const $ = cheerio.load(String(source ?? ''))
    return add({ $ })
  }

  return {
    parse,
    free,
    select,
    selectAll,
    text,
    html,
    attr,
    selectText,
    selectAttr,
    selectAllTexts,
    selectAllAttrs,
    selectAllOuterHtmls,
    selectByText,
    remove,
  }
}

// ─────────────────────────── Worker 隔离执行（worker_threads）───────────────────────────

const LEGADO_FN_NAMES = ['search', 'bookInfo', 'chapterList', 'chapterContent', 'explore'] as const

export interface LegadoSandbox {
  has(name: string): boolean
  call(name: string, args: unknown[]): Promise<unknown>
  dispose(): void
}

/** worker 的资源上限（内存 / 栈）；超了 Node 会报 ERR_WORKER_OUT_OF_MEMORY。 */
const LEGADO_WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 128,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 8,
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function bodyToString(body: unknown): string | undefined {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return body
  try {
    const text = String(body)
    if (text && text !== '[object Object]') return text
    return JSON.stringify(body)
  } catch {
    return String(body)
  }
}

/**
 * worker_threads 的 worker 主体。用 Function.prototype.toString() 序列化成字符串，
 * new Worker(code, { eval: true, workerData }) 启动 —— 不能引用模块作用域的东西
 * （只能用 workerData 和 require 拿到的 node 内建），也只写 Node 18 原生支持的 JS。
 *
 * 在 worker 里建 node:vm 上下文跑脚本；legado.dom / urlEncodeCharset 的同步调用经 MessagePort
 * 交给主线程（主线程照旧用 cheerio 实现，worker 用 Atomics.wait 等回复）；legado.http.* 的
 * 异步请求也转给主线程（用 httpGet / 测试注入的 get）。最后删掉 worker 全局的 process/require，
 * 让 vm 里 host-realm 函数构造器逃逸出来也够不到 Node 能力。
 */
function legadoWorkerMain(): void {
  const wt: any = require('node:worker_threads')
  const vm: any = require('node:vm')
  const parentPort: any = wt.parentPort
  const data: any = wt.workerData
  const domPort: any = data.domPort
  const signal = new Int32Array(data.signal)

  let syncSeq = 0
  function syncCall(method: string, args: any[]): any {
    const id = ++syncSeq
    domPort.postMessage({ kind: 'sync', id: id, method: method, args: args })
    let seen = Atomics.load(signal, 0)
    for (;;) {
      const got = wt.receiveMessageOnPort(domPort)
      if (got) {
        const m: any = got.message
        if (m && m.kind === 'sync-reply' && m.id === id) {
          if (m.ok) return m.value
          throw new Error(m.error || 'legado.' + method + ' 失败')
        }
      }
      Atomics.wait(signal, 0, seen, 100)
      seen = Atomics.load(signal, 0)
    }
  }

  let httpSeq = 0
  const httpPending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  function httpCall(method: string, args: any[]): Promise<any> {
    try { assertPublicUrl(args[0]) } catch (e: any) { return Promise.reject(e) }
    return new Promise(function (resolve: any, reject: any) {
      const id = ++httpSeq
      httpPending.set(id, { resolve: resolve, reject: reject })
      parentPort.postMessage({ kind: 'http', id: id, method: method, args: args })
    })
  }

  const log = function (...args: any[]): void {
    let text = ''
    try {
      text = args.map(function (x: any) { return String(x) }).join(' ')
    } catch (e) {
      text = ''
    }
    parentPort.postMessage({ kind: 'log', text: text })
  }

  const dom = {
    parse: function (s: any) { return syncCall('dom.parse', [s]) },
    free: function (h: any) { syncCall('dom.free', [h]) },
    select: function (h: any, s: any) { return syncCall('dom.select', [h, s]) },
    selectAll: function (h: any, s: any) { return syncCall('dom.selectAll', [h, s]) },
    text: function (h: any) { return syncCall('dom.text', [h]) },
    html: function (h: any) { return syncCall('dom.html', [h]) },
    attr: function (h: any, n: any) { return syncCall('dom.attr', [h, n]) },
    selectText: function (h: any, s: any) { return syncCall('dom.selectText', [h, s]) },
    selectAttr: function (h: any, s: any, n: any) { return syncCall('dom.selectAttr', [h, s, n]) },
    selectAllTexts: function (h: any, s: any) { return syncCall('dom.selectAllTexts', [h, s]) },
    selectAllAttrs: function (h: any, s: any, n: any) { return syncCall('dom.selectAllAttrs', [h, s, n]) },
    selectAllOuterHtmls: function (h: any, s: any) { return syncCall('dom.selectAllOuterHtmls', [h, s]) },
    selectByText: function (h: any, t: any) { return syncCall('dom.selectByText', [h, t]) },
    remove: function (h: any, s: any) { return syncCall('dom.remove', [h, s]) },
  }

  function assertPublicUrl(input: any): void {
    let u: URL
    try { u = new URL(typeof input === 'string' ? input : String(input && input.url ? input.url : input)) } catch { throw new Error('无效的 URL') }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('不允许的协议: ' + u.protocol)
    const h = String(u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1' || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(h)) throw new Error('不允许访问本机/内网地址: ' + h)
  }
  const guardedFetch = async function (input: any, init?: any) {
    assertPublicUrl(input)
    return (globalThis as any).fetch(input, init)
  }
  const sandbox: any = {
    fetch: guardedFetch,
    Headers: (globalThis as any).Headers,
    Request: (globalThis as any).Request,
    Response: (globalThis as any).Response,
    URLSearchParams: (globalThis as any).URLSearchParams,
    FormData: (globalThis as any).FormData,
    URL: (globalThis as any).URL,
    TextEncoder: (globalThis as any).TextEncoder,
    TextDecoder: (globalThis as any).TextDecoder,
    atob: (globalThis as any).atob,
    btoa: (globalThis as any).btoa,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    console: { log: log, warn: log, error: log },
    legado: {
      http: {
        get: function (url: any, headersOrOptions?: any) { return httpCall('get', [url, headersOrOptions]) },
        post: function (url: any, body?: any, headers?: any) { return httpCall('post', [url, body, headers]) },
        fetch: function (input: any, init?: any) { return guardedFetch(input, init) },
      },
      dom: dom,
      log: log,
      urlEncodeCharset: function (input: any, charset: any) { return syncCall('urlEncodeCharset', [input, charset]) },
      sleep: function (ms: any) { return new Promise(function (resolve: any) { setTimeout(resolve, Number(ms) || 0) }) },
    },
  }

  const context = vm.createContext(sandbox, {
    name: 'moyu-legado-js',
    codeGeneration: { strings: false, wasm: false },
  })

  // 删掉 worker 全局的 process / require / module 等：vm 里 host-realm 的函数构造器
  // （legado.log.constructor('return process')）拿到的是 worker 的 Function，逃逸到的是
  // worker 全局 —— 这里先删掉，就够不到 Node 能力了。
  try {
    delete (globalThis as any).process
    delete (globalThis as any).require
    delete (globalThis as any).module
    delete (globalThis as any).exports
    delete (globalThis as any).__filename
    delete (globalThis as any).__dirname
  } catch (e) {
    // ignore
  }

  try {
    new vm.Script(data.scriptText, { filename: data.filename }).runInContext(context, { timeout: data.timeout })
  } catch (e: any) {
    parentPort.postMessage({ kind: 'init-error', error: String(e && e.message ? e.message : e) })
    return
  }

  const fnNames: string[] = data.fnNames
  const probe = '({ ' + fnNames.map(function (n: string) {
    return JSON.stringify(n) + ': typeof ' + n + " === 'function'"
  }).join(', ') + ' })'
  const flags: Record<string, boolean> = {}
  try {
    const got: any = vm.runInContext(probe, context, { timeout: data.timeout })
    for (const n of fnNames) flags[n] = got[n] === true
  } catch (e) {
    // flags 全 false
  }
  parentPort.postMessage({ kind: 'ready', flags: flags })

  function handleCall(id: any, name: any, args: any): void {
    if (typeof name !== 'string' || fnNames.indexOf(name) < 0) {
      parentPort.postMessage({ kind: 'call-result', id: id, ok: false, error: 'Legado JS 书源缺少函数: ' + name })
      return
    }
    const code =
      '(async () => { ' +
      'const __fn = (typeof ' + name + " === 'function' ? " + name + ' : globalThis[' + JSON.stringify(name) + ']); ' +
      "if (typeof __fn !== 'function') throw new Error(" + JSON.stringify('Legado JS 书源缺少函数: ' + name) + '); ' +
      'return await __fn(...' + JSON.stringify(args) + '); })()'
    let p: any
    try {
      p = vm.runInContext(code, context, { timeout: data.timeout })
    } catch (e: any) {
      parentPort.postMessage({ kind: 'call-result', id: id, ok: false, error: String(e && e.message ? e.message : e) })
      return
    }
    Promise.resolve(p).then(
      function (value: any) { parentPort.postMessage({ kind: 'call-result', id: id, ok: true, value: value }) },
      function (err: any) { parentPort.postMessage({ kind: 'call-result', id: id, ok: false, error: String(err && err.message ? err.message : err) }) },
    )
  }

  parentPort.on('message', function (msg: any) {
    if (!msg || typeof msg !== 'object') return
    if (msg.kind === 'http-reply') {
      const p = httpPending.get(msg.id)
      if (!p) return
      httpPending.delete(msg.id)
      if (msg.ok) p.resolve(msg.value)
      else p.reject(new Error(msg.error || 'legado.http 请求失败'))
      return
    }
    if (msg.kind === 'call') handleCall(msg.id, msg.name, msg.args)
  })
}

/**
 * 创建一次 Legado JS 调用的隔离环境：一个独立 worker_threads Worker（+ worker 内 node:vm 上下文）。
 * 每次外层调用新建、用完 dispose()（terminate）；超时也 terminate，async 死循环也能被打断。
 * 上下文里只有：fetch/Headers/Request/Response/URLSearchParams/FormData + legado.*
 * + 标准 JS 内建（Object/Array/JSON/...）。
 *
 * ⚠ 不是安全沙箱：Node 的 vm / worker_threads 都不是安全边界；只加载用户信任的本地脚本。
 */
export async function createLegadoSandbox(source: BookSource, deps: LegadoRunDeps = {}): Promise<LegadoSandbox> {
  const scriptText = String(source.legado_js ?? '')
  if (!scriptText.trim()) throw new Error('Legado JS 书源缺少 legado_js 脚本')

  const timeout =
    Number(deps.timeout) > 0
      ? Number(deps.timeout)
      : Number(source.time_out) > 0
        ? Number(source.time_out)
        : DEFAULT_LEGADO_TIMEOUT
  const get = deps.get ?? httpGet
  const dom = createLegadoDom()

  const domChannel = new MessageChannel()
  const signal = new SharedArrayBuffer(4)
  const signalInt = new Int32Array(signal)

  const worker = new Worker('(' + legadoWorkerMain.toString() + ')()', {
    eval: true,
    workerData: {
      scriptText,
      filename: source.legado_js_path || `${source.source_name || 'legado'}.js`,
      timeout,
      fnNames: [...LEGADO_FN_NAMES],
      domPort: domChannel.port2,
      signal,
    },
    transferList: [domChannel.port2],
    resourceLimits: LEGADO_WORKER_RESOURCE_LIMITS,
  })

  const headersFor = (extra?: unknown): Record<string, string> => {
    const headers: Record<string, string> = { 'User-Agent': LEGADO_UA }
    if (source.source_url) headers['Referer'] = String(source.source_url)
    if (source.headers && typeof source.headers === 'object') Object.assign(headers, source.headers)
    if (source.cookie) headers['Cookie'] = source.cookie
    if (extra && typeof extra === 'object') Object.assign(headers, extra as Record<string, string>)
    return headers
  }

  const readText = async (url: string, options: HttpGetOptions): Promise<string> => {
    const res: any = await get(String(url), options)
    if (typeof res === 'string') return res
    if (!res || !res.ok) throw new Error('HTTP ' + (res?.status ?? 0) + ': ' + url)
    return String(res.text ?? '')
  }

  /** legado.http.get(url, headers?) 的第二个参数：官方是 headers 对象；也兼容 {headers,timeout} 写法。 */
  const parseGetArg = (arg: unknown): { headers?: Record<string, string>; timeout?: number } => {
    if (!arg || typeof arg !== 'object') return {}
    const a = arg as Record<string, any>
    if ('headers' in a || 'timeout' in a) {
      return {
        headers: a.headers && typeof a.headers === 'object' ? a.headers : undefined,
        timeout: Number(a.timeout) > 0 ? Number(a.timeout) : undefined,
      }
    }
    return { headers: a as Record<string, string> }
  }

  const urlEncodeCharset = (input: unknown, charset: unknown): string => {
    const textValue = String(input ?? '')
    const enc = String(charset ?? '').toLowerCase()
    if (enc === 'gbk' || enc === 'gb2312' || enc === 'gb18030') {
      try {
        const buf = iconv.encode(textValue, 'gbk')
        let out = ''
        for (const b of buf) {
          const ch = String.fromCharCode(b)
          if (/[A-Za-z0-9\-_.!~*'()]/.test(ch)) out += ch
          else out += '%' + b.toString(16).toUpperCase().padStart(2, '0')
        }
        return out
      } catch {
        // 退回 encodeURIComponent
      }
    }
    return encodeURIComponent(textValue)
  }

  const runSync = (method: string, args: any[]): unknown => {
    if (method === 'urlEncodeCharset') return urlEncodeCharset(args[0], args[1])
    if (method.indexOf('dom.') === 0) {
      const fn = (dom as any)[method.slice(4)]
      if (typeof fn !== 'function') throw new Error('未知的 legado.dom 方法: ' + method)
      return fn.apply(dom, args)
    }
    throw new Error('未知的同步调用: ' + method)
  }

  domChannel.port1.on('message', (msg: any) => {
    if (!msg || msg.kind !== 'sync') return
    let ok = true
    let value: unknown
    let error = ''
    try {
      value = runSync(msg.method, Array.isArray(msg.args) ? msg.args : [])
    } catch (e) {
      ok = false
      error = errText(e)
    }
    domChannel.port1.postMessage({ kind: 'sync-reply', id: msg.id, ok, value, error })
    Atomics.add(signalInt, 0, 1)
    Atomics.notify(signalInt, 0)
  })

  const runHttp = async (method: string, args: any[]): Promise<string> => {
    if (method === 'get') {
      const o = parseGetArg(args[1])
      return readText(String(args[0]), {
        headers: headersFor(o.headers),
        timeout: o.timeout ?? LEGADO_HTTP_TIMEOUT,
        strictSSL: false,
      })
    }
    if (method === 'post') {
      return readText(String(args[0]), {
        method: 'POST',
        body: bodyToString(args[1]),
        headers: headersFor(args[2]),
        timeout: LEGADO_HTTP_TIMEOUT,
        strictSSL: false,
      })
    }
    throw new Error('未知的 legado.http 方法: ' + method)
  }

  const handleHttp = async (msg: any): Promise<void> => {
    try {
      const value = await runHttp(msg.method, Array.isArray(msg.args) ? msg.args : [])
      worker.postMessage({ kind: 'http-reply', id: msg.id, ok: true, value })
    } catch (e) {
      worker.postMessage({ kind: 'http-reply', id: msg.id, ok: false, error: errText(e) })
    }
  }

  type PendingCall = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  const pendingCalls = new Map<number, PendingCall>()
  let callSeq = 0
  let disposed = false
  let readySettled = false
  let resolveReady: (flags: Record<string, boolean>) => void = () => {}
  let rejectReady: (err: Error) => void = () => {}
  const readyPromise = new Promise<Record<string, boolean>>((res, rej) => {
    resolveReady = res
    rejectReady = rej
  })

  const rejectPending = (err: Error): void => {
    for (const p of pendingCalls.values()) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    pendingCalls.clear()
  }

  worker.on('message', (msg: any) => {
    if (!msg || typeof msg !== 'object') return
    if (msg.kind === 'ready') {
      if (!readySettled) {
        readySettled = true
        resolveReady(msg.flags || {})
      }
      return
    }
    if (msg.kind === 'init-error') {
      if (!readySettled) {
        readySettled = true
        rejectReady(new Error('Legado JS 书源加载失败: ' + String(msg.error)))
      }
      return
    }
    if (msg.kind === 'log') {
      try {
        deps.onLog?.(String(msg.text))
      } catch {
        // 日志回调自身不能影响书源执行
      }
      return
    }
    if (msg.kind === 'http') {
      void handleHttp(msg)
      return
    }
    if (msg.kind === 'call-result') {
      const p = pendingCalls.get(msg.id)
      if (!p) return
      pendingCalls.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.ok) p.resolve(msg.value)
      else p.reject(new Error(String(msg.error || 'Legado JS 调用失败')))
      return
    }
  })

  worker.on('error', (err) => {
    if (!readySettled) {
      readySettled = true
      rejectReady(new Error('Legado JS 书源加载失败: ' + errText(err)))
    }
    rejectPending(new Error('Legado JS worker 错误: ' + errText(err)))
  })

  worker.on('exit', (code) => {
    if (disposed) return
    if (!readySettled) {
      readySettled = true
      rejectReady(new Error('Legado JS 书源加载失败: worker 已退出（' + code + '）'))
    }
    rejectPending(new Error('Legado JS worker 已退出（' + code + '）'))
  })

  const readyTimer = setTimeout(() => {
    if (readySettled) return
    readySettled = true
    rejectReady(new Error('Legado JS 书源加载超时（' + timeout + 'ms）'))
    void worker.terminate()
  }, timeout + 500)

  let flags: Record<string, boolean>
  try {
    flags = await readyPromise
  } catch (e) {
    clearTimeout(readyTimer)
    try {
      domChannel.port1.close()
    } catch {
      // ignore
    }
    try {
      await worker.terminate()
    } catch {
      // ignore
    }
    throw e
  }
  clearTimeout(readyTimer)

  return {
    has(name: string): boolean {
      if (disposed) return false
      return flags[name] === true
    },
    call(name: string, args: unknown[] = []): Promise<unknown> {
      if (disposed) return Promise.reject(new Error('Legado JS 执行环境已销毁'))
      if (flags[name] !== true) return Promise.reject(new Error('Legado JS 书源缺少函数: ' + name))
      return new Promise<unknown>((resolve, reject) => {
        const id = ++callSeq
        const timer = setTimeout(() => {
          const err = new Error('Legado JS ' + name + '() 执行超时（' + timeout + 'ms）')
          disposed = true
          void worker.terminate()
          rejectPending(err)
        }, timeout)
        pendingCalls.set(id, { resolve, reject, timer })
        worker.postMessage({ kind: 'call', id, name, args })
      })
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      try {
        domChannel.port1.close()
      } catch {
        // ignore
      }
      void worker.terminate()
    },
  }
}

// ─────────────────────────── 对外：search / explore / bookInfo / chapterList / chapterContent ───────────────────────────

export interface LegadoSearchOptions extends LegadoRunDeps {
  /** 页码（从 1 开始，默认 1） */
  page?: number
}

/** 调 Legado JS 书源的 search(keyword, page) → 规范化成 SearchResultItem[]；失败返回 []。 */
export async function searchLegado(
  keyword: string,
  source: BookSource,
  deps: LegadoSearchOptions = {},
): Promise<SearchResultItem[]> {
  const q = String(keyword ?? '').trim()
  if (!q || !isLegadoJsSource(source)) return []
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      const raw = await sb.call('search', [q, Number(deps.page) > 0 ? Number(deps.page) : 1])
      const out: SearchResultItem[] = []
      for (const one of toArray(raw)) {
        const norm = normalizeLegadoBookItem(one, source)
        if (norm) out.push(norm)
      }
      return out
    } finally {
      sb.dispose()
    }
  } catch {
    return []
  }
}

/** 调 Legado JS 书源的 explore(page, category) → SearchResultItem[]；失败返回 []。 */
export async function exploreLegado(
  page: number,
  category: string,
  source: BookSource,
  deps: LegadoRunDeps = {},
): Promise<SearchResultItem[]> {
  if (!isLegadoJsSource(source)) return []
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      const raw = await sb.call('explore', [Number(page) > 0 ? Number(page) : 1, String(category ?? '')])
      const out: SearchResultItem[] = []
      for (const one of toArray(raw)) {
        const norm = normalizeLegadoBookItem(one, source)
        if (norm) out.push(norm)
      }
      return out
    } finally {
      sb.dispose()
    }
  } catch {
    return []
  }
}

/** 调 Legado JS 书源的 bookInfo(bookUrl) → 原文 BookItem 对象；失败 / 没定义该函数返回 null。 */
export async function bookInfoLegado(
  bookUrl: string,
  source: BookSource,
  deps: LegadoRunDeps = {},
): Promise<LegadoBookInfo | null> {
  if (!isLegadoJsSource(source) || !bookUrl) return null
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      if (!sb.has('bookInfo')) return null
      const raw = await sb.call('bookInfo', [String(bookUrl)])
      return raw && typeof raw === 'object' ? (raw as LegadoBookInfo) : null
    } finally {
      sb.dispose()
    }
  } catch {
    return null
  }
}

/** 调 Legado JS 书源的 chapterList(tocUrl) → ChapterItem[]（index 0..n-1）；失败返回 null。 */
export async function chapterListLegado(
  tocUrl: string,
  source: BookSource,
  deps: LegadoRunDeps & { progress?: number } = {},
): Promise<ChapterItem[] | null> {
  if (!isLegadoJsSource(source) || !tocUrl) return null
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      if (!sb.has('chapterList')) return null
      const raw = await sb.call('chapterList', [String(tocUrl)])
      return normalizeLegadoChapterList(raw, deps.progress, source)
    } finally {
      sb.dispose()
    }
  } catch {
    return null
  }
}

/** 调 Legado JS 书源的 chapterContent(chapterUrl) → 正文字符串；失败返回 null。 */
export async function chapterContentLegado(
  chapterUrl: string,
  source: BookSource,
  deps: LegadoRunDeps = {},
): Promise<string | null> {
  if (!isLegadoJsSource(source) || !chapterUrl) return null
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      if (!sb.has('chapterContent')) return null
      const raw = await sb.call('chapterContent', [String(chapterUrl)])
      if (typeof raw === 'string') return raw
      if (raw && typeof raw === 'object' && typeof (raw as any).content === 'string') return String((raw as any).content)
      return null
    } finally {
      sb.dispose()
    }
  } catch {
    return null
  }
}

/**
 * 在线阅读集成：取 Legado JS 书的目录。
 * bookInfo(book.path).tocUrl（没 bookInfo 或失败时直接用 book.path）→ chapterList(tocUrl) → ChapterItem[]。
 */
export async function fetchLegadoMenus(
  book: LegadoBookLike,
  deps: LegadoRunDeps = {},
): Promise<ChapterItem[] | null> {
  const source = book?.source
  const bookUrl = String(book?.path ?? '').trim()
  if (!source || !isLegadoJsSource(source) || !bookUrl) return null
  try {
    const sb = await createLegadoSandbox(source, deps)
    try {
      let tocUrl = bookUrl
      if (sb.has('bookInfo')) {
        try {
          const info: any = await sb.call('bookInfo', [bookUrl])
          const t = info && typeof info.tocUrl === 'string' ? info.tocUrl.trim() : ''
          if (t) tocUrl = resolveLegadoUrl(t, source)
        } catch {
          // bookInfo 失败：退回 bookUrl 当 tocUrl
        }
      }
      if (!sb.has('chapterList')) return null
      const raw = await sb.call('chapterList', [tocUrl])
      return normalizeLegadoChapterList(raw, book.progress, source)
    } finally {
      sb.dispose()
    }
  } catch {
    return null
  }
}

export interface LegadoChapterDeps extends LegadoRunDeps {
  menus?: ChapterItem[]
}

/** 在线阅读集成：取 Legado JS 书第 index 章正文 → `{title, content}`（content 已按阅读器习惯分段）。 */
export async function fetchLegadoChapter(
  book: LegadoBookLike,
  index: number,
  deps: LegadoChapterDeps = {},
): Promise<{ title: string; content: string } | null> {
  const source = book?.source
  if (!source || !isLegadoJsSource(source)) return null
  if (!Number.isInteger(index) || index < 0) return null
  let menus = deps.menus
  if (!menus) menus = (await fetchLegadoMenus(book, deps)) ?? undefined
  if (!menus || index >= menus.length) return null
  const menu = menus[index]
  if (!menu || !menu.url) return null
  const raw = await chapterContentLegado(menu.url, source, deps)
  if (raw === null) return null
  return { title: menu.name || '', content: formatLegadoContent(raw) }
}

// ─────────────────────────── loadLegadoSources：只读用户本地的 .js 文件 ───────────────────────────

export interface LoadLegadoSourcesOptions {
  /** 用户目录：递归读其中所有 .js 文件（默认 defaultLegadoDir()） */
  dir?: string
}

/** 默认的用户书源目录：`~/.moyu-reader/legado-js`（可用 MOYU_LEGADO_JS_DIR 环境变量覆盖）。 */
export function defaultLegadoDir(): string {
  const env = process.env?.MOYU_LEGADO_JS_DIR
  if (env) return env
  return path.join(os.homedir(), '.moyu-reader', 'legado-js')
}

/** 递归列出目录下的 .js 文件（排序稳定；读不了就当空）。 */
export function listLegadoJsFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    let entries: any[]
    try {
      entries = readdirSync(d, { withFileTypes: true }) as any[]
    } catch {
      return
    }
    for (const ent of entries) {
      const p = path.join(d, String(ent.name))
      if (ent.isDirectory?.()) {
        if (!String(ent.name).startsWith('.')) walk(p)
      } else if (ent.isFile?.() && /\.js$/i.test(String(ent.name))) {
        out.push(p)
      }
    }
  }
  walk(dir)
  out.sort()
  return out
}

/**
 * 读用户目录里的本地 `.js` 文件 → BookSource[]（type:'legado-js'）。
 * 只从本地文件读：不提供 URL 加载（远程脚本 = 远程执行代码，见文件头「不是安全沙箱」的说明）。
 * 不带参数时扫默认目录（defaultLegadoDir()）；也可指定 { dir }（preload 只传入用户经目录对话框选中的目录）。
 * 每个书源记录脚本来源路径 legado_js_path 与内容 SHA-256 legado_js_hash，便于用户核对可执行书源。
 * 单个文件失败不影响其它（静默跳过）。
 */
export async function loadLegadoSources(options: LoadLegadoSourcesOptions = {}): Promise<BookSource[]> {
  const out: BookSource[] = []
  const dir = options.dir ?? defaultLegadoDir()

  for (const file of listLegadoJsFiles(dir)) {
    try {
      const script = readFileSync(file, 'utf8')
      const src = legadoScriptToSource(script, {
        path: file,
        fallbackName: path.basename(file).replace(/\.js$/i, ''),
      })
      if (src) {
        src.legado_js_path = file
        src.legado_js_hash = createHash('sha256').update(script).digest('hex')
        out.push(src)
      }
    } catch {
      // 单个文件读不了：跳过
    }
  }

  return out
}
