import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Book } from '../src/shared/types'
import { DEFAULT_READER_CONFIG } from '../src/shared/types'
import * as rc from '../src/main/readerController'
import { getBook, getReaderConfig, saveBook } from '../src/main/storage'
import { STATS_KEY, dateKey } from '../src/main/stats'

const store = new Map<string, any>()
let messageHandler: ((msg: any) => void) | null = null
let created: Array<{ file: string; opts: any; cb: any; win: any }> = []

function makeWin() {
  const win: any = {
    destroyed: false,
    visible: true,
    pos: [100, 200],
    webContents: { send: vi.fn() },
    isDestroyed: () => win.destroyed,
    destroy: vi.fn(() => {
      win.destroyed = true
    }),
    close: vi.fn(() => {
      win.destroyed = true
    }),
    setContentBounds: vi.fn(),
    setPosition: vi.fn((x: number, y: number) => {
      win.pos = [x, y]
    }),
    getPosition: () => win.pos,
    setResizable: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    isVisible: () => win.visible,
    setContentProtection: vi.fn(),
    hide: vi.fn(() => {
      win.visible = false
    }),
    show: vi.fn(() => {
      win.visible = true
    }),
  }
  return win
}

let api: any
let utools: any

async function openBookAt(text: string, patch: Partial<Book> = {}) {
  const book: Book = {
    id: 'b1',
    type: 'txt',
    name: 'T',
    path: 'reader/b1/content0',
    progress: 0,
    textLength: text.length,
    ...patch,
  }
  saveBook(book)
  api.readBookText.mockResolvedValue(text)
  await rc.openBook(book)
  expect(created).toHaveLength(1)
  const rec = created[0]
  rec.cb(rec.win)
  // onReaderWindowCreated 是 async：等 readBookText resolve 后它才会发 content
  await Promise.resolve()
  await Promise.resolve()
  return { rec, book }
}

function cards(api: any) {
  return api.sendReaderMessage.mock.calls.map((c: any[]) => c[1])
}

beforeEach(() => {
  store.clear()
  created = []
  messageHandler = null
  rc.resetReaderControllerForTests()

  api = {
    readBookText: vi.fn(async () => ''),
    sendReaderMessage: vi.fn((win: any, msg: any) => win.webContents.send('ping', msg)),
    onReaderMessage: vi.fn((cb: any) => {
      messageHandler = cb
    }),
  }

  utools = {
    isWindows: () => true,
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: { allDocs: (prefix: string) => [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, value]) => ({ value })) },
    createBrowserWindow: vi.fn((file: string, opts: any, cb: any) => {
      const win = makeWin()
      created.push({ file, opts, cb, win })
      return win
    }),
    showNotification: vi.fn(),
    getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })),
    onPluginEnter: vi.fn(),
    onPluginOut: vi.fn(),
  }

  ;(globalThis as any).window = { api, utools }
  rc.initReaderController()
})

