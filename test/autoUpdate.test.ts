import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import {
  AUTO_UPDATE_CONCURRENCY,
  AUTO_UPDATE_INTERVAL_MIN,
  AUTO_UPDATE_PER_SOURCE_CONCURRENCY,
  JUST_UPDATED_COOLDOWN_MS,
  applyOnlineMenuResult,
  checkOnlineBook,
  checkOnlineBookUpdate,
  getBookCheckIntervalMs,
  isAutoUpdatePaused,
  isAutoUpdateRunning,
  onBooksUpdated,
  pickBooksToCheck,
  resetAutoUpdateForTests,
  setAutoUpdatePaused,
  shouldCheckOnlineBook,
  startAutoUpdate,
  stopAutoUpdate,
} from '../src/main/autoUpdate'
import { getBook, saveBook } from '../src/main/storage'
import { markOnlineBookSeen } from '../src/main/bookUpdates'

const NOW = 1_700_000_000_000
const MIN = 60 * 1000
const DAY = 24 * 60 * MIN

const store = new Map<string, any>()
let api: any
let utools: any

function menusOf(n: number): ChapterItem[] {
  return Array.from({ length: n }, (_, i) => ({ name: `第${i + 1}章`, url: `https://x/${i}`, index: i }))
}

function onlineBook(patch: Partial<Book> = {}): Book {
  return {
    id: 'b1',
    type: '在线',
    name: '在线书',
    path: 'https://x/book',
    progress: 0,
    chapterCount: 0,
    updateTime: NOW - 1000,
    ...patch,
  }
}

beforeEach(() => {
  store.clear()
  resetAutoUpdateForTests()
  api = { fetchOnlineMenus: vi.fn(async () => null) }
  utools = {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, value]) => ({ _id: k, value })),
    },
  }
  ;(globalThis as any).window = { api, utools }
})

afterEach(() => {
  resetAutoUpdateForTests()
  vi.useRealTimers()
})

describe('autoUpdate: getBookCheckIntervalMs', () => {
  it('uses updateTime age: <=1d 15m, <=7d 30m, <=30d 2h, else 24h', () => {
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: NOW - 1000 }), NOW)).toBe(15 * MIN)
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: NOW - DAY }), NOW)).toBe(15 * MIN)
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: NOW - 7 * DAY }), NOW)).toBe(30 * MIN)
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: NOW - 30 * DAY }), NOW)).toBe(120 * MIN)
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: NOW - 31 * DAY }), NOW)).toBe(DAY)
  })

  it('no updateTime → 24h', () => {
    expect(getBookCheckIntervalMs(onlineBook({ updateTime: undefined }), NOW)).toBe(DAY)
  })
})

describe('autoUpdate: shouldCheckOnlineBook', () => {
  it('only 在线 books are eligible', () => {
    expect(shouldCheckOnlineBook(onlineBook(), NOW)).toBe(true)
    expect(shouldCheckOnlineBook(onlineBook({ type: 'txt' }), NOW)).toBe(false)
    expect(shouldCheckOnlineBook(onlineBook({ type: '阅读' }), NOW)).toBe(false)
  })

  it('skips books checked less than their interval ago', () => {
    const book = onlineBook({ onlineSync: { lastCheckAt: NOW - 5 * MIN } })
    expect(shouldCheckOnlineBook(book, NOW)).toBe(false)
    expect(shouldCheckOnlineBook(onlineBook({ onlineSync: { lastCheckAt: NOW - 16 * MIN } }), NOW)).toBe(true)
  })

  it('paused doubles the check interval', () => {
    const book = onlineBook({ onlineSync: { lastCheckAt: NOW - 20 * MIN } })
    expect(shouldCheckOnlineBook(book, NOW, false)).toBe(true)
    expect(shouldCheckOnlineBook(book, NOW, true)).toBe(false)
    expect(shouldCheckOnlineBook(onlineBook({ onlineSync: { lastCheckAt: NOW - 31 * MIN } }), NOW, true)).toBe(true)
  })

  it('skips books updated within the 100 minute cooldown (原版 6e6 ms)', () => {
    expect(
      shouldCheckOnlineBook(onlineBook({ onlineSync: { lastCheckAt: 0, justUpdatedAt: NOW - 5 * MIN } }), NOW),
    ).toBe(false)
    expect(
      shouldCheckOnlineBook(onlineBook({ onlineSync: { lastCheckAt: 0, justUpdatedAt: NOW - 99 * MIN } }), NOW),
    ).toBe(false)
    expect(
      shouldCheckOnlineBook(onlineBook({ onlineSync: { lastCheckAt: 0, justUpdatedAt: NOW - 101 * MIN } }), NOW),
    ).toBe(true)
    expect(JUST_UPDATED_COOLDOWN_MS).toBe(6e6)
  })

  it('pickBooksToCheck filters the shelf to due 在线 books', () => {
    const due = onlineBook({ id: 'due', onlineSync: {} })
    const fresh = onlineBook({ id: 'fresh', onlineSync: { lastCheckAt: NOW - 1000 } })
    const local = onlineBook({ id: 'local', type: 'txt' })
    const out = pickBooksToCheck([due, fresh, local], NOW)
    expect(out.map(b => b.id)).toEqual(['due'])
  })
})

