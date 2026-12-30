import { describe, expect, it } from 'vitest'
import {
  fetchOnlineMenus,
  isApiMenuSource,
  parseMenusApi,
  parseMenusHtml,
} from '../../node/source/menus'
import type { HttpGetOptions, HttpResponse } from '../../node/source/http'
import type { BookSource } from '../../src/shared/source-types'

function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    search_url: 'https://example.com/s?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    book_menu: '.ds dd a',
    chapter_content: '#content',
    ...over,
  }
}

function apiSource(over: Partial<BookSource> = {}): BookSource {
  return makeSource({
    source_name: 'API目录源',
    source_url: 'https://api.example.com/',
    source_type: '2',
    book_menu: 'key$$data.key$$list',
    item_id: 'key$$id',
    item_name: 'key$$title',
    item_url: 'https://api.example.com/chapter/###item_id###?book=###book_id###',
    ...over,
  })
}

const MENU_HTML = `
<div class="ds">
  <dl>
    <dd><a href="/book/1/1.html">第一章 初入江湖</a></dd>
    <dd><a href="/book/1/2.html">第二章 风起云涌</a></dd>
    <dd><a href="3.html">第三章 小试牛刀</a></dd>
  </dl>
</div>`

const MENU_URL = 'https://example.com/book/1/'

interface GetCall {
  url: string
  options?: HttpGetOptions
}

/** 按 URL 返回固定页面的 mock getter（记录调用）。 */
function mockGet(pages: Record<string, string>): { get: (url: string, options?: HttpGetOptions) => Promise<HttpResponse>; calls: GetCall[] } {
  const calls: GetCall[] = []
  const get = async (url: string, options?: HttpGetOptions): Promise<HttpResponse> => {
    calls.push({ url, options })
    const text = pages[url]
    if (text === undefined) return { ok: false, status: 404, text: '', finalUrl: url }
    return { ok: true, status: 200, text, finalUrl: url }
  }
  return { get, calls }
}

