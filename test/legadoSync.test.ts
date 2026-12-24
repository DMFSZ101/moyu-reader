import { describe, it, expect, beforeEach, vi } from 'vitest'
import { DEFAULT_LEGADO_CONFIG, type Book, type LegadoConfig } from '../src/shared/types'
import {
  LEGADO_CONFIG_KEY,
  LEGADO_SYNC_URLS_KEY,
  getLegadoBookUrls,
  getLegadoConfig,
  legadoShelfCapacity,
  makeLegadoBook,
  normalizeLegadoConfig,
  normalizeLegadoUrl,
  pushLegadoProgress,
  saveLegadoBookUrls,
  saveLegadoConfig,
  syncLegadoBooks,
} from '../src/main/legadoSync'
import { listBooks, saveBook } from '../src/main/storage'
import type { LegadoBookItem } from '../node/legado'

const store = new Map<string, any>()

;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, value]) => ({ value })),
      remove: (k: string) => void store.delete(k),
    },
  },
}

const CFG: LegadoConfig = { open: true, showIcon: true, type: 1, accessToken: '', url: 'http://h/' }

function remoteBook(patch: Partial<LegadoBookItem> = {}): LegadoBookItem {
  return {
    name: '书一',
    url: 'https://x/book1',
    cover: '',
    author: '甲',
    progress: 1,
    chapterProgress: 2,
    chapterCount: 9,
    updateTime: 100,
    checked: false,
    ...patch,
  }
}

function seedReadBook(patch: Partial<Book> = {}): Book {
  const b: Book = {
    id: 'r1',
    type: '阅读',
    name: '老书',
    path: 'https://x/book1',
    progress: 0,
    chapterProgress: 0,
    chapterCount: 0,
    updateTime: '1',
    subType: 1,
    legadoApi: 'http://h/',
    ...patch,
  }
  store.set('reader/book/' + b.id, b)
  return b
}

beforeEach(() => {
  store.clear()
  delete (globalThis as any).window.api
})

describe('Legado config storage (settings/legado)', () => {
  it('defaults to DEFAULT_LEGADO_CONFIG when nothing is stored', () => {
    expect(getLegadoConfig()).toEqual(DEFAULT_LEGADO_CONFIG)
  })

  it('saveLegadoConfig writes to settings/legado and normalizes url trailing slash', () => {
    const saved = saveLegadoConfig({ type: 2, accessToken: 'tok', url: 'http://h:1', open: true })
    expect(saved.url).toBe('http://h:1/')
    expect(saved.type).toBe(2)
    expect(saved.open).toBe(true)
    expect(store.get(LEGADO_CONFIG_KEY)).toEqual(saved)
    expect(getLegadoConfig()).toEqual(saved)
  })

  it('normalizeLegadoConfig tolerates garbage / partial values', () => {
    expect(normalizeLegadoConfig('not json')).toEqual(DEFAULT_LEGADO_CONFIG)
    expect(normalizeLegadoConfig({ type: '2', url: 'http://x' })).toMatchObject({
      type: 2,
      url: 'http://x/',
      accessToken: '',
      open: false,
      showIcon: true,
    })
    expect(normalizeLegadoUrl(' http://x ')).toBe('http://x/')
    expect(normalizeLegadoUrl('')).toBe('')
  })

  it('sync selection urls round-trip and dedupe', () => {
    expect(getLegadoBookUrls()).toEqual([])
    saveLegadoBookUrls(['u1', 'u1', 'u2'])
    expect(getLegadoBookUrls()).toEqual(['u1', 'u2'])
    expect(store.get(LEGADO_SYNC_URLS_KEY)).toEqual(['u1', 'u2'])
  })
})

describe('makeLegadoBook', () => {
  it('builds a type:"阅读" Book with subType + legadoApi + synced progress', () => {
    const b = makeLegadoBook(remoteBook(), { ...CFG, type: 2, url: 'http://h/' }, '42')
    expect(b).toMatchObject({
      id: '42',
      type: '阅读',
      name: '书一',
      author: '甲',
      path: 'https://x/book1',
      progress: 1,
      chapterProgress: 2,
      chapterCount: 9,
      subType: 2,
      legadoApi: 'http://h/',
    })
    expect(String(b.updateTime)).toBe('42')
  })
})

