import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book } from '../src/shared/types'
import type { BookSource, SearchResultItem } from '../src/shared/source-types'
import {
  candidateSourceName,
  clearSourceSwitchCaches,
  filterSourceCandidates,
  findSourceCandidate,
  isSameSourceBook,
  readSourceCandidates,
  saveSourceCandidates,
  searchSourceCandidates,
  sourceListKey,
  sourceSwitchPatch,
  switchBookSource,
  switchBookSourceByChoice,
} from '../src/main/sourceSwitch'
import { getBook, saveBook } from '../src/main/storage'

const store = new Map<string, any>()
let api: any
let utools: any

function src(name: string, patch: Partial<BookSource> = {}): BookSource {
  return {
    source_name: name,
    source_url: `https://${name}.example/`,
    search_url: 'https://s/search?q=###keyword###',
    search_result: { list: 'li', name: 'a', url: 'a' },
    book_menu: '.menu a',
    chapter_content: '#content',
    ...patch,
  }
}

function item(name: string, url: string, source: BookSource, patch: Partial<SearchResultItem> = {}): SearchResultItem {
  return { source: source.source_name, name, url, sourceSnapshot: source, ...patch }
}

function onlineBook(patch: Partial<Book> = {}): Book {
  return {
    id: 'b1',
    type: '在线',
    name: '斗破苍穹',
    path: 'https://old.example/book',
    progress: 2,
    chapterProgress: 10,
    chapterCount: 10,
    source: src('旧源'),
    book_id: 'old-id',
    cover: 'reader/b1/cover',
    ...patch,
  }
}

const oldSource = src('旧源')
const newSource = src('新源')

beforeEach(() => {
  store.clear()
  api = { searchOnline: vi.fn(async () => []) }
  utools = {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: { remove: vi.fn((k: string) => void store.delete(k)) },
    showNotification: vi.fn(),
  }
  ;(globalThis as any).window = { api, utools }
})

describe('sourceSwitch: filterSourceCandidates', () => {
  it('keeps results whose name equals or contains the book name', () => {
    const a = item('斗破苍穹', 'https://a/1', newSource)
    const b = item('斗破苍穹（精校版）', 'https://b/2', newSource)
    const c = item('斗罗大陆', 'https://c/3', newSource)
    const out = filterSourceCandidates([a, b, c], '斗破苍穹')
    expect(out).toEqual([a, b])
    expect(out[0]).toBe(a)
  })

  it('drops empty names and returns [] for an empty book name', () => {
    expect(filterSourceCandidates([item('', 'https://x', newSource)], '斗破苍穹')).toEqual([])
    expect(filterSourceCandidates([item('斗破苍穹', 'https://x', newSource)], '')).toEqual([])
  })
})

describe('sourceSwitch: candidates cache', () => {
  it('sourceListKey is reader/<id>/book-source-list', () => {
    expect(sourceListKey('b1')).toBe('reader/b1/book-source-list')
  })

  it('saveSourceCandidates / readSourceCandidates round-trip', () => {
    const a = item('斗破苍穹', 'https://a/1', newSource)
    saveSourceCandidates('b1', [a])
    expect(JSON.parse(store.get('reader/b1/book-source-list'))).toHaveLength(1)
    expect(readSourceCandidates('b1')).toEqual([a])
  })

  it('readSourceCandidates tolerates missing/garbage values', () => {
    expect(readSourceCandidates('nope')).toEqual([])
    store.set('reader/b1/book-source-list', 'not json')
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(readSourceCandidates('b1')).toEqual([])
    errSpy.mockRestore()
  })
})

