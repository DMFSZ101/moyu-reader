import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import {
  changeChapterOnline,
  changePageOnline,
  clampOnlinePosition,
  onlineCacheKey,
  onlinePercent,
  parseOnlineCache,
  readOnlineCache,
  readOnlineMenuCache,
  writeOnlineCache,
  writeOnlineMenuCache,
  openOnlineBook,
  type OnlineTurnState,
} from '../src/main/readerOnline'

const store = new Map<string, any>()
let api: any

const menus: ChapterItem[] = [
  { name: '第一章', url: 'https://x/1', index: 0 },
  { name: '第二章', url: 'https://x/2', index: 1 },
  { name: '第三章', url: 'https://x/3', index: 2 },
]

function onlineBook(patch: Partial<Book> = {}): Book {
  return { id: 'b1', type: '在线', name: '在线书', path: 'https://x/book', progress: 0, ...patch }
}

beforeEach(() => {
  store.clear()
  api = { fetchOnlineInfo: vi.fn(async () => null) }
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

describe('readerOnline: 进度数学', () => {
  it('onlinePercent = chapterIndex / menuCount * 100 (2 decimals, 0 when no menu)', () => {
    expect(onlinePercent(0, 10)).toBe(0)
    expect(onlinePercent(5, 10)).toBe(50)
    expect(onlinePercent(1, 3)).toBe(33.33)
    expect(onlinePercent(2, 0)).toBe(0)
  })

  it('clampOnlinePosition clamps out-of-range chapter index to the last chapter with chapterProgress=0', () => {
    expect(clampOnlinePosition(99, 10, 3)).toEqual({ chapterIndex: 2, chapterProgress: 0 })
    expect(clampOnlinePosition(-5, 10, 3)).toEqual({ chapterIndex: 0, chapterProgress: 10 })
    expect(clampOnlinePosition(1, 42, 3)).toEqual({ chapterIndex: 1, chapterProgress: 42 })
    expect(clampOnlinePosition(undefined, undefined, 3)).toEqual({ chapterIndex: 0, chapterProgress: 0 })
  })
})

describe('readerOnline: changePageOnline', () => {
  const base: OnlineTurnState = { chapterIndex: 1, chapterProgress: 10, contentLength: 100, menuCount: 3 }

  it('returns page while inside the chapter', () => {
    expect(changePageOnline(base, 'next')).toEqual({ kind: 'page' })
    expect(changePageOnline(base, 'prev')).toEqual({ kind: 'page' })
  })

  it('next at chapter end loads the next chapter from its start', () => {
    expect(changePageOnline({ ...base, chapterProgress: 100 }, 'next')).toEqual({
      kind: 'load',
      chapterIndex: 2,
      atEnd: false,
    })
  })

  it('next at the last chapter end is a tip', () => {
    const plan = changePageOnline({ ...base, chapterIndex: 2, chapterProgress: 100 }, 'next')
    expect(plan.kind).toBe('tip')
    if (plan.kind === 'tip') expect(plan.text).toContain('已经看完了')
  })

  it('prev at chapter start loads the previous chapter from its end', () => {
    expect(changePageOnline({ ...base, chapterProgress: 0 }, 'prev')).toEqual({
      kind: 'load',
      chapterIndex: 0,
      atEnd: true,
    })
  })

  it('prev at the first chapter start is a tip', () => {
    const plan = changePageOnline({ ...base, chapterIndex: 0, chapterProgress: 0 }, 'prev')
    expect(plan.kind).toBe('tip')
    if (plan.kind === 'tip') expect(plan.text).toContain('第一页')
  })
})

describe('readerOnline: changeChapterOnline', () => {
  const base: OnlineTurnState = { chapterIndex: 1, chapterProgress: 10, contentLength: 100, menuCount: 3 }

  it('next/prev load the neighbouring chapter (start)', () => {
    expect(changeChapterOnline(base, 'next')).toEqual({ kind: 'load', chapterIndex: 2, atEnd: false })
    expect(changeChapterOnline(base, 'prev')).toEqual({ kind: 'load', chapterIndex: 0, atEnd: false })
  })

  it('tips at both boundaries', () => {
    expect(changeChapterOnline({ ...base, chapterIndex: 0 }, 'prev').kind).toBe('tip')
    expect(changeChapterOnline({ ...base, chapterIndex: 2 }, 'next').kind).toBe('tip')
  })
})

describe('readerOnline: cache', () => {
  it('onlineCacheKey is reader/<id>/cache', () => {
    expect(onlineCacheKey('b7')).toBe('reader/b7/cache')
  })

  it('writeOnlineCache/readOnlineCache round-trip the JSON payload', () => {
    writeOnlineCache('b1', { curChapter: 2, curContent: '正文', prevContent: '上', nextContent: null })
    const raw = store.get('reader/b1/cache')
    expect(typeof raw).toBe('string')
    expect(JSON.parse(raw)).toMatchObject({ curChapter: 2, curContent: '正文' })
    expect(readOnlineCache('b1')).toMatchObject({ curChapter: 2, curContent: '正文', prevContent: '上', nextContent: null })
  })

  it('parseOnlineCache tolerates garbage and rejects missing curChapter/curContent', () => {
    expect(parseOnlineCache(null)).toBeNull()
    expect(parseOnlineCache('not json')).toBeNull()
    expect(parseOnlineCache({ curContent: 'x' })).toBeNull()
    expect(parseOnlineCache({ curChapter: 0 })).toBeNull()
    expect(parseOnlineCache('{"curChapter":0,"curContent":""}')).toEqual({
      curChapter: 0,
      curContent: '',
      prevContent: null,
      nextContent: null,
      chapterProgress: undefined,
    })
  })

  it('writeOnlineMenuCache writes reader/<id>/menu-cache as menus JSON (parseMenuCache readable)', () => {
    writeOnlineMenuCache('b1', menus)
    expect(JSON.parse(store.get('reader/b1/menu-cache'))).toEqual(menus)
    expect(readOnlineMenuCache('b1')).toEqual(menus)
  })
})

describe('readerOnline: openOnlineBook', () => {
  it('fetchOnlineInfo(book,true) → menus + curContent, writes menu-cache and cache', async () => {
    api.fetchOnlineInfo.mockResolvedValue({ menus, curContent: '当前章正文', prevContent: '上章', nextContent: '下章' })
    const book = onlineBook({ progress: 1, chapterProgress: 2 })
    const loaded = await openOnlineBook(book)

    expect(api.fetchOnlineInfo).toHaveBeenCalledWith(book, true, { neighbors: false })
    expect(loaded).toMatchObject({
      menus,
      curContent: '当前章正文',
      prevContent: '上章',
      nextContent: '下章',
      chapterIndex: 1,
      chapterProgress: 2,
    })
    expect(JSON.parse(store.get('reader/b1/menu-cache'))).toEqual(menus)
    expect(JSON.parse(store.get('reader/b1/cache'))).toMatchObject({
      curChapter: 1,
      curContent: '当前章正文',
      prevContent: '上章',
      nextContent: '下章',
      chapterProgress: 2,
    })
  })

  it('clamps progress >= menus.length to the last chapter (chapterProgress 0)', async () => {
    api.fetchOnlineInfo.mockResolvedValue({ menus, curContent: '末章正文' })
    const loaded = await openOnlineBook(onlineBook({ progress: 99, chapterProgress: 8 }))
    expect(loaded).toMatchObject({ chapterIndex: 2, chapterProgress: 0 })
  })

  it('returns null when fetchOnlineInfo fails and there is no cache', async () => {
    api.fetchOnlineInfo.mockRejectedValue(new Error('boom'))
    expect(await openOnlineBook(onlineBook())).toBeNull()
  })

  it('falls back to reader/<id>/cache when its curChapter equals book.progress', async () => {
    writeOnlineMenuCache('b1', menus)
    writeOnlineCache('b1', { curChapter: 1, curContent: '缓存正文', prevContent: null, nextContent: null })
    api.fetchOnlineInfo.mockResolvedValue(null)
    const loaded = await openOnlineBook(onlineBook({ progress: 1 }))
    expect(loaded).toMatchObject({ menus, curContent: '缓存正文', chapterIndex: 1 })
  })

  it('does not use a stale cache from another chapter', async () => {
    writeOnlineMenuCache('b1', menus)
    writeOnlineCache('b1', { curChapter: 0, curContent: '旧缓存', prevContent: null, nextContent: null })
    api.fetchOnlineInfo.mockResolvedValue(null)
    expect(await openOnlineBook(onlineBook({ progress: 2 }))).toBeNull()
  })
})
