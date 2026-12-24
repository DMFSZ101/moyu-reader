// 墨玉 · Legado（阅读）服务客户端
// 语义来源：moyu-reader-re/analysis/report-online.md §3.2（原版 preload:602-788 / 2356-2510）
//
// Legado 同步不是书源导入：它对接用户自己运行的「阅读」WEB 服务。
//   type 1 = 安卓阅读 APP 自带 WEB 服务（无 token）
//   type 2 = 独立部署的网页版阅读服务（需要 accessToken）
// 接口：
//   GET  <base>getBookshelf
//   GET  <base>getChapterList?url=<encodeURIComponent(bookUrl)>
//   GET  <base>getBookContent?url=<encodeURIComponent(bookUrl)>&index=<index>
//   POST <base>saveBookProgress
//   POST <base>deleteBook
// type 2 的 accessToken 原样拼在 query 末尾（不 URL 编码）：?accessToken=… / &accessToken=…
import * as cheerio from 'cheerio'
import type { LegadoConfig } from '../src/shared/types'
import { httpGet, type HttpGetOptions, type HttpResponse } from './source/http'
import { parseChapterContent } from './source/content'

/** 调用方需要提供的 Legado 配置子集（完整 LegadoConfig 可直接传入）。 */
export type LegadoConfigLike = Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>

export type LegadoHttpGet = (url: string, options?: HttpGetOptions) => Promise<HttpResponse>

export interface LegadoDeps {
  /** 测试可注入的 HTTP 读取口（默认 node/source/http 的 httpGet） */
  get?: LegadoHttpGet
}

/** getBookshelf 的 data[i]（原版 durChapterIndex/durChapterPos/totalChapterNum/durChapterTime）归一化后的结构。 */
export interface LegadoBookItem {
  name: string
  /** Legado 的 bookUrl；本地「阅读」书的 path 就是这个 */
  url: string
  cover: string
  author: string
  /** 读到的章节序号（0 起） */
  progress: number
  /** 章内字符偏移 */
  chapterProgress: number
  chapterCount: number
  /** 阅读里的阅读时间（毫秒时间戳） */
  updateTime: number
  checked: boolean
}

/** getChapterList 的 data[i] → 本应用 ChapterItem 的等价形态：name=title、url=String(index)、index=章序号。 */
export interface LegadoChapterItem {
  name: string
  url: string
  index: number
}

export const LEGADO_BOOKSHELF_TIMEOUT = 9000
export const LEGADO_CHAPTER_LIST_TIMEOUT = 10000
export const LEGADO_CONTENT_TIMEOUT = 15000
export const LEGADO_SAVE_PROGRESS_TIMEOUT = 8000
export const LEGADO_DELETE_BOOK_TIMEOUT = 7000

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** base URL 必须有结尾 `/`（原版：t.url.endsWith('/') || (t.url += '/')） */
export function normalizeLegadoBaseUrl(url: unknown): string {
  const s = String(url ?? '').trim()
  if (!s) return ''
  return s.endsWith('/') ? s : s + '/'
}

function isType2(cfg: LegadoConfigLike | null | undefined): boolean {
  return Number(cfg?.type) === 2
}

/**
 * type 2 时把 accessToken 原样拼到 query 末尾（不 encode）。有 `?` 用 `&`，否则用 `?`。
 * 原版文案：`?accessToken=` / `&accessToken=`。
 */
export function appendLegadoAccessToken(url: string, cfg: LegadoConfigLike | null | undefined): string {
  if (!isType2(cfg)) return url
  return url + (url.includes('?') ? '&' : '?') + 'accessToken=' + String(cfg?.accessToken ?? '')
}

/** 拼一个 Legado API URL：base（补 /）+ path + 可选 query + type2 的 accessToken。 */
export function buildLegadoUrl(
  cfg: LegadoConfigLike | null | undefined,
  path: string,
  query?: string,
): string {
  let url = normalizeLegadoBaseUrl(cfg?.url) + path
  if (query) url += (url.includes('?') ? '&' : '?') + query
  return appendLegadoAccessToken(url, cfg)
}

export function buildLegadoBookshelfUrl(cfg: LegadoConfigLike): string {
  return buildLegadoUrl(cfg, 'getBookshelf')
}

export function buildLegadoChapterListUrl(cfg: LegadoConfigLike, bookUrl: string): string {
  return buildLegadoUrl(cfg, 'getChapterList?url=' + encodeURIComponent(String(bookUrl ?? '')))
}

export function buildLegadoContentUrl(cfg: LegadoConfigLike, bookUrl: string, index: number): string {
  return buildLegadoUrl(
    cfg,
    'getBookContent?url=' + encodeURIComponent(String(bookUrl ?? '')) + '&index=' + String(index ?? 0),
  )
}

export function buildLegadoSaveProgressUrl(cfg: LegadoConfigLike): string {
  return buildLegadoUrl(cfg, 'saveBookProgress')
}