describe('readerController: openBook', () => {
  it('creates a frameless transparent reader window with the configured geometry', async () => {
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, winWidth: 500, winHeight: 60, x: 40, y: 50 })
    await openBookAt('hello')
    const rec = created[0]
    expect(rec.file).toBe('reader.html')
    expect(rec.opts).toMatchObject({
      width: 500,
      height: 60,
      x: 40,
      y: 50,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      roundedCorners: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      resizable: true,
      webPreferences: { preload: 'reader-preload.js' },
    })
    expect(rec.opts).not.toHaveProperty('useContentSize')
  })

  it('resizable is false when isMove is false or hideType != 0', async () => {
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, isMove: false, hideType: 0 })
    await openBookAt('hello')
    expect(created[0].opts.resizable).toBe(false)
  })

  it('callback called with no arguments still uses the window returned by createBrowserWindow', async () => {
    const book: Book = { id: 'b1', type: 'txt', name: 'T', path: 'reader/b1/content0', progress: 0, textLength: 5 }
    saveBook(book)
    api.readBookText.mockResolvedValue('hello')
    await rc.openBook(book)
    expect(created).toHaveLength(1)

    // uTools 文档：callback?: Function 没有参数，窗口实例是 createBrowserWindow 的返回值
    created[0].cb()

    expect(api.sendReaderMessage).toHaveBeenCalledWith(created[0].win, expect.objectContaining({ kind: 'init' }))
    await Promise.resolve()
    await Promise.resolve()
    expect(api.sendReaderMessage).toHaveBeenCalledWith(
      created[0].win,
      expect.objectContaining({ kind: 'content', text: 'hello' }),
    )
    expect(rc.isReaderOpen()).toBe(true)
    expect(rc.getReadingBookId()).toBe('b1')
  })

  it('sends init then the first content screen (slice from progress, percent, dir init)', async () => {
    const text = '0123456789'.repeat(10)
    const { rec } = await openBookAt(text, { progress: 20, textLength: text.length })

    const sent = cards(api)
    expect(sent[0].kind).toBe('init')
    expect(sent[0].bookType).toBe('txt')
    expect(sent[0].config.winWidth).toBe(DEFAULT_READER_CONFIG.winWidth)
    expect(sent[1]).toEqual({
      kind: 'content',
      text: text.slice(20, 20 + 20000),
      percent: 20,
      dir: 'init',
    })
    expect(api.readBookText).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }))
    expect(rec.win.setAlwaysOnTop).toHaveBeenCalled()
  })

  it('does nothing when readBookText returns null and closes the window', async () => {
    api.readBookText.mockResolvedValue(null)
    const book: Book = { id: 'b1', type: 'txt', name: 'T', path: 'x', progress: 0 }
    await rc.openBook(book)
    created[0].cb(created[0].win)
    await Promise.resolve()
    await Promise.resolve()
    expect(created[0].win.destroy).toHaveBeenCalled()
  })

  it('a stale readBookText failure does not close a newer window or its session', async () => {
    let resolveFirst!: (v: string | null) => void
    api.readBookText
      .mockImplementationOnce(() => new Promise<string | null>((r) => { resolveFirst = r }))
      .mockImplementationOnce(async () => 'second')

    const first: Book = { id: 'b1', type: 'txt', name: 'First', path: 'x', progress: 0, textLength: 0 }
    const second: Book = { id: 'b2', type: 'txt', name: 'Second', path: 'y', progress: 0, textLength: 6 }

    await rc.openBook(first)
    created[0].cb(created[0].win) // first readBookText is still pending
    await rc.openBook(second)
    created[1].cb(created[1].win)
    await Promise.resolve()
    await Promise.resolve()
    expect(rc.getReadingBookId()).toBe('b2')

    resolveFirst(null) // the first (stale) read now fails
    await Promise.resolve()
    await Promise.resolve()

    expect(created[1].win.destroy).not.toHaveBeenCalled()
    expect(rc.getReadingBookId()).toBe('b2')
  })

  it('a stale readBookText success does not overwrite a newer session', async () => {
    let resolveFirst!: (v: string | null) => void
    api.readBookText
      .mockImplementationOnce(() => new Promise<string | null>((r) => { resolveFirst = r }))
      .mockImplementationOnce(async () => 'second')

    const first: Book = { id: 'b1', type: 'txt', name: 'First', path: 'x', progress: 0, textLength: 0 }
    const second: Book = { id: 'b2', type: 'txt', name: 'Second', path: 'y', progress: 0, textLength: 6 }

    await rc.openBook(first)
    created[0].cb(created[0].win)
    await rc.openBook(second)
    created[1].cb(created[1].win)
    await Promise.resolve()
    await Promise.resolve()
    expect(rc.getReadingBookId()).toBe('b2')

    resolveFirst('stale text')
    await Promise.resolve()
    await Promise.resolve()

    expect(rc.getReadingBookId()).toBe('b2')
    const last = api.sendReaderMessage.mock.calls.at(-1)![1]
    expect(last.kind).toBe('content')
    expect(last.text).toBe('second')
  })
})

