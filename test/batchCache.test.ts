import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import {
  BATCH_CACHE_DEFAULT_CONCURRENCY,
  BATCH_CACHE_MAX_CONCURRENCY,
  addBatchCacheTask,
  batchCacheEntryKey,
  batchCacheKey,
  buildExportText,
  clampBatchConcurrency,
  clampBatchRange,
  clearBatchCache,
  exportTxt,
  exportTxtFileName,
  readBatchCacheEntry,
  readBatchCacheIndices,
  sanitizeFileName,
  writeBatchCacheEntry,
} from '../src/main/batchCache'

const store = new Map<string, any>()
let fetchOnlineChapter: ReturnType<typeof vi.fn>
let fetchOnlineMenus: ReturnType<typeof vi.fn>
let legadoGetContent: ReturnType<typeof vi.fn>
let readBookText: ReturnType<typeof vi.fn>
let saveTextFile: ReturnType<typeof vi.fn>
let saveTextFileInExportDir: ReturnType<typeof vi.fn>

const menus: ChapterItem[] = [
  { name: '第一章', url: 'https://x/1', index: 0 },
  { name: '第二章', url: 'https://x/2', index: 1 },
  { name: '第三章', url: 'https://x/3', index: 2 },
]

function makeMenus(n: number): ChapterItem[] {
  return Array.from({ length: n }, (_, i) => ({ name: `第${i + 1}章`, url: `https://x/${i}`, index: i }))
}

function onlineBook(patch: Partial<Book> = {}): Book {
  return { id: 'b1', type: '在线', name: '测试书', path: 'https://x/book', progress: 0, ...patch }
}

beforeEach(() => {
  store.clear()
  fetchOnlineChapter = vi.fn(async (_book: any, index: number) => ({ title: menus[index]?.name ?? '', content: `正文${index}` }))
  fetchOnlineMenus = vi.fn(async () => null)
  legadoGetContent = vi.fn(async () => null)
  readBookText = vi.fn(async () => null)
  saveTextFile = vi.fn(async (_text: string, _opts?: any) => ({
    ok: true,
    canceled: false,
    path: 'D:/out/测试书.txt',
    error: '',
  }))
  saveTextFileInExportDir = vi.fn(async (name: string, _text: string) => ({
    ok: true,
    path: 'D:/out/' + name,
    error: '',
  }))
  ;(globalThis as any).window = {
    api: {
      fetchOnlineChapter,
      fetchOnlineMenus,
      legadoGetContent,
      readBookText,
      saveTextFile,
      saveTextFileInExportDir,
    },
    utools: {
      dbStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: any) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    },
  }
})

describe('batchCache: storage keys / parse', () => {
  it('uses reader/<id>/batch-cache and reader/<id>/batch-cache/<index>', () => {
    expect(batchCacheKey('b1')).toBe('reader/b1/batch-cache')
    expect(batchCacheEntryKey('b1', 3)).toBe('reader/b1/batch-cache/3')
  })

  it('writeBatchCacheEntry / readBatchCacheEntry round-trip and keep the index list sorted', () => {
    expect(writeBatchCacheEntry('b1', 2, '第二章', '正文')).toBe(true)
    expect(writeBatchCacheEntry('b1', 0, '第一章', '开头')).toBe(true)
    expect(readBatchCacheEntry('b1', 2)).toEqual({ index: 2, title: '第二章', content: '正文' })
    expect(readBatchCacheIndices('b1')).toEqual([0, 2])
    expect(JSON.parse(store.get('reader/b1/batch-cache'))).toEqual([0, 2])
  })

  it('readBatchCacheEntry tolerates garbage and missing keys', () => {
    expect(readBatchCacheEntry('b1', 99)).toBeNull()
    store.set(batchCacheEntryKey('b1', 0), 'not json')
    expect(readBatchCacheEntry('b1', 0)).toBeNull()
  })

  it('readBatchCacheEntry rejects fractional / mismatched index entries', () => {
    store.set(batchCacheEntryKey('b1', 0), JSON.stringify({ index: 1.5, title: 'x', content: 'y' }))
    expect(readBatchCacheEntry('b1', 0)).toBeNull()
    store.set(batchCacheEntryKey('b1', 0), JSON.stringify({ index: 1, title: 'x', content: 'y' }))
    expect(readBatchCacheEntry('b1', 0)).toBeNull()
  })

  it('clearBatchCache removes every entry and the index list', () => {
    writeBatchCacheEntry('b1', 0, 'a', 'b')
    writeBatchCacheEntry('b1', 1, 'c', 'd')
    expect(clearBatchCache('b1')).toBe(2)
    expect(readBatchCacheIndices('b1')).toEqual([])
    expect(readBatchCacheEntry('b1', 0)).toBeNull()
    expect(store.has('reader/b1/batch-cache')).toBe(false)
  })
})