describe('autoUpdate: applyOnlineMenuResult', () => {
  it('chapterCount !== menus.length → updates chapterCount and onlineSync (lastCheckAt + justUpdatedAt)', () => {
    const book = onlineBook({ chapterCount: 3, onlineSync: { lastCheckAt: 1, justUpdatedAt: 2 } })
    const r = applyOnlineMenuResult(book, menusOf(5), NOW)
    expect(r.updated).toBe(true)
    expect(r.book.chapterCount).toBe(5)
    expect(r.book.onlineSync).toEqual({ lastCheckAt: NOW, justUpdatedAt: NOW, newChapters: 2 })
    expect(book.chapterCount).toBe(3) // 不改原对象
  })

  it('same length → only lastCheckAt updates, justUpdatedAt is preserved', () => {
    const book = onlineBook({ chapterCount: 3, onlineSync: { lastCheckAt: 1, justUpdatedAt: 2 } })
    const r = applyOnlineMenuResult(book, menusOf(3), NOW)
    expect(r.updated).toBe(false)
    expect(r.book.chapterCount).toBe(3)
    expect(r.book.onlineSync).toEqual({ lastCheckAt: NOW, justUpdatedAt: 2 })
  })

  it('newChapters = 本次新增章数（旧 chapterCount → menus.length）并保留其它 onlineSync 字段', () => {
    const book = onlineBook({
      chapterCount: 3,
      onlineSync: { lastCheckAt: 1, justUpdatedAt: 2, lastReadChapterCount: 2, followed: true },
    })
    const r = applyOnlineMenuResult(book, menusOf(5), NOW)
    expect(r.book.onlineSync).toEqual({
      lastCheckAt: NOW,
      justUpdatedAt: NOW,
      newChapters: 2,
      lastReadChapterCount: 2,
      followed: true,
    })
  })

  it('newChapters 在多次检查间累加；打开书（markOnlineBookSeen）后清零，之后重新计', () => {
    const book = onlineBook({ chapterCount: 100, onlineSync: { newChapters: 3 } })
    const r = applyOnlineMenuResult(book, menusOf(105), NOW)
    expect(r.book.onlineSync?.newChapters).toBe(8)

    const seen = markOnlineBookSeen(r.book, 2)
    expect(seen.onlineSync).toMatchObject({ newChapters: 0, lastReadChapterCount: 3 })
    const r2 = applyOnlineMenuResult(seen, menusOf(108), NOW)
    expect(r2.book.onlineSync?.newChapters).toBe(3)
  })

  it('chapterCount 变少（书源修正目录）→ newChapters 清 0', () => {
    const book = onlineBook({ chapterCount: 100, onlineSync: { newChapters: 5 } })
    const r = applyOnlineMenuResult(book, menusOf(90), NOW)
    expect(r.updated).toBe(true)
    expect(r.book.chapterCount).toBe(90)
    expect(r.book.onlineSync?.newChapters).toBe(0)
  })

  it('same length → newChapters 保持原值', () => {
    const book = onlineBook({ chapterCount: 3, onlineSync: { newChapters: 2 } })
    const r = applyOnlineMenuResult(book, menusOf(3), NOW)
    expect(r.updated).toBe(false)
    expect(r.book.onlineSync?.newChapters).toBe(2)
  })
})