describe('readerController: pageShown / turn / jump', () => {
  it('pageShown after init: progress = start + count and saves the book', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    expect(getBook('b1')!.progress).toBe(30)
  })

  it('pageShown also records reading stats (chars) into ui/reading-stats', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    const rec = store.get(STATS_KEY)
    expect(rec.days[dateKey(new Date())].chars).toBe(30)
    expect(rec.bookNames.b1).toBe('T')
  })

  it('does not count reading stats while the reader is hidden; resumes when shown', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })

    rc.toggleReaderVisible() // hide
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' })
    expect(store.get(STATS_KEY).days[dateKey(new Date())].chars).toBe(30)

    rc.toggleReaderVisible() // show again
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 15, dir: 'next' })
    expect(store.get(STATS_KEY).days[dateKey(new Date())].chars).toBe(45)
  })

  it('does not count reading stats when the reader window is not focused', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    created[0].win.isFocused = () => false
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    expect(store.get(STATS_KEY)).toBeUndefined()

    created[0].win.isFocused = () => true
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' })
    expect(store.get(STATS_KEY).days[dateKey(new Date())].chars).toBe(20)
  })

  it('accumulates ms between pageShown events and caps an idle gap at 5 minutes', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 11, 16, 10, 0, 0))
      await openBookAt('a'.repeat(100), { progress: 0 })
      messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
      expect(store.get(STATS_KEY).days['2026-12-16'].ms).toBe(0)

      vi.setSystemTime(new Date(2026, 11, 16, 10, 1, 0))
      messageHandler!({ kind: 'turn', dir: 'next' })
      messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' })
      expect(store.get(STATS_KEY).days['2026-12-16'].ms).toBe(60000)

      vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0)) // 2h idle -> capped at 5 min
      messageHandler!({ kind: 'turn', dir: 'next' })
      messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' })
      expect(store.get(STATS_KEY).days['2026-12-16'].ms).toBe(60000 + 300000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('turn next sends the slice at current progress; pageShown adds count', async () => {
    const text = 'abcdefghij'.repeat(10)
    await openBookAt(text, { progress: 30 })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' }) // progress -> 60

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('next')
    expect(msg.text).toBe(text.slice(60, 60 + 20000))
    expect(msg.percent).toBe(60)

    messageHandler!({ kind: 'pageShown', count: 25, dir: 'next' })
    expect(getBook('b1')!.progress).toBe(85)
  })

  it('turn prev sends a slice ending at current progress; pageShown subtracts count', async () => {
    const text = 'abcdefghij'.repeat(10)
    await openBookAt(text, { progress: 30 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('prev')
    expect(msg.text).toBe(text.slice(0, 30))
    expect(msg.text.endsWith(text.slice(20, 30))).toBe(true)

    messageHandler!({ kind: 'pageShown', count: 10, dir: 'prev' })
    expect(getBook('b1')!.progress).toBe(20)
  })

  it('turn next at the end shows a tip and does not send content', async () => {
    await openBookAt('abc', { progress: 3 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('tip')
  })

  it('jump maps percent to a text index and sends dir jump', async () => {
    const text = 'x'.repeat(200)
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'jump', percent: 50 })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('jump')
    expect(msg.text).toBe('x'.repeat(200).slice(100, 100 + 20000))
    expect(msg.percent).toBe(50)
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'jump' })
    expect(getBook('b1')!.progress).toBe(110)
  })

  it('a duplicate/stray pageShown without pending is ignored (no progress drift)', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    expect(getBook('b1')!.progress).toBe(30)

    // pending was consumed by the previous pageShown: a repeated one must not apply ±count again
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    expect(getBook('b1')!.progress).toBe(30)
  })

  it('notifies onReaderProgressChanged listeners on progress updates', async () => {
    await openBookAt('a'.repeat(100), { progress: 0 })
    const seen: number[] = []
    const off = rc.onReaderProgressChanged(() => seen.push(getBook('b1')!.progress))
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'init' })
    expect(seen).toEqual([30])
    off()
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'next' })
    expect(seen).toEqual([30])
    expect(getBook('b1')!.progress).toBe(40)
  })

  it('turn nextChapter jumps to the next chapter start and sends dir jump', async () => {
    const text = '第一章 开端\n' + 'a'.repeat(40) + '\n第二章 继续\n' + 'b'.repeat(40)
    const secondStart = text.indexOf('第二章')
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('jump')
    expect(msg.text.startsWith('第二章')).toBe(true)
    messageHandler!({ kind: 'pageShown', count: 5, dir: 'jump' })
    expect(getBook('b1')!.progress).toBe(secondStart + 5)
  })

  it('whitespace-only chapterRegex is treated as blank (falls back to the default chapter rule)', async () => {
    const text = '第一章 开端\n' + 'a'.repeat(40) + '\n第二章 继续\n' + 'b'.repeat(40)
    const secondStart = text.indexOf('第二章')
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, chapterRegex: '   ' })
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('jump')
    expect(msg.text.startsWith('第二章')).toBe(true)
    expect(secondStart).toBeGreaterThan(0)
  })

  it('uses a custom chapterRegex for chapter jumps (shared splitChapters)', async () => {
    const text = 'Chapter 1 Start\n' + 'a'.repeat(20) + '\nChapter 2 Next\n' + 'b'.repeat(20)
    const secondStart = text.indexOf('Chapter 2 Next')
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, chapterRegex: '^Chapter \\d+.*$' })
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('jump')
    expect(msg.text.startsWith('Chapter 2 Next')).toBe(true)
    expect(secondStart).toBeGreaterThan(0)
  })

  it('falls back to the default chapter rule when the configured chapterRegex is invalid', async () => {
    const text = '第一章 开端\n' + 'a'.repeat(40) + '\n第二章 继续\n' + 'b'.repeat(40)
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, chapterRegex: '[' })
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('jump')
    expect(msg.text.startsWith('第二章')).toBe(true)
  })

  it('content messages carry chapterTitle / chapterIndex / chapterCount for the chapter at the anchor', async () => {
    const text = '第一章 开端\n' + 'a'.repeat(40) + '\n第二章 继续\n' + 'b'.repeat(40)
    await openBookAt(text, { progress: 0 })
    const first = cards(api)[1]
    expect(first).toMatchObject({ chapterTitle: '第一章 开端', chapterIndex: 0, chapterCount: 2 })

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    const jump = api.sendReaderMessage.mock.calls[0][1]
    expect(jump).toMatchObject({ chapterTitle: '第二章 继续', chapterIndex: 1, chapterCount: 2 })
  })

  it('content messages omit chapter fields when the book has no chapters', async () => {
    await openBookAt('0123456789'.repeat(10), { progress: 0 })
    expect(cards(api)[1].chapterTitle).toBeUndefined()
    expect(cards(api)[1].chapterCount).toBeUndefined()
  })
})

