// 墨玉 · 在线书源：章节正文引擎
// 语义来源：moyu-reader-re/analysis/report-online.md §1.7；
// 原版 preload.js：getHtml(1629-1807)、getContent(1809-2192)、parseStr(1837-1921)、
// cleanHtmlContent(147-160)、parseChapterContent(589-600)。
//
// 覆盖：HTML 正文（chapter_content 选择器内文 → 去 a/script/style + selector_filter →
//      chapter_title text → content_filter → parseChapterContent 每段前 3 空格）、
//      chapter_content_type:'2'（取 chapter_content 元素的属性 URL 再请求）、
//      multi_page（next_btn/next_val，含 **pageTag** 页码计数）、API 源正文（key$$/index$$）。
// 不覆盖：content_native（无头浏览器）、special_content/special_selector（伪类）、晋江字体表。
import { cheerio } from '../source-deps'
import type { BookSource } from '../../src/shared/source-types'
import type { ChapterItem } from '../../src/shared/types'
import { absUrl } from './search'
import { filterContent, getResultByRule } from './rules'
import { httpGet, type HttpGetOptions, type HttpResponse } from './http'
import { fetchOnlineMenus, type MenuBook } from './menus'
import { isLegadoJsSource } from '../../src/shared/legado-meta'
import { fetchLegadoChapter } from './legadojs'
import { runSandboxExpression } from './exprSandbox'

/** 正文请求超时：原版 getHtml 的 content_timeout 缺省 6500ms。 */
export const CONTENT_TIMEOUT = 6500
/** chapter_content_type:'2' 的内容页请求超时：原版写死 7000ms。 */
export const CONTENT_PAGE_TIMEOUT = 7000
/** 正文多页最多翻多少页（防止坏站死循环；原版无显式上限）。到上限就截断，保留已取到的内容。 */
export const MAX_CONTENT_PAGES = 20

/** fetchOnlineChapter 依赖的 http 读取口（测试可注入 mock）。 */
export type ContentGetter = (url: string, options?: HttpGetOptions) => Promise<HttpResponse>

export interface ContentDeps {
  /** 注入的 http 读取函数，默认 httpGet */
  get?: ContentGetter
  /** 可选：已取好的目录（省一次 fetchOnlineMenus 请求） */
  menus?: ChapterItem[]
}

/** fetchOnlineChapter 用到的 book 字段（Book 结构可直接传入）。 */
export interface ChapterBook extends MenuBook {
  name?: string
}

export interface ChapterResult {
  title: string
  content: string
}

/**
 * 原版 cleanHtmlContent（preload:147-160）：<br>→\n、去注释、去 span 标签、
 * 开标签→4 空格、闭标签→\n、&nbsp;→空格。正则逐条照抄原版（含 br? 的宽匹配）。
 */
export function cleanHtmlContent(content: string): string {
  if (!content) return ''
  return content
    .trim()
    .replace(/\r/g, '\n')
    .replace(/<\/?br?\/?>/g, '\n')
    .replace(/>\s+</g, '><')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<span(.*?)>/g, '')
    .replace(/<\/\s{0,3}span(.*?)>/g, '')
    .replace(/<(?!\/).+?\/?>/g, '    ')
    .replace(/<\/.+?\/?>/g, '\n')
    .replace(/&nbsp;/g, ' ')
}

/**
 * 原版 parseChapterContent（preload:589-600）：\t/\r→\n、压掉空行、
 * 每个非空段落 trim 后加 3 个空格前缀并以 \n 结尾，最后再加一个 \n。
 * 注意原版正则 /[\t|\r]/g 把 `|` 也替换成 \n —— 逐字照抄。
 */
export function parseChapterContent(content: string): string {
  content = content.replace(/[\t|\r]/g, '\n').replace(/\n+/g, '\n')
  const paragraphs = content.split('\n')
  let result = ''
  for (let i = 0; i < paragraphs.length; i++) {
    const oneStr = paragraphs[i].trim()
    if (oneStr) result += '   ' + oneStr + '\n'
  }
  return result + '\n'
}

/** API 正文源判定：source_type==='2' 且 chapter_content 含 key$$ / index$$（原版 1922-1929）。 */
export function isApiChapterSource(source: BookSource): boolean {
  if (String(source?.source_type ?? '') !== '2') return false
  const rule = String(source?.chapter_content ?? '')
  return rule.includes('key$$') || rule.includes('index$$')
}

/** selector_filter 兼容原版数据里的数组写法（source-types 里类型放宽为 string[] | string）。 */
function normalizeSelectorFilter(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '')).filter(Boolean)
  if (typeof value === 'string' && value) return [value]
  return []
}

