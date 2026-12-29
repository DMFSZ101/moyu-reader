// 墨玉 · 在线书源：搜索 URL 构造 + HTML 搜索结果解析
// 语义来源：moyu-reader-re/analysis/report-online.md §1.4
// （原版 preload 的 findBookOnline / parseSearchResult HTML 分支，preload:2315-2354 / 2672-2799）。
// 纯函数、无网络：后续 Task 3 会在这个文件上补 API 源（key$$ / index$$）分支。
import * as cheerio from 'cheerio'
import iconv from 'iconv-lite'
import type { BookSource, SearchResultItem, SearchResultRule } from '../../src/shared/source-types'
import { filterContent, getResultByRule, getUrlDealJs } from './rules'
import { httpGet, type HttpGetOptions, type HttpResponse } from './http'
import { isLegadoJsSource } from '../../src/shared/legado-meta'
import { searchLegado } from './legadojs'
import { runSandboxFunctionBody } from './exprSandbox'

const KEYWORD_PLACEHOLDER = '###keyword###'

/** 去掉 search_url 的占位前缀（{{302}} / {{gb2312}} / {{escape}}），原版在拼 URL 时逐段 .replace 掉。 */
export function stripSearchUrlPrefixes(searchUrl: string): string {
  return String(searchUrl || '')
    .replace('{{302}}', '')
    .replace('{{gb2312}}', '')
    .replace('{{escape}}', '')
}

/**
 * 原版 `urlencode(keyword, 'gb2312')`（urlencode-gb2312-ignore）的等价实现，用已装的 iconv-lite：
 * 1) gb2312 编不了的字符直接丢掉（ignore；iconv-lite 会把它编成 '?'，用 roundtrip 判断后跳过）；
 * 2) 其余字符（含 ASCII）按 gb2312 字节 → 大写 %XX。
 */
export function encodeGb2312Keyword(keyword: string): string {
  let kept = ''
  for (const ch of keyword) {
    if (ch.charCodeAt(0) < 128) {
      kept += ch
      continue
    }
    if (iconv.decode(iconv.encode(ch, 'gb2312'), 'gb2312') === ch) kept += ch
  }
  const buf = iconv.encode(kept, 'gb2312')
  let out = ''
  for (const b of buf) out += '%' + b.toString(16).toUpperCase().padStart(2, '0')
  return out
}

/**
 * 构造书源搜索 URL：按 {{gb2312}} → gb2312 编码、{{escape}} → JS escape、否则 encodeURIComponent，
 * 并替换所有 ###keyword###。{{302}} 只是请求层的 POST-302 标记，这里剥掉。
 */
export function buildSearchUrl(keyword: string, source: Pick<BookSource, 'search_url'>): string {
  const raw = String(source?.search_url || '')
  const url = stripSearchUrlPrefixes(raw)
  let encoded: string
  if (raw.includes('{{gb2312}}')) {
    encoded = encodeGb2312Keyword(keyword)
  } else if (raw.includes('{{escape}}')) {
    encoded = escape(keyword)
  } else {
    encoded = encodeURIComponent(keyword)
  }
  return url.replaceAll(KEYWORD_PLACEHOLDER, encoded)
}

/** 原版 absUrl：http(s) 绝对地址原样返回；// 协议相对地址补 base 的协议；其余 new URL(url, base)。 */
export function absUrl(url: string | null | undefined, base: string | null | undefined): string | null {
  if (!url || !base) return null
  if (url.startsWith('http')) return url
  if (url.startsWith('//')) {
    const protocol = base.substring(0, base.indexOf('//'))
    if (!protocol) return null
    return protocol + url
  }
  try {
    return new URL(url, base).href
  } catch {
    return null
  }
}

/** 原版 HTML 分支的 author 清洗：去掉日期与「作者：」前缀。 */
function cleanAuthor(text: string): string {
  return text
    .replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}/, '')
    .replace(/作.{0,5}者.{0,5}[:：]/g, '')
    .trim()
}

