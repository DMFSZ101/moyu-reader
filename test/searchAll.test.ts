import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from '../src/shared/types'
import {
  loadSearchSections,
  localSections,
  searchAllBooks,
  searchHitPatch,
  splitSnippet,
  type SearchAllHit,
} from '../src/main/searchAll'
import { writeBatchCacheEntry } from '../src/main/batchCache'
import { writeOnlineCache, writeOnlineMenuCache } from '../src/main/readerOnline'

const store = new Map<string, any>()
const books = new Map<string, any>()
const texts = new Map<string, string>()
let readBookText: ReturnType<typeof vi.fn>

;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...books.values()].filter((d: any) => String(d._id).startsWith(prefix)),
    },
  },
  api: {
    readBookText: (book: Book) => readBookText(book),
  },
}

function mkBook(id: string, extra: Partial<Book> = {}): Book {
  return { id, type: 'txt', name: '书' + id, path: 'p', progress: 0, ...extra }
}

beforeEach(() => {
  store.clear()
  books.clear()
  texts.clear()
  readBookText = vi.fn(async (book: Book) => texts.get(book.id) ?? null)
})

describe('searchAll: local books', () => {
  it('returns hits with bookId / chapter / snippet / index from menu-cache chapters', async () => {
    const text = '第一章 开始\n前面有 keyword 后面\n第二章 继续\n再一个 keyword 在这里'
    const ch2 = text.indexOf('第二章 继续')
    store.set(
      'reader/b1/menu-cache',
      JSON.stringify([
        { name: '第一章 开始', url: '', index: 0 },
        { name: '第二章 继续', url: '', index: ch2 },
      ]),
    )
    texts.set('b1', text)

    const hits = await searchAllBooks('keyword', { books: [mkBook('b1', { name: '甲书' })] })
    expect(hits).toHaveLength(2)
    expect(hits[0]).toMatchObject({ bookId: 'b1', bookName: '甲书', chapter: '第一章 开始', chapterIndex: 0 })
    expect(hits[0].index).toBe(text.indexOf('keyword'))
    expect(hits[0].snippet).toContain('keyword')
    expect(hits[1]).toMatchObject({ chapter: '第二章 继续', chapterIndex: 1 })
    expect(hits[1].index).toBe(text.lastIndexOf('keyword'))
  })

  it('splits local text by default chapter regex when there is no menu-cache', async () => {
    const text = '第一章 起点\n正文 keyword 甲\n第二章 终点\n正文 keyword 乙'
    texts.set('b2', text)
    const hits = await searchAllBooks('keyword', { books: [mkBook('b2')] })
    expect(hits.map((h) => h.chapter)).toEqual(['第一章 起点', '第二章 终点'])
    expect(hits.every((h) => h.chapterIndex >= 0)).toBe(true)
  })

  it('returns [] for an empty / whitespace keyword without reading books', async () => {
    expect(await searchAllBooks('   ', { books: [mkBook('b1')] })).toEqual([])
    expect(readBookText).not.toHaveBeenCalled()
  })

  it('respects perBook and maxHits limits', async () => {
    texts.set('b1', 'keyword keyword keyword keyword')
    const b = [mkBook('b1')]
    expect((await searchAllBooks('keyword', { books: b, perBook: 2 })).length).toBe(2)
    texts.set('b2', 'keyword keyword')
    expect((await searchAllBooks('keyword', { books: [mkBook('b1'), mkBook('b2')], maxHits: 3 })).length).toBe(3)
  })

  it('skips a book whose readBookText throws and keeps searching the rest', async () => {
    readBookText = vi.fn(async (book: Book) => {
      if (book.id === 'bad') throw new Error('boom')
      return texts.get(book.id) ?? null
    })
    texts.set('ok', '这里 keyword 在')
    const hits = await searchAllBooks('keyword', { books: [mkBook('bad'), mkBook('ok')] })
    expect(hits.map((h) => h.bookId)).toEqual(['ok'])
  })

  it('falls back to listBooks() when no books option is passed', async () => {
    books.set('reader/book/x', { _id: 'reader/book/x', value: mkBook('x') })
    texts.set('x', '有 keyword 呀')
    const hits = await searchAllBooks('keyword')
    expect(hits.map((h) => h.bookId)).toEqual(['x'])
  })
})

describe('searchAll: online cached books', () => {
  it('searches the current chapter cache + batch cache entries', async () => {
    const o1 = mkBook('o1', { type: '在线', chapterCount: 2 })
    writeOnlineMenuCache('o1', [
      { name: '在线第一章', url: '', index: 0 },
      { name: '在线第二章', url: '', index: 1 },
    ])
    writeOnlineCache('o1', { curChapter: 0, curContent: '前面 keyword 的内容' })
    writeBatchCacheEntry('o1', 1, '在线第二章', '批量缓存的 keyword 内容')

    const hits = await searchAllBooks('keyword', { books: [o1] })
    expect(hits.map((h) => [h.chapterIndex, h.chapter])).toEqual([
      [0, '在线第一章'],
      [1, '在线第二章'],
    ])
    expect(hits[0]).toMatchObject({ bookId: 'o1' })
    expect(hits[0].index).toBe('前面 keyword 的内容'.indexOf('keyword'))
    expect(hits[0].offset).toBe(hits[0].index)
    expect(hits[1].index).toBe('批量缓存的 keyword 内容'.indexOf('keyword'))
  })

  it('returns [] when the online book has no cache at all', async () => {
    expect(await searchAllBooks('keyword', { books: [mkBook('o2', { type: '在线' })] })).toEqual([])
  })
})

describe('searchAll: helpers', () => {
  it('searchHitPatch gives local progress index and online chapterIndex+chapterProgress', () => {
    const hit: SearchAllHit = {
      bookId: 'b1',
      bookName: 'X',
      chapter: 'c',
      snippet: 's',
      index: 120,
      chapterIndex: 3,
      offset: 7,
    }
    expect(searchHitPatch(mkBook('b1'), hit)).toEqual({ progress: 120 })
    expect(searchHitPatch(mkBook('o1', { type: '在线' }), hit)).toEqual({
      progress: 3,
      chapterProgress: 7,
    })
  })

  it('splitSnippet splits the snippet around the keyword', () => {
    expect(splitSnippet('前 keyword 后', 'keyword')).toEqual({ pre: '前 ', match: 'keyword', post: ' 后' })
    expect(splitSnippet('没有命中', 'keyword')).toEqual({ pre: '没有命中', match: '', post: '' })
    expect(splitSnippet('abc', '')).toEqual({ pre: 'abc', match: '', post: '' })
  })

  it('localSections returns one whole section when there are no chapters', () => {
    expect(localSections('abc', [])).toEqual([{ chapterIndex: -1, chapter: '', start: 0, text: 'abc' }])
    expect(localSections('', [])).toEqual([])
  })

  it('loadSearchSections reads local text and uses online cache for online books', async () => {
    texts.set('b1', 'hello')
    expect((await loadSearchSections(mkBook('b1')))[0].text).toBe('hello')
    const o = mkBook('o1', { type: '在线' })
    writeOnlineCache('o1', { curChapter: 0, curContent: '缓存正文' })
    expect((await loadSearchSections(o))[0].text).toBe('缓存正文')
  })
})
