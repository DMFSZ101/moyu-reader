import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getSources,
  importSourceFromTextOrUrl,
  isValidBookSource,
  mergeSources,
  normalizeSources,
  saveSources,
} from '../src/main/sourceStore'
import type { BookSource } from '../src/shared/source-types'

const store = new Map<string, any>()

;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    },
  },
  api: {},
}

/** 一个通过原版 lS 校验的最小合法书源 */
function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    book_name: '.book h1',
    book_menu: '.menu a',
    chapter_content: '#content',
    search_url: 'https://example.com/search?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    ...over,
  }
}

beforeEach(() => {
  store.clear()
  ;(globalThis as any).window.api = {}
})

describe('normalizeSources', () => {
  it('drops the 2 objects missing required fields and keeps the valid one', () => {
    const missingA = { source_name: '缺字段A', source_url: 'https://a.test/' }
    const missingB = { source_name: '缺字段B', source_url: 'https://b.test/', book_menu: '.m' }
    const good = makeSource({ source_name: '好源' })

    expect(normalizeSources([missingA, missingB, good])).toEqual([good])
  })

  it('returns [] for a non-array input and for an unparsable JSON string', () => {
    expect(normalizeSources(null)).toEqual([])
    expect(normalizeSources({ source_name: 'x' })).toEqual([])
    expect(normalizeSources('{not json')).toEqual([])
  })

  it('accepts a JSON string array (same as the parsed array)', () => {
    const good = makeSource({ source_name: '好源' })
    expect(normalizeSources(JSON.stringify([good]))).toEqual([good])
  })

  it('requires search_result.list / name / url', () => {
    expect(normalizeSources([makeSource({ search_result: { list: '.item', name: '.name' } })])).toEqual([])
    expect(normalizeSources([makeSource({ search_result: { list: '.item', url: '.name' } })])).toEqual([])
    expect(normalizeSources([makeSource({ search_result: undefined as any })])).toEqual([])
  })

  it('requires book_id + item_id + item_url for API sources (source_type === "2")', () => {
    const apiMissing = makeSource({
      source_name: 'API 缺字段',
      source_type: '2',
      search_result: { list: 'key$$data', name: 'key$$title', url: 'https://x/###book_id###' },
    })
    expect(normalizeSources([apiMissing])).toEqual([])

    const apiOk = makeSource({
      source_name: 'API 合法',
      source_type: '2',
      item_id: 'key$$chapter_id',
      item_url: 'https://x/###item_id###',
      search_result: { list: 'key$$data', name: 'key$$title', url: 'https://x/###book_id###', book_id: 'key$$book_id' },
    })
    expect(normalizeSources([apiOk])).toHaveLength(1)
  })

  it('isValidBookSource is false for primitives / arrays', () => {
    expect(isValidBookSource(null)).toBe(false)
    expect(isValidBookSource('x')).toBe(false)
    expect(isValidBookSource([])).toBe(false)
  })
})

describe('mergeSources', () => {
  it('unshifts a new source to the front and counts it as added', () => {
    const old = [makeSource({ source_name: '旧源' })]
    const fresh = makeSource({ source_name: '新源' })
    const r = mergeSources(old, [fresh])

    expect(r.added).toBe(1)
    expect(r.updated).toBe(0)
    expect(r.sources.map(s => s.source_name)).toEqual(['新源', '旧源'])
  })

  it('matches by source_name, copies old cookie onto the new object and unions content_filter', () => {
    const old = [makeSource({ source_name: '同源', cookie: 'uin=1; token=abc', content_filter: ['b2xk'] })]
    const incoming = makeSource({
      source_name: '同源',
      content_filter: ['bmV3'],
      source_remark: '改动过',
    })
    const r = mergeSources(old, [incoming])

    expect(r.updated).toBe(1)
    expect(r.added).toBe(0)
    expect(r.sources).toHaveLength(1)
    expect(r.sources[0].cookie).toBe('uin=1; token=abc')
    expect(r.sources[0].content_filter).toEqual(['b2xk', 'bmV3'])
  })

  it('ignores an identical source (nothing added, nothing updated)', () => {
    const old = [makeSource({ source_name: '同源' })]
    const r = mergeSources(old, [makeSource({ source_name: '同源' })])
    expect(r.added).toBe(0)
    expect(r.updated).toBe(0)
    expect(r.sources).toHaveLength(1)
  })

  it('replaces the matched source in place (order preserved) and leaves other sources untouched', () => {
    const a = makeSource({ source_name: 'A' })
    const b = makeSource({ source_name: 'B' })
    const c = makeSource({ source_name: 'C' })
    const r = mergeSources([a, b, c], [makeSource({ source_name: 'B', source_remark: 'changed' })])

    expect(r.sources.map(s => s.source_name)).toEqual(['A', 'B', 'C'])
    expect(r.sources[1].source_remark).toBe('changed')
    expect(r.updated).toBe(1)
  })

  it('does not mutate the old list', () => {
    const old = [makeSource({ source_name: '旧源' })]
    const snapshot = [...old]
    mergeSources(old, [makeSource({ source_name: '新源' })])
    expect(old).toEqual(snapshot)
    expect(old).toHaveLength(1)
  })

  it('handles missing content_filter on either side', () => {
    const old = [makeSource({ source_name: '同源', content_filter: ['YQ=='] })]
    const r = mergeSources(old, [makeSource({ source_name: '同源', source_remark: 'x' })])
    expect(r.sources[0].content_filter).toEqual(['YQ=='])
  })
})