export function buildLegadoDeleteBookUrl(cfg: LegadoConfigLike): string {
  return buildLegadoUrl(cfg, 'deleteBook')
}

/** 原版 absUrl（只用于 type 2 的相对 cover / epub html 地址）。 */
function legadoAbsUrl(url: unknown, base: string): string | null {
  const raw = String(url ?? '').trim()
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) return raw
  try {
    return new URL(raw, normalizeLegadoBaseUrl(base)).href
  } catch {
    return null
  }
}

/** 原版 convertLegadoBooks：getBookshelf 的 data → 书架列表项（checked:false）。 */
export function convertLegadoBooks(
  data: unknown,
  type: number | string,
  baseUrl: string,
): LegadoBookItem[] | null {
  if (!data) return null
  if (!Array.isArray(data)) return null
  const books: LegadoBookItem[] = []
  for (const one of data) {
    if (!one || typeof one !== 'object') continue
    const o = one as Record<string, any>
    let cover = String(o.coverUrl ?? '')
    if (Number(type) === 2) cover = legadoAbsUrl(o.coverUrl, baseUrl) ?? cover
    books.push({
      name: String(o.name ?? ''),
      url: String(o.bookUrl ?? ''),
      cover,
      author: String(o.author ?? ''),
      progress: Number(o.durChapterIndex) || 0,
      chapterProgress: Number(o.durChapterPos) || 0,
      chapterCount: Number(o.totalChapterNum) || 0,
      updateTime: Number(o.durChapterTime) || 0,
      checked: false,
    })
  }
  return books
}

/** 原版 getChapterList 的 data[i] → ChapterItem 等价形态。 */
export function convertLegadoChapters(data: unknown, progress?: number): LegadoChapterItem[] | null {
  if (!data) return null
  if (!Array.isArray(data)) return null
  const out: LegadoChapterItem[] = []
  for (let i = 0; i < data.length; i++) {
    const one = data[i] as Record<string, any> | null
    if (!one || typeof one !== 'object') continue
    out.push({
      name: String(one.title ?? ''),
      // 原版 url 就是 String(menu.index)，之后 getBookContent 的 index 参数用它
      url: String(one.index ?? i),
      index: i,
    })
  }
  if (typeof progress === 'number') {
    // 仅标注当前章（isCur 是 ChapterItem 的可选扩展字段）
    const hit = out[Math.max(0, Math.min(out.length - 1, progress))]
    if (hit) (hit as LegadoChapterItem & { isCur?: boolean }).isCur = true
  }
  return out
}

interface LegadoCallResult<T> {
  ok: boolean
  data?: T
  error?: string
}

async function legadoRequest<T>(
  cfg: LegadoConfigLike,
  url: string,
  opts: { method: 'GET' | 'POST'; body?: string; timeout: number },
  deps: LegadoDeps,
): Promise<LegadoCallResult<T>> {
  const get = deps?.get ?? httpGet
  try {
    const res = await get(url, {
      method: opts.method,
      headers: { ...JSON_HEADERS },
      timeout: opts.timeout,
      ...(opts.body === undefined ? {} : { body: opts.body }),
    })
    if (!res || !res.ok) return { ok: false, error: 'HTTP ' + String(res?.status ?? 0) }
    let json: any
    try {
      json = JSON.parse(res.text)
    } catch {
      return { ok: false, error: 'Legado 响应不是合法 JSON' }
    }
    if (!json || typeof json !== 'object') return { ok: false, error: 'Legado 响应格式错误' }
    if (json.isSuccess === false) return { ok: false, error: String(json.errorMsg ?? 'isSuccess=false') }
    return { ok: true, data: json.data as T }
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) }
  }
}

export interface LegadoBookshelfResult {
  ok: boolean
  books?: LegadoBookItem[]
  error?: string
}

/** getBookshelf → 归一化的书架列表；网络/接口失败返回 `{ok:false,error}`（给 UI 显示提示）。 */
export async function legadoGetBookshelfResult(
  cfg: LegadoConfigLike,
  deps: LegadoDeps = {},
): Promise<LegadoBookshelfResult> {
  if (!cfg || !cfg.url) return { ok: false, error: '未配置 Legado 服务地址' }
  const r = await legadoRequest<any>(cfg, buildLegadoBookshelfUrl(cfg), { method: 'GET', timeout: LEGADO_BOOKSHELF_TIMEOUT }, deps)
  if (!r.ok) return { ok: false, error: r.error }
  const books = convertLegadoBooks(r.data, cfg.type, cfg.url)
  if (!books) return { ok: false, error: 'Legado 返回的书架数据格式错误' }
  return { ok: true, books }
}

/** getBookshelf：成功返回书架列表，失败返回 null。 */
export async function legadoGetBookshelf(
  cfg: LegadoConfigLike,
  deps: LegadoDeps = {},
): Promise<LegadoBookItem[] | null> {
  const r = await legadoGetBookshelfResult(cfg, deps)
  return r.ok ? r.books ?? null : null
}