describe('batchCache: range / concurrency clamps', () => {
  it('clampBatchRange clips to [0, count-1] and returns an empty range for invalid input', () => {
    expect(clampBatchRange(0, 2, 3)).toEqual({ from: 0, to: 2 })
    expect(clampBatchRange(-5, 99, 3)).toEqual({ from: 0, to: 2 })
    expect(clampBatchRange(2, 1, 3)).toEqual({ from: 0, to: -1 })
    expect(clampBatchRange(0, 0, 0)).toEqual({ from: 0, to: -1 })
  })

  it('clampBatchConcurrency defaults to 2 and caps at 20', () => {
    expect(clampBatchConcurrency(0)).toBe(BATCH_CACHE_DEFAULT_CONCURRENCY)
    expect(clampBatchConcurrency(Number.NaN)).toBe(BATCH_CACHE_DEFAULT_CONCURRENCY)
    expect(clampBatchConcurrency(3)).toBe(3)
    expect(clampBatchConcurrency(99)).toBe(BATCH_CACHE_MAX_CONCURRENCY)
  })
})

describe('batchCache: addBatchCacheTask', () => {
  it('caches from..to inclusive, calls fetchOnlineChapter(book, i, menus) and reports progress', async () => {
    const book = onlineBook()
    const progress: any[] = []
    const res = await addBatchCacheTask(book, 0, 2, 1, { menus, onProgress: (p) => progress.push(p) })

    expect(res).toMatchObject({ done: 3, total: 3, success: 3, failed: 0, skipped: 0, cancelled: false, failedIndices: [] })
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(3)
    expect(fetchOnlineChapter).toHaveBeenNthCalledWith(1, book, 0, menus)
    expect(fetchOnlineChapter).toHaveBeenNthCalledWith(2, book, 1, menus)
    expect(fetchOnlineChapter).toHaveBeenNthCalledWith(3, book, 2, menus)
    expect(readBatchCacheIndices('b1')).toEqual([0, 1, 2])
    expect(readBatchCacheEntry('b1', 1)).toEqual({ index: 1, title: '第二章', content: '正文1' })
    expect(progress[0]).toEqual({ done: 0, total: 3, success: 0, failed: 0, skipped: 0 })
    expect(progress[progress.length - 1]).toMatchObject({ done: 3, total: 3, success: 3, failed: 0, skipped: 0 })
  })

  it('skips already cached chapters by default; skipCached:false refetches them', async () => {
    writeBatchCacheEntry('b1', 0, '旧标题', '旧正文')
    const book = onlineBook()
    const res = await addBatchCacheTask(book, 0, 1, 1, { menus })
    expect(res).toMatchObject({ done: 2, total: 2, success: 1, skipped: 1, failed: 0 })
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(1)
    expect(fetchOnlineChapter).toHaveBeenCalledWith(book, 1, menus)
    expect(readBatchCacheEntry('b1', 0)?.content).toBe('旧正文')

    const res2 = await addBatchCacheTask(book, 0, 1, 1, { menus, skipCached: false })
    expect(res2).toMatchObject({ success: 2, skipped: 0 })
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(3)
  })

  it('counts null / thrown chapters as failed and continues with the rest', async () => {
    fetchOnlineChapter.mockImplementation(async (_book: any, i: number) => {
      if (i === 1) return null
      if (i === 2) throw new Error('net')
      return { title: '第一章', content: '正文0' }
    })
    const res = await addBatchCacheTask(onlineBook(), 0, 2, 1, { menus })
    expect(res).toMatchObject({ done: 3, total: 3, success: 1, failed: 2, cancelled: false })
    expect(res.failedIndices).toEqual([1, 2])
    expect(readBatchCacheEntry('b1', 0)).not.toBeNull()
    expect(readBatchCacheEntry('b1', 1)).toBeNull()
    expect(readBatchCacheEntry('b1', 2)).toBeNull()
  })

  it('runs at most `concurrency` chapter fetches at once', async () => {
    const list = makeMenus(5)
    let inFlight = 0
    let max = 0
    fetchOnlineChapter.mockImplementation(async (_book: any, i: number) => {
      inFlight += 1
      max = Math.max(max, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight -= 1
      return { title: `第${i + 1}章`, content: `正文${i}` }
    })
    const res = await addBatchCacheTask(onlineBook(), 0, 4, 2, { menus: list })
    expect(res).toMatchObject({ total: 5, success: 5, failed: 0 })
    expect(max).toBe(2)
  })

  it('stops after abort and keeps chapters already cached', async () => {
    const controller = new AbortController()
    const res = await addBatchCacheTask(onlineBook(), 0, 2, 1, {
      menus,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.done === 1) controller.abort()
      },
    })
    expect(res.cancelled).toBe(true)
    expect(res.done).toBe(1)
    expect(res.success).toBe(1)
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(1)
    expect(readBatchCacheEntry('b1', 1)).toBeNull()
  })

  it('returns an empty result for an invalid range and never calls fetch', async () => {
    const res = await addBatchCacheTask(onlineBook(), 2, 1, 1, { menus })
    expect(res).toMatchObject({ total: 0, done: 0, success: 0, failed: 0, cancelled: false })
    expect(fetchOnlineChapter).not.toHaveBeenCalled()
  })

  it('resolves menus from reader/<id>/menu-cache when options.menus is omitted', async () => {
    store.set('reader/b1/menu-cache', JSON.stringify(menus))
    const book = onlineBook()
    const res = await addBatchCacheTask(book, 0, 0, 1)
    expect(res.success).toBe(1)
    expect(fetchOnlineChapter).toHaveBeenCalledWith(book, 0, menus)
  })

  it('falls back to fetchOnlineMenus when there is no menu cache', async () => {
    fetchOnlineMenus.mockResolvedValue(menus)
    const book = onlineBook()
    const res = await addBatchCacheTask(book, 0, 1, 1)
    expect(res.success).toBe(2)
    expect(fetchOnlineMenus).toHaveBeenCalledWith(book)
  })

  it('uses legadoGetContent for type 阅读 books', async () => {
    const book: Book = { id: 'l1', type: '阅读', name: '阅读书', path: 'legado/book', progress: 0, subType: 2, legadoApi: 'http://legado.example' }
    legadoGetContent.mockResolvedValue('阅读正文')
    const res = await addBatchCacheTask(book, 0, 0, 1, { menus: [{ name: '第一章', url: '', index: 0 }] })
    expect(res.success).toBe(1)
    expect(legadoGetContent).toHaveBeenCalledWith(
      { type: 2, accessToken: '', url: 'http://legado.example' },
      'legado/book',
      0,
    )
    expect(readBatchCacheEntry('l1', 0)?.content).toBe('阅读正文')
  })
})