describe('readerController: local prev page regression', () => {
  const text =
    '第一章 开端\n' + 'a'.repeat(20) + '\n第二章 继续\n' + 'b'.repeat(20) + '\n第三章 尾声\n' + 'c'.repeat(20)

  it('turn prev after next sends the slice ending at the start of the current page (previous page, not the same page again)', async () => {
    await openBookAt(text, { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'init' }) // 第一页 = 第一章
    expect(getBook('b1')!.progress).toBe(28)

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    const nextMsg = api.sendReaderMessage.mock.calls[0][1]
    expect(nextMsg.text).toBe(text.slice(28, 28 + 20000))
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'next' })
    expect(getBook('b1')!.progress).toBe(56) // 第二章 page is now displayed

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    const prevMsg = api.sendReaderMessage.mock.calls[0][1]
    expect(prevMsg.kind).toBe('content')
    expect(prevMsg.dir).toBe('prev')
    expect(prevMsg.text).toBe(text.slice(0, 28)) // ends at the start of the current page → the previous page
    expect(prevMsg.text.endsWith(text.slice(0, 28))).toBe(true)
    expect(prevMsg.text).not.toBe(text.slice(0, 56)) // not the same page again

    messageHandler!({ kind: 'pageShown', count: 28, dir: 'prev' })
    expect(getBook('b1')!.progress).toBe(0)

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    expect(api.sendReaderMessage.mock.calls[0][1]).toMatchObject({ kind: 'tip' })
  })

  it('turn prev content message takes the chapter head of the displayed page (end - 1), not the chapter after it', async () => {
    await openBookAt(text, { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'init' })
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'next' })
    expect(getBook('b1')!.progress).toBe(56)

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    const prevMsg = api.sendReaderMessage.mock.calls[0][1]
    expect(prevMsg.chapterTitle).toBe('第一章 开端')
    expect(prevMsg.chapterIndex).toBe(0)
    expect(prevMsg.chapterCount).toBe(3)
  })

  it('pageShown after prev sends the actual page-start percent (33.58), not the slice-head 0', async () => {
    const text = 'x'.repeat(10000)
    await openBookAt(text, { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 3378, dir: 'init' })
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' }) // page [3378, 3398)

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    const prevMsg = api.sendReaderMessage.mock.calls[0][1]
    expect(prevMsg.kind).toBe('content')
    expect(prevMsg.percent).toBe(0) // slice head from = 0 — not the page the reader will display

    messageHandler!({ kind: 'pageShown', count: 20, dir: 'prev' }) // actual page starts at 3358 → 33.58%
    const percentMsg = api.sendReaderMessage.mock.calls.at(-1)![1]
    expect(percentMsg).toEqual({ kind: 'percent', percent: 33.58 })
    expect(getBook('b1')!.progress).toBe(3358)
  })

  it('init / next pageShown do not send the extra percent message (unchanged behavior)', async () => {
    const text = 'x'.repeat(10000)
    await openBookAt(text, { progress: 0 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'pageShown', count: 3378, dir: 'init' })
    expect(api.sendReaderMessage.mock.calls).toHaveLength(0)

    messageHandler!({ kind: 'turn', dir: 'next' })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'pageShown', count: 20, dir: 'next' })
    expect(api.sendReaderMessage.mock.calls).toHaveLength(0)
  })

  it('turn next after prev returns to the page you came from (does not repeat the page)', async () => {
    await openBookAt(text, { progress: 0 })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'init' }) // page 1
    messageHandler!({ kind: 'turn', dir: 'next' })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'next' }) // page 2
    messageHandler!({ kind: 'turn', dir: 'prev' })
    messageHandler!({ kind: 'pageShown', count: 28, dir: 'prev' }) // back to page 1

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.text).toBe(text.slice(28, 28 + 20000))
  })
})