/** 原版 HTML 分支的 url_type：1 直用（默认），2 url_replace_rules，3 url_suffix，4 getRedirectUrl（暂按 1 处理）。 */
function applyUrlType(url: string, sr: SearchResultRule): string | null {
  const urlType = sr.url_type === undefined || sr.url_type === null || sr.url_type === '' ? '1' : String(sr.url_type)
  if (urlType === '2') {
    if (sr.url_replace_rules) {
      for (const one of String(sr.url_replace_rules).split('&&')) {
        const pair = one.split('%%')
        if (pair.length === 2) {
          try {
            url = url.replaceAll(new RegExp(pair[0], 'g'), pair[1])
          } catch {
            // 正则非法就用原 url
          }
        }
      }
    }
    return url
  }
  if (urlType === '3') return url + (sr.url_suffix ? String(sr.url_suffix) : '')
  if (urlType === '4') {
    // TODO: 原版 type 4 走 getRedirectUrl(url, url_redirect, url_attr || 'href') 抓详情页取真实地址，
    // 该能力尚未实现（后续 Task）。先按 type 1 回退返回搜索页的原始 url，避免整条搜索结果被丢弃。
    return url
  }
  return url
}

/**
 * 解析 HTML 搜索结果页：cheerio.load → $(search_result.list) → 每条按 name/author/newest/remark/cover 规则
 * 取 $(el).find(sel).text()；url 用 url_attr || href 再 absUrl（base = 剥掉占位前缀的 search_url）。
 * 可选 limit：默认 10，负数表示倒序。
 */
export function parseSearchHtml(html: string, source: BookSource): SearchResultItem[] {
  const sr = source?.search_result
  if (!html || !sr || !sr.list) return []

  const $ = cheerio.load(html)
  let list
  try {
    list = $(sr.list).get()
  } catch {
    return []
  }
  if (!list.length) return []

  let limit = Number(sr.limit)
  if (!limit) limit = 10
  if (limit < 0) {
    limit = -limit
    list = list.reverse()
  }
  const max = Math.min(list.length, limit)

  // 原版 HTML 分支：absUrl 的 base 用去掉占位前缀的 search_url，并把 ###keyword### 换成 123。
  const urlBase = stripSearchUrlPrefixes(source.search_url || '').replace(KEYWORD_PLACEHOLDER, '123')
  const coverDomain = sr.cover_domain ? String(sr.cover_domain) : stripSearchUrlPrefixes(source.search_url || '')
  const coverAttrs = String(sr.cover_attr || 'src').split(',')

  const items: SearchResultItem[] = []
  for (let i = 0; i < max; i++) {
    try {
      const $el = $(list[i])
      const name = sr.name ? $el.find(sr.name).text().trim() : ''
      const author = sr.author ? cleanAuthor($el.find(sr.author).text()) : ''
      const newest = sr.newest ? $el.find(sr.newest).text().trim() : ''
      const remark = sr.remark ? $el.find(sr.remark).text().trim() : ''

      let url = absUrl($el.find(sr.url).attr(sr.url_attr || 'href'), urlBase)
      if (!url) continue
      url = applyUrlType(url, sr)
      if (!url) continue

      let cover = ''
      if (sr.cover) {
        for (const attr of coverAttrs) {
          const c = absUrl($el.find(sr.cover).attr(attr), coverDomain)
          if (c) {
            cover = c
            break
          }
        }
      }

      const item: SearchResultItem = {
        source: source.source_name,
        name,
        author,
        newest,
        remark,
        url,
        isAdd: false,
        sourceSnapshot: source,
      }
      if (cover) item.cover = cover
      items.push(item)
    } catch {
      // 单个条目的选择器非法（cheerio 抛错）时跳过这一条，不让整页解析失败
    }
  }
  return items
}

/** API 源判定：source_type === '2' 且 search_result.list 含 key$$ / index$$（缺一按 HTML 源处理，原版 2525-2533）。 */
export function isApiSearchSource(source: BookSource): boolean {
  if (String(source?.source_type ?? '') !== '2') return false
  const list = source?.search_result?.list
  if (!list) return false
  const rule = String(list)
  return rule.includes('key$$') || rule.includes('index$$')
}

function ruleText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

/**
 * 解析 API 源搜索结果 JSON（原版 parseSearchResult 的 API 分支，preload:1962-2051）。
 * 先 `},]` → `}]` 容错、执行 json_filter（old@@new，每项 old$$new），再 JSON.parse；
 * 用 getResultByRule 取 list/book_id/name/author/newest/remark/cover；book_id 可选 book_id_parse；
 * url 把 ###book_id### 替换后过 getUrlDealJs；limit 默认 10，负数倒序。
 */
