import { describe, expect, it } from 'vitest'
import { filterContent, getResultByRule, getUrlDealJs } from '../../node/source/rules'
import { isApiSearchSource, parseSearchApi, parseSearchResult } from '../../node/source/search'
import type { BookSource } from '../../src/shared/source-types'

function apiSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: 'API源',
    source_url: 'https://api.example.com/',
    source_type: '2',
    search_url: 'https://api.example.com/s?q=###keyword###',
    search_result: {
      list: 'key$$data.key$$list',
      name: 'key$$name',
      author: 'key$$author',
      newest: 'key$$newest',
      remark: 'key$$remark',
      book_id: 'key$$book_id',
      url: 'https://api.example.com/book/###book_id###',
    },
    book_menu: '.menu a',
    chapter_content: '#content',
    ...over,
  }
}

describe('getResultByRule', () => {
  const json = { data: { list: [{ name: 'A' }, { name: 'B' }] } }

  it('walks a dotted path and returns the nested value', () => {
    expect(getResultByRule(json, 'data.list')).toEqual([{ name: 'A' }, { name: 'B' }])
    expect(getResultByRule(json, 'data.list.0.name')).toBe('A')
  })

  it('supports key$$name (property access)', () => {
    expect(getResultByRule({ name: 'A' }, 'key$$name')).toBe('A')
    expect(getResultByRule(json, 'key$$data.key$$list.index$$1.key$$name')).toBe('B')
  })

  it('supports index$$N (array index)', () => {
    expect(getResultByRule(['x', 'y', 'z'], 'index$$0')).toBe('x')
    expect(getResultByRule(['x', 'y', 'z'], 'index$$2')).toBe('z')
    expect(getResultByRule(json, 'data.list.index$$1.name')).toBe('B')
  })

  it('flattens with index$$* and returns the object itself for a bare index$$*', () => {
    const nested = {
      data: {
        groups: [
          { items: [{ name: 'A' }] },
          { items: [{ name: 'B' }, { name: 'C' }] },
        ],
      },
    }
    expect(getResultByRule(nested, 'data.groups.index$$*.items.index$$*.name')).toEqual(['A', 'B', 'C'])
    expect(getResultByRule(['x', 'y'], 'index$$*')).toEqual(['x', 'y'])
    expect(getResultByRule(nested, 'data.groups.index$$*')).toEqual(nested.data.groups)
    expect(getResultByRule(nested, 'data.groups.index$$*.items.index$$0.name')).toEqual(['A', 'B'])
  })

  it('handles the real 番茄/松鹤 style list rule', () => {
    const obj = {
      search_tabs: [
        {
          data: [
            { book_data: [{ book_name: '书一' }] },
            { book_data: [{ book_name: '书二' }] },
          ],
        },
      ],
    }
    const list = getResultByRule(obj, 'key$$search_tabs.index$$0.key$$data.index$$*.key$$book_data.index$$0')
    expect(list).toHaveLength(2)
    expect(getResultByRule(list[1], 'key$$book_name')).toBe('书二')
  })

  it('returns null when the path cannot be resolved', () => {
    expect(getResultByRule(json, 'data.nope')).toBeNull()
    expect(getResultByRule(json, 'data.list.index$$9.name')).toBeNull()
    expect(getResultByRule(json, 'key$$missing')).toBeNull()
    expect(getResultByRule(null, 'data.list')).toBeNull()
    expect(getResultByRule(undefined, 'data.list')).toBeNull()
    expect(getResultByRule(json, '')).toBeNull()
    expect(getResultByRule(json, undefined)).toBeNull()
  })
})

describe('getUrlDealJs', () => {
  it('evaluates <js>…<js> expressions inside a url', () => {
    expect(getUrlDealJs('https://x/book/1')).toBe('https://x/book/1')
    expect(getUrlDealJs('https://x/<js>1+1<js>')).toBe('https://x/2')
    expect(getUrlDealJs('https://x/?q=<js>encodeURIComponent("a b")<js>')).toBe('https://x/?q=a%20b')
  })

  it('leaves the url untouched when there is no <js> block and handles empty input', () => {
    expect(getUrlDealJs('')).toBe('')
    expect(getUrlDealJs('https://x/a?b=1')).toBe('https://x/a?b=1')
  })

  it('swallows expression errors and replaces the block with an empty string', () => {
    expect(getUrlDealJs('https://x/<js>noSuchVar.x<js>')).toBe('https://x/')
  })
})