/** 原版 parseStr 的核心（1837-1921）：数组 join → cleanHtmlContent → content_filter → 去标题 → parseChapterContent。 */
export function parseChapterText(input: unknown, source: BookSource, title: string = ''): string {
  if (!input) return ''
  let text: string
  if (Array.isArray(input)) {
    let temp = ''
    for (let i = 0; i < input.length; i++) {
      if (input[i]) temp += String(input[i]).trim() + '\n    '
    }
    text = temp
  } else {
    text = String(input)
  }
  text = cleanHtmlContent(text)
  text = filterContent(text, source?.content_filter)
  if (title) {
    const noSTitle = title.replace(/\s/g, '')
    text = text.replaceAll(title.trim(), '').replaceAll(noSTitle, '')
  }
  return parseChapterContent(text.trim())
}

/** 把第 2 类正文（chapter_content_type:'2'）里 chapter_content 元素上的属性 URL 取出来（默认 href）。 */
export function getChapterContentUrl(html: string, source: BookSource, pageUrl: string): string | null {
  try {
    const $ = cheerio.load(String(html ?? ''))
    const href = $(source.chapter_content).attr(source.chapter_content_attr || 'href')
    return absUrl(href, pageUrl)
  } catch {
    return null
  }
}

/**
 * 原版 getContent 尾部的 bookName 清理（bookName 长度 > 2 才做）：标题里删书名、正文前 80 字删一次。
 * 这是唯一的 bookName 清理入口（parseChapterText 不再做，否则同一处会被删两次）。
 */
function applyBookName(result: ChapterResult, bookName?: string): ChapterResult {
  if (bookName && bookName.length > 2) {
    result.title = result.title.replaceAll(bookName, '')
    const at = result.content.indexOf(bookName)
    if (at !== -1 && at < 80) result.content = result.content.replace(bookName, '')
  }
  return result
}

export interface ChapterHtmlOptions {
  /** chapter_content_type:'2'：已经请求到的「内容页」文本；不传则 type 2 无法解析（返回 null） */
  contentHtml?: string
  /** 书名（原版 getContent 的 bookName 清理） */
  bookName?: string
}

/**
 * 解析一页 HTML 章节（纯函数，无网络）。
 * 原版 getContent 的 HTML 分支（2008-2186）：
 *   cheerio.load → 删 chapter_content 内的 a/script/style 与 selector_filter →
 *   chapter_title text → chapter_content 的 innerHTML → cleanHtmlContent → content_filter →
 *   去标题（parseStr）→ parseChapterContent（每段前 3 空格）。
 * chapter_content_type === '2'：正文在 chapter_content 元素属性（chapter_content_attr||'href'）
 * 指向的「内容页」整页文本里，调用方把请求回来的文本放 opts.contentHtml。
 */
export function parseChapterHtml(html: string, source: BookSource, opts: ChapterHtmlOptions = {}): ChapterResult | null {
  if (!html || !source) return null
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(String(html))
  } catch {
    return null
  }

  let title = ''
  try {
    if (source.chapter_title) title = $(source.chapter_title).text().trim()
  } catch {
    title = ''
  }

  const type = String(source.chapter_content_type || '1')

  try {
    const $content = $(source.chapter_content)
    $content.find('a').remove()
    $content.find('script').remove()
    $content.find('style').remove()
    for (const selector of normalizeSelectorFilter(source.selector_filter)) {
      try {
        $content.find(selector).remove()
      } catch {
        // 无效选择器跳过
      }
    }

    if (type === '2') {
      if (opts.contentHtml === undefined) return null
      const content = parseChapterText(opts.contentHtml, source, title)
      return applyBookName({ title, content }, opts.bookName)
    }

    const inner = $content.html()
    if (!inner) return null
    const content = parseChapterText(inner, source, title)
    return applyBookName({ title, content }, opts.bookName)
  } catch {
    return null
  }
}

export interface ChapterApiOptions {
  /** 书名（原版 getContent 的 bookName 清理） */
  bookName?: string
}

/** 解析 API 正文 JSON（`},]`→`}]` 容错）；失败返回 null。 */
function parseApiJson(text: string): any | null {
  let s = String(text ?? '')
  if (s.includes('},]')) s = s.replaceAll('},]', '}]')
  try {
    return JSON.parse(s) ?? null
  } catch {
    return null
  }
}

/** 从已解析的 API 正文对象取 title/content（原版 1922-2007 的取规则 + parseStr 部分）。 */
function chapterFromApiObject(obj: any, source: BookSource, opts: ChapterApiOptions = {}): ChapterResult {
  let title: any = ''
  if (source.chapter_title) title = getResultByRule(obj, source.chapter_title)
  if (title === null || title === undefined) title = ''
  title = String(title).trim()
  const content = parseChapterText(getResultByRule(obj, source.chapter_content), source, title)
  return applyBookName({ title, content }, opts.bookName)
}

