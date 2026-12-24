import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book } from '../src/shared/types'
import {
  CHAPTER_PAGE_SIZE,
  SEARCH_CONTEXT_CHARS,
  chapterIndexAt,
  chapterPage,
  chapterPageCount,
  clearAllMenuCaches,
  getChapters,
  menuCacheKey,
  parseMenuCache,
  searchInBook,
} from '../src/main/chapters'

const store = new Map<string, any>()
let readBookText: ReturnType<typeof vi.fn>

function book(id = 'b1'): Book {
  return { id, type: 'txt', name: '测试书', path: `reader/${id}/content0`, progress: 0 }
}

beforeEach(() => {
  store.clear()
  readBookText = vi.fn(async () => '')
  ;(globalThis as any).window = {
    utools: {
      dbStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: any) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      db: {
        allDocs: (prefix: string) =>
          [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ _id: k, value: v })),
      },
    },
    api: { readBookText },
  }
})

describe('chapters: getChapters', () => {
  it('reads menu-cache JSON and does not re-read the book text', async () => {
    store.set(menuCacheKey('b1'), JSON.stringify([{ name: '第一章 开始', url: '', index: 0 }]))
    const list = await getChapters(book())
    expect(list).toEqual([{ name: '第一章 开始', url: '', index: 0 }])
    expect(readBookText).not.toHaveBeenCalled()
  })

  it('accepts a menu-cache stored as a plain array value', async () => {
    store.set(menuCacheKey('b1'), [{ name: '第一章', index: 12, url: 'u' }])
    expect(await getChapters(book())).toEqual([{ name: '第一章', url: 'u', index: 12 }])
    expect(readBookText).not.toHaveBeenCalled()
  })

  it('falls back to splitChapters(text, chapterRegex) and writes menu-cache when there is no cache', async () => {
    const text = '第一章 起点\n正文...\n第二章 转折\n正文...'
    readBookText.mockResolvedValue(text)
    const list = await getChapters(book())

    expect(readBookText).toHaveBeenCalledTimes(1)
    expect(list.map(c => c.name)).toEqual(['第一章 起点', '第二章 转折'])
    expect(list[0].index).toBe(0)
    expect(list[1].index).toBe(text.indexOf('第二章 转折'))
    expect(list.every(c => c.url === '')).toBe(true)

    const cached = JSON.parse(store.get(menuCacheKey('b1')))
    expect(cached).toEqual(list)
  })

  it('uses the chapterRegex from reader config', async () => {
    store.set('reader/config', { chapterRegex: '^Chapter \\d+.*$' })
    const text = 'Chapter 1 Start\nbody\nChapter 2 Next\nbody'
    readBookText.mockResolvedValue(text)
    const list = await getChapters(book())
    expect(list.map(c => c.name)).toEqual(['Chapter 1 Start', 'Chapter 2 Next'])
  })

  it('falls back to the default regex when the configured regex is invalid', async () => {
    store.set('reader/config', { chapterRegex: '[' })
    const text = '第一章 起点\n正文\n第二章 转折'
    readBookText.mockResolvedValue(text)
    const list = await getChapters(book())
    expect(list.map(c => c.name)).toEqual(['第一章 起点', '第二章 转折'])
  })

  it('re-reads and reparses when the cache is malformed', async () => {
    store.set(menuCacheKey('b1'), 'not json')
    readBookText.mockResolvedValue('第一章 起点\n正文')
    const list = await getChapters(book())
    expect(list.map(c => c.name)).toEqual(['第一章 起点'])
  })

  it('returns [] and writes nothing when readBookText returns null', async () => {
    readBookText.mockResolvedValue(null)
    expect(await getChapters(book())).toEqual([])
    expect(store.has(menuCacheKey('b1'))).toBe(false)
  })

  it('caches an empty chapter list (a book without chapter headings)', async () => {
    readBookText.mockResolvedValue('没有章节标题的正文')
    expect(await getChapters(book())).toEqual([])
    expect(JSON.parse(store.get(menuCacheKey('b1')))).toEqual([])
    // 再取一次走缓存，不再读正文
    await getChapters(book())
    expect(readBookText).toHaveBeenCalledTimes(1)
  })

  it('propagates readBookText failures so the dialog can show a load error', async () => {
    readBookText.mockRejectedValue(new Error('boom'))
    await expect(getChapters(book())).rejects.toThrow('boom')
  })
})

