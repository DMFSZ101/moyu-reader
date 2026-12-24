import { describe, expect, it } from 'vitest'
import {
  cleanHtmlContent,
  fetchOnlineChapter,
  getChapterContentUrl,
  getNextPageUrl,
  isApiChapterSource,
  parseChapterApi,
  parseChapterContent,
  parseChapterHtml,
} from '../../node/source/content'
import type { HttpGetOptions, HttpResponse } from '../../node/source/http'
import type { BookSource } from '../../src/shared/source-types'
import type { ChapterItem } from '../../src/shared/types'

function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    search_url: 'https://example.com/s?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    book_menu: '.ds dd a',
    chapter_title: 'h1.title',
    chapter_content: '#content',
    ...over,
  }
}

function apiSource(over: Partial<BookSource> = {}): BookSource {
  return makeSource({
    source_name: 'API正文源',
    source_type: '2',
    chapter_title: 'key$$data.key$$title',
    chapter_content: 'key$$data.key$$content',
    ...over,
  })
}

interface GetCall {
  url: string
  options?: HttpGetOptions
}

/** 按 URL 返回固定页面的 mock getter（记录调用）。 */
function mockGet(pages: Record<string, string>): {
  get: (url: string, options?: HttpGetOptions) => Promise<HttpResponse>
  calls: GetCall[]
} {
  const calls: GetCall[] = []
  const get = async (url: string, options?: HttpGetOptions): Promise<HttpResponse> => {
    calls.push({ url, options })
    const text = pages[url]
    if (text === undefined) return { ok: false, status: 404, text: '', finalUrl: url }
    return { ok: true, status: 200, text, finalUrl: url }
  }
  return { get, calls }
}

function menu(url: string, name = '第一章'): ChapterItem {
  return { name, url, index: 0 }
}

// ———————————————————— cleanHtmlContent ————————————————————

describe('cleanHtmlContent', () => {
  it('turns <br> (and <br/>) into \\n', () => {
    expect(cleanHtmlContent('第一段<br>第二段')).toBe('第一段\n第二段')
    expect(cleanHtmlContent('第一段<br/>第二段')).toBe('第一段\n第二段')
  })

  it('strips comments and span tags, converts &nbsp; to a space', () => {
    expect(cleanHtmlContent('a<!-- 注释 --><span class="s">b</span>c')).toBe('abc')
    expect(cleanHtmlContent('你好&nbsp;世界')).toBe('你好 世界')
  })

  it('turns block tags into 4-space indent / newline', () => {
    expect(cleanHtmlContent('<p>abc</p>')).toBe('    abc\n')
    expect(cleanHtmlContent('a<div>b</div>c')).toBe('a    b\nc')
  })

  it('returns empty string for falsy input', () => {
    expect(cleanHtmlContent('')).toBe('')
  })
})

// ———————————————————— parseChapterContent ————————————————————

describe('parseChapterContent', () => {
  it('prefixes each non-empty paragraph with 3 spaces and ends with newlines', () => {
    expect(parseChapterContent('第一段\n\n第二段')).toBe('   第一段\n   第二段\n\n')
    expect(parseChapterContent('  第一段  \n\n  第二段 ')).toBe('   第一段\n   第二段\n\n')
  })

  it('converts tabs to paragraph breaks and skips blank lines', () => {
    expect(parseChapterContent('甲\t乙\n\n\n丙')).toBe('   甲\n   乙\n   丙\n\n')
    expect(parseChapterContent('')).toBe('\n')
  })
})

// ———————————————————— parseChapterHtml ————————————————————

const CHAPTER_HTML = `<!doctype html>
<html><body>
<h1 class="title">第一章 初入江湖</h1>
<div id="content">
  第一段<br>第二段
  <script>document.write('脚本广告')</script>
  <style>.x{color:red}</style>
  <a href="/link">点我</a>
</div>
</body></html>`