describe('filterContent', () => {
  it('applies base64-encoded regex replacements (%&&% pairs)', () => {
    const filter = [Buffer.from('\\d+%&&%X').toString('base64')]
    expect(filterContent('a1b22', filter)).toBe('aXbX')
    expect(filterContent(null, filter)).toBe('')
    expect(filterContent(123, undefined)).toBe('123')
  })

  it('ignores an invalid regex and returns content unchanged', () => {
    const filter = [Buffer.from('[%&&%X').toString('base64')]
    expect(filterContent('abc', filter)).toBe('abc')
    expect(filterContent('abc', [])).toBe('abc')
  })
})

describe('isApiSearchSource', () => {
  it('is true only for source_type 2 with a key$$ / index$$ list rule', () => {
    expect(isApiSearchSource(apiSource())).toBe(true)
    expect(isApiSearchSource(apiSource({ search_result: { list: 'key$$data' } }))).toBe(true)
    expect(isApiSearchSource(apiSource({ search_result: { list: 'key$$data.index$$0' } }))).toBe(true)
    expect(isApiSearchSource(apiSource({ search_result: { list: '.item' } }))).toBe(false)
    expect(isApiSearchSource(apiSource({ source_type: '1' }))).toBe(false)
    expect(isApiSearchSource(apiSource({ source_type: undefined }))).toBe(false)
  })
})