describe('chapters: clearAllMenuCaches', () => {
  it('removes every reader/*/menu-cache doc and leaves other docs untouched', () => {
    store.set(menuCacheKey('b1'), '[]')
    store.set(menuCacheKey('b2'), '[]')
    store.set('reader/b1/cache', 'keep')
    store.set('reader/book/b1', { id: 'b1' })

    expect(clearAllMenuCaches()).toBe(2)
    expect(store.has(menuCacheKey('b1'))).toBe(false)
    expect(store.has(menuCacheKey('b2'))).toBe(false)
    expect(store.get('reader/b1/cache')).toBe('keep')
    expect(store.has('reader/book/b1')).toBe(true)
  })

  it('returns 0 when utools.db.allDocs is unavailable', () => {
    store.set(menuCacheKey('b1'), '[]')
    ;(window as any).utools.db = undefined
    expect(clearAllMenuCaches()).toBe(0)
    expect(store.has(menuCacheKey('b1'))).toBe(true)
  })

  it('getChapters picks up a changed chapterRegex after the cache is cleared', async () => {
    const text = '第一章 起点\n正文...\n第二章 转折\n正文...'
    readBookText.mockResolvedValue(text)
    expect((await getChapters(book())).map((c) => c.name)).toEqual(['第一章 起点', '第二章 转折'])

    // config 改了但缓存还没清 → 旧缓存仍胜出（原 bug 的复现）
    store.set('reader/config', { chapterRegex: '^第二章.*$' })
    expect((await getChapters(book())).map((c) => c.name)).toEqual(['第一章 起点', '第二章 转折'])

    clearAllMenuCaches()
    readBookText.mockClear()
    const list = await getChapters(book())
    expect(readBookText).toHaveBeenCalledTimes(1)
    expect(list.map((c) => c.name)).toEqual(['第二章 转折'])
  })
})

describe('chapters: parseMenuCache', () => {
  it('normalizes title/name aliases, drops invalid rows and missing index rows', () => {
    const parsed = parseMenuCache([
      { title: '标题一', index: '5' },
      { name: '标题二', index: 9, url: 'x' },
      { name: '', index: 1 },
      { name: '没有下标' },
      null,
    ])
    expect(parsed).toEqual([
      { name: '标题一', url: '', index: 5 },
      { name: '标题二', url: 'x', index: 9 },
    ])
  })

  it('returns null for missing / non-array / non-JSON values', () => {
    expect(parseMenuCache(null)).toBeNull()
    expect(parseMenuCache('')).toBeNull()
    expect(parseMenuCache('{bad')).toBeNull()
    expect(parseMenuCache({ x: 1 })).toBeNull()
  })

  it('does not coerce a null index to 0 and sorts rows by index', () => {
    expect(parseMenuCache([{ name: '无下标', index: null }])).toEqual([])
    expect(
      (parseMenuCache([
        { name: 'b', index: 100 },
        { name: 'a', index: 0 },
      ]) || []).map((c) => c.index),
    ).toEqual([0, 100])
  })
})

describe('chapters: pagination helpers', () => {
  const list = Array.from({ length: 250 }, (_, i) => ({ name: 'c' + i, url: '', index: i * 10 }))

  it('chapterPage returns 100 chapters per page and the last page remainder', () => {
    expect(CHAPTER_PAGE_SIZE).toBe(100)
    expect(chapterPage(list, 0)).toHaveLength(100)
    expect(chapterPage(list, 1)[0].name).toBe('c100')
    expect(chapterPage(list, 2)).toHaveLength(50)
    expect(chapterPage(list, 99)).toEqual([])
  })

  it('chapterPageCount is at least 1 and rounds up', () => {
    expect(chapterPageCount(0)).toBe(1)
    expect(chapterPageCount(1)).toBe(1)
    expect(chapterPageCount(100)).toBe(1)
    expect(chapterPageCount(101)).toBe(2)
    expect(chapterPageCount(250)).toBe(3)
  })

  it('chapterIndexAt finds the last chapter whose index <= progress', () => {
    const cs = [{ name: 'a', url: '', index: 0 }, { name: 'b', url: '', index: 100 }, { name: 'c', url: '', index: 200 }]
    expect(chapterIndexAt(cs, 0)).toBe(0)
    expect(chapterIndexAt(cs, 99)).toBe(0)
    expect(chapterIndexAt(cs, 100)).toBe(1)
    expect(chapterIndexAt(cs, 250)).toBe(2)
    expect(chapterIndexAt(cs, -1)).toBe(-1)
    expect(chapterIndexAt([], 10)).toBe(-1)
  })
})