describe('parseChapterHtml', () => {
  it('reads chapter_title text and content innerHTML, removes a/script/style, br→newline, 3-space paragraphs', () => {
    const res = parseChapterHtml(CHAPTER_HTML, makeSource())
    expect(res).not.toBeNull()
    expect(res!.title).toBe('第一章 初入江湖')
    expect(res!.content).toBe('   第一段\n   第二段\n\n')
    expect(res!.content).not.toContain('脚本广告')
    expect(res!.content).not.toContain('点我')
    expect(res!.content).not.toContain('<')
  })

  it('returns null when the chapter content element is missing or empty', () => {
    expect(parseChapterHtml('<h1 class="title">T</h1><div>空</div>', makeSource())).toBeNull()
    expect(parseChapterHtml('<h1 class="title">T</h1><div id="content"></div>', makeSource())).toBeNull()
  })

  it('removes selector_filter elements (array; also accepts a plain string)', () => {
    const html = '<h1 class="title">T</h1><div id="content"><p>正文</p><div class="ad">广告位</div><span>保留</span></div>'
    const res = parseChapterHtml(html, makeSource({ selector_filter: ['div.ad'] }))
    expect(res!.content).toContain('正文')
    expect(res!.content).toContain('保留')
    expect(res!.content).not.toContain('广告位')

    const res2 = parseChapterHtml(html, makeSource({ selector_filter: 'div.ad' }))
    expect(res2!.content).not.toContain('广告位')
  })

  it('applies content_filter: base64("regex%&&%replacement") pairs', () => {
    const html = '<h1 class="title">T</h1><div id="content"><p>正广告文</p></div>'
    const filter = [Buffer.from('广告%&&%', 'utf8').toString('base64')]
    const res = parseChapterHtml(html, makeSource({ content_filter: filter }))
    expect(res!.content).toContain('正文')
    expect(res!.content).not.toContain('广告')

    const replace = [Buffer.from('正%&&%真的', 'utf8').toString('base64')]
    const res2 = parseChapterHtml(html, makeSource({ content_filter: replace }))
    expect(res2!.content).toContain('真的广告文')
  })

  it('strips the chapter title text from the content (原版 parseStr)', () => {
    const html = '<h1 class="title">第一章 开端</h1><div id="content">第一章 开端<br>正文</div>'
    const res = parseChapterHtml(html, makeSource())
    expect(res!.content).toBe('   正文\n\n')
  })

  it('cleans bookName out of content (only within first 80 chars)', () => {
    const html = '<h1 class="title">第一章 开端</h1><div id="content">测试书<br>正文</div>'
    const res = parseChapterHtml(html, makeSource(), { bookName: '测试书' })
    expect(res!.content).toContain('正文')
    expect(res!.content).not.toContain('测试书')
  })

  it('removes bookName only once (原版只删第一处，不能连删两次)', () => {
    const html = '<h1 class="title">第一章 开端</h1><div id="content">测试书测试书正文</div>'
    const res = parseChapterHtml(html, makeSource(), { bookName: '测试书' })
    expect(res!.content).toBe('   测试书正文\n\n')
  })

  it('chapter_content_type 2: uses contentHtml (fetched separately) as the whole-page text', () => {
    const html = '<h1 class="title">第一章</h1><input id="bookPartResourceUrl" value="/content/1.txt">'
    const src = makeSource({ chapter_content_type: '2', chapter_content: '#bookPartResourceUrl', chapter_content_attr: 'value' })
    expect(parseChapterHtml(html, src)).toBeNull() // 没有 contentHtml，纯解析做不了
    const res = parseChapterHtml(html, src, { contentHtml: '内容一<br>内容二' })
    expect(res).toEqual({ title: '第一章', content: '   内容一\n   内容二\n\n' })
  })
})

