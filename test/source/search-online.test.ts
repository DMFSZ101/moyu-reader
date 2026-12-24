import { describe, expect, it } from 'vitest'
import { buildSearchHeaders, DEFAULT_SEARCH_CONCURRENCY, searchOnline, sortSearchResults } from '../../node/source/search'
import type { HttpGetOptions, HttpResponse } from '../../node/source/http'
import type { BookSource, SearchResultItem } from '../../src/shared/source-types'

function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    search_url: 'https://example.com/s?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    book_menu: '.menu a',
    chapter_content: '#content',
    ...over,
  }
}

function ok(text: string, url = ''): HttpResponse {
  return { ok: true, status: 200, text, finalUrl: url }
}

const HTML = (name: string, href = '/book/1') =>
  `<ul><li class="item"><a class="name" href="${href}">${name}</a></li></ul>`

describe('searchOnline', () => {
  it('builds per-source search URLs, requests each source and flattens results in source order on equal relevance', async () => {
    const a = makeSource({ source_name: 'A源', search_url: 'https://a.example/s?q=###keyword###' })
    const b = makeSource({ source_name: 'B源', search_url: 'https://b.example/s?q=###keyword###' })
    const calls: string[] = []
    const get = async (url: string, _options?: HttpGetOptions): Promise<HttpResponse> => {
      calls.push(url)
      return ok(url.includes('a.example') ? HTML('甲书') : HTML('乙书'), url)
    }

    const items = await searchOnline('斗破', [a, b], { get })

    expect(calls).toEqual([
      'https://a.example/s?q=' + encodeURIComponent('斗破'),
      'https://b.example/s?q=' + encodeURIComponent('斗破'),
    ])
    expect(items.map((i) => i.name)).toEqual(['甲书', '乙书'])
    expect(items[0]).toMatchObject({ source: 'A源', sourceSnapshot: a })
    expect(items[1]).toMatchObject({ source: 'B源', sourceSnapshot: b })
  })

  it('applies relevance sorting to the flattened results (exact match first, not source order)', async () => {
    const a = makeSource({ source_name: 'A源', search_url: 'https://a.example/s?q=###keyword###' })
    const b = makeSource({ source_name: 'B源', search_url: 'https://b.example/s?q=###keyword###' })
    const get = async (url: string): Promise<HttpResponse> =>
      ok(url.includes('a.example') ? HTML('斗破苍穹外传') : HTML('斗破苍穹'), url)

    const items = await searchOnline('斗破苍穹', [a, b], { get })

    expect(items.map((i) => i.name)).toEqual(['斗破苍穹', '斗破苍穹外传'])
    expect(items[0].source).toBe('B源')
  })

  it('sends search headers: desktop UA, Referer, source.headers, Cookie, per-source timeout', async () => {
    let captured: HttpGetOptions | undefined
    const src = makeSource({
      source_url: 'https://site.example/',
      time_out: 4321,
      headers: { 'X-Custom': '1', 'User-Agent': 'my-ua' },
      cookie: 'sid=abc',
    })
    const get = async (_url: string, options?: HttpGetOptions): Promise<HttpResponse> => {
      captured = options
      return ok('')
    }

    await searchOnline('书', [src], { get })

    expect(captured?.timeout).toBe(4321)
    expect(captured?.strictSSL).toBe(false)
    expect(captured?.headers?.['X-Custom']).toBe('1')
    expect(captured?.headers?.['User-Agent']).toBe('my-ua')
    expect(captured?.headers?.['Cookie']).toBe('sid=abc')
    expect(captured?.headers?.['Referer']).toBe('https://site.example/')

    let second: HttpGetOptions | undefined
    await searchOnline('书', [src], {
      timeout: 99,
      get: async (_url: string, options?: HttpGetOptions): Promise<HttpResponse> => {
        second = options
        return ok('')
      },
    })
    expect(second?.timeout).toBe(99)
  })

  it('builds default headers when the source has no custom headers', () => {
    const h = buildSearchHeaders(makeSource({ source_url: 'https://x.example/' }))
    expect(h['User-Agent']).toContain('Mozilla')
    expect(h['Referer']).toBe('https://x.example/')
    expect(h['Connection']).toBe('keep-alive')
    expect(h['Cookie']).toBeUndefined()
  })

  it('keeps going when one source throws or returns a non-2xx response', async () => {
    const bad = makeSource({ source_name: '坏源', search_url: 'https://bad.example/s?q=###keyword###' })
    const missing = makeSource({ source_name: '404源', search_url: 'https://404.example/s?q=###keyword###' })
    const good = makeSource({ source_name: '好源', search_url: 'https://good.example/s?q=###keyword###' })
    const get = async (url: string): Promise<HttpResponse> => {
      if (url.includes('bad.example')) throw new Error('network down')
      if (url.includes('404.example')) return { ok: false, status: 404, text: '', finalUrl: url }
      return ok(HTML('好书'), url)
    }

    const items = await searchOnline('书', [bad, missing, good], { get })

    expect(items.map((i) => i.name)).toEqual(['好书'])
    expect(items[0].source).toBe('好源')
  })

  it('never runs more than `concurrency` source requests at once', async () => {
    const sources = Array.from({ length: 5 }, (_, i) =>
      makeSource({ source_name: 'S' + i, search_url: `https://s${i}.example/s?q=###keyword###` }),
    )
    let active = 0
    let max = 0
    const get = async (url: string): Promise<HttpResponse> => {
      active++
      max = Math.max(max, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return ok(HTML('书'), url)
    }

    const items = await searchOnline('书', sources, { get, concurrency: 2 })

    expect(items).toHaveLength(5)
    expect(max).toBeLessThanOrEqual(2)
    expect(max).toBe(2)
  })

  it('defaults concurrency to the original min(sources.length, 65)', async () => {
    expect(DEFAULT_SEARCH_CONCURRENCY).toBe(65)
    const sources = Array.from({ length: 70 }, (_, i) =>
      makeSource({ source_name: 'S' + i, search_url: `https://s${i}.example/s?q=###keyword###` }),
    )
    let active = 0
    let max = 0
    const get = async (url: string): Promise<HttpResponse> => {
      active++
      max = Math.max(max, active)
      await new Promise((r) => setTimeout(r, 1))
      active--
      return ok(HTML('书'), url)
    }

    await searchOnline('书', sources, { get })

    expect(max).toBe(65)
  })

  it('handles the {{302}} prefix as a form POST to the URL before "?" (query becomes the body)', async () => {
    const src = makeSource({
      source_name: '302源',
      search_url: '{{302}}https://post.example/search?q=###keyword###&page=1',
    })
    let captured: { url: string; options?: HttpGetOptions } | undefined
    const get = async (url: string, options?: HttpGetOptions): Promise<HttpResponse> => {
      captured = { url, options }
      return ok(HTML('书'), url)
    }

    const items = await searchOnline('斗破', [src], { get })

    expect(items).toHaveLength(1)
    expect(captured?.url).toBe('https://post.example/search')
    expect(captured?.options?.method).toBe('POST')
    expect(captured?.options?.body).toBe('q=' + encodeURIComponent('斗破') + '&page=1')
    expect(captured?.options?.headers?.['Content-Type']).toBe('application/x-www-form-urlencoded')
  })

  it('parses API sources through parseSearchApi (source_type 2 + key$$ rules)', async () => {
    const apiSrc = makeSource({
      source_name: 'API源',
      source_type: '2',
      search_url: 'https://api.example/s?kw=###keyword###',
      search_result: {
        list: 'key$$data.key$$list',
        name: 'key$$name',
        url: 'https://api.example/book/###book_id###',
        book_id: 'key$$id',
      },
    })
    const json = JSON.stringify({ data: { list: [{ id: '42', name: '《书》', author: '甲' }] } })
    const items = await searchOnline('书', [apiSrc], { get: async () => ok(json) })

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      source: 'API源',
      name: '书',
      book_id: '42',
      url: 'https://api.example/book/42',
    })
  })

  it('returns [] without touching the network for an empty keyword or no sources', async () => {
    let called = 0
    const get = async (): Promise<HttpResponse> => {
      called++
      return ok('')
    }
    expect(await searchOnline('   ', [makeSource()], { get })).toEqual([])
    expect(await searchOnline('书', [], { get })).toEqual([])
    expect(await searchOnline('书', [makeSource({ search_url: '' })], { get })).toEqual([])
    expect(called).toBe(0)
  })
})

describe('sortSearchResults', () => {
  const item = (name: string): SearchResultItem => ({ source: 'S', name, url: 'u' })

  it('puts exact-name matches first, then substring matches, then by keyword-char overlap', () => {
    const sorted = sortSearchResults([item('破天'), item('斗破'), item('斗破苍穹'), item('苍穹之翼')], '斗破苍穹')
    expect(sorted.map((i) => i.name)).toEqual(['斗破苍穹', '斗破', '苍穹之翼', '破天'])
  })

  it('keeps the original order for equal ranks and returns a copy', () => {
    const list = [item('甲'), item('乙'), item('丙')]
    const sorted = sortSearchResults(list, '')
    expect(sorted.map((i) => i.name)).toEqual(['甲', '乙', '丙'])
    expect(sorted).not.toBe(list)
  })
})
