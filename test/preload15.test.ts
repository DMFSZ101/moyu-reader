import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))

let root = ''
let folderDir = ''
let outDir = ''
let api: any
let savedDialogPath = ''
let onPushQuery: any
let onPushSelect: any
let onScheduleCb: any
let onEnterCb: any
const store = new Map<string, any>()
const registered = new Map<string, any>()
const books = [
  { id: 'b1', type: 'txt', name: '本地书', path: 'reader/b1/content0', progress: 0, textLength: 10, lastReadAt: 5 },
  { id: 'b2', type: '在线', name: '在线书', path: 'https://example.test/b', progress: 0, chapterCount: 3, lastReadAt: 10, onlineSync: { newChapters: 1, followed: true } },
]
const attachments = new Map<string, any>([['reader/b1/content0', Buffer.from('第一章 开始\n正文内容', 'utf8')]])
let sharpCalls = 0
let sharpInput = ''
let utools: any

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'moyu-preload15-'))
  folderDir = join(root, 'folder')
  outDir = join(root, 'out')
  mkdirSync(folderDir, { recursive: true })
  mkdirSync(join(folderDir, 'sub'), { recursive: true })
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(folderDir, 'a.txt'), '第一章 开始\n正文内容', 'utf8')
  writeFileSync(join(folderDir, 'b.md'), 'not a book', 'utf8')
  writeFileSync(join(folderDir, 'sub', 'c.txt'), 'nested', 'utf8')
  writeFileSync(join(folderDir, '.hidden.txt'), 'hidden', 'utf8')
  writeFileSync(join(folderDir, '_tmp_x.txt'), 'tmp', 'utf8')

  if (!(globalThis as any).CustomEvent) {
    ;(globalThis as any).CustomEvent = class {
      detail: any
      type = ''
      constructor(type: string, init?: any) {
        this.type = type
        this.detail = init?.detail
      }
    }
  }
  utools = {
    getPluginLocalDataPath: () => root,
    onPluginEnter: vi.fn((cb: any) => (onEnterCb = cb)),
    onScheduleTrigger: vi.fn((cb: any) => (onScheduleCb = cb)),
    onMainPush: vi.fn((q: any, s: any) => {
      onPushQuery = q
      onPushSelect = s
    }),
    registerTool: vi.fn((name: string, fn: any) => registered.set(name, fn)),
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) => {
        if (prefix === 'reader/book/') return books.map((b) => ({ _id: 'reader/book/' + b.id, value: b }))
        return []
      },
      getAttachment: (p: string) => attachments.get(p) ?? null,
    },
    showOpenDialog: vi.fn(() => undefined),
    showSaveDialog: vi.fn(() => savedDialogPath),
    readCurrentFolderPath: vi.fn(async () => folderDir),
    getFileIcon: vi.fn((x: string) => `icon:${x}`),
    shellShowItemInFolder: vi.fn(),
    copyFile: vi.fn(() => true),
    startDrag: vi.fn(),
    shellTrashItem: vi.fn(async () => {}),
    copyImage: vi.fn(() => true),
    sharp: vi.fn((input: any) => {
      sharpCalls++
      sharpInput = Buffer.isBuffer(input) ? input.toString('utf8') : String(input)
      return { png: () => ({ toBuffer: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }) }
    }),
  }
  ;(globalThis as any).window = {
    utools,
    dispatchEvent: vi.fn(),
  }
  const mod = await import('../node/preload')
  api = (globalThis as any).window.api ?? mod.default
})

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
})

describe('preload15: local cache methods', () => {
  it('exposes fixed-purpose cache API backed by getPluginLocalDataPath', () => {
    expect(typeof api.cacheGet).toBe('function')
    expect(typeof api.cacheSet).toBe('function')
    expect(typeof api.cacheRemove).toBe('function')
    expect(typeof api.cacheStats).toBe('function')
    expect(typeof api.cacheClear).toBe('function')
    expect(api.cacheSet('menu', 'b1', '[{"name":"一","index":0}]')).toBe(true)
    expect(api.cacheGet('menu', 'b1')).toContain('一')
    expect(api.cacheStats()).toMatchObject({ supported: true, files: 1 })
    expect(existsSync(join(root, 'cache', 'v1', 'menu'))).toBe(true)
    expect(readdirSync(join(root, 'cache', 'v1', 'menu')).every((f) => f.endsWith('.json'))).toBe(true)
    expect(api.cacheRemove('menu', 'b1')).toBe(true)
    expect(api.cacheGet('menu', 'b1')).toBeNull()
    api.cacheSet('ai', 'main', '{}')
    expect(api.cacheClear('ai')).toMatchObject({ supported: true, removed: 1 })
  })

  it('does not expose generic path/file/network APIs', () => {
    for (const name of ['httpGet', 'getImageData', 'writeFile', 'readFile', 'getFileMd5', 'fileExists', 'writeTempLog']) {
      expect(api[name]).toBeUndefined()
    }
  })
})

