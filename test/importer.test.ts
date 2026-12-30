import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { importLocalPaths, importLocalPathsDetailed, getLastImportErrors, getLastImportSkipped, resetIssuedIdsForTests } from '../src/main/importer'
import { listBooks } from '../src/main/storage'
import type { LocalParseResult } from '../src/shared/types'

const storage = new Map<string, any>()
const attachments = new Map<string, { data: any; type: string }>()

const parseLocalBook = vi.fn(
  async (_p: string): Promise<LocalParseResult> => ({ ok: false, error: 'not stubbed' }),
)
const splitTextToChunks = vi.fn((text: string) => [text])
const postAttachment = vi.fn((k: string, data: any, type: string): any => {
  attachments.set(k, { data, type })
  return { ok: true }
})

;(globalThis as any).window = {
  api: { parseLocalBook, splitTextToChunks },
  utools: {
    dbStorage: {
      getItem: (k: string) => storage.get(k),
      setItem: (k: string, v: any) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...storage.entries()].filter(([k]) => k.startsWith(prefix)).map(([, value]) => ({ value })),
      postAttachment,
      getAttachment: (k: string) => attachments.get(k)?.data ?? null,
      remove: (k: string) => {
        attachments.delete(k)
        storage.delete(k)
      },
    },
  },
}