/**
 * 解析 API 源正文（source_type:'2' 且 chapter_content 含 key$$/index$$，原版 1922-2007）：
 * `},]`→`}]` 容错 → JSON.parse → chapter_title / chapter_content 走 getResultByRule → parseStr。
 */
export function parseChapterApi(jsonText: string, source: BookSource, opts: ChapterApiOptions = {}): ChapterResult | null {
  const obj = parseApiJson(jsonText)
  if (!obj) return null
  return chapterFromApiObject(obj, source, opts)
}

/** 原版 getContent 的 HTML 多页：从当前页 HTML 算下一页地址（next_btn / next_val，含 **pageTag**）。 */
export function getNextPageUrl(html: string, source: BookSource, pageUrl: string): string | null {
  if (!source?.multi_page || !source.next_btn) return null
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(String(html ?? ''))
  } catch {
    return null
  }
  let next: cheerio.Cheerio<any>
  try {
    next = $(source.next_btn)
  } catch {
    return null
  }
  if (!next || next.length <= 0) return null

  const nextVal = source.next_val

  if (nextVal && String(nextVal).startsWith('**pageTag**')) {
    let isBrackets = true
    let selector = String(nextVal).replace('**pageTag**', '')
    if (selector && selector.startsWith('**noBrackets**')) {
      isBrackets = false
      selector = selector.replace('**noBrackets**', '')
    }
    if (selector) {
      const pageTagStr = $(selector).text().trim()
      if (pageTagStr && pageTagStr.length > 0) {
        const pageRegex = isBrackets
          ? /[（(]\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*[)）]/
          : /\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*/
        const match = pageTagStr.match(pageRegex)
        if (match && match.length === 3) {
          const currentPage = parseInt(match[1], 10)
          const totalPages = parseInt(match[2], 10)
          if (currentPage < totalPages) return absUrl($(next).attr('href'), pageUrl)
        }
      }
    }
    return null
  }

  if (next.length === 1) {
    if (nextVal !== undefined && $(next).attr('href') && $(next).text().trim() === nextVal) {
      return absUrl($(next).attr('href'), pageUrl)
    }
    return null
  }
  for (let i = 0; i < next.length; i++) {
    const one = next[i]
    if ($(one).text().trim() === nextVal) {
      return absUrl($(one).attr('href'), pageUrl)
    }
  }
  return null
}

// ———————————————————— HTTP 部分 ————————————————————

function buildContentHeaders(source: BookSource): Record<string, string> {
  const mobile = !!source.mobile_ua
  const ua = mobile
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1'
    : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  const headers: Record<string, string> = {
    'User-Agent': ua,
    Connection: 'keep-alive',
    Referer: source.source_url || '',
  }
  if (source.headers && typeof source.headers === 'object') Object.assign(headers, source.headers)
  if (source.cookie) headers['Cookie'] = source.cookie
  return headers
}

interface ContentRequestOptions {
  timeout?: number
  referer?: string
}

