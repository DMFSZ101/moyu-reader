// 墨玉 · 在线书源：目录（menus）引擎
// 语义来源：moyu-reader-re/analysis/report-online.md §1.6；
// 原版 preload.js 的 getMenus（1146-1627）与 appendHtmlMenuPages（1093-1144）。
//
// 覆盖：HTML 目录（book_menu / book_menu_attr / onclick 兜底 / book_menu_order:'desc'）、
//      API 目录（source_type:'2' + book_menu 含 key$$/index$$ → item_id/item_name/item_url）、
//      HTML 多页目录（book_menu_multi：book_menu_next_url 的 JS 表达式或 book_menu_multi_node，最多 20 页，按 url 去重）。
// 不覆盖：menu_pagination（分页 API 目录）与 menu_native（无头浏览器）—— 后续任务再说。
import * as cheerio from 'cheerio'
import type { BookSource } from '../../src/shared/source-types'
import type { ChapterItem } from '../../src/shared/types'
import { absUrl } from './search'
import { getResultByRule, getUrlDealJs } from './rules'
import { httpGet, type HttpGetOptions, type HttpResponse } from './http'
import { isLegadoJsSource } from '../../src/shared/legado-meta'
import { fetchLegadoMenus } from './legadojs'
import { runSandboxExpression } from './exprSandbox'

/** 目录页请求超时：原版 getMenus 固定 7000ms。 */
export const MENU_TIMEOUT = 7000
/** HTML 多页目录最多翻多少页：原版 visitedMenuUrls.size >= 20 上限。 */
export const MAX_MENU_PAGES = 20

/** fetchOnlineMenus 依赖的 http 读取口（测试可注入 mock）。 */
export type MenuGetter = (url: string, options?: HttpGetOptions) => Promise<HttpResponse>

export interface MenuDeps {
  get?: MenuGetter
}

/** fetchOnlineMenus 只用到 book 的这几个字段（Book 结构可直接传入）。 */
export interface MenuBook {
  path: string
  source?: BookSource
  book_id?: string
  progress?: number
}

export interface MenuParseOptions {
  /** 书 id：替换 item_url 里的 ###book_id### */
  bookId?: string
  /** 当前阅读进度（章节下标）：给 isCur 用 */
  progress?: number
  /** 多页目录时本页之前的章节数：index 的起始偏移 */
  offset?: number
  /** 书页 URL（原版 dt.path）：onclick 兜底的 absUrl 基准 */
  bookPath?: string
}

export interface MenuPageResult {
  menus: ChapterItem[]
  nextUrl: string | null
}

/** API 目录源判定：source_type==='2' 且 book_menu 含 key$$ / index$$（否则按 HTML 源，原版 1141-1143）。 */
export function isApiMenuSource(source: BookSource): boolean {
  if (String(source?.source_type ?? '') !== '2') return false
  const rule = String(source?.book_menu ?? '')
  return rule.includes('key$$') || rule.includes('index$$')
}

function buildChapterItem(
  name: string,
  url: string,
  index: number,
  progress: number | undefined,
  itemId?: string,
): ChapterItem {
  const item: ChapterItem = { name, url, index }
  if (typeof progress === 'number') item.isCur = progress === index
  if (itemId !== undefined) item.item_id = itemId
  return item
}

/**
 * 解析 API 目录 JSON（原版 source_type==='2' 的目录分支）。
 * `},]` → `}]` 容错 → JSON.parse → getResultByRule(book_menu) 取列表 →
 * book_menu_order:'desc' 反转 → 每条按 item_id / item_name / item_url 组装：
 *   item_url 的 ###item_id### / ###book_id### 先替换，再过 getUrlDealJs；
 *   条目是字符串/数字时：item_id=条目，name='第N章'；name 含 '{{{}}}' 也回退成 '第N章'。
 * 列表为空 / JSON 解析失败 / 规则取不到 → null。
 */
export function parseMenusApi(jsonText: string, source: BookSource, opts: MenuParseOptions = {}): ChapterItem[] | null {
  let text = String(jsonText ?? '')
  if (text.includes('},]')) text = text.replaceAll('},]', '}]')

  let obj: any
  try {
    obj = JSON.parse(text)
  } catch {
    return null
  }
  if (!obj) return null

  let list: any = getResultByRule(obj, source?.book_menu)
  if (!list || typeof list.length !== 'number' || list.length <= 0) return null
  list = Array.isArray(list) ? list : Array.from(list as ArrayLike<any>)

  if (source.book_menu_order === 'desc') list = [...list].reverse()

  const offset = opts.offset ?? 0
  const bookId = opts.bookId ?? ''
  const out: ChapterItem[] = []
  for (let i = 0; i < list.length; i++) {
    const one = list[i]
    let itemId: any
    let name: any
    if (typeof one === 'string' || typeof one === 'number') {
      itemId = one
      name = '第' + (offset + i + 1) + '章'
    } else {
      itemId = getResultByRule(one, source.item_id)
      name = getResultByRule(one, source.item_name)
      if (name === null || name === undefined) name = ''
      if (typeof name !== 'string') name = String(name)
      if (name.indexOf('{{{}}}') !== -1) name = '第' + (offset + i + 1) + '章'
    }
    if (!itemId) continue

    let url = String(source.item_url ?? '')
      .replaceAll('###item_id###', String(itemId))
      .replaceAll('###book_id###', bookId)
    url = getUrlDealJs(url)
    if (!url) continue

    out.push(buildChapterItem(String(name).trim(), url, offset + out.length, opts.progress, String(itemId)))
  }
  return out
}