/** getChapterList?url= → 归一化的章节目录；失败 null。 */
export async function legadoGetChapterList(
  cfg: LegadoConfigLike,
  bookUrl: string,
  deps: LegadoDeps = {},
): Promise<LegadoChapterItem[] | null> {
  const r = await legadoRequest<any>(
    cfg,
    buildLegadoChapterListUrl(cfg, bookUrl),
    { method: 'GET', timeout: LEGADO_CHAPTER_LIST_TIMEOUT },
    deps,
  )
  if (!r.ok) return null
  return convertLegadoChapters(r.data)
}

/** getBookContent?url=&index= → 正文文本（parseChapterContent 已按阅读器习惯分段）；失败 null。 */
export async function legadoGetBookContent(
  cfg: LegadoConfigLike,
  bookUrl: string,
  index: number,
  deps: LegadoDeps = {},
): Promise<string | null> {
  const r = await legadoRequest<any>(
    cfg,
    buildLegadoContentUrl(cfg, bookUrl, index),
    { method: 'GET', timeout: LEGADO_CONTENT_TIMEOUT },
    deps,
  )
  if (!r.ok) return null

  const raw = r.data
  if (raw === undefined || raw === null) return ''
  const text = typeof raw === 'string' ? raw : String(raw)

  // type 2 + .epub：data 是 HTML 内容的 URL，要再请求一次拿 <body> 文本（原版 692-704）
  if (isType2(cfg) && String(bookUrl).toLowerCase().endsWith('.epub')) {
    const htmlUrl = legadoAbsUrl(text, cfg.url)
    if (!htmlUrl) return null
    const finalUrl = appendLegadoAccessToken(htmlUrl, cfg)
    let htmlRes: HttpResponse | null = null
    try {
      const get = deps?.get ?? httpGet
      htmlRes = await get(finalUrl, {
        method: 'GET',
        headers: { ...JSON_HEADERS },
        timeout: LEGADO_CONTENT_TIMEOUT,
      })
    } catch {
      htmlRes = null
    }
    if (!htmlRes || !htmlRes.ok) return null
    const $ = cheerio.load(htmlRes.text)
    const body = $('body').text().trim()
    return parseChapterContent(body)
  }

  if (!text.trim()) return ''
  return parseChapterContent(text.trim())
}

/** 原版 saveLegadoProgress 的请求体（export 供测试直接比对）。 */
export function buildLegadoSaveProgressBody(
  cfg: LegadoConfigLike,
  book: { name?: string; author?: string; path?: string; progress?: number; chapterProgress?: number },
  chapterTitle?: string,
): Record<string, unknown> {
  if (Number(cfg?.type) === 2) {
    return { url: String(book?.path ?? ''), index: Number(book?.progress) || 0 }
  }
  return {
    name: String(book?.name ?? ''),
    author: String(book?.author ?? ''),
    durChapterIndex: Number(book?.progress) || 0,
    durChapterPos: Number(book?.chapterProgress) || 0,
    durChapterTime: Date.now(),
    durChapterTitle: chapterTitle ?? '',
  }
}

/**
 * POST saveBookProgress：成功（isSuccess）返回 true。
 * 第 3 参是章节标题字符串，第 4 参才是 deps（不要把两者合成一个 string | LegadoDeps 重载）。
 */
export async function legadoSaveBookProgress(
  cfg: LegadoConfigLike,
  book: { name?: string; author?: string; path?: string; progress?: number; chapterProgress?: number },
  chapterTitle?: string,
  deps: LegadoDeps = {},
): Promise<boolean> {
  const body = JSON.stringify(buildLegadoSaveProgressBody(cfg, book, chapterTitle))
  const r = await legadoRequest<any>(
    cfg,
    buildLegadoSaveProgressUrl(cfg),
    { method: 'POST', body, timeout: LEGADO_SAVE_PROGRESS_TIMEOUT },
    deps,
  )
  return !!r.ok
}

/** POST deleteBook `{bookUrl}`：成功（isSuccess）返回 true。 */
export async function legadoDeleteBook(
  cfg: LegadoConfigLike,
  bookUrl: string,
  deps: LegadoDeps = {},
): Promise<boolean> {
  const r = await legadoRequest<any>(
    cfg,
    buildLegadoDeleteBookUrl(cfg),
    { method: 'POST', body: JSON.stringify({ bookUrl: String(bookUrl ?? '') }), timeout: LEGADO_DELETE_BOOK_TIMEOUT },
    deps,
  )
  return !!r.ok
}

// 与 PreloadApi 命名一致的别名（legadoGetContent / legadoSaveProgress）
export const legadoGetContent = legadoGetBookContent
export const legadoSaveProgress = legadoSaveBookProgress