describe('parseSearchApi', () => {
  it('parses JSON API results with key$$ rules and assembles SearchResultItem[]', () => {
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        cover: 'key$$cover',
      },
    })
    const json = JSON.stringify({
      data: {
        list: [
          { name: '《斗破苍穹》', author: '天蚕土豆', newest: '第1章', remark: '简介A', book_id: '1001', cover: '/c/1001.jpg' },
          { name: '武动乾坤', author: '天蚕土豆', newest: '第2章', remark: '简介B', book_id: '1002', cover: 'https://cdn.example.com/c/1002.jpg' },
        ],
      },
    })

    const items = parseSearchApi(json, src)

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'API源',
      name: '斗破苍穹',
      author: '天蚕土豆',
      newest: '第1章',
      remark: '简介A',
      book_id: '1001',
      url: 'https://api.example.com/book/1001',
      cover: 'https://api.example.com/c/1001.jpg',
      isAdd: false,
    })
    expect(items[0].sourceSnapshot).toBe(src)
    expect(items[1]).toMatchObject({
      name: '武动乾坤',
      book_id: '1002',
      url: 'https://api.example.com/book/1002',
      cover: 'https://cdn.example.com/c/1002.jpg',
    })
  })

  it('tolerates the },] JSON quirk and still parses', () => {
    const src = apiSource()
    const text = '{"data":{"list":[{"name":"A","book_id":"1"},{"name":"B","book_id":"2"},]}}'
    expect(parseSearchApi(text, src).map((i) => i.name)).toEqual(['A', 'B'])
  })

  it('applies json_filter (old$$new, separated by @@) before JSON.parse', () => {
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        json_filter: 'bookName$$name@@bookId$$book_id',
      },
    })
    const json = JSON.stringify({ data: { list: [{ bookName: 'A', bookId: '7' }] } })
    const items = parseSearchApi(json, src)
    expect(items).toHaveLength(1)
    expect(items[0].name).toBe('A')
    expect(items[0].book_id).toBe('7')
  })

  it('evaluates book_id_parse with new Function("book_id", …) and uses the parsed id in the url', () => {
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        book_id: 'key$$docId',
        book_id_parse: "return book_id.split('_')[1]",
      },
    })
    const json = JSON.stringify({ data: { list: [{ name: '书', docId: 'prefix_42' }] } })
    const items = parseSearchApi(json, src)
    expect(items[0].book_id).toBe('42')
    expect(items[0].url).toBe('https://api.example.com/book/42')
  })

  it('keeps the raw book_id when book_id_parse throws', () => {
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        book_id: 'key$$docId',
        book_id_parse: 'return book_id.nope.nope',
      },
    })
    const json = JSON.stringify({ data: { list: [{ name: '书', docId: 'raw_7' }] } })
    expect(parseSearchApi(json, src)[0].book_id).toBe('raw_7')
  })

  it('runs getUrlDealJs on the url after ###book_id### substitution', () => {
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        url: 'https://api.example.com/book/###book_id###?t=<js>1+1<js>',
      },
    })
    const json = JSON.stringify({ data: { list: [{ name: '书', book_id: '9' }] } })
    expect(parseSearchApi(json, src)[0].url).toBe('https://api.example.com/book/9?t=2')
  })

  it('honours limit (default 10) and a negative limit (reverses the list)', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ name: `书${i}`, book_id: String(i) }))
    const json = JSON.stringify({ data: { list: rows } })

    expect(parseSearchApi(json, apiSource())).toHaveLength(10)

    const reversed = parseSearchApi(json, apiSource({
      search_result: { ...apiSource().search_result, limit: '-3' },
    }))
    expect(reversed.map((i) => i.name)).toEqual(['书11', '书10', '书9'])
  })

  it('skips items without a book_id and returns [] for empty/invalid JSON', () => {
    const json = JSON.stringify({ data: { list: [{ name: '无id' }, { name: '有id', book_id: '2' }] } })
    expect(parseSearchApi(json, apiSource()).map((i) => i.name)).toEqual(['有id'])
    expect(parseSearchApi('not json', apiSource())).toEqual([])
    expect(parseSearchApi('{"data":{"list":[]}}', apiSource())).toEqual([])
    expect(parseSearchApi('', apiSource())).toEqual([])
  })

  it('applies filter_search/search_filter to text fields only', () => {
    const filter = [Buffer.from('bad%&&%good').toString('base64')]
    const src = apiSource({
      search_result: {
        ...apiSource().search_result,
        filter_search: true,
        search_filter: filter,
      },
    })
    const json = JSON.stringify({ data: { list: [{ name: 'bad书', book_id: 'bad' }] } })
    const items = parseSearchApi(json, src)
    expect(items[0].name).toBe('good书')
    expect(items[0].book_id).toBe('bad')
  })

  it('parses the real 番茄小说(utools) list rule shape', () => {
    const src = apiSource({
      search_result: {
        list: 'key$$data.key$$search_tabs.index$$0.key$$data.index$$*.key$$book_data.index$$0',
        name: 'key$$book_name',
        author: 'key$$author',
        newest: 'key$$newest',
        remark: 'key$$abstract',
        book_id: 'key$$book_id',
        url: 'https://fq.luoxx.top/catalog?book_id=###book_id###',
      },
    })
    const json = JSON.stringify({
      data: {
        search_tabs: [
          {
            data: [
              { book_data: [{ book_name: '书一', author: '作者', book_id: '1', abstract: '简介' }] },
              { book_data: [{ book_name: '书二', author: '作者2', book_id: '2', abstract: '简介2' }] },
            ],
          },
        ],
      },
    })
    const items = parseSearchApi(json, src)
    expect(items.map((i) => i.name)).toEqual(['书一', '书二'])
    expect(items[1].url).toBe('https://fq.luoxx.top/catalog?book_id=2')
  })

  it('parseSearchResult dispatches to the API branch only for API sources', () => {
    const src = apiSource()
    const json = JSON.stringify({ data: { list: [{ name: 'A', book_id: '1' }] } })
    expect(parseSearchResult(json, src).map((i) => i.name)).toEqual(['A'])

    const html = '<ul><li class="item"><a class="name" href="/b/1">书</a></li></ul>'
    const htmlSrc = apiSource({
      source_type: '1',
      search_result: { list: '.item', name: '.name', url: '.name' },
    })
    expect(parseSearchResult(html, htmlSrc).map((i) => i.name)).toEqual(['书'])
  })
})