describe('autoUpdate: checkOnlineBook', () => {
  it('fetches menus, updates chapterCount/onlineSync and writes menu-cache when the count changed', async () => {
    const book = onlineBook({ chapterCount: 0 })
    saveBook(book)
    api.fetchOnlineMenus.mockResolvedValue(menusOf(4))

    const out = await checkOnlineBook(book, NOW)

    expect(api.fetchOnlineMenus).toHaveBeenCalledWith(book)
    expect(out).toEqual({ bookId: 'b1', checked: true, updated: true, chapterCount: 4 })
    expect(getBook('b1')).toMatchObject({
      chapterCount: 4,
      onlineSync: { lastCheckAt: NOW, justUpdatedAt: NOW, newChapters: 4 },
    })
    const cached = JSON.parse(store.get('reader/b1/menu-cache'))
    expect(cached).toHaveLength(4)
    expect(cached[0]).toMatchObject({ name: '第1章', index: 0 })
  })

  it('does not rewrite menu-cache when the count is unchanged', async () => {
    const book = onlineBook({ chapterCount: 3, onlineSync: { justUpdatedAt: 2 } })
    saveBook(book)
    store.set('reader/b1/menu-cache', 'sentinel')
    api.fetchOnlineMenus.mockResolvedValue(menusOf(3))

    const out = await checkOnlineBook(book, NOW)

    expect(out.updated).toBe(false)
    expect(out.checked).toBe(true)
    expect(store.get('reader/b1/menu-cache')).toBe('sentinel')
    expect(getBook('b1')!.onlineSync).toEqual({ lastCheckAt: NOW, justUpdatedAt: 2 })
  })

  it('leaves the book alone when fetchOnlineMenus returns null / throws', async () => {
    const book = onlineBook({ chapterCount: 0 })
    saveBook(book)
    api.fetchOnlineMenus.mockResolvedValue(null)
    expect((await checkOnlineBook(book, NOW)).checked).toBe(false)
    expect(getBook('b1')!.onlineSync).toBeUndefined()

    api.fetchOnlineMenus.mockRejectedValue(new Error('boom'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await checkOnlineBook(book, NOW)).checked).toBe(false)
    errSpy.mockRestore()
    expect(getBook('b1')!.onlineSync).toBeUndefined()
  })

  it('re-reads the book after the await: a progress save during fetch is preserved', async () => {
    const book = onlineBook({ chapterCount: 0, progress: 1, chapterProgress: 5 })
    saveBook(book)
    api.fetchOnlineMenus.mockImplementation(async () => {
      // 模拟 readerController.updateOnlineProgress 在等目录期间 saveBook 了新进度
      saveBook({ ...getBook('b1')!, progress: 7, chapterProgress: 123 })
      return menusOf(4)
    })

    const out = await checkOnlineBook(book, NOW)

    expect(out).toEqual({ bookId: 'b1', checked: true, updated: true, chapterCount: 4 })
    expect(getBook('b1')).toMatchObject({
      progress: 7,
      chapterProgress: 123,
      chapterCount: 4,
      onlineSync: { lastCheckAt: NOW, justUpdatedAt: NOW, newChapters: 4 },
    })
  })

  it('does not resurrect a book deleted during the await', async () => {
    const book = onlineBook({ chapterCount: 0 })
    saveBook(book)
    api.fetchOnlineMenus.mockImplementation(async () => {
      window.utools.dbStorage.removeItem('reader/book/b1')
      return menusOf(4)
    })

    const out = await checkOnlineBook(book, NOW)

    expect(out).toMatchObject({ bookId: 'b1', checked: true, updated: false })
    expect(getBook('b1')).toBeNull()
    expect(store.has('reader/b1/menu-cache')).toBe(false)
  })
})