beforeEach(() => {
  storage.clear()
  attachments.clear()
  resetIssuedIdsForTests()
  parseLocalBook.mockReset()
  splitTextToChunks.mockReset()
  splitTextToChunks.mockImplementation((text: string) => [text])
  postAttachment.mockReset()
  postAttachment.mockImplementation((k: string, data: any, type: string) => {
    attachments.set(k, { data, type })
    return { ok: true }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('importLocalPaths', () => {
  it('imports a txt book: parses, writes chunks, saves Book with textLength', async () => {
    const text = '你好，世界'
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text, md5: 'md5-abc' })

    const added = await importLocalPaths(['C:\\books\\demo.txt'])

    expect(parseLocalBook).toHaveBeenCalledWith('C:\\books\\demo.txt')
    expect(splitTextToChunks).toHaveBeenCalledWith(text)
    expect(added).toHaveLength(1)

    const book = added[0]
    expect(book.id).toMatch(/^\d+$/)
    expect(book.type).toBe('txt')
    expect(book.name).toBe('demo')
    expect(book.textLength).toBe(text.length)
    expect(book.progress).toBe(0)
    expect(book.updateTime).toBe(book.id)
    expect(book.localPath).toBe('C:\\books\\demo.txt')
    expect(book.md5).toBe('md5-abc')
    expect(book.path).toBe(`reader/${book.id}/content0`)

    const content0 = attachments.get(`reader/${book.id}/content0`)
    expect(content0?.type).toBe('text/plain')
    expect(content0?.data).toBeInstanceOf(Uint8Array)
    expect(Array.from(content0?.data)).toEqual(Array.from(new TextEncoder().encode(text)))
    expect(new TextDecoder().decode(content0?.data)).toBe(text)
    expect(listBooks()).toHaveLength(1)
    expect(listBooks()[0].id).toBe(book.id)
  })

  it('passes text chunks to postAttachment as Uint8Array of UTF-8 bytes (not a string)', async () => {
    const text = '你好，世界 😀'
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text, md5: 'md5-abc' })

    const [book] = await importLocalPaths(['C:\\books\\utf8.txt'])

    expect(postAttachment).toHaveBeenCalledTimes(1)
    const [key, data, type] = postAttachment.mock.calls[0] as [string, any, string]
    expect(key).toBe(`reader/${book.id}/content0`)
    expect(type).toBe('text/plain')
    expect(data).toBeInstanceOf(Uint8Array)
    expect(typeof data).not.toBe('string')
    expect(Array.from(data)).toEqual(Array.from(new TextEncoder().encode(text)))
    expect(new TextDecoder().decode(data)).toBe(text)
  })

  it('writes every chunk to its own attachment and joins paths with commas', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'aabb' })
    splitTextToChunks.mockReturnValue(['aa', 'bb'])

    const [book] = await importLocalPaths(['C:\\books\\multi.txt'])

    expect(book.path).toBe(`reader/${book.id}/content0,reader/${book.id}/content1`)
    expect(new TextDecoder().decode(attachments.get(`reader/${book.id}/content0`)?.data)).toBe('aa')
    expect(new TextDecoder().decode(attachments.get(`reader/${book.id}/content1`)?.data)).toBe('bb')
    expect(book.textLength).toBe(4)
  })

  it('stores epub chapters in reader/<id>/menu-cache JSON and cover attachment', async () => {
    const cover = [0x89, 0x50, 0x4e, 0x47]
    parseLocalBook.mockResolvedValue({
      ok: true,
      md5: 'md5-abc',
      format: 'epub',
      text: '第一章正文第二章正文',
      chapters: [
        { title: '第一章', index: 0 },
        { title: '第二章', index: 5 },
      ],
      cover,
    })

    const [book] = await importLocalPaths(['C:\\books\\novel.epub'])
    const id = book.id

    expect(book.type).toBe('epub')
    expect(book.cover).toBe(`reader/${id}/cover`)
    expect(attachments.get(`reader/${id}/cover`)?.type).toBe('image/png')
    expect(attachments.get(`reader/${id}/cover`)?.data).toEqual(new Uint8Array(cover))

    const cached = JSON.parse(storage.get(`reader/${id}/menu-cache`))
    expect(cached).toEqual([
      { name: '第一章', url: '', index: 0 },
      { name: '第二章', url: '', index: 5 },
    ])
  })

  it('imports a cover when the Node Buffer global is undefined (uTools renderer has none)', async () => {
    const cover = [0x89, 0x50, 0x4e, 0x47]
    parseLocalBook.mockResolvedValue({ ok: true, format: 'mobi', text: '正文', cover, md5: 'md5-abc' })

    const saved = (globalThis as any).Buffer
    try {
      ;(globalThis as any).Buffer = undefined
      const [book] = await importLocalPaths(['C:\\books\\mobi.mobi'])

      expect(book.cover).toBe(`reader/${book.id}/cover`)
      const data = attachments.get(`reader/${book.id}/cover`)?.data
      expect(data).toBeInstanceOf(Uint8Array)
      expect(Array.from(data)).toEqual(cover)
    } finally {
      ;(globalThis as any).Buffer = saved
    }
  })

  it('src/main does not reference the Node Buffer global at runtime', () => {
    const src = readFileSync(new URL('../src/main/importer.ts', import.meta.url), 'utf8')
    expect(src).not.toMatch(/\bBuffer\b/)
  })

  it('rolls back written chunks and saves nothing when postAttachment reports a failure', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'aabb' })
    splitTextToChunks.mockReturnValue(['aa', 'bb'])
    postAttachment.mockImplementation((k: string, data: any, type: string) => {
      if (k.endsWith('/content1')) return { ok: false, error: true, message: 'disk full' }
      attachments.set(k, { data, type })
      return { ok: true }
    })

    const added = await importLocalPaths(['C:\\books\\full.txt'])

    expect(added).toEqual([])
    expect(listBooks()).toEqual([])
    expect(attachments.size).toBe(0)
    expect(postAttachment).toHaveBeenCalledTimes(2)
  })

  it('rolls back chunks and skips saving when the cover attachment fails', async () => {
    const cover = [0x89, 0x50]
    parseLocalBook.mockResolvedValue({
      ok: true,
      md5: 'md5-abc',
      format: 'epub',
      text: '正文',
      chapters: [{ title: '第一章', index: 0 }],
      cover,
    })
    postAttachment.mockImplementation((k: string, data: any, type: string) => {
      if (k.endsWith('/cover')) return { error: true, message: 'quota exceeded' }
      attachments.set(k, { data, type })
      return { ok: true }
    })

    const added = await importLocalPaths(['C:\\books\\cover-fail.epub'])

    expect(added).toEqual([])
    expect(listBooks()).toEqual([])
    expect(attachments.size).toBe(0)
    expect(storage.size).toBe(0)
  })

  it('records an error and saves nothing when splitTextToChunks returns no chunks', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'hello' })
    splitTextToChunks.mockReturnValue([])

    const added = await importLocalPaths(['C:\\books\\zero.txt'])

    expect(added).toEqual([])
    expect(listBooks()).toEqual([])
    expect(attachments.size).toBe(0)
    expect(getLastImportErrors()[0]).toContain('zero.txt')
  })

  it('treats a null postAttachment result as a failure', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'hello' })
    postAttachment.mockReturnValue(null)

    const added = await importLocalPaths(['C:\\books\\null-result.txt'])

    expect(added).toEqual([])
    expect(listBooks()).toEqual([])
    expect(attachments.size).toBe(0)
    expect(getLastImportErrors()[0]).toContain('content0')
  })

  it('rolls back written attachments when saveBook throws', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'hello' })
    const dbStorage = (globalThis as any).window.utools.dbStorage
    const originalSetItem = dbStorage.setItem
    dbStorage.setItem = (k: string, v: any) => {
      if (String(k).startsWith('reader/book/')) throw new Error('quota exceeded')
      originalSetItem(k, v)
    }
    try {
      const added = await importLocalPaths(['C:\\books\\quota.txt'])

      expect(added).toEqual([])
      expect(listBooks()).toEqual([])
      expect(attachments.size).toBe(0)
      expect(getLastImportErrors()[0]).toContain('quota.txt')
      expect(getLastImportErrors()[0]).toContain('保存书籍失败')
    } finally {
      dbStorage.setItem = originalSetItem
    }
  })

  it('returns [] and saves nothing when parseLocalBook reports an error', async () => {
    parseLocalBook.mockResolvedValue({ ok: false, error: '不支持的文件格式: .pdf' })

    const added = await importLocalPaths(['C:\\books\\bad.pdf'])

    expect(added).toEqual([])
    expect(listBooks()).toEqual([])
    expect(attachments.size).toBe(0)
  })

  it('skips _tmp_* / hidden / cache file names before parsing (P0-1)', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'hello' })

    const res = await importLocalPathsDetailed([
      'C:\\books\\_tmp_signatures.txt',
      'C:\\books\\.DS_Store',
      'C:\\books\\Thumbs.db',
      'C:\\books\\good.txt',
    ])

    expect(res.books).toHaveLength(1)
    expect(res.books[0].name).toBe('good')
    expect(res.skipped).toEqual([
      'C:\\books\\_tmp_signatures.txt',
      'C:\\books\\.DS_Store',
      'C:\\books\\Thumbs.db',
    ])
    expect(getLastImportSkipped()).toEqual(res.skipped)
    expect(parseLocalBook).toHaveBeenCalledTimes(1)
    expect(parseLocalBook).toHaveBeenCalledWith('C:\\books\\good.txt')
  })

  it('dedupes ids by appending a suffix when Date.now collides', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'hello' })

    const [a] = await importLocalPaths(['C:\\books\\a.txt'])
    const [b] = await importLocalPaths(['C:\\books\\b.txt'])

    expect(a.id).toBe('1700000000000')
    expect(b.id).toBe('1700000000000-1')
  })
})