describe('parseMenusHtml', () => {
  it('cuts book_menu items: length / name / abs url (href, book_menu_attr, 相对地址)', () => {
    const page = parseMenusHtml(MENU_HTML, makeSource(), MENU_URL)

    expect(page.menus).toHaveLength(3)
    expect(page.menus[0]).toMatchObject({ name: '第一章 初入江湖', url: 'https://example.com/book/1/1.html', index: 0 })
    expect(page.menus[1]).toMatchObject({ name: '第二章 风起云涌', url: 'https://example.com/book/1/2.html', index: 1 })
    expect(page.menus[2]).toMatchObject({ name: '第三章 小试牛刀', url: 'https://example.com/book/1/3.html', index: 2 })
    expect(page.nextUrl).toBeNull()
  })

  it('uses book_menu_attr when configured instead of href', () => {
    const html = '<div class="ds"><dd><a data-href="/c/1.html">第一章</a></dd></div>'
    const page = parseMenusHtml(html, makeSource({ book_menu_attr: 'data-href' }), MENU_URL)
    expect(page.menus).toHaveLength(1)
    expect(page.menus[0].url).toBe('https://example.com/c/1.html')
  })

  it('reverses the list when book_menu_order is desc', () => {
    const page = parseMenusHtml(MENU_HTML, makeSource({ book_menu_order: 'desc' }), MENU_URL)
    expect(page.menus.map((m) => m.name)).toEqual(['第三章 小试牛刀', '第二章 风起云涌', '第一章 初入江湖'])
    expect(page.menus.map((m) => m.index)).toEqual([0, 1, 2])
  })

  it('renumbers indices contiguously after items without a URL are skipped (no holes)', () => {
    const html = `<div class="ds">
      <dd><a href="/book/1/1.html">第一章</a></dd>
      <dd><a>第二章（无链接）</a></dd>
      <dd><a href="/book/1/3.html">第三章</a></dd>
    </div>`
    const page = parseMenusHtml(html, makeSource(), MENU_URL, { progress: 1 })
    expect(page.menus.map((m) => m.name)).toEqual(['第一章', '第三章'])
    expect(page.menus.map((m) => m.index)).toEqual([0, 1])
    expect(page.menus[1].isCur).toBe(true)
    expect(page.menus[0].isCur).toBe(false)

    const offsetPage = parseMenusHtml(html, makeSource(), MENU_URL, { offset: 5 })
    expect(offsetPage.menus.map((m) => m.index)).toEqual([5, 6])
  })

  it('falls back to onclick (window.open / location.href) when href is missing', () => {
    const html = `
<div class="ds">
  <dd><a onclick="window.open('/book/1/9.html')">第九章</a></dd>
  <dd><a onclick="location.href='ch10.html'">第十章</a></dd>
</div>`
    const page = parseMenusHtml(html, makeSource(), 'https://example.com/book/1/', {
      bookPath: 'https://example.com/book/1/index.html',
    })
    expect(page.menus.map((m) => m.url)).toEqual([
      'https://example.com/book/1/9.html',
      'https://example.com/book/1/ch10.html',
    ])
  })

  it('returns an empty page (not a throw) for an invalid selector', () => {
    expect(parseMenusHtml('<div></div>', makeSource({ book_menu: ':::' }), MENU_URL).menus).toEqual([])
  })

  it('reports nextUrl for book_menu_multi_node and honours book_menu_multi_node_text', () => {
    const html = MENU_HTML + '<a class="next" href="/book/1/page2.html">下一页</a>'
    const src = makeSource({ book_menu_multi: true, book_menu_multi_node: 'a.next', book_menu_multi_node_text: '下一页' })
    expect(parseMenusHtml(html, src, MENU_URL).nextUrl).toBe('https://example.com/book/1/page2.html')

    const wrongText = makeSource({ book_menu_multi: true, book_menu_multi_node: 'a.next', book_menu_multi_node_text: '下一章' })
    expect(parseMenusHtml(html, wrongText, MENU_URL).nextUrl).toBeNull()
  })

  it('evaluates book_menu_next_url in the sandbox with read-only string context (html, menuUrl)', () => {
    const html = MENU_HTML + '<a class="next" href="/book/1/page2.html">下一页</a>'
    // 沙箱里不再有 cheerio $：表达式只能用只读字符串数据
    const fromHtml = makeSource({ book_menu_multi: true, book_menu_next_url: "html.slice(html.indexOf('page2.html') - 11).split('\"')[1]" })
    expect(parseMenusHtml(html, fromHtml, MENU_URL).nextUrl).toBe('https://example.com/book/1/page2.html')

    const byMenuUrl = makeSource({ book_menu_multi: true, book_menu_next_url: "menuUrl.replace('1/', '2/')" })
    expect(parseMenusHtml(html, byMenuUrl, MENU_URL).nextUrl).toBe('https://example.com/book/2/')

    const stop = makeSource({ book_menu_multi: true, book_menu_next_url: 'null' })
    expect(parseMenusHtml(html, stop, MENU_URL).nextUrl).toBeNull()

    // $ 不在沙箱 context 里 → 表达式引用 $ 会抛错（被调用方 catch）
    const noDollar = makeSource({ book_menu_multi: true, book_menu_next_url: "typeof $ === 'undefined' ? 'NO_DOLLAR' : 'HAS_DOLLAR'" })
    expect(() => parseMenusHtml(html, noDollar, MENU_URL)).not.toThrow()
  })
})