describe('preload15: current folder import + file icons', () => {
  it('imports only direct supported child files (no recursion/hidden/temp), registers paths, parses them', async () => {
    const res = await api.pickCurrentFolderBooks()
    expect(res.ok).toBe(true)
    expect(res.folder).toBe(folderDir)
    expect(res.files.map((f: any) => f.path.split(/[\\/]/).pop())).toEqual(['a.txt'])
    expect(res.files[0].md5).toBeTruthy()
    expect(res.files[0].result.ok).toBe(true)
    // 已登记 allowedReadPaths：可再次解析
    const again = await api.parseLocalBook(res.files[0].path)
    expect(again.ok).toBe(true)
  })

  it('returns readable errors when not supported / not a folder / empty folder', async () => {
    const oldRead = utools.readCurrentFolderPath
    utools.readCurrentFolderPath = undefined
    expect((await api.pickCurrentFolderBooks()).error).toContain('不支持')
    utools.readCurrentFolderPath = async () => ''
    expect((await api.pickCurrentFolderBooks()).error).toContain('未读取到')
    utools.readCurrentFolderPath = async () => {
      throw new Error('not explorer')
    }
    expect((await api.pickCurrentFolderBooks()).error).toContain('读取当前文件夹失败')
    utools.readCurrentFolderPath = async () => outDir
    expect((await api.pickCurrentFolderBooks()).error).toContain('没有可导入')
    utools.readCurrentFolderPath = oldRead
  })

  it('getBookFileIcons reads fixed extensions only', () => {
    expect(api.getBookFileIcons()).toEqual({ txt: 'icon:.txt', epub: 'icon:.epub', mobi: 'icon:.mobi', folder: 'icon:folder' })
    const calls = utools.getFileIcon.mock.calls.map((c: any[]) => c[0])
    expect(calls).toEqual(['.txt', '.epub', '.mobi', 'folder'])
  })
})

describe('preload15: last export actions are zero-arg & session-bound', () => {
  it('tracks only the file written by preload save dialog, then reveals/copies/drags/trashes it', async () => {
    const file = join(outDir, 'book.txt')
    savedDialogPath = file
    const res = await api.saveTextFile('正文', { defaultName: 'book.txt' })
    expect(res).toMatchObject({ ok: true, path: file })
    expect(readFileSync(file, 'utf8')).toBe('正文')
    expect(api.getLastExportInfo()).toMatchObject({ exists: true, name: 'book.txt', path: file })
    expect(api.revealLastExport()).toEqual({ ok: true })
    expect(utools.shellShowItemInFolder).toHaveBeenCalledWith(file)
    expect(api.copyLastExport()).toEqual({ ok: true })
    expect(utools.copyFile).toHaveBeenCalledWith(file)
    expect(api.startDragLastExport()).toEqual({ ok: true })
    expect(utools.startDrag).toHaveBeenCalledWith(file)
    expect(api.revealLastExport).toHaveLength(0)
    expect(api.trashLastExport).toHaveLength(0)
    expect(await api.trashLastExport()).toEqual({ ok: true })
    expect(utools.shellTrashItem).toHaveBeenCalledWith(file)
    expect(api.getLastExportInfo()).toBeNull()
  })

  it('cancel clears stale last export; missing file errors without throwing', async () => {
    savedDialogPath = join(outDir, 'first.txt')
    expect((await api.saveTextFile('a')).ok).toBe(true)
    expect(api.getLastExportInfo()).not.toBeNull()
    savedDialogPath = ''
    const canceled = await api.saveTextFile('b')
    expect(canceled.canceled).toBe(true)
    expect(api.getLastExportInfo()).toBeNull()
    savedDialogPath = join(outDir, 'gone.txt')
    expect((await api.saveTextFile('c')).ok).toBe(true)
    rmSync(join(outDir, 'gone.txt'), { force: true })
    expect(api.revealLastExport()).toMatchObject({ ok: false })
    expect(api.copyLastExport()).toMatchObject({ ok: false })
    expect(api.startDragLastExport()).toMatchObject({ ok: false })
    expect(await api.trashLastExport()).toMatchObject({ ok: false })
    expect(utools.shellTrashItem).toHaveBeenCalledTimes(1) // 上面的失败调用没有真正 trash
  })
})