describe('getSources / saveSources', () => {
  it('defaults to [] when reader/source is missing or garbage', () => {
    expect(getSources()).toEqual([])
    store.set('reader/source', 'not-an-array')
    expect(getSources()).toEqual([])
  })

  it('round-trips through utools.dbStorage reader/source (deep-cloned, not the same reference)', () => {
    const list = [makeSource({ source_name: 'A' })]
    saveSources(list)
    expect(store.get('reader/source')).toEqual(list)
    expect(store.get('reader/source')).not.toBe(list)
    expect(getSources()).toEqual(list)
  })

  it('saveSources plain-clones a reactive-Proxy source list so dbStorage.setItem can structuredClone', () => {
    const list = [new Proxy(makeSource({ source_name: 'P' }), {})]
    expect(() => structuredClone(list)).toThrow()
    const ds = (globalThis as any).window.utools.dbStorage
    const original = ds.setItem
    ds.setItem = (k: string, v: any) => {
      structuredClone(v)
      store.set(k, v)
    }
    try {
      expect(() => saveSources(list)).not.toThrow()
    } finally {
      ds.setItem = original
    }
    expect(getSources()[0].source_name).toBe('P')
  })
})

describe('importSourceFromTextOrUrl', () => {
  it('imports a JSON array text, saves to reader/source and returns counts', async () => {
    const r = await importSourceFromTextOrUrl(JSON.stringify([makeSource({ source_name: '导入源' })]))
    expect(r).toEqual({ added: 1, updated: 0 })
    expect(getSources().map(s => s.source_name)).toEqual(['导入源'])
  })

  it('drops invalid entries: only valid ones are added', async () => {
    const text = JSON.stringify([{ source_name: '缺字段' }, makeSource({ source_name: '合法源' })])
    const r = await importSourceFromTextOrUrl(text)
    expect(r).toEqual({ added: 1, updated: 0 })
    expect(getSources()).toHaveLength(1)
  })

  it('merges with existing sources: old cookie copied, content_filter unioned, updated counted', async () => {
    saveSources([makeSource({ source_name: '同源', cookie: 'k=v', content_filter: ['b2xk'] })])
    const r = await importSourceFromTextOrUrl(
      JSON.stringify([makeSource({ source_name: '同源', content_filter: ['bmV3'], source_remark: 'new' })]),
    )
    expect(r).toEqual({ added: 0, updated: 1 })
    const [s] = getSources()
    expect(s.cookie).toBe('k=v')
    expect(s.content_filter).toEqual(['b2xk', 'bmV3'])
  })

  it('treats text starting with http as a URL and calls window.api.importSourceFromUrl', async () => {
    const payload = [makeSource({ source_name: '远程源' })]
    const importSourceFromUrl = vi.fn(async () => ({ ok: true, sources: payload }))
    ;(globalThis as any).window.api = { importSourceFromUrl }

    const r = await importSourceFromTextOrUrl('https://example.com/book_source.txt')

    expect(importSourceFromUrl).toHaveBeenCalledTimes(1)
    expect(importSourceFromUrl).toHaveBeenCalledWith('https://example.com/book_source.txt')
    expect(r).toEqual({ added: 1, updated: 0 })
    expect(getSources().map(s => s.source_name)).toEqual(['远程源'])
  })

  it('rejects text that does not start with [', async () => {
    await expect(importSourceFromTextOrUrl('{"source_name":"x"}')).rejects.toThrow(/\[/)
  })

  it('rejects malformed JSON', async () => {
    await expect(importSourceFromTextOrUrl('[{')).rejects.toThrow(/JSON/)
  })

  it('rejects an empty text', async () => {
    await expect(importSourceFromTextOrUrl('   ')).rejects.toThrow()
  })

  it('reports a friendly error when importSourceFromUrl is not available (api has no importSourceFromUrl)', async () => {
    await expect(importSourceFromTextOrUrl('https://example.com/book_source.txt')).rejects.toThrow(/importSourceFromUrl/)
  })

  it('rejects when the JSON array has no valid source', async () => {
    await expect(importSourceFromTextOrUrl(JSON.stringify([{ source_name: '缺字段' }]))).rejects.toThrow()
  })

  it('imports a Legado JS script text (// @name ...) as a type:"legado-js" source after consent', async () => {
    const script = '// @name 脚本源\n// @url https://js.example/\nasync function search(k, p) { return [] }'
    // 审核整改：含脚本的书源必须先确认（初次导入抛 SOURCE_SCRIPT_CONFIRM_REQUIRED）
    await expect(importSourceFromTextOrUrl(script)).rejects.toMatchObject({ code: 'SOURCE_SCRIPT_CONFIRM_REQUIRED' })
    const r = await importSourceFromTextOrUrl(script, { allowScripts: true })
    expect(r).toEqual({ added: 1, updated: 0 })
    const [s] = getSources()
    expect(s.type).toBe('legado-js')
    expect(s.source_name).toBe('脚本源')
    expect(s.legado_js).toBe(script)
    expect(s.search_url).toBeUndefined()
  })

  it('rejects a Legado JS script fetched from a URL (remote script loading removed)', async () => {
    // preload 的 importSourceFromUrl 只接受 JSON 数组，非数组响应会被拒绝
    ;(globalThis as any).window.api = {
      importSourceFromUrl: vi.fn(async () => ({ ok: false, error: '从地址导入只支持 JSON 书源（以 [ 开头）' })),
    }
    await expect(importSourceFromTextOrUrl('https://example.com/legado.js')).rejects.toThrow(/JSON/)
  })
})