describe('syncLegadoBooks (report-online.md §3.3)', () => {
  it('does nothing when no sync selection is stored', () => {
    const res = syncLegadoBooks([remoteBook()], CFG)
    expect(res).toEqual({ added: 0, updated: 0, removed: 0, addedIds: [] })
    expect(listBooks()).toEqual([])
  })

  it('adds only selected remote books as type:"阅读" with progress copied back', () => {
    saveLegadoBookUrls(['https://x/book1', 'https://x/book2'])
    const res = syncLegadoBooks(
      [
        remoteBook({ url: 'https://x/book1', name: '一', progress: 3, chapterProgress: 4 }),
        remoteBook({ url: 'https://x/book2', name: '二', progress: 1 }),
        remoteBook({ url: 'https://x/book3', name: '三' }),
      ],
      CFG,
    )
    expect(res.added).toBe(2)
    expect(res.addedIds).toHaveLength(2)
    const books = listBooks()
    expect(books.map((b) => b.name).sort()).toEqual(['一', '二'])
    const first = books.find((b) => b.path === 'https://x/book1')!
    expect(first).toMatchObject({ type: '阅读', progress: 3, chapterProgress: 4, chapterCount: 9, subType: 1, legadoApi: 'http://h/' })
  })

  it('updates an existing type:"阅读" book when local updateTime <= remote updateTime', () => {
    saveLegadoBookUrls(['https://x/book1'])
    seedReadBook({ id: 'r1', updateTime: '50', progress: 0, chapterProgress: 0, chapterCount: 1 })
    const res = syncLegadoBooks([remoteBook({ progress: 5, chapterProgress: 6, chapterCount: 12, updateTime: 100 })], CFG)
    expect(res).toMatchObject({ added: 0, updated: 1, removed: 0 })
    const b = listBooks()[0]
    expect(b.progress).toBe(5)
    expect(b.chapterProgress).toBe(6)
    expect(b.chapterCount).toBe(12)
    expect(listBooks()).toHaveLength(1)
  })

  it('does not copy progress when local updateTime is newer, but still updates chapterCount', () => {
    saveLegadoBookUrls(['https://x/book1'])
    seedReadBook({ id: 'r1', updateTime: '200', progress: 7, chapterProgress: 8, chapterCount: 1 })
    syncLegadoBooks([remoteBook({ progress: 5, chapterCount: 12, updateTime: 100 })], CFG)
    const b = listBooks()[0]
    expect(b.progress).toBe(7)
    expect(b.chapterProgress).toBe(8)
    expect(b.chapterCount).toBe(12)
  })

  it('keeps the local chapterCount when remote chapterCount is 0/missing (no clobber)', () => {
    saveLegadoBookUrls(['https://x/book1'])
    seedReadBook({ id: 'r1', updateTime: '200', chapterCount: 30 })
    syncLegadoBooks([remoteBook({ chapterCount: 0, updateTime: 100 })], CFG)
    expect(listBooks()[0].chapterCount).toBe(30)
  })

  it('removes local 阅读 books that mismatch config or are no longer in the selected remote list', () => {
    saveLegadoBookUrls(['https://x/book1'])
    seedReadBook({ id: 'keep', path: 'https://x/book1' })
    seedReadBook({ id: 'gone', path: 'https://x/old' })
    seedReadBook({ id: 'wrongApi', path: 'https://x/book1', legadoApi: 'http://other/' })
    seedReadBook({ id: 'wrongType', path: 'https://x/book1', subType: 2 })
    const res = syncLegadoBooks([remoteBook({ url: 'https://x/book1' })], CFG)
    expect(res.removed).toBe(3)
    expect(listBooks().map((b) => b.id)).toEqual(['keep'])
  })

  it('skipIds skips progress write-back for the book currently open', () => {
    saveLegadoBookUrls(['https://x/book1'])
    seedReadBook({ id: 'r1', updateTime: '1', progress: 0, chapterCount: 0 })
    syncLegadoBooks([remoteBook({ progress: 5, chapterCount: 12, updateTime: 100 })], CFG, { skipIds: ['r1'] })
    const b = listBooks()[0]
    expect(b.progress).toBe(0)
    expect(b.chapterCount).toBe(12)
  })

  it('legadoShelfCapacity is 300 minus the non-阅读 books', () => {
    expect(legadoShelfCapacity([])).toBe(300)
    const books = [
      { id: 'a', type: 'txt' },
      { id: 'b', type: '在线' },
      { id: 'c', type: '阅读' },
    ] as Book[]
    expect(legadoShelfCapacity(books)).toBe(298)
  })
})

describe('pushLegadoProgress', () => {
  it('forwards the config + book + chapterTitle to window.api.legadoSaveProgress', async () => {
    const fn = vi.fn(async () => true)
    ;(globalThis as any).window.api = { legadoSaveProgress: fn }
    const book = { id: 'r1', type: '阅读', name: '书', path: 'https://x/book1', progress: 3 } as Book
    expect(await pushLegadoProgress(book, '第三章', CFG)).toBe(true)
    expect(fn).toHaveBeenCalledWith(
      { type: 1, accessToken: '', url: 'http://h/' },
      book,
      '第三章',
    )
  })

  it('returns false when window.api lacks legadoSaveProgress', async () => {
    expect(await pushLegadoProgress({ id: 'x' } as Book, undefined, CFG)).toBe(false)
  })
})