describe('import error diagnostics', () => {
  it('getLastImportErrors records parse failures by file name and is cleared by the next import', async () => {
    parseLocalBook.mockResolvedValue({ ok: false, error: '不支持的文件格式: .pdf' })

    const added = await importLocalPaths(['C:\\books\\bad.pdf'])

    expect(added).toEqual([])
    expect(getLastImportErrors()).toEqual(['bad.pdf: 不支持的文件格式: .pdf'])

    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'ok' })
    await importLocalPaths(['C:\\books\\ok.txt'])
    expect(getLastImportErrors()).toEqual([])
  })

  it('importLocalPathsDetailed returns both books and the per-file errors', async () => {
    parseLocalBook.mockImplementation(async (p: string): Promise<LocalParseResult> => {
      return p.endsWith('bad.txt')
        ? { ok: false, error: '文件为空' }
        : { ok: true, format: 'txt', text: 'hello' }
    })

    const res = await importLocalPathsDetailed(['C:\\books\\bad.txt', 'C:\\books\\good.txt'])

    expect(res.books).toHaveLength(1)
    expect(res.books[0].name).toBe('good')
    expect(res.errors).toEqual(['bad.txt: 文件为空'])
    expect(getLastImportErrors()).toEqual(res.errors)
  })

  it('records a parseLocalBook rejection as `${filePath}: message`', async () => {
    parseLocalBook.mockRejectedValue(new Error('preload boom'))

    const added = await importLocalPaths(['C:\\books\\boom.epub'])

    expect(added).toEqual([])
    expect(getLastImportErrors()).toEqual(['C:\\books\\boom.epub: preload boom'])
  })

  it('records writeAttachment failure details incl. the attachment path and rollback', async () => {
    parseLocalBook.mockResolvedValue({ ok: true, format: 'txt', text: 'aabb' })
    splitTextToChunks.mockReturnValue(['aa', 'bb'])
    postAttachment.mockImplementation((k: string, data: any, type: string) => {
      if (k.endsWith('/content1')) return { ok: false, error: true, message: 'disk full' }
      attachments.set(k, { data, type })
      return { ok: true }
    })

    await importLocalPaths(['C:\\books\\full.txt'])

    const errors = getLastImportErrors()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('full.txt')
    expect(errors[0]).toContain('content1')
    expect(errors[0]).toContain('disk full')
    expect(errors[0]).toContain('已回滚')
  })
})