describe('chapters: searchInBook', () => {
  it('returns [] for empty keyword or text and for no match', () => {
    expect(searchInBook('abc', '')).toEqual([])
    expect(searchInBook('', 'abc')).toEqual([])
    expect(searchInBook('abc', 'zzz')).toEqual([])
  })

  it('returns index + before/match/after with 17 chars of context', () => {
    const text = 'a'.repeat(20) + '关键词' + 'b'.repeat(20)
    const hits = searchInBook(text, '关键词')
    expect(hits).toHaveLength(1)
    const h = hits[0]
    expect(h.index).toBe(20)
    expect(h.match).toBe('关键词')
    expect(h.before).toBe(text.slice(3, 20))
    expect(h.after).toBe(text.slice(23, 40))
    expect(h.before).toHaveLength(SEARCH_CONTEXT_CHARS)
    expect(h.after).toHaveLength(SEARCH_CONTEXT_CHARS)
    expect(h.snippet).toBe(h.before + h.match + h.after)
  })

  it('clips the context at the start/end of the text', () => {
    const text = '关键词' + 'x'.repeat(5)
    const hit = searchInBook(text, '关键词')[0]
    expect(hit.index).toBe(0)
    expect(hit.before).toBe('')
    expect(hit.after).toBe('xxxxx')
    expect(hit.snippet).toBe('关键词xxxxx')
  })

  it('finds multiple occurrences and keeps their full-text indices', () => {
    const text = '甲关键词乙关键词丙'
    const hits = searchInBook(text, '关键词')
    expect(hits.map(h => h.index)).toEqual([1, 5])
    expect(hits.every(h => h.match === '关键词')).toBe(true)
  })

  it('respects the limit and does not loop on overlapping keywords', () => {
    expect(searchInBook('aaaa', 'aa').map(h => h.index)).toEqual([0, 2])
    expect(searchInBook('aaaa', 'aa', 1)).toHaveLength(1)
    expect(searchInBook('a'.repeat(20) + 'x' + 'a'.repeat(20), 'a', 3)).toHaveLength(3)
  })
})

describe('chapters: getChapters for 「阅读」 (Legado) books', () => {
  it('loads menus via window.api.legadoGetChapterList and caches them', async () => {
    const list = [
      { name: '第一章', url: '0', index: 0 },
      { name: '第二章', url: '1', index: 1 },
    ]
    const fn = vi.fn(async () => list)
    ;(globalThis as any).window.api.legadoGetChapterList = fn
    store.set('settings/legado', { type: 2, accessToken: 'tok', url: 'http://h/', open: true, showIcon: true })
    const b: Book = {
      id: 'r1',
      type: '阅读',
      name: '阅读书',
      path: 'https://x/book1',
      progress: 0,
      subType: 2,
      legadoApi: 'http://h/',
    }
    const got = await getChapters(b)
    expect(got).toEqual([
      { name: '第一章', url: '0', index: 0 },
      { name: '第二章', url: '1', index: 1 },
    ])
    expect(fn).toHaveBeenCalledWith({ type: 2, accessToken: 'tok', url: 'http://h/' }, 'https://x/book1')
    expect(JSON.parse(store.get('reader/r1/menu-cache'))).toEqual(got)
    expect(readBookText).not.toHaveBeenCalled()
  })

  it('returns [] when window.api.legadoGetChapterList is missing', async () => {
    const b: Book = { id: 'r2', type: '阅读', name: '阅读书', path: 'https://x/book1', progress: 0 }
    expect(await getChapters(b)).toEqual([])
  })
})
