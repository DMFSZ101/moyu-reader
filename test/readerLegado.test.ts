import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import {
  fetchLegadoChapter,
  fetchLegadoMenus,
  legadoReaderConfig,
  openLegadoBook,
  toLegadoMenus,
} from '../src/main/readerLegado'
import { writeOnlineCache, writeOnlineMenuCache } from '../src/main/readerOnline'

const store = new Map<string, any>()
let api: any

const RAW_MENUS = [
  { name: '第一章', url: '0', index: 0 },
  { name: '第二章', url: '1', index: 1 },
  { name: '第三章', url: '2', index: 2 },
]

const MENUS: ChapterItem[] = [
  { name: '第一章', url: '0', index: 0 },
  { name: '第二章', url: '1', index: 1 },
  { name: '第三章', url: '2', index: 2 },
]

function legadoBook(patch: Partial<Book> = {}): Book {
  return {
    id: 'r1',
    type: '阅读',
    name: '阅读书',
    path: 'https://x/book1',
    progress: 0,
    chapterProgress: 0,
    chapterCount: 3,
    subType: 1,
    legadoApi: 'http://h/',
    ...patch,
  }
}

beforeEach(() => {
  store.clear()
  api = {
    legadoGetChapterList: vi.fn(async () => RAW_MENUS),
    legadoGetContent: vi.fn(async () => '第二章正文'),
  }
  ;(globalThis as any).window = {
    api,
    utools: {
      dbStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: any) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    },
  }
})

describe('readerLegado: legadoReaderConfig', () => {
  it('uses book.subType / book.legadoApi and the current accessToken', () => {
    expect(legadoReaderConfig(legadoBook({ subType: 2 }), { accessToken: 'tok' })).toEqual({
      type: 2,
      accessToken: 'tok',
      url: 'http://h/',
    })
    expect(legadoReaderConfig(legadoBook({ subType: undefined, legadoApi: '' }), { accessToken: '', url: 'http://cfg/' })).toEqual({
      type: 1,
      accessToken: '',
      url: 'http://cfg/',
    })
  })
})

describe('readerLegado: toLegadoMenus', () => {
  it('maps {name,url,index} → ChapterItem[] with sequential index', () => {
    expect(toLegadoMenus(RAW_MENUS)).toEqual(MENUS)
  })

  it('accepts title/index entries and returns null for invalid data', () => {
    expect(toLegadoMenus([{ title: '甲', index: 7 }])).toEqual([{ name: '甲', url: '0', index: 0 }])
    expect(toLegadoMenus(null)).toBeNull()
    expect(toLegadoMenus([])).toBeNull()
  })
})

describe('readerLegado: fetchLegadoMenus / fetchLegadoChapter', () => {
  it('calls window.api.legadoGetChapterList(cfg, book.path)', async () => {
    const book = legadoBook({ subType: 2 })
    const out = await fetchLegadoMenus(book, { accessToken: 'tok' })
    expect(api.legadoGetChapterList).toHaveBeenCalledWith(
      { type: 2, accessToken: 'tok', url: 'http://h/' },
      'https://x/book1',
    )
    expect(out).toEqual(MENUS)
  })

  it('calls window.api.legadoGetContent(cfg, book.path, index) → {content}', async () => {
    const out = await fetchLegadoChapter(legadoBook(), 1, { accessToken: '' })
    expect(api.legadoGetContent).toHaveBeenCalledWith(
      { type: 1, accessToken: '', url: 'http://h/' },
      'https://x/book1',
      1,
    )
    expect(out).toEqual({ content: '第二章正文' })
  })

  it('returns null when the api is missing / throws / non-string', async () => {
    ;(globalThis as any).window.api = {}
    expect(await fetchLegadoMenus(legadoBook())).toBeNull()
    expect(await fetchLegadoChapter(legadoBook(), 0)).toBeNull()

    api.legadoGetChapterList.mockRejectedValue(new Error('boom'))
    api.legadoGetContent.mockResolvedValue(null)
    expect(await fetchLegadoMenus(legadoBook())).toBeNull()
    expect(await fetchLegadoChapter(legadoBook(), 0)).toBeNull()
  })
})

describe('readerLegado: openLegadoBook', () => {
  it('lists chapters, loads the current chapter and writes both caches', async () => {
    const loaded = await openLegadoBook(legadoBook({ progress: 1, chapterProgress: 2 }), { accessToken: '' })
    expect(loaded).toEqual({
      menus: MENUS,
      curContent: '第二章正文',
      prevContent: null,
      nextContent: null,
      chapterIndex: 1,
      chapterProgress: 2,
    })
    expect(api.legadoGetContent).toHaveBeenCalledWith(
      { type: 1, accessToken: '', url: 'http://h/' },
      'https://x/book1',
      1,
    )
    expect(JSON.parse(store.get('reader/r1/menu-cache'))).toEqual(MENUS)
    expect(JSON.parse(store.get('reader/r1/cache'))).toMatchObject({ curChapter: 1, curContent: '第二章正文' })
  })

  it('clamps an out-of-range chapter index to the last chapter with chapterProgress 0', async () => {
    const loaded = await openLegadoBook(legadoBook({ progress: 99, chapterProgress: 8 }), { accessToken: '' })
    expect(loaded).toMatchObject({ chapterIndex: 2, chapterProgress: 0 })
  })

  it('returns null when both chapter list and content fail (no cache)', async () => {
    api.legadoGetChapterList.mockRejectedValue(new Error('boom'))
    expect(await openLegadoBook(legadoBook())).toBeNull()

    api.legadoGetChapterList.mockResolvedValue(RAW_MENUS)
    api.legadoGetContent.mockResolvedValue(null)
    expect(await openLegadoBook(legadoBook())).toBeNull()
  })

  it('falls back to reader/<id>/cache when its curChapter equals book.progress', async () => {
    writeOnlineMenuCache('r1', MENUS)
    writeOnlineCache('r1', { curChapter: 1, curContent: '缓存正文', prevContent: null, nextContent: null })
    api.legadoGetChapterList.mockResolvedValue(null)
    const loaded = await openLegadoBook(legadoBook({ progress: 1 }))
    expect(loaded).toMatchObject({ menus: MENUS, curContent: '缓存正文', chapterIndex: 1 })
  })
})