describe('exportTxt: text helpers', () => {
  it('buildExportText: title line + content per chapter, blank line between chapters', () => {
    expect(buildExportText([{ title: '第一章', content: '正文一' }, { title: '第二章', content: '正文二' }])).toBe(
      '第一章\n正文一\n\n第二章\n正文二',
    )
    expect(buildExportText([{ content: '只有正文' }, { title: '只有标题', content: '' }])).toBe('只有正文\n\n只有标题')
    expect(buildExportText([])).toBe('')
  })

  it('buildExportText keeps leading indentation and trailing newlines in chapter content', () => {
    expect(buildExportText([{ title: '第一章', content: '  正文一\n' }])).toBe('第一章\n  正文一\n')
    expect(buildExportText([{ title: '空', content: '   ' }])).toBe('空')
  })

  it('sanitizeFileName replaces illegal chars, trims, and falls back to 未命名', () => {
    expect(sanitizeFileName('a/b:c*d?e"f<g>h|i')).toBe('a_b_c_d_e_f_g_h_i')
    expect(sanitizeFileName('  我的书  ')).toBe('我的书')
    expect(sanitizeFileName('...')).toBe('未命名')
    expect(sanitizeFileName('')).toBe('未命名')
    expect(exportTxtFileName('我的:书')).toBe('我的_书.txt')
    expect(sanitizeFileName('CON')).toBe('_CON')
    expect(sanitizeFileName('a'.repeat(79) + '.b')).toBe('a'.repeat(79))
  })
})