/**
 * 从当前页 HTML 里算「下一页目录」地址（原版 appendHtmlMenuPages 的取地址部分）：
 * - 有 book_menu_next_url（!== undefined）：在 vm 沙箱里求值，只注入**只读数据** { html, menuUrl }
 *   （不再把 cheerio 的 $ 函数对象传进沙箱 —— 沙箱可访问的宿主能力收敛为纯字符串）；
 *   返回 '' / null / undefined 表示没有下一页（正常停止）；返回非字符串 → 抛错（原版「必须返回 URL 字符串」）。
 * - 否则有 book_menu_multi_node：取该节点的 href（book_menu_multi_node_text 有值时须等于其 text().trim()），
 *   节点不存在 / 文本不符 / 没 href → null（停止）。
 * - 没有 book_menu_multi → null。
 */
function computeNextMenuUrl(html: string, source: BookSource, menuUrl: string): string | null {
  if (!source?.book_menu_multi) return null

  if (source.book_menu_next_url !== undefined) {
    const expression = source.book_menu_next_url
    if (typeof expression !== 'string' || !expression.trim()) {
      throw new Error('book_menu_next_url 必须是非空的 JS 表达式')
    }
    const nextHref = runSandboxExpression(expression, Object.freeze({ html: String(html ?? ''), menuUrl }))
    if (nextHref === '' || nextHref === null || nextHref === undefined) return null
    if (typeof nextHref !== 'string' || !nextHref.trim()) {
      throw new Error('book_menu_next_url 必须返回 URL 字符串、空字符串或 null')
    }
    const nextUrl = absUrl(nextHref.trim(), menuUrl)
    if (!nextUrl || !/^https?:\/\//i.test(nextUrl)) throw new Error('下一页地址无效：' + nextHref)
    return nextUrl
  }

  if (source.book_menu_multi_node) {
    const $ = cheerio.load(String(html ?? ''))
    const nextBtn = $(source.book_menu_multi_node)
    if (
      !nextBtn.length ||
      (source.book_menu_multi_node_text && source.book_menu_multi_node_text !== nextBtn.text().trim())
    ) {
      return null
    }
    const href = nextBtn.attr('href')
    if (!href) return null
    const nextUrl = absUrl(href.trim(), menuUrl)
    if (!nextUrl || !/^https?:\/\//i.test(nextUrl)) throw new Error('下一页地址无效：' + href)
    return nextUrl
  }

  return null
}

/** 从 onclick 属性里抠 URL：window.open('...') 或 location.href='...'（原版 1573-1593 的兜底）。 */
function urlFromOnclick(onclick: string | undefined, bookPath: string): string | null {
  if (!onclick) return null
  if (onclick.indexOf('window') !== -1) {
    const m = onclick.match(/window\.open\(['"]([^'"]+)['"]\)/)
    if (m && m[1]) return absUrl(m[1].replace(/\\/g, ''), bookPath)
  }
  if (onclick.indexOf('location') !== -1) {
    const m = onclick.match(/location\.href=['"]([^'"]+)['"]/)
    if (m && m[1]) return absUrl(m[1].replace(/\\/g, ''), bookPath)
  }
  return null
}

/**
 * 解析一页 HTML 目录（cheerio）：$(book_menu) 取节点，name = text()，
 * url = absUrl($(el).attr(book_menu_attr || 'href'), menuUrl)；取不到 url 时再试 onclick 里的
 * window.open / location.href（absUrl 基准是 bookPath = 原版 dt.path）。
 * book_menu_order === 'desc' 时列表反转。index 从 opts.offset 起顺序编号。
 * 同时算出下一页地址（见 computeNextMenuUrl）。
 */
export function parseMenusHtml(
  html: string,
  source: BookSource,
  menuUrl: string = '',
  opts: MenuParseOptions = {},
): MenuPageResult {
  const pageUrl = menuUrl || opts.bookPath || source?.source_url || ''
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(String(html ?? ''))
  } catch {
    return { menus: [], nextUrl: null }
  }

  let list: any[]
  try {
    list = $(source?.book_menu).get()
  } catch {
    return { menus: [], nextUrl: null }
  }
  if (!list || list.length <= 0) return { menus: [], nextUrl: null }

  if (source.book_menu_order === 'desc') list = [...list].reverse()

  const offset = opts.offset ?? 0
  const bookPath = opts.bookPath || pageUrl
  const menus: ChapterItem[] = []
  for (let i = 0; i < list.length; i++) {
    const one = list[i]
    const name = $(one).text().trim()
    let url = absUrl($(one).attr(source.book_menu_attr || 'href'), pageUrl)
    if (!url) url = urlFromOnclick($(one).attr('onclick'), bookPath)
    if (!url) continue
    // 跳过的条目（没有 url）不占 index：index 始终是过滤后的连续序号，isCur 才不会错位。
    menus.push(buildChapterItem(name, url, offset + menus.length, opts.progress))
  }

  return { menus, nextUrl: computeNextMenuUrl(html, source, pageUrl) }
}

/** 按 url 去重（保留首次出现），并把 index 重新顺序编号。 */
function dedupeMenus(menus: ChapterItem[], progress?: number): ChapterItem[] {
  const seen = new Set<string>()
  const out: ChapterItem[] = []
  for (const m of menus) {
    if (seen.has(m.url)) continue
    seen.add(m.url)
    out.push(buildChapterItem(m.name, m.url, out.length, progress, m.item_id))
  }
  return out
}

/** 原版 getOnlineInfo 的公共请求头：随机 UA（mobile_ua 用手机 UA）、Referer=source_url、source.headers、Cookie。 */
function buildMenuHeaders(source: BookSource): Record<string, string> {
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

/**
 * 取一本在线书的目录：请求 book.path（书页 URL）→ 按书源类型解析 → 多页则递归拼接。
 * 返回 ChapterItem[]（index 为顺序编号 0..n-1）；失败（网络/解析/超 20 页/后续页失败）返回 null。
 *
 * deps.get 可注入（测试用 mock 替代真实 httpGet）。
 */
export async function fetchOnlineMenus(book: MenuBook, deps: MenuDeps = {}): Promise<ChapterItem[] | null> {
  const source = book?.source
  const startUrl = String(book?.path ?? '').trim()
  if (!source || !startUrl) return null
  // Legado JS 书源（type:'legado-js'）：目录走 bookInfo/chapterList（Worker 隔离环境），不看 book_menu 规则。
  if (isLegadoJsSource(source)) return fetchLegadoMenus(book, deps.get ? { get: deps.get } : {})
  if (!source.book_menu) return null

  const get: MenuGetter = deps.get ?? httpGet
  const visited = new Set<string>()
  let menusCount = 0

  const pageKey = (url: string): string => {
    try {
      const u = new URL(url)
      u.hash = ''
      return u.href
    } catch {
      return url
    }
  }

  const requestText = async (url: string): Promise<string | null> => {
    const baseHeaders = buildMenuHeaders(source)
    let requestUrl = url
    const options: HttpGetOptions = { headers: baseHeaders, timeout: MENU_TIMEOUT, strictSSL: false }
    const method = source.menu_method ? String(source.menu_method).toUpperCase() : 'GET'
    if (method === 'POST') {
      // 原版：POST 时把 URL 的 query 变成 x-www-form-urlencoded body，URL 去掉 query
      try {
        const u = new URL(url)
        options.method = 'POST'
        options.body = u.searchParams.toString()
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

  const getMenus = async (menuUrl: string): Promise<ChapterItem[] | null> => {

    if (source.book_menu_multi) {
      const key = pageKey(menuUrl)
      if (visited.has(key) || visited.size >= MAX_MENU_PAGES) return null
      visited.add(key)
    }

    const html = await requestText(menuUrl)
    if (html === null) return null

    if (isApiMenuSource(source)) {
      // API 目录：原版不走 appendHtmlMenuPages（多页仅 HTML 目录）
      const list = parseMenusApi(html, source, { bookId: book.book_id, progress: book.progress, offset: menusCount })
      if (!list || list.length <= 0) return null
      return list
    }

    const page = parseMenusHtml(html, source, menuUrl, {
      bookId: book.book_id,
      progress: book.progress,
      offset: menusCount,
      bookPath: book.path,
    })
    if (!page.menus.length) return null

    if (!source.book_menu_multi) return page.menus

    let menus = page.menus
    if (page.nextUrl) {
      menusCount += menus.length
      const nextMenus = await getMenus(page.nextUrl)
      if (!nextMenus || !nextMenus.length) return null
      menus = menus.concat(nextMenus)
    }
    return dedupeMenus(menus, book.progress)
  }

  try {
    return await getMenus(startUrl)
  } catch (e) {
    console.error('获取目录失败：' + startUrl, e)
    return null
  }
}
