import { afterEach, describe, expect, it } from 'vitest'
import type { BookSource, SearchResultItem } from '../src/shared/source-types'
import { makeOnlineBook, onlineBookName } from '../src/main/lib/onlineBook'
import { getOnlineSearchApi, searchOnline } from '../src/main/lib/api'

const snapshot: BookSource = {
  source_name: '源A',
  source_url: 'https://a.example/',
  search_url: 'https://a.example/s?q=###keyword###',
  search_result: { list: '.item', name: '.name', url: '.name' },
  book_menu: '.menu a',
  chapter_content: '#content',
}

function item(over: Partial<SearchResultItem> = {}): SearchResultItem {
  return {
    source: '源A',
    name: '斗破苍穹',
    author: '天蚕土豆',
    newest: '最新章',
    remark: '简介',
    url: 'https://a.example/book/1',
    cover: 'https://a.example/cover.jpg',
    book_id: '42',
    isAdd: false,
    sourceSnapshot: snapshot,
    ...over,
  }
}

describe('makeOnlineBook', () => {
  it('maps a search result item to a type 在线 book record (original addBookOnline fields)', () => {
    const book = makeOnlineBook(item(), 123456)

    expect(book).toMatchObject({
      id: '123456',
      updateTime: '123456',
      type: '在线',
      name: '斗破苍穹',
      author: '天蚕土豆',
      path: 'https://a.example/book/1',
      cover: 'https://a.example/cover.jpg',
      progress: 0,
      chapterProgress: 0,
      chapterCount: 0,
      book_id: '42',
    })
    expect(book.source).toBe(snapshot)
  })

  it('truncates names over 50 chars (like the original) and tolerates missing optional fields', () => {
    expect(onlineBookName('短')).toBe('短')
    expect(onlineBookName('长'.repeat(60))).toBe('长'.repeat(50) + '...')

    const book = makeOnlineBook(item({ cover: undefined, book_id: undefined, author: undefined }), 'id-1')
    expect(book.cover).toBe('')
    expect(book.book_id).toBe('')
    expect(book.author).toBe('')
  })
})

describe('lib/api searchOnline wrapper', () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('calls window.api.searchOnline(keyword, sources) through the typed wrapper', async () => {
    const calls: Array<[string, number]> = []
    ;(globalThis as unknown as { window: unknown }).window = {
      api: {
        searchOnline: async (keyword: string, sources: BookSource[]) => {
          calls.push([keyword, sources.length])
          return [item()]
        },
      },
    }

    const got = await searchOnline('斗破', [snapshot])

    expect(calls).toEqual([['斗破', 1]])
    expect(got).toHaveLength(1)
    expect(got[0].name).toBe('斗破苍穹')
    expect(getOnlineSearchApi()).not.toBeNull()
  })

  it('throws a clear message when window.api.searchOnline is unavailable', async () => {
    ;(globalThis as unknown as { window: unknown }).window = {}

    expect(getOnlineSearchApi()).toBeNull()
    await expect(searchOnline('书', [snapshot])).rejects.toThrow('window.api.searchOnline')
  })

  it('returns [] when preload answers with a non-array', async () => {
    ;(globalThis as unknown as { window: unknown }).window = {
      api: { searchOnline: async () => undefined },
    }
    expect(await searchOnline('书', [snapshot])).toEqual([])
  })
})