describe('exportTxt', () => {
  it('uses batch cache when present → saveTextFile (preload dialog), no network', async () => {
    writeBatchCacheEntry('b1', 0, '第一章', '正文一')
    writeBatchCacheEntry('b1', 1, '第二章', '正文二')

    const progress: any[] = []
    const res = await exportTxt(onlineBook(), { menus: menus.slice(0, 2), onProgress: (p) => progress.push(p) })

    expect(res.ok).toBe(true)
    expect(res.path).toBe('D:/out/测试书.txt')
    expect(res).toMatchObject({ total: 2, fromCache: 2, fetched: 0, failed: 0 })
    expect(fetchOnlineChapter).not.toHaveBeenCalled()
    const expected = '第一章\n正文一\n\n第二章\n正文二'
    expect(saveTextFile).toHaveBeenCalledWith(
      expected,
      expect.objectContaining({ defaultName: '测试书.txt', kind: 'txt' }),
    )
    expect(res.chars).toBe(expected.length)
    expect(progress[progress.length - 1]).toEqual({ done: 2, total: 2 })
  })

  it('fetches chapters missing from the cache and writes them back into it', async () => {
    writeBatchCacheEntry('b1', 0, '第一章', '正文一')
    fetchOnlineChapter.mockResolvedValue({ title: '第二章', content: '正文二' })

    const res = await exportTxt(onlineBook(), { menus: menus.slice(0, 2) })
    expect(res).toMatchObject({ ok: true, total: 2, fromCache: 1, fetched: 1, failed: 0 })
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(1)
    expect(readBatchCacheEntry('b1', 1)?.content).toBe('正文二')
    expect(saveTextFile).toHaveBeenCalledWith('第一章\n正文一\n\n第二章\n正文二', expect.objectContaining({ kind: 'txt' }))
  })

  it('is canceled when saveTextFile reports canceled and writes nothing', async () => {
    writeBatchCacheEntry('b1', 0, '第一章', '正文一')
    saveTextFile.mockResolvedValue({ ok: false, canceled: true, path: '', error: '' })
    const res = await exportTxt(onlineBook(), { menus: menus.slice(0, 1) })
    expect(res.canceled).toBe(true)
    expect(res.ok).toBe(false)
    expect(saveTextFile).toHaveBeenCalledTimes(1)
  })

  it('reports saveTextFile failure as an error', async () => {
    writeBatchCacheEntry('b1', 0, '第一章', '正文一')
    saveTextFile.mockResolvedValue({ ok: false, canceled: false, path: '', error: '写入文件失败' })
    const res = await exportTxt(onlineBook(), { menus: menus.slice(0, 1) })
    expect(res.ok).toBe(false)
    expect(res.error).toBe('写入文件失败')
  })

  it('exports a local book straight from readBookText', async () => {
    readBookText.mockResolvedValue('整本正文')
    const book: Book = { id: 't1', type: 'txt', name: '本地书', path: 'reader/t1/content0', progress: 0 }
    const res = await exportTxt(book)
    expect(res.ok).toBe(true)
    expect(readBookText).toHaveBeenCalledWith(book)
    expect(saveTextFile).toHaveBeenCalledWith('整本正文', expect.objectContaining({ kind: 'txt' }))
  })

  it('reports an error when no chapters can be exported', async () => {
    const res = await exportTxt(onlineBook(), { menus: [] })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('目录')
    expect(saveTextFile).not.toHaveBeenCalled()
  })

  it('stops when the signal is aborted and reports canceled without writing', async () => {
    const controller = new AbortController()
    const progress: any[] = []
    const res = await exportTxt(onlineBook(), {
      menus,
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p)
        if (p.done === 1) controller.abort()
      },
    })
    expect(res.canceled).toBe(true)
    expect(res.ok).toBe(false)
    expect(fetchOnlineChapter).toHaveBeenCalledTimes(1)
    expect(saveTextFile).not.toHaveBeenCalled()
    expect(progress).toEqual([{ done: 1, total: 3 }])
  })
})