describe('getChapterContentUrl', () => {
  it('reads chapter_content_attr (default href) and resolves it against the chapter page URL', () => {
    const html = '<a id="content" href="/c/1.html">x</a>'
    expect(getChapterContentUrl(html, makeSource(), 'https://example.com/book/1/1.html')).toBe('https://example.com/c/1.html')

    const input = '<input id="u" value="read/1.txt">'
    const src = makeSource({ chapter_content: '#u', chapter_content_attr: 'value' })
    expect(getChapterContentUrl(input, src, 'https://example.com/book/1/1.html')).toBe('https://example.com/book/1/read/1.txt')
  })

  it('returns null when the attribute is missing', () => {
    expect(getChapterContentUrl('<div id="content">x</div>', makeSource(), 'https://example.com/a')).toBeNull()
  })
})

// ———————————————————— getNextPageUrl ————————————————————

describe('getNextPageUrl', () => {
  const page = (href: string, text = '下一页') =>
    `<h1 class="title">T</h1><div id="content">正文</div><a class="next" href="${href}">${text}</a>`

  it('finds the next page by next_btn selector + next_val text', () => {
    const src = makeSource({ multi_page: true, next_btn: 'a.next', next_val: '下一页' })
    expect(getNextPageUrl(page('/book/1/2.html'), src, 'https://example.com/book/1/1.html')).toBe(
      'https://example.com/book/1/2.html',
    )
    expect(getNextPageUrl(page('/book/1/2.html', '上一页'), src, 'https://example.com/book/1/1.html')).toBeNull()
  })

  it('picks the matching one among several next_btn elements', () => {
    const html = '<a class="n" href="/2.html">上一页</a><a class="n" href="/4.html">下一页</a>'
    const src = makeSource({ multi_page: true, next_btn: 'a.n', next_val: '下一页' })
    expect(getNextPageUrl(html, src, 'https://example.com/1.html')).toBe('https://example.com/4.html')
  })

  it('supports **pageTag** page counters (with and without brackets)', () => {
    const html = '<span id="pageTag">（1/3）</span><a id="next" href="/2.html">下一页</a>'
    const src = makeSource({ multi_page: true, next_btn: '#next', next_val: '**pageTag**#pageTag' })
    expect(getNextPageUrl(html, src, 'https://example.com/1.html')).toBe('https://example.com/2.html')

    const last = html.replace('（1/3）', '（3/3）')
    expect(getNextPageUrl(last, src, 'https://example.com/1.html')).toBeNull()

    const noBrackets = '<span id="pageTag">1/3</span><a id="next" href="/2.html">下一页</a>'
    const src2 = makeSource({ multi_page: true, next_btn: '#next', next_val: '**pageTag****noBrackets**#pageTag' })
    expect(getNextPageUrl(noBrackets, src2, 'https://example.com/1.html')).toBe('https://example.com/2.html')
  })

  it('returns null when multi_page is off or there is no next_btn', () => {
    expect(getNextPageUrl(page('/2.html'), makeSource({ next_btn: 'a.next', next_val: '下一页' }), 'https://e.com/1')).toBeNull()
    expect(getNextPageUrl(page('/2.html'), makeSource({ multi_page: true }), 'https://e.com/1')).toBeNull()
  })
})

// ———————————————————— parseChapterApi ————————————————————

describe('parseChapterApi', () => {
  it('reads title/content through key$$ rules', () => {
    const json = JSON.stringify({ data: { title: '第一章 开端', content: '<p>正文&nbsp;一</p><p>正文2</p>' } })
    const res = parseChapterApi(json, apiSource())
    expect(res!.title).toBe('第一章 开端')
    expect(res!.content).toContain('正文 一')
    expect(res!.content).toContain('正文2')
  })

  it('removes bookName only once from API content (原版只删第一处)', () => {
    const json = JSON.stringify({ data: { title: '第一章', content: '测试书测试书正文' } })
    const res = parseChapterApi(json, apiSource(), { bookName: '测试书' })
    expect(res!.content).toBe('   测试书正文\n\n')
  })

  it('tolerates the },] JSON quirk and returns null for bad JSON', () => {
    const broken = '{"data":[{"title":"一","content":"正文"},]}'
    const rule = apiSource()
    const listSource = apiSource({
      chapter_title: 'key$$data.index$$0.key$$title',
      chapter_content: 'key$$data.index$$0.key$$content',
    })
    expect(parseChapterApi(broken, listSource)!.title).toBe('一')
    expect(parseChapterApi('not json', rule)).toBeNull()
  })

  it('isApiChapterSource: source_type 2 AND chapter_content contains key$$ / index$$', () => {
    expect(isApiChapterSource(apiSource())).toBe(true)
    expect(isApiChapterSource(apiSource({ chapter_content: '#content' }))).toBe(false)
    expect(isApiChapterSource(makeSource({ source_type: '2', chapter_content: 'key$$content' }))).toBe(true)
    expect(isApiChapterSource(makeSource())).toBe(false)
  })
})