export function parseSearchApi(jsonText: string, source: BookSource): SearchResultItem[] {
  const sr = source?.search_result
  if (!jsonText || !sr) return []

  let text = jsonText
  if (text.includes('},]')) text = text.replaceAll('},]', '}]')
  if (sr.json_filter) {
    for (const one of String(sr.json_filter).split('@@')) {
      const brr = one.split('$$')
      const oldd = brr[0]
      const neww = brr.length === 2 ? brr[1] : ''
      if (oldd) text = text.replaceAll(oldd, neww)
    }
  }

  let obj: any
  try {
    obj = JSON.parse(text)
  } catch {
    return []
  }
  if (!obj) return []

  let list: any = getResultByRule(obj, sr.list)
  if (!list || typeof list.length !== 'number' || list.length <= 0) return []
  list = list as any[]

  let limit = Number(sr.limit)
  if (!limit) limit = 10
  if (limit < 0) {
    limit = -limit
    list = [...list].reverse()
  }
  const max = Math.min(list.length, limit)

  const items: SearchResultItem[] = []
  let count = 0
  for (let i = 0; i < list.length; i++) {
    if (count >= max) break
    const one = list[i]

    let bookId: any = getResultByRule(one, sr.book_id)
    if (bookId === null || bookId === undefined || bookId === '') continue
    // 如果配置了 book_id_parse，则执行自定义 JS 处理 book_id（原版 new Function('book_id', …)）
    if (sr.book_id_parse && String(sr.book_id_parse).trim()) {
      try {
        const parsedResult = runSandboxFunctionBody(String(sr.book_id_parse), ['book_id'], [bookId])
        if (parsedResult) bookId = parsedResult
      } catch {
        // book_id_parse 执行错误：按原版保留原 book_id
      }
    }
    const bookIdText = String(bookId)

    let bookName: any = getResultByRule(one, sr.name)
    if (bookName !== null && bookName !== undefined && typeof bookName !== 'string') bookName = String(bookName)
    if (bookName) bookName = bookName.replace('《', '').replace('》', '')

    let url = String(sr.url ?? '').replaceAll('###book_id###', bookIdText)
    url = getUrlDealJs(url)

    const item: SearchResultItem = {
      source: source.source_name,
      name: bookName ? String(bookName) : '',
      author: ruleText(getResultByRule(one, sr.author)),
      newest: ruleText(getResultByRule(one, sr.newest)),
      remark: ruleText(getResultByRule(one, sr.remark)),
      url,
      book_id: bookIdText,
      isAdd: false,
      sourceSnapshot: source,
    }

    const coverUrl = getResultByRule(one, sr.cover)
    if (coverUrl) {
      const coverDomain = sr.cover_domain ? String(sr.cover_domain) : stripSearchUrlPrefixes(source.search_url || '')
      const c = absUrl(String(coverUrl), coverDomain)
      if (c) item.cover = c
    }

    if (sr.filter_search && Array.isArray(sr.search_filter) && sr.search_filter.length > 0) {
      const filter = sr.search_filter
      item.name = filterContent(item.name, filter)
      item.author = filterContent(item.author, filter)
      item.newest = filterContent(item.newest, filter)
      item.remark = filterContent(item.remark, filter)
    }

    items.push(item)
    count++
  }
  return items
}

/** 按书源类型分派搜索结果解析：API 规则源走 parseSearchApi，其余走 parseSearchHtml。 */
export function parseSearchResult(text: string, source: BookSource): SearchResultItem[] {
  return isApiSearchSource(source) ? parseSearchApi(text, source) : parseSearchHtml(text, source)
}

/** searchOnline 的依赖注入（测试用 mock 替身）；不传 get 就用真实 httpGet。 */
export interface SearchOnlineDeps {
  get?: (url: string, options?: HttpGetOptions) => Promise<HttpResponse>
}

export interface SearchOnlineOptions extends SearchOnlineDeps {
  /** 同时请求的书源数（默认 min(书源数, 65)，同原版 multiRequest） */
  concurrency?: number
  /** 覆盖每个书源的超时毫秒（默认 source.time_out，缺省 7000） */
  timeout?: number
}

const DEFAULT_SEARCH_TIMEOUT = 7000
/** 原版 findBookOnline 的并发上限：multiRequest(urls, sources, min(urls.length, 65)) */
export const DEFAULT_SEARCH_CONCURRENCY = 65
const SEARCH_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** 原版 _sendSingleRequest 的搜索请求头：桌面 UA、Referer=书源主页、source.headers、Cookie。 */
export function buildSearchHeaders(source: BookSource): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': SEARCH_USER_AGENT,
    Connection: 'keep-alive',
    Referer: source.source_url || '',
  }
  if (source.headers && typeof source.headers === 'object') Object.assign(headers, source.headers)
  if (source.cookie) headers['Cookie'] = source.cookie
  return headers
}