describe('readerController: window messages', () => {
  it('bounds saves x/y/winWidth/winHeight; onlyPosition skips size', async () => {
    await openBookAt('x'.repeat(100))
    messageHandler!({ kind: 'bounds', x: 10.4, y: 20.6, width: 500, height: 300 })
    expect(getReaderConfig()).toMatchObject({ x: 10, y: 21, winWidth: 500, winHeight: 300 })

    messageHandler!({ kind: 'bounds', x: 12, y: 14, onlyPosition: true, width: 999, height: 999 })
    expect(getReaderConfig()).toMatchObject({ x: 12, y: 14, winWidth: 500, winHeight: 300 })
  })

  it('minimize / recovery set content bounds 30x30 and the configured size', async () => {
    await openBookAt('x'.repeat(100))
    const win = created[0].win
    messageHandler!({ kind: 'minimize' })
    expect(win.setContentBounds).toHaveBeenCalledWith({
      x: DEFAULT_READER_CONFIG.x,
      y: DEFAULT_READER_CONFIG.y,
      width: 30,
      height: 30,
    })
    messageHandler!({ kind: 'recovery' })
    expect(win.setContentBounds).toHaveBeenLastCalledWith({
      x: DEFAULT_READER_CONFIG.x,
      y: DEFAULT_READER_CONFIG.y,
      width: DEFAULT_READER_CONFIG.winWidth,
      height: DEFAULT_READER_CONFIG.winHeight,
    })
  })

  it('drag uses getCursorScreenPoint deltas and saves the new position on end', async () => {
    await openBookAt('x'.repeat(100))
    const win = created[0].win
    utools.getCursorScreenPoint
      .mockReturnValueOnce({ x: 1000, y: 500 })
      .mockReturnValueOnce({ x: 1010, y: 520 })

    messageHandler!({ kind: 'drag', phase: 'start' })
    messageHandler!({ kind: 'drag', phase: 'move' })
    expect(win.setPosition).toHaveBeenCalledWith(110, 220)

    messageHandler!({ kind: 'drag', phase: 'end' })
    expect(getReaderConfig()).toMatchObject({ x: 110, y: 220 })
  })

  it('closeReader destroys the window on Windows and calls close elsewhere', async () => {
    await openBookAt('x'.repeat(100))
    const win = created[0].win
    rc.closeReader()
    expect(win.destroy).toHaveBeenCalled()

    utools.isWindows = () => false
    created = []
    await openBookAt('x'.repeat(100))
    rc.closeReader()
    expect(created[0].win.close).toHaveBeenCalled()
  })

  it('reopenIfOpen after 120ms opens the saved snapshot when nothing else happens', async () => {
    await openBookAt('first text')
    const timers: Array<() => void> = []
    ;(window as any).setTimeout = (fn: () => void) => {
      timers.push(fn)
      return timers.length
    }

    rc.reopenIfOpen()
    expect(created).toHaveLength(1)
    expect(timers).toHaveLength(1)
    timers[0]()
    expect(created).toHaveLength(2)
  })

  it('a newer openBook before the 120ms reopen timer fires cancels the stale timer', async () => {
    await openBookAt('first text')
    const timers: Array<() => void> = []
    ;(window as any).setTimeout = (fn: () => void) => {
      timers.push(fn)
      return timers.length
    }

    rc.reopenIfOpen()
    await rc.openBook({ id: 'b2', type: 'txt', name: 'Second', path: 'y', progress: 0 })
    expect(created).toHaveLength(2)

    timers[0]()
    expect(created).toHaveLength(2)
  })

  it('registers onReaderMessage only once', () => {
    rc.initReaderController()
    rc.initReaderController()
    expect(api.onReaderMessage).toHaveBeenCalledTimes(1)
  })

  it('toggleReaderVisible toggles visible and calls show/hide', async () => {
    await openBookAt('x'.repeat(100))
    const win = created[0].win
    rc.toggleReaderVisible()
    expect(win.hide).toHaveBeenCalled()
    rc.toggleReaderVisible()
    expect(win.show).toHaveBeenCalled()
  })

  it('toggleAutoPage flips state and sends autoPage', async () => {
    await openBookAt('x'.repeat(100))
    rc.toggleAutoPage()
    expect(rc.getAutoPageOn()).toBe(true)
    const last = api.sendReaderMessage.mock.calls.at(-1)![1]
    expect(last).toEqual({ kind: 'autoPage', on: true })
    rc.toggleAutoPage()
    expect(rc.getAutoPageOn()).toBe(false)
  })

  it('toggleMoveMode flips isMove, saves config, sends move and setResizable', async () => {
    await openBookAt('x'.repeat(100))
    const before = getReaderConfig().isMove
    const next = rc.toggleMoveMode()
    expect(next).toBe(!before)
    expect(getReaderConfig().isMove).toBe(!before)
    expect(api.sendReaderMessage.mock.calls.at(-1)![1]).toEqual({ kind: 'move', isMove: !before })
    expect(created[0].win.setResizable).toHaveBeenCalledWith(!before)
  })
})