// ———————————————————— fetchOnlineChapter ————————————————————

const BOOK_URL = 'https://example.com/book/1/'
const MENU_HTML = `<div class="ds">
  <dd><a href="/book/1/1.html">第一章 初入江湖</a></dd>
  <dd><a href="/book/1/2.html">第二章 风起云涌</a></dd>
</div>`

describe('fetchOnlineChapter', () => {
  it('requests the menu page, takes menus[index].url, requests the chapter and returns {title, content}', async () => {
    const { get, calls } = mockGet({
      [BOOK_URL]: MENU_HTML,
      'https://example.com/book/1/1.html': CHAPTER_HTML,
    })
    const book = { path: BOOK_URL, name: '测试书', source: makeSource(), book_id: 'b1' }

    const res = await fetchOnlineChapter(book, 0, { get })

    expect(res).toEqual({ title: '第一章 初入江湖', content: '   第一段\n   第二段\n\n' })
    expect(calls.map((c) => c.url)).toEqual([BOOK_URL, 'https://example.com/book/1/1.html'])
    expect(calls[1].options!.strictSSL).toBe(false)
    expect(calls[1].options!.headers!['Referer']).toBe('https://example.com/')
    expect(calls[1].options!.timeout).toBe(6500)
  })

  it('uses deps.menus directly (no menu request) and reaches the second chapter by index', async () => {
    const html2 = '<h1 class="title">第二章 风起云涌</h1><div id="content">第二章正文</div>'
    const { get, calls } = mockGet({ 'https://example.com/book/1/2.html': html2 })
    const menus: ChapterItem[] = [
      { name: '第一章', url: 'https://example.com/book/1/1.html', index: 0 },
      { name: '第二章', url: 'https://example.com/book/1/2.html', index: 1 },
    ]
    const res = await fetchOnlineChapter({ path: BOOK_URL, source: makeSource() }, 1, { get, menus })
    expect(res).toEqual({ title: '第二章 风起云涌', content: '   第二章正文\n\n' })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://example.com/book/1/2.html')
  })

  it('returns null for an out-of-range index or a missing source/path', async () => {
    const { get } = mockGet({})
    expect(await fetchOnlineChapter({ path: BOOK_URL, source: makeSource() }, 5, { get, menus: [] })).toBeNull()
    expect(await fetchOnlineChapter({ path: BOOK_URL }, 0, { get })).toBeNull()
    expect(await fetchOnlineChapter({ path: '', source: makeSource() }, 0, { get })).toBeNull()
  })

  it('chapter_content_type 2: fetches the attribute URL (absUrl) then parses the whole page text', async () => {
    const chapterPage =
      '<h1 class="title">第一章</h1><input id="bookPartResourceUrl" value="/content/1.txt">'
    const contentText = '<p>内容一</p><br><p>内容二</p>'
    const { get, calls } = mockGet({
      'https://example.com/book/1/1.html': chapterPage,
      'https://example.com/content/1.txt': contentText,
    })
    const source = makeSource({
      chapter_content_type: '2',
      chapter_content: '#bookPartResourceUrl',
      chapter_content_attr: 'value',
    })
    const res = await fetchOnlineChapter(
      { path: BOOK_URL, source },
      0,
      { get, menus: [menu('https://example.com/book/1/1.html')] },
    )
    expect(res).not.toBeNull()
    expect(res!.content).toContain('内容一')
    expect(res!.content).toContain('内容二')
    expect(calls.map((c) => c.url)).toEqual(['https://example.com/book/1/1.html', 'https://example.com/content/1.txt'])
    expect(calls[1].options!.headers!['Referer']).toBe('https://example.com/book/1/1.html')
    expect(calls[1].options!.timeout).toBe(7000)
  })

  it('multi_page: next_btn + next_val joins two pages', async () => {
    const page1 =
      '<h1 class="title">第一章</h1><div id="content">第一页内容<a class="next" href="/book/1/1_2.html">下一页</a></div>'
    const page2 = '<h1 class="title">第一章</h1><div id="content">第二页内容</div>'
    const { get, calls } = mockGet({
      'https://example.com/book/1/1.html': page1,
      'https://example.com/book/1/1_2.html': page2,
    })
    const source = makeSource({ multi_page: true, next_btn: 'a.next', next_val: '下一页' })
    const res = await fetchOnlineChapter(
      { path: BOOK_URL, source },
      0,
      { get, menus: [menu('https://example.com/book/1/1.html')] },
    )
    expect(res!.content).toContain('第一页内容')
    expect(res!.content).toContain('第二页内容')
    expect(res!.content).toBe('   第一页内容\n\n    第二页内容')
    expect(calls.map((c) => c.url)).toEqual(['https://example.com/book/1/1.html', 'https://example.com/book/1/1_2.html'])
  })

  it('multi_page: a failing next page makes the whole chapter null', async () => {
    const page1 =
      '<h1 class="title">第一章</h1><div id="content">第一页<a class="next" href="/book/1/1_2.html">下一页</a></div>'
    const { get } = mockGet({ 'https://example.com/book/1/1.html': page1 })
    const source = makeSource({ multi_page: true, next_btn: 'a.next', next_val: '下一页' })
    expect(
      await fetchOnlineChapter({ path: BOOK_URL, source }, 0, { get, menus: [menu('https://example.com/book/1/1.html')] }),
    ).toBeNull()
  })

  it('sends POST form body when content_method is POST (and __json_body__ as raw body)', async () => {
    const { get, calls } = mockGet({
      'https://example.com/book/1/1.html': CHAPTER_HTML,
      'https://example.com/api/chapter': CHAPTER_HTML,
    })
    const source = makeSource({ content_method: 'POST' })
    await fetchOnlineChapter(
      { path: BOOK_URL, source },
      0,
      { get, menus: [menu('https://example.com/api/chapter?a=1&b=2')] },
    )
    expect(calls[0].url).toBe('https://example.com/api/chapter')
    expect(calls[0].options!.method).toBe('POST')
    expect(calls[0].options!.body).toBe('a=1&b=2')
    expect(calls[0].options!.headers!['Content-Type']).toBe('application/x-www-form-urlencoded')

    const { get: get2, calls: calls2 } = mockGet({ 'https://example.com/api/chapter': CHAPTER_HTML })
    const url = 'https://example.com/api/chapter?__json_body__=' + encodeURIComponent('{"a":1}')
    await fetchOnlineChapter({ path: BOOK_URL, source }, 0, { get: get2, menus: [menu(url)] })
    expect(calls2[0].url).toBe('https://example.com/api/chapter')
    expect(calls2[0].options!.body).toBe('{"a":1}')
  })

  it('API source: JSON body via key$$ rules, single page', async () => {
    const json = JSON.stringify({ data: { title: '第一章 开端', content: '<p>API正文</p>' } })
    const { get, calls } = mockGet({ 'https://api.example.com/chapter/1': json })
    const source = apiSource()
    const res = await fetchOnlineChapter(
      { path: 'https://api.example.com/book/1', source },
      0,
      { get, menus: [menu('https://api.example.com/chapter/1')] },
    )
    expect(res!.title).toBe('第一章 开端')
    expect(res!.content).toContain('API正文')
    expect(calls).toHaveLength(1)
  })

  it('API source multi_page: has_next / next_url expressions (eval with result, curPage)', async () => {
    const page1 = JSON.stringify({ data: { title: '第一章', content: '第一页', next: true, nextUrl: 'https://api.example.com/chapter/2' } })
    const page2 = JSON.stringify({ data: { title: '第一章', content: '第二页', next: false } })
    const { get, calls } = mockGet({
      'https://api.example.com/chapter/1': page1,
      'https://api.example.com/chapter/2': page2,
    })
    const source = apiSource({
      multi_page: true,
      has_next: 'result.data.next',
      next_url: 'result.data.nextUrl',
    })
    const res = await fetchOnlineChapter(
      { path: 'https://api.example.com/book/1', source },
      0,
      { get, menus: [menu('https://api.example.com/chapter/1')] },
    )
    expect(res!.content).toContain('第一页')
    expect(res!.content).toContain('第二页')
    expect(calls.map((c) => c.url)).toEqual(['https://api.example.com/chapter/1', 'https://api.example.com/chapter/2'])
  })

  it('API source multi_page: ###item_id### in next_url is substituted from the menu item_id', async () => {
    const page1 = JSON.stringify({
      data: { title: '第一章', content: '第一页', next: true, nextUrl: 'https://api.example.com/chapter/###item_id###/2' },
    })
    const page2 = JSON.stringify({ data: { title: '第一章', content: '第二页', next: false } })
    const { get, calls } = mockGet({
      'https://api.example.com/chapter/7/1': page1,
      'https://api.example.com/chapter/7/2': page2,
    })
    const source = apiSource({ multi_page: true, has_next: 'result.data.next', next_url: 'result.data.nextUrl' })
    const item: ChapterItem = { name: '第一章', url: 'https://api.example.com/chapter/7/1', index: 0, item_id: '7' }
    const res = await fetchOnlineChapter(
      { path: 'https://api.example.com/book/1', source },
      0,
      { get, menus: [item] },
    )
    expect(res!.content).toContain('第一页')
    expect(res!.content).toContain('第二页')
    expect(calls.map((c) => c.url)).toEqual(['https://api.example.com/chapter/7/1', 'https://api.example.com/chapter/7/2'])
  })

  it('MAX_CONTENT_PAGES: HTML multi_page is truncated at 20 pages, keeping the content fetched so far', async () => {
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 25; i++) {
      pages[`https://example.com/book/1/${i}.html`] =
        `<h1 class="title">第一章</h1><div id="content">第${i}页内容<a class="next" href="/book/1/${i + 1}.html">下一页</a></div>`
    }
    const { get, calls } = mockGet(pages)
    const source = makeSource({ multi_page: true, next_btn: 'a.next', next_val: '下一页' })
    const res = await fetchOnlineChapter(
      { path: BOOK_URL, source },
      0,
      { get, menus: [menu('https://example.com/book/1/1.html')] },
    )
    expect(res).not.toBeNull()
    expect(res!.content).toContain('第1页内容')
    expect(res!.content).toContain('第20页内容')
    expect(res!.content).not.toContain('第21页内容')
    expect(calls).toHaveLength(20)
  })

  it('MAX_CONTENT_PAGES: API multi_page is truncated at 20 pages instead of returning null', async () => {
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 25; i++) {
      pages[`https://api.example.com/chapter/${i}`] = JSON.stringify({
        data: { title: '第一章', content: `第${i}页`, next: i < 25, nextUrl: `https://api.example.com/chapter/${i + 1}` },
      })
    }
    const { get, calls } = mockGet(pages)
    const source = apiSource({ multi_page: true, has_next: 'result.data.next', next_url: 'result.data.nextUrl' })
    const res = await fetchOnlineChapter(
      { path: 'https://api.example.com/book/1', source },
      0,
      { get, menus: [menu('https://api.example.com/chapter/1')] },
    )
    expect(res).not.toBeNull()
    expect(res!.content).toContain('第1页')
    expect(res!.content).toContain('第20页')
    expect(res!.content).not.toContain('第21页')
    expect(calls).toHaveLength(20)
  })
})