/** 原版 getHtml 的 servicesRequest 分支 → 文本；失败返回 null（不抛）。 */
async function requestContentText(
  url: string,
  source: BookSource,
  get: ContentGetter,
  opts: ContentRequestOptions = {},
): Promise<string | null> {
  const baseHeaders = buildContentHeaders(source)
  if (opts.referer !== undefined) baseHeaders['Referer'] = opts.referer
  const timeout = opts.timeout ?? (Number(source.content_timeout) || CONTENT_TIMEOUT)
  let requestUrl = url
  const options: HttpGetOptions = { headers: baseHeaders, timeout, strictSSL: false }
  const method = source.content_method ? String(source.content_method).toUpperCase() : 'GET'
  if (method === 'POST') {
    try {
      const u = new URL(url)
      const jsonBody = u.searchParams.get('__json_body__')
      options.method = 'POST'
      options.body = jsonBody || u.searchParams.toString()
      options.headers = { ...baseHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }
      requestUrl = url.split('?')[0]
    } catch {
      // URL 不合法：按原样 GET
    }
  }
  try {
    const res = await get(requestUrl, options)
    if (!res || !res.ok || res.status !== 200) return null
    return res.text || null
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 原版 eval(表达式)：给 has_next / next_url 用，变量 result / curPage。 */
function evalApiExpression(expr: unknown, result: any, curPage: number | undefined): any {
  return runSandboxExpression(String(expr), { result, curPage })
}

function substituteIds(url: string, book: ChapterBook, itemId?: string): string {
  return url
    .replaceAll('###book_id###', String(book.book_id ?? ''))
    .replaceAll('###item_id###', String(itemId ?? ''))
}

/** API 源正文：多页用 has_next / next_url（eval，变量 result / curPage）。 */
async function fetchApiChapterPage(
  book: ChapterBook,
  source: BookSource,
  url: string,
  get: ContentGetter,
  depth: number,
  itemId?: string,
): Promise<ChapterResult | null> {
  if (depth > MAX_CONTENT_PAGES) return null
  let pageUrl = url
  let curPage: number | undefined
  if (String(source.source_type) === '2' && pageUrl.includes('cur_page')) {
    const matches = pageUrl.match(/###cur_page_.{1,3}###/g)
    if (matches && matches.length > 0) {
      for (const o of matches) {
        const cur = o.replaceAll('###', '').replaceAll('cur_page_', '')
        if (cur) {
          pageUrl = pageUrl.replace(/###cur_page_.{1,3}###/g, cur)
          const n = parseInt(cur, 10)
          if (!Number.isNaN(n)) curPage = n
        }
      }
    }
  }
  const text = await requestContentText(pageUrl, source, get)
  if (text === null || text === 'null' || text === 'undefined') return null

  const obj = parseApiJson(text)
  const parsed = obj ? chapterFromApiObject(obj, source, { bookName: book.name || '' }) : null
  if (!parsed) return null
  if (!source.multi_page) return parsed

  let nextUrl = ''
  if (source.has_next) {
    try {
      const hasNext = evalApiExpression(source.has_next, obj, curPage)
      if (hasNext) nextUrl = String(evalApiExpression(source.next_url, obj, curPage) || '')
    } catch {
      nextUrl = ''
    }
  }
  let total = parsed.content
  if (nextUrl && depth < MAX_CONTENT_PAGES) {
    if (source.multi_wait_time) await sleep(Number(source.multi_wait_time) || 0)
    const next = await fetchApiChapterPage(book, source, substituteIds(nextUrl, book, itemId), get, depth + 1, itemId)
    if (next === null) return null
    total = total + next.content
  }
  return { title: parsed.title, content: total }
}

/** HTML 源正文一页（含 chapter_content_type:'2' 的二次请求），多页递归。 */
async function fetchHtmlChapterPage(
  book: ChapterBook,
  source: BookSource,
  url: string,
  get: ContentGetter,
  depth: number,
  removeTitle: boolean,
): Promise<ChapterResult | null> {
  if (depth > MAX_CONTENT_PAGES) return null
  const html = await requestContentText(url, source, get)
  if (html === null || html === 'null' || html === 'undefined') return null

  const type = String(source.chapter_content_type || '1')
  let contentHtml: string | undefined
  if (type === '2') {
    const contentUrl = getChapterContentUrl(html, source, url)
    if (!contentUrl) return null
    const text = await requestContentText(contentUrl, source, get, { referer: url, timeout: CONTENT_PAGE_TIMEOUT })
    if (text === null) return null
    contentHtml = text
  }

  // 原版先算下一页地址再取正文（防止下一页标签被删）。
  const nextUrl = source.multi_page ? getNextPageUrl(html, source, url) : null

  const parsed = parseChapterHtml(html, source, { contentHtml, bookName: book.name || '' })
  if (!parsed) return null

  let total = removeTitle ? '    ' + parsed.content.trim() : parsed.content
  const title = removeTitle ? '' : parsed.title

  if (nextUrl && depth < MAX_CONTENT_PAGES) {
    const next = await fetchHtmlChapterPage(book, source, nextUrl, get, depth + 1, true)
    if (next === null) return null
    total = total + next.content
  }
  return { title, content: total }
}

/**
 * 取在线书第 index 章正文：先 fetchOnlineMenus(book) 拿目录 → 取 menus[index].url →
 * 请求章节页 → 解析（HTML / API 源）→ 返回 `{title, content}`；失败返回 null。
 *
 * deps.get / deps.menus 可注入（测试用 mock 替代真实网络）。
 */
export async function fetchOnlineChapter(
  book: ChapterBook,
  index: number,
  deps: ContentDeps = {},
): Promise<ChapterResult | null> {
  const source = book?.source
  if (!source || !book?.path) return null
  if (!Number.isInteger(index) || index < 0) return null
  // Legado JS 书源（type:'legado-js'）：正文走 Worker 隔离环境的 chapterContent(chapterUrl)。
  if (isLegadoJsSource(source)) return fetchLegadoChapter(book, index, { get: deps.get, menus: deps.menus })

  let menus = deps.menus
  if (!menus) {
    try {
      menus = (await fetchOnlineMenus(book, { get: deps.get })) ?? undefined
    } catch {
      return null
    }
  }
  if (!menus || index >= menus.length) return null
  const menu = menus[index]
  if (!menu?.url) return null

  const get: ContentGetter = deps.get ?? httpGet
  try {
    if (isApiChapterSource(source)) {
      return await fetchApiChapterPage(book, source, menu.url, get, 1, menu.item_id)
    }
    return await fetchHtmlChapterPage(book, source, menu.url, get, 1, false)
  } catch (e) {
    console.error('获取章节正文失败：' + menu.url, e)
    return null
  }
}