describe('readerController: IPC 消息必须 structured-clone 安全', () => {
  it('wire() 把 Proxy 等非普通原型对象拍平成可 structuredClone 的纯对象', () => {
    const input: any = new Proxy({ kind: 'init', config: { fontSize: 16 }, bookType: 'txt' }, {})
    expect(() => structuredClone(input)).toThrow()
    const out = rc.wire(input)
    expect(out).toEqual({ kind: 'init', config: { fontSize: 16 }, bookType: 'txt' })
    expect(() => structuredClone(out)).not.toThrow()
    expect(out).not.toBe(input)
  })

  it('所有 sendReaderMessage 的消息都能过 structuredClone（config 混入函数也能被 JSON 丢掉）', async () => {
    // 模拟 uTools dbStorage 的配置里混进非 JSON 值（函数）：直接 webContents.send 会抛
    // "An object could not be cloned."。wire() 后 JSON 往返会把它丢掉，消息仍然可克隆。
    store.set('reader/config', { ...DEFAULT_READER_CONFIG, fontSize: 16, leakedFn: () => 1 })
    api.sendReaderMessage.mockImplementation((_win: any, msg: any) => structuredClone(msg))
    await openBookAt('hello')
    const sent = cards(api)
    expect(sent.length).toBeGreaterThan(0)
    for (const m of sent) expect(() => structuredClone(m)).not.toThrow()
    const init = sent.find((m: any) => m.kind === 'init')
    expect(init.config.fontSize).toBe(16)
    expect(init.config.leakedFn).toBeUndefined()
  })
})

/* ----------------------------- AI：划词解释 / 本章速览 / 前情提要 ----------------------------- */