describe('autoUpdate: checkOnlineBookUpdate', () => {
  it('checks only due 在线 books and returns their outcomes', async () => {
    const due = onlineBook({ id: 'due', chapterCount: 0 })
    const fresh = onlineBook({ id: 'fresh', onlineSync: { lastCheckAt: NOW - 1000 } })
    saveBook(due)
    saveBook(fresh)
    api.fetchOnlineMenus.mockResolvedValue(menusOf(2))

    const out = await checkOnlineBookUpdate([due, fresh], NOW)

    expect(api.fetchOnlineMenus).toHaveBeenCalledTimes(1)
    expect(api.fetchOnlineMenus).toHaveBeenCalledWith(due)
    expect(out).toEqual([{ bookId: 'due', checked: true, updated: true, chapterCount: 2 }])
  })

  it('uses listBooks() when no books argument is given', async () => {
    saveBook(onlineBook({ id: 'shelf1', chapterCount: 0 }))
    api.fetchOnlineMenus.mockResolvedValue(menusOf(1))

    const out = await checkOnlineBookUpdate(undefined, NOW)

    expect(api.fetchOnlineMenus).toHaveBeenCalledTimes(1)
    expect(out.map(o => o.bookId)).toEqual(['shelf1'])
    expect(getBook('shelf1')!.chapterCount).toBe(1)
  })

  it('is re-entrant safe: a second concurrent round is skipped', async () => {
    let resolveMenus: (v: ChapterItem[]) => void = () => {}
    api.fetchOnlineMenus.mockReturnValue(new Promise(r => (resolveMenus = r)))
    const p1 = checkOnlineBookUpdate([onlineBook({ id: 'a' })], NOW)
    const p2 = await checkOnlineBookUpdate([onlineBook({ id: 'a' })], NOW)
    expect(p2).toEqual([])
    resolveMenus(menusOf(1))
    await p1
  })

  it('paused flag doubles the interval through the 3rd argument', async () => {
    const book = onlineBook({ onlineSync: { lastCheckAt: NOW - 20 * MIN } })
    api.fetchOnlineMenus.mockResolvedValue(menusOf(1))
    expect(await checkOnlineBookUpdate([book], NOW, false)).toHaveLength(1)
    // 上一轮已经把这本更新成 lastCheckAt=NOW，所以这里直接验证 paused 判断用 pick
    expect(pickBooksToCheck([book], NOW, true)).toHaveLength(0)
  })

  it('caps concurrency at 5 total and 2 per source', async () => {
    const mk = (id: string, source: string) =>
      onlineBook({ id, chapterCount: 0, source: { source_name: source } as any })
    const books = [
      mk('a1', 'A'), mk('a2', 'A'), mk('a3', 'A'), mk('a4', 'A'),
      mk('b1', 'B'), mk('b2', 'B'), mk('b3', 'B'), mk('b4', 'B'),
    ]
    for (const b of books) saveBook(b)

    let inFlight = 0
    let maxTotal = 0
    const active: Record<string, number> = {}
    const maxPer: Record<string, number> = {}
    api.fetchOnlineMenus.mockImplementation(async (b: Book) => {
      const key = String(b.source?.source_name || 'unknown')
      inFlight++
      active[key] = (active[key] || 0) + 1
      maxTotal = Math.max(maxTotal, inFlight)
      maxPer[key] = Math.max(maxPer[key] || 0, active[key])
      await new Promise(resolve => setTimeout(resolve, 5))
      inFlight--
      active[key]--
      return menusOf(1)
    })

    const out = await checkOnlineBookUpdate(books, NOW)

    expect(out).toHaveLength(8)
    expect(maxTotal).toBeLessThanOrEqual(AUTO_UPDATE_CONCURRENCY)
    expect(maxPer.A).toBeLessThanOrEqual(AUTO_UPDATE_PER_SOURCE_CONCURRENCY)
    expect(maxPer.B).toBeLessThanOrEqual(AUTO_UPDATE_PER_SOURCE_CONCURRENCY)
  })
})

describe('autoUpdate: onBooksUpdated（App reload 信号）', () => {
  it('checkOnlineBookUpdate 有 updated 结果才通知；取消订阅后不再通知', async () => {
    const changed = onlineBook({ id: 'u1', chapterCount: 0 })
    saveBook(changed)
    api.fetchOnlineMenus.mockResolvedValue(menusOf(2))
    const hits: number[] = []
    const off = onBooksUpdated(() => hits.push(1))

    const out = await checkOnlineBookUpdate([changed], NOW)
    expect(out.some(o => o.updated)).toBe(true)
    expect(hits).toHaveLength(1)

    // 没有 chapterCount 变化 → 不通知
    const same = onlineBook({ id: 'u2', chapterCount: 2, onlineSync: {} })
    saveBook(same)
    await checkOnlineBookUpdate([same], NOW)
    expect(hits).toHaveLength(1)

    // 退订后即使有更新也不通知
    off()
    const another = onlineBook({ id: 'u3', chapterCount: 0 })
    saveBook(another)
    await checkOnlineBookUpdate([another], NOW)
    expect(hits).toHaveLength(1)
  })
})

describe('autoUpdate: scheduler', () => {
  it('startAutoUpdate schedules a first check after 5s and repeats every interval; stop clears it', async () => {
    vi.useFakeTimers()
    startAutoUpdate(1)
    expect(isAutoUpdateRunning()).toBe(true)
    startAutoUpdate(1) // 已在跑：无效果

    await vi.advanceTimersByTimeAsync(5000)
    // 没有书 → listBooks 空，不会调 fetchOnlineMenus，但定时器仍在
    expect(api.fetchOnlineMenus).not.toHaveBeenCalled()
    expect(isAutoUpdateRunning()).toBe(true)

    stopAutoUpdate()
    expect(isAutoUpdateRunning()).toBe(false)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(isAutoUpdateRunning()).toBe(false)
    expect(AUTO_UPDATE_INTERVAL_MIN).toBe(15)
  })

  it('paused flag helpers round-trip', () => {
    expect(isAutoUpdatePaused()).toBe(false)
    setAutoUpdatePaused(true)
    expect(isAutoUpdatePaused()).toBe(true)
    setAutoUpdatePaused(false)
    expect(isAutoUpdatePaused()).toBe(false)
  })
})