describe('parseMenusApi', () => {
  const json = JSON.stringify({
    data: {
      list: [
        { id: '1001', title: '第一章 开端' },
        { id: '1002', title: '第二章 发展' },
      ],
    },
  })

  it('builds items via item_id / item_name / item_url rules', () => {
    const menus = parseMenusApi(json, apiSource(), { bookId: 'B1' })
    expect(menus).toHaveLength(2)
    expect(menus![0]).toMatchObject({
      name: '第一章 开端',
      url: 'https://api.example.com/chapter/1001?book=B1',
      index: 0,
    })
    expect(menus![1]).toMatchObject({
      name: '第二章 发展',
      url: 'https://api.example.com/chapter/1002?book=B1',
      index: 1,
    })
  })

  it('keeps item_id on each item (for API next_url ###item_id### substitution)', () => {
    const menus = parseMenusApi(json, apiSource(), { bookId: 'B1' })
    expect(menus!.map((m) => m.item_id)).toEqual(['1001', '1002'])
  })

  it('reverses the list when book_menu_order is desc', () => {
    const menus = parseMenusApi(json, apiSource({ book_menu_order: 'desc' }), { bookId: 'B1' })
    expect(menus!.map((m) => m.name)).toEqual(['第二章 发展', '第一章 开端'])
    expect(menus!.map((m) => m.index)).toEqual([0, 1])
  })

  it('keeps indices contiguous when an item is skipped for a missing item_id', () => {
    const sparse = JSON.stringify({
      data: { list: [{ id: '1', title: '第一章' }, { id: '', title: '第二章' }, { id: '3', title: '第三章' }] },
    })
    const menus = parseMenusApi(sparse, apiSource())
    expect(menus!.map((m) => m.name)).toEqual(['第一章', '第三章'])
    expect(menus!.map((m) => m.index)).toEqual([0, 1])
  })

  it('treats string / number list items as item_id and names them 第N章', () => {
    const menus = parseMenusApi(JSON.stringify({ data: { list: ['11', '12'] } }), apiSource(), {})
    expect(menus).toHaveLength(2)
    expect(menus![0]).toMatchObject({ name: '第1章', url: 'https://api.example.com/chapter/11?book=' })
    expect(menus![1]).toMatchObject({ name: '第2章', url: 'https://api.example.com/chapter/12?book=' })
  })

  it('falls back to 第N章 when name is {{{}}} and tolerates the },] JSON quirk', () => {
    const tricky = '{"data":{"list":[{"id":"1","title":"{{{}}}"},{"id":"2","title":"二"}]}}'
    expect(parseMenusApi(tricky, apiSource())!.map((m) => m.name)).toEqual(['第1章', '二'])

    const broken = '{"data":{"list":[{"id":"1","title":"一"},]}}'
    expect(parseMenusApi(broken, apiSource())!.map((m) => m.name)).toEqual(['一'])
  })

  it('returns null for bad JSON or an empty list', () => {
    expect(parseMenusApi('not json', apiSource())).toBeNull()
    expect(parseMenusApi('{"data":{"list":[]}}', apiSource())).toBeNull()
  })

  it('isApiMenuSource: only source_type 2 with key$$/index$$ book_menu is API', () => {
    expect(isApiMenuSource(apiSource())).toBe(true)
    expect(isApiMenuSource(apiSource({ book_menu: '.ds dd a' }))).toBe(false)
    expect(isApiMenuSource(makeSource({ source_type: '2', book_menu: '.ds dd a' }))).toBe(false)
    expect(isApiMenuSource(makeSource())).toBe(false)
  })
})