async function flushAi(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

function lastAiResult(): any {
  return cards(api)
    .filter((m: any) => m.kind === 'aiResult')
    .at(-1)
}

describe('readerController: AI 请求（aiRequest / aiStream / aiResult）', () => {
  it('disabled in ui/ai-settings → friendly aiResult「AI 功能未开启：阅读设置 → AI 功能」, no utools.ai call', async () => {
    store.set('ui/ai-settings', { enabled: false, sendBookTitle: false })
    await openBookAt('第一章 开始\n正文内容')
    utools.ai = vi.fn()
    messageHandler!({ kind: 'aiRequest', id: 'd1', action: 'explain', selection: '正文', context: '正文内容' })
    expect(lastAiResult()).toMatchObject({
      kind: 'aiResult',
      id: 'd1',
      ok: false,
      error: 'disabled',
      message: 'AI 功能未开启：阅读设置 → AI 功能',
    })
    expect(utools.ai).not.toHaveBeenCalled()
  })

  it('utools.ai missing →「当前 uTools 不支持 AI」', async () => {
    await openBookAt('第一章 开始\n正文内容')
    expect(utools.ai).toBeUndefined()
    messageHandler!({ kind: 'aiRequest', id: 'u1', action: 'explain', selection: '正文' })
    expect(lastAiResult()).toMatchObject({ id: 'u1', ok: false, error: 'unsupported', message: '当前 uTools 不支持 AI' })
  })

  it('empty selection → friendly error, no AI call', async () => {
    await openBookAt('第一章 开始\n正文内容')
    utools.ai = vi.fn()
    messageHandler!({ kind: 'aiRequest', id: 'z1', action: 'explain', selection: '   ' })
    expect(lastAiResult()).toMatchObject({ id: 'z1', ok: false, error: 'empty' })
    expect(utools.ai).not.toHaveBeenCalled()
  })

  it('explain: calls utools.ai with reasoning_effort:none + context, streams text, caches the result and serves 2nd hit from cache', async () => {
    await openBookAt('第一段。精彩正文在这里。后面还有。')
    messageHandler!({ kind: 'pageShown', count: 5, dir: 'init' })
    const ai = vi.fn((opts: any, cb?: any) => {
      cb?.({ content: '这' })
      cb?.({ content: '这是解释。' })
      return Promise.resolve({ content: '' })
    })
    utools.ai = ai
    messageHandler!({
      kind: 'aiRequest',
      id: 'e1',
      action: 'explain',
      selection: '精彩正文在这里',
      context: '第一段。精彩正文在这里。后面还有。',
      chapterTitle: '第一章',
    })
    await flushAi()

    expect(ai).toHaveBeenCalledTimes(1)
    const opts = ai.mock.calls[0][0]
    expect(opts.reasoning_effort).toBe('none')
    expect(opts.messages[0].role).toBe('system')
    expect(opts.messages[1].content).toContain('精彩正文在这里')
    expect(opts.messages[1].content).toContain('第一段')
    expect(opts.messages[1].content).toContain('第一章')
    expect(opts.messages[1].content).not.toContain('【书名】') // sendBookTitle 默认关
    const streams = cards(api).filter((m: any) => m.kind === 'aiStream' && m.id === 'e1')
    expect(streams.length).toBeGreaterThan(0)
    expect(streams.at(-1).text).toBe('这是解释。')
    expect(lastAiResult()).toMatchObject({ id: 'e1', ok: true, text: '这是解释。', cached: false })
    expect(store.get('ui/ai-cache')).toBeTruthy()

    // 同一内容再请求：命中缓存，不再调 utools.ai
    messageHandler!({
      kind: 'aiRequest',
      id: 'e2',
      action: 'explain',
      selection: '精彩正文在这里',
      context: '第一段。精彩正文在这里。后面还有。',
      chapterTitle: '第一章',
    })
    await flushAi()
    expect(ai).toHaveBeenCalledTimes(1)
    expect(lastAiResult()).toMatchObject({ id: 'e2', ok: true, text: '这是解释。', cached: true })
  })

  it('sendBookTitle:true → book name is included in the prompt', async () => {
    store.set('ui/ai-settings', { enabled: true, sendBookTitle: true })
    await openBookAt('第一章 开始\n正文内容')
    messageHandler!({ kind: 'pageShown', count: 3, dir: 'init' })
    const ai: any = vi.fn(async () => ({ content: '解释' }))
    utools.ai = ai
    messageHandler!({ kind: 'aiRequest', id: 'b1', action: 'explain', selection: '正文' })
    await flushAi()
    expect(ai.mock.calls[0][0].messages[1].content).toContain('《T》')
  })

  it('chapterSummary: uses the CURRENT chapter text (not the whole book) and the chapter title', async () => {
    const text = '第一章 初入山门\n张三走进了山门。\n第二章 试剑\n李四拔出了长剑。\n第三章 尾声\n王五回家了。'
    await openBookAt(text)
    // 跳到第二章（jump → 新 content 的 pending → pageShown 才能定下 lastPageStart）
    const second = text.indexOf('第二章 试剑')
    messageHandler!({ kind: 'jump', percent: Number((((second + 1) / text.length) * 100).toFixed(2)) })
    messageHandler!({ kind: 'pageShown', count: 30, dir: 'jump' })
    const ai: any = vi.fn(async () => ({ content: '· 李四试剑\n· 引出下一章' }))
    utools.ai = ai
    messageHandler!({ kind: 'aiRequest', id: 's1', action: 'chapterSummary', chapterTitle: '第二章 试剑' })
    await flushAi()

    expect(ai).toHaveBeenCalledTimes(1)
    const user = ai.mock.calls[0][0].messages[1].content as string
    expect(user).toContain('第二章 试剑')
    expect(user).toContain('李四拔出了长剑')
    expect(user).not.toContain('张三走进了山门')
    expect(user).not.toContain('王五回家了')
    expect(lastAiResult()).toMatchObject({ id: 's1', ok: true, text: '· 李四试剑\n· 引出下一章' })
  })

  it('recap: only sends what has been read so far (no unread spoiler text), with 不剧透 prompt', async () => {
    const readPart = '这是已经读过的前情。'
    const unreadPart = '这里是还没读到的剧透内容。'
    await openBookAt(readPart + unreadPart)
    messageHandler!({ kind: 'pageShown', count: readPart.length, dir: 'init' })
    const ai: any = vi.fn(async () => ({ content: '前情提要正文' }))
    utools.ai = ai
    messageHandler!({ kind: 'aiRequest', id: 'r1', action: 'recap' })
    await flushAi()

    expect(ai).toHaveBeenCalledTimes(1)
    const messages = ai.mock.calls[0][0].messages
    expect(messages[0].content).toContain('不得推测或剧透未读剧情')
    expect(messages[1].content).toContain('这是已经读过的前情。')
    expect(messages[1].content).not.toContain('还没读到的剧透内容')
    expect(lastAiResult()).toMatchObject({ id: 'r1', ok: true, text: '前情提要正文' })
  })

  it('aiCancel aborts the pending AiPromise and drops its late result', async () => {
    await openBookAt('第一章 开始\n正文内容')
    let settle: (v: any) => void = () => {}
    const abort = vi.fn()
    const p: any = new Promise((resolve) => {
      settle = resolve
    })
    p.abort = abort
    utools.ai = vi.fn(() => p)
    messageHandler!({ kind: 'aiRequest', id: 'c1', action: 'explain', selection: '正文' })
    messageHandler!({ kind: 'aiCancel', id: 'c1' })
    expect(abort).toHaveBeenCalledTimes(1)
    settle({ content: '迟到的结果' })
    await flushAi()
    expect(cards(api).filter((m: any) => m.kind === 'aiResult').length).toBe(0)
  })

  it('a new aiRequest aborts the previous one (only the latest result is sent)', async () => {
    await openBookAt('第一章 开始\n正文内容')
    const aborts: any[] = []
    utools.ai = vi
      .fn()
      .mockImplementationOnce((_o: any, cb: any) => {
        const p: any = new Promise(() => {})
        p.abort = vi.fn(() => aborts.push(1))
        return p
      })
      .mockImplementationOnce(async () => ({ content: '第二个答案' }))
    messageHandler!({ kind: 'aiRequest', id: 'n1', action: 'explain', selection: '正文' })
    messageHandler!({ kind: 'aiRequest', id: 'n2', action: 'explain', selection: '正文' })
    await flushAi()
    expect(aborts.length).toBe(1)
    expect(lastAiResult()).toMatchObject({ id: 'n2', ok: true, text: '第二个答案' })
  })

  it('utools.ai throwing / rejecting → graceful aiResult error', async () => {
    await openBookAt('第一章 开始\n正文内容')
    utools.ai = vi.fn(() => {
      throw new Error('boom')
    })
    messageHandler!({ kind: 'aiRequest', id: 'x1', action: 'explain', selection: '正文' })
    expect(lastAiResult()).toMatchObject({ id: 'x1', ok: false, error: 'error' })
    expect(lastAiResult()!.message).toContain('AI 调用失败')

    utools.ai = vi.fn(async () => {
      throw new Error('net down')
    })
    messageHandler!({ kind: 'aiRequest', id: 'x2', action: 'explain', selection: '正文' })
    await flushAi()
    expect(lastAiResult()).toMatchObject({ id: 'x2', ok: false, error: 'error' })
    expect(lastAiResult()!.message).toContain('net down')
  })
})

describe('readerController: chapter jump via reopenAt regression', () => {
  it('reopenAt(progress 0) reopens and sends content from position 0', async () => {
    const text = '第一章 初入墨玉\n\n' + '甲'.repeat(100) + '\n\n第二章 书页里的风声\n\n' + '乙'.repeat(100)
    await openBookAt(text, { progress: 60 })
    const timers: Array<() => void> = []
    ;(window as any).setTimeout = (fn: () => void) => {
      timers.push(fn)
      return timers.length
    }

    rc.reopenAt('b1', { progress: 0 })
    expect(created[0].win.destroy).toHaveBeenCalled()
    expect(timers).toHaveLength(1)
    timers[0]()
    expect(created).toHaveLength(2)
    created[1].cb(created[1].win)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    const msgs = api.sendReaderMessage.mock.calls.map((c: any[]) => c[1])
    const cont = msgs.filter((m: any) => m.kind === 'content')
    expect(cont.length).toBeGreaterThan(0)
    const last = cont[cont.length - 1]
    expect(last.text.startsWith('第一章')).toBe(true)
  })
})

describe('readerController: local chapter-end reopen blank-page regression', () => {
  it('local: progress == text.length opens via prev (last page) instead of empty init', async () => {
    const text = '第一章 开头\n\n' + '甲'.repeat(60)
    await openBookAt(text, { progress: text.length })
    const content = cards(api).find((m: any) => m.kind === 'content')
    expect(content).toMatchObject({ kind: 'content', dir: 'prev', text })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'prev' })
    expect(getBook('b1')!.progress).toBe(text.length - 10)
  })
})

describe('readerController: 摸鱼模式 → 阅读器窗口内容保护（J）', () => {
  it('applies setContentProtection(true) when mask is enabled on window creation and false after disabling', async () => {
    store.set('ui/mask', { enabled: true, title: '工作台 · 待办与周报', brandName: '工作台', hideIcon: false, icon: '' })
    const { rec } = await openBookAt('第一章 开头\n正文')
    expect(rec.win.setContentProtection).toHaveBeenCalledWith(true)
    store.set('ui/mask', { enabled: false, title: '工作台 · 待办与周报', brandName: '工作台', hideIcon: false, icon: '' })
    rc.applyReaderContentProtection()
    expect(rec.win.setContentProtection).toHaveBeenLastCalledWith(false)
  })

  it('skips silently when the window lacks setContentProtection (older uTools)', async () => {
    store.set('ui/mask', { enabled: true, title: 'x', brandName: 'y', hideIcon: false, icon: '' })
    const { rec } = await openBookAt('第一章 开头\n正文')
    delete (rec.win as any).setContentProtection
    expect(() => rc.applyReaderContentProtection()).not.toThrow()
  })
})