describe('sourceSwitch: searchSourceCandidates', () => {
  it('calls searchOnline(book.name, sources), filters and caches the matches', async () => {
    const sources = [newSource]
    const exact = item('斗破苍穹', 'https://a/1', newSource)
    const contains = item('斗破苍穹（精校版）', 'https://b/2', newSource)
    const other = item('斗罗大陆', 'https://c/3', newSource)
    api.searchOnline.mockResolvedValue([exact, contains, other])
    const book = onlineBook()

    const out = await searchSourceCandidates(book, sources)

    expect(api.searchOnline).toHaveBeenCalledWith('斗破苍穹', sources)
    expect(out).toEqual([exact, contains])
    expect(readSourceCandidates('b1')).toEqual([exact, contains])
  })

  it('returns [] and writes nothing when searchOnline rejects', async () => {
    api.searchOnline.mockRejectedValue(new Error('boom'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await searchSourceCandidates(onlineBook(), [newSource])).toEqual([])
    errSpy.mockRestore()
    expect(store.has('reader/b1/book-source-list')).toBe(false)
  })

  it('clears a stale candidate list when the new search has no matches', async () => {
    saveSourceCandidates('b1', [item('斗破苍穹', 'https://old.example/1', oldSource)])
    api.searchOnline.mockResolvedValue([item('斗罗大陆', 'https://c/3', newSource)])

    const out = await searchSourceCandidates(onlineBook(), [newSource])

    expect(out).toEqual([])
    expect(readSourceCandidates('b1')).toEqual([])
  })

  it('defaults sources to getSources()', async () => {
    store.set('reader/source', [newSource])
    api.searchOnline.mockResolvedValue([])
    await searchSourceCandidates(onlineBook())
    expect(api.searchOnline).toHaveBeenCalledWith('斗破苍穹', [newSource])
  })
})

describe('sourceSwitch: candidate identity + patch', () => {
  it('candidateSourceName prefers sourceSnapshot.source_name, then source', () => {
    expect(candidateSourceName(item('x', 'u', newSource))).toBe('新源')
    expect(candidateSourceName({ source: '某源', name: 'x', url: 'u' })).toBe('某源')
  })

  it('findSourceCandidate matches by url and source_name', () => {
    const a = item('斗破苍穹', 'https://a/1', newSource)
    const b = item('斗破苍穹', 'https://a/1', oldSource)
    expect(findSourceCandidate([a, b], 'https://a/1', '新源')).toBe(a)
    expect(findSourceCandidate([a, b], 'https://a/1', '没有')).toBeNull()
  })

  it('isSameSourceBook is true only when path and source_name both match', () => {
    const book = onlineBook()
    expect(isSameSourceBook(book, item('斗破苍穹', book.path, oldSource))).toBe(true)
    expect(isSameSourceBook(book, item('斗破苍穹', book.path, newSource))).toBe(false)
    expect(isSameSourceBook(book, item('斗破苍穹', 'https://other', oldSource))).toBe(false)
  })

  it('sourceSwitchPatch sets name/path/source/book_id/cover', () => {
    const book = onlineBook()
    const candidate = item('斗破苍穹（新版）', 'https://new.example/book', newSource, {
      book_id: 'new-id',
      cover: 'https://img/new.png',
    })
    expect(sourceSwitchPatch(book, candidate)).toEqual({
      name: '斗破苍穹（新版）',
      path: 'https://new.example/book',
      source: newSource,
      book_id: 'new-id',
      cover: 'https://img/new.png',
    })
  })
})

describe('sourceSwitch: switchBookSource', () => {
  it('switches path/source/book_id, deletes old cover + cache + menu-cache, saves and reopens', async () => {
    const book = onlineBook()
    saveBook(book)
    store.set('reader/b1/cache', '{"curChapter":1}')
    store.set('reader/b1/menu-cache', '[]')
    const candidate = item('斗破苍穹（新版）', 'https://new.example/book', newSource, {
      book_id: 'new-id',
      cover: 'https://img/new.png',
    })
    const isReading = vi.fn(() => true)
    const reopen = vi.fn()

    const next = await switchBookSource('b1', candidate, { isReading, reopen })

    expect(next).toMatchObject({
      name: '斗破苍穹（新版）',
      path: 'https://new.example/book',
      book_id: 'new-id',
      source: newSource,
      cover: 'https://img/new.png',
    })
    expect(getBook('b1')).toEqual(next)
    expect(utools.db.remove).toHaveBeenCalledWith('reader/b1/cover')
    expect(store.has('reader/b1/cache')).toBe(false)
    expect(store.has('reader/b1/menu-cache')).toBe(false)
    expect(isReading).toHaveBeenCalledWith('b1')
    expect(reopen).toHaveBeenCalledWith('b1')
    expect(utools.showNotification).toHaveBeenCalledWith('书源切换成功')
  })

  it('does not reopen when the book is not the one being read', async () => {
    saveBook(onlineBook())
    const reopen = vi.fn()
    await switchBookSource('b1', item('斗破苍穹（新版）', 'https://new.example/book', newSource), {
      isReading: () => false,
      reopen,
    })
    expect(reopen).not.toHaveBeenCalled()
  })

  it('is a no-op when the candidate is the same source as the book', async () => {
    const book = onlineBook()
    saveBook(book)
    store.set('reader/b1/cache', '{}')
    const same = item('斗破苍穹', book.path, oldSource)
    const out = await switchBookSource('b1', same, { isReading: () => false })
    // saveBook 会 plain() 深拷贝落盘 → getBook 读回的是新对象，只比较内容
    expect(out).toEqual(book)
    expect(store.has('reader/b1/cache')).toBe(true)
    expect(utools.db.remove).not.toHaveBeenCalled()
  })

  it('returns null for an unknown book and for an item without url', async () => {
    expect(await switchBookSource('missing', item('x', 'https://x', newSource))).toBeNull()
    saveBook(onlineBook())
    expect(await switchBookSource('b1', { source: '新源', name: 'x', url: '' })).toBeNull()
  })

  it('switchBookSourceByChoice looks the candidate up from reader/<id>/book-source-list', async () => {
    saveBook(onlineBook())
    const candidate = item('斗破苍穹（新）', 'https://new.example/book', newSource, { book_id: 'n1' })
    saveSourceCandidates('b1', [candidate])
    const out = await switchBookSourceByChoice('b1', candidate.url, '新源')
    expect(out?.path).toBe('https://new.example/book')
    expect(out?.book_id).toBe('n1')
    expect(await switchBookSourceByChoice('b1', 'https://none', '新源')).toBeNull()
  })

  it('clearSourceSwitchCaches removes both cache keys and reports them', () => {
    store.set('reader/b1/cache', 'x')
    store.set('reader/b1/menu-cache', 'y')
    expect(clearSourceSwitchCaches('b1').sort()).toEqual(['reader/b1/cache', 'reader/b1/menu-cache'])
    expect(store.size).toBe(0)
  })
})