/**
 * 请求单个书源并解析结果。
 * - `{{302}}` 前缀（原版 preload:3142-3230）：POST 到 '?' 前，body 是 query 串，
 *   application/x-www-form-urlencoded；httpGet 遇 301/302 会按原版规则改 GET 跟 Location。
 * - 其余就是 httpGet GET → parseSearchResult（HTML / API 由 parseSearchResult 分派）。
 * - 失败返回 []，不影响其他书源。
 */
async function searchOneSource(
  keyword: string,
  source: BookSource,
  get: (url: string, options?: HttpGetOptions) => Promise<HttpResponse>,
  timeoutOverride?: number,
): Promise<SearchResultItem[]> {
  // Legado JS 书源（type:'legado-js'）：不走 search_url 规则，直接跑 Worker 隔离环境里的 search(keyword,page)。
  if (isLegadoJsSource(source)) {
    const legadoDeps = timeoutOverride === undefined ? { get } : { get, timeout: timeoutOverride }
    return searchLegado(keyword, source, legadoDeps)
  }
  const rawSearchUrl = String(source.search_url || '')
  const url = buildSearchUrl(keyword, source)
  if (!url) return []
  const timeout = timeoutOverride ?? (Number(source.time_out) > 0 ? Number(source.time_out) : DEFAULT_SEARCH_TIMEOUT)
  const headers = buildSearchHeaders(source)
  let requestUrl = url
  const options: HttpGetOptions = { headers, timeout, strictSSL: false }
  if (rawSearchUrl.includes('{{302}}')) {
    const qi = url.indexOf('?')
    if (qi >= 0) {
      requestUrl = url.slice(0, qi)
      options.method = 'POST'
      options.body = url.slice(qi + 1)
      options.headers = { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }
    }
  }
  const res = await get(requestUrl, options)
  if (!res || !res.ok || !res.text) return []
  return parseSearchResult(res.text, source)
}

/**
 * 跨书源搜索（原版 findBookOnline）：对每个书源 buildSearchUrl → httpGet → parseSearchResult，
 * 汇总所有结果后按 sortSearchResults 的匹配度排序返回（同分保持书源原顺序）。
 * 单个书源失败只丢它自己的结果，不影响别的源。
 * 并发控制：默认 min(书源数, 65) 个同时（原版 multiRequest 的上限）。
 */
export async function searchOnline(
  keyword: string,
  sources: BookSource[],
  options: SearchOnlineOptions = {},
): Promise<SearchResultItem[]> {
  const q = String(keyword ?? '').trim()
  const list = (Array.isArray(sources) ? sources : []).filter(
    (s) => s && (s.search_url || isLegadoJsSource(s)),
  )
  if (!q || !list.length) return []

  const get = options.get ?? httpGet
  const concurrency = Math.max(
    1,
    Math.min(list.length, Math.floor(options.concurrency ?? DEFAULT_SEARCH_CONCURRENCY) || 1),
  )
  const buckets: SearchResultItem[][] = list.map(() => [])
  let cursor = 0

  async function worker(): Promise<void> {
    while (cursor < list.length) {
      const i = cursor++
      const t0 = Date.now()
      try {
        const list0 = await searchOneSource(q, list[i], get, options.timeout)
        // P1-2：记录每个来源本次搜索的耗时（来源 chip 上显示，帮用户快速判断哪个源值得点）
        const ms = Math.max(0, Date.now() - t0)
        buckets[i] = list0.map((it) => ({ ...it, latencyMs: ms }))
      } catch {
        buckets[i] = []
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  // 原版在 UI 层做「结果按匹配度排序」；这里在 searchOnline 返回前统一排序，调用方（弹窗）直接用返回顺序。
  return sortSearchResults(buckets.flat(), q)
}

/** 结果排序（原版 index:44580-44652）：书名完全匹配 > 书名包含关键词 > 其他（按含关键词字符数降序）。 */
export function sortSearchResults(items: SearchResultItem[], keyword: string): SearchResultItem[] {
  const q = String(keyword ?? '').trim()
  if (!q) return [...items]
  const chars = Array.from(new Set(q))
  const rank = (item: SearchResultItem): number => {
    const name = String(item.name ?? '')
    if (name === q) return 2
    if (name.includes(q)) return 1
    return 0
  }
  const overlap = (item: SearchResultItem): number => chars.filter((c) => String(item.name ?? '').includes(c)).length
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(b.item) - rank(a.item) || overlap(b.item) - overlap(a.item) || a.i - b.i)
    .map((x) => x.item)
}