describe('preload15: share card (fake Sharp only; real Sharp needs uTools runtime)', () => {
  it('renders SVG Buffer to PNG via utools.sharp, returns data URL, copies and saves last card', async () => {
    const res = await api.renderShareCard({ title: '书<名>', author: '作者', progress: 30, quote: '一句话', theme: 'light' })
    expect(res).toMatchObject({ ok: true, width: 1080, height: 1440 })
    expect(res.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(sharpCalls).toBe(1)
    expect(sharpInput).toContain('<svg')
    expect(sharpInput).toContain('书&lt;名&gt;')
    expect(api.copyLastShareCard()).toEqual({ ok: true })
    expect(utools.copyImage).toHaveBeenCalled()
    savedDialogPath = join(outDir, 'card.png')
    const saved = await api.saveLastShareCard()
    expect(saved).toMatchObject({ ok: true, path: savedDialogPath })
    expect(existsSync(savedDialogPath)).toBe(true)
    expect(api.getLastExportInfo()).toMatchObject({ kind: 'card', name: 'card.png' })
    savedDialogPath = ''
    expect((await api.saveLastShareCard()).canceled).toBe(true)
  })

  it('degrades cleanly without Sharp and rejects invalid input', async () => {
    const old = utools.sharp
    utools.sharp = undefined
    expect(await api.renderShareCard({ title: '书', quote: '句' })).toMatchObject({ ok: false })
    utools.sharp = old
    expect(await api.renderShareCard({ title: '', quote: '句' })).toMatchObject({ ok: false })
    expect(await api.renderShareCard({ title: '书', quote: '字'.repeat(200) })).toMatchObject({ ok: false })
  })
})

describe('preload15: uTools integrations (MCP tools / schedule / mainPush)', () => {
  it('registers exactly the four read-only MCP tools and handlers work on shelf books', () => {
    expect([...registered.keys()].sort()).toEqual(['moyu_get_bookshelf', 'moyu_get_chapter_text', 'moyu_get_reading_progress', 'moyu_search_books'])
    const shelf = registered.get('moyu_get_bookshelf')({ limit: 5 })
    expect(shelf.ok).toBe(true)
    expect(shelf.total).toBe(2)
    const chapter = registered.get('moyu_get_chapter_text')({ bookId: 'b1' })
    expect(chapter.available).toBe(true)
    expect(chapter.text).toContain('正文内容')
    const progress = registered.get('moyu_get_reading_progress')({})
    expect(progress.current.id).toBe('b2')
  })

  it('onMainPush query returns dynamic items and onSelect stores a fresh quick action', () => {
    const items = onPushQuery({ code: 'moyu-quick' })
    expect(items.length).toBeGreaterThanOrEqual(2)
    expect(items[0].text).toContain('继续阅读《在线书》')
    expect(items.some((x: any) => x.text.includes('有更新 1 本'))).toBe(true)
    expect(onPushQuery({ code: 'other' })).toEqual([])
    expect(onPushSelect({ option: { text: '继续阅读《本地书》 · 已读 0%' } })).toBe(true)
    const w = (globalThis as any).window
    expect(w.__moyuQuickAction).toMatchObject({ kind: 'continue', bookName: '本地书' })
    expect(typeof w.__moyuQuickAction.at).toBe('number')
    expect(onPushSelect({ option: { text: 'unparseable' } })).toBeUndefined()
  })

  it('onScheduleTrigger queues deduped actions with timestamp and dispatches DOM event', () => {
    const w = (globalThis as any).window
    w.__moyuPendingSchedules = []
    onScheduleCb({ code: 'moyu-daily-update-check' })
    onScheduleCb({ code: 'moyu-daily-update-check' })
    expect(w.__moyuPendingSchedules).toHaveLength(1)
    expect(w.__moyuPendingSchedules[0].code).toBe('moyu-daily-update-check')
    expect(typeof w.__moyuPendingSchedules[0].at).toBe('number')
    expect(w.dispatchEvent).toHaveBeenCalled()
    const evt = w.dispatchEvent.mock.calls.at(-1)[0]
    expect(evt.detail).toEqual({ code: 'moyu-daily-update-check' })
  })

  it('onPluginEnter capture still registers once and forwards file actions to renderer event', () => {
    w_resetQueue()
    onEnterCb({ code: 'secret-reader', type: 'files', payload: [{ isFile: true, isDirectory: false, name: 'a.txt', path: '/tmp/a.txt' }] })
    const w = (globalThis as any).window
    const evt = w.dispatchEvent.mock.calls.at(-1)[0]
    expect(evt.type).toBe('moyu:plugin-enter')
    expect(evt.detail.code).toBe('secret-reader')
  })
})

function w_resetQueue(): void {
  ;(globalThis as any).window.__moyuPendingSchedules = []
}