describe('fetchOnlineMenus', () => {
  it('requests book.path with browser headers and returns ChapterItem[] (index sequential)', async () => {
    const source = makeSource({ cookie: 'a=1', headers: { 'X-Test': 'yes' } })
    const { get, calls } = mockGet({ [MENU_URL]: MENU_HTML })
    const book = { path: MENU_URL, source, book_id: 'b1', progress: 1 }

    const menus = await fetchOnlineMenus(book, { get })

    expect(menus).toHaveLength(3)
    expect(menus![0]).toMatchObject({ name: '第一章 初入江湖', url: 'https://example.com/book/1/1.html', index: 0 })
    expect(menus![1].isCur).toBe(true)
    expect(menus![0].isCur).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(MENU_URL)
    expect(calls[0].options!.headers!['Referer']).toBe('https://example.com/')
    expect(calls[0].options!.headers!['Cookie']).toBe('a=1')
    expect(calls[0].options!.headers!['X-Test']).toBe('yes')
    expect(calls[0].options!.headers!['User-Agent']).toContain('Mozilla')
    expect(calls[0].options!.strictSSL).toBe(false)
  })

  it('book_menu_multi + book_menu_multi_node: concatenates both pages and dedupes by url', async () => {
    const page1 = `<div class="ds">
      <dd><a href="/b/1.html">第一章</a></dd>
      <dd><a href="/b/2.html">第二章</a></dd>
    </div><a class="next" href="/book/1/list2.html">下一页</a>`
    const page2 = `<div class="ds">
      <dd><a href="/b/2.html">第二章</a></dd>
      <dd><a href="/b/3.html">第三章</a></dd>
    </div>`
    const source = makeSource({ book_menu_multi: true, book_menu_multi_node: 'a.next', book_menu_multi_node_text: '下一页' })
    const { get, calls } = mockGet({
      'https://example.com/book/1/': page1,
      'https://example.com/book/1/list2.html': page2,
    })

    const menus = await fetchOnlineMenus({ path: 'https://example.com/book/1/', source }, { get })

    expect(calls.map((c) => c.url)).toEqual(['https://example.com/book/1/', 'https://example.com/book/1/list2.html'])
    expect(menus!.map((m) => m.name)).toEqual(['第一章', '第二章', '第三章'])
    expect(menus!.map((m) => m.index)).toEqual([0, 1, 2])
    expect(menus).toHaveLength(3)
  })

  it('supports book_menu_next_url JS expression for the next page', async () => {
    const page1 = '<div class="ds"><dd><a href="/b/1.html">一</a></dd></div><a class="next" href="2.html">下一页</a>'
    const page2 = '<div class="ds"><dd><a href="/b/2.html">二</a></dd></div>'
    const source = makeSource({ book_menu_multi: true, book_menu_next_url: "html.indexOf('href=\"2.html\"') < 0 ? '' : html.slice(html.indexOf('href=\"2.html\"') + 6).split('\"')[0]" })
    const { get, calls } = mockGet({
      'https://example.com/book/1/': page1,
      'https://example.com/book/1/2.html': page2,
    })
    const menus = await fetchOnlineMenus({ path: 'https://example.com/book/1/', source }, { get })
    expect(menus!.map((m) => m.name)).toEqual(['一', '二'])
    expect(calls).toHaveLength(2)
  })

  it('stops when book_menu_multi_node text does not match (does not request a second page)', async () => {
    const page1 = '<div class="ds"><dd><a href="/b/1.html">一</a></dd></div><a class="next" href="/b/2.html">下一页</a>'
    const source = makeSource({ book_menu_multi: true, book_menu_multi_node: 'a.next', book_menu_multi_node_text: '下一章' })
    const { get, calls } = mockGet({ 'https://example.com/book/1/': page1 })
    const menus = await fetchOnlineMenus({ path: 'https://example.com/book/1/', source }, { get })
    expect(menus!.map((m) => m.name)).toEqual(['一'])
    expect(calls).toHaveLength(1)
  })

  it('caps book_menu_multi at 20 pages (page 21 is never requested and the fetch fails)', async () => {
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 30; i++) {
      pages[`https://example.com/p/${i}.html`] =
        `<div class="ds"><dd><a href="/c/${i}.html">第${i}章</a></dd></div>` +
        `<a class="next" href="/p/${i + 1}.html">下一页</a>`
    }
    const source = makeSource({ book_menu_multi: true, book_menu_multi_node: 'a.next' })
    const { get, calls } = mockGet(pages)
    const menus = await fetchOnlineMenus({ path: 'https://example.com/p/1.html', source }, { get })
    expect(calls).toHaveLength(20)
    expect(menus).toBeNull()
  })

  it('handles an API directory source (source_type 2) through rules', async () => {
    const json = JSON.stringify({ data: { list: [{ id: '7', title: '第一章' }, { id: '8', title: '第二章' }] } })
    const source = apiSource()
    const { get, calls } = mockGet({ 'https://api.example.com/book/1': json })
    const menus = await fetchOnlineMenus({ path: 'https://api.example.com/book/1', source, book_id: 'B9' }, { get })

    expect(calls).toHaveLength(1)
    expect(menus!.map((m) => m.name)).toEqual(['第一章', '第二章'])
    expect(menus![0].url).toBe('https://api.example.com/chapter/7?book=B9')
    expect(menus!.map((m) => m.index)).toEqual([0, 1])
  })

  it('turns a non-200 response into null', async () => {
    const source = makeSource()
    const { get } = mockGet({})
    expect(await fetchOnlineMenus({ path: 'https://example.com/book/1/', source }, { get })).toBeNull()
  })

  it('returns null when there is no source or no path', async () => {
    const { get } = mockGet({})
    expect(await fetchOnlineMenus({ path: MENU_URL }, { get })).toBeNull()
    expect(await fetchOnlineMenus({ path: '', source: makeSource() }, { get })).toBeNull()
  })

  it('sends POST form body when menu_method is POST', async () => {
    const source = makeSource({ menu_method: 'POST' })
    const { get, calls } = mockGet({ 'https://example.com/book/1/': MENU_HTML })
    await fetchOnlineMenus({ path: 'https://example.com/book/1/?a=1&b=2', source }, { get })
    expect(calls[0].url).toBe('https://example.com/book/1/')
    expect(calls[0].options!.method).toBe('POST')
    expect(calls[0].options!.body).toBe('a=1&b=2')
    expect(calls[0].options!.headers!['Content-Type']).toBe('application/x-www-form-urlencoded')
  })
})
