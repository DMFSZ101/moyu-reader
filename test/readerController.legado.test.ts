import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import * as rc from '../src/main/readerController'
import { getBook, saveBook } from '../src/main/storage'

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
    setPosition: vi.fn(),
    getPosition: () => win.pos,
    setResizable: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    isVisible: () => win.visible,
    hide: vi.fn(),
    show: vi.fn(),
  }
  return win
}

let api: any
let utools: any

const MENUS: ChapterItem[] = [
  { name: '第一章', url: '0', index: 0 },
  { name: '第二章', url: '1', index: 1 },
  { name: '第三章', url: '2', index: 2 },
]

const CUR0 = 'A'.repeat(10)
const CUR1 = 'B'.repeat(20)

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

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function cards(): any[] {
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
    fetchOnlineInfo: vi.fn(async () => null),
    fetchOnlineChapter: vi.fn(async () => null),
    legadoGetChapterList: vi.fn(async () => MENUS),
    legadoGetContent: vi.fn(async (_cfg: any, _path: string, index: number) =>
      index === 0 ? CUR0 : CUR1,
    ),
  }

  utools = {
    isWindows: () => true,
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, value]) => ({ value })),
    },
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

afterEach(() => {
  rc.closeReader()
  rc.resetReaderControllerForTests()
})

describe('readerController: 「阅读」(Legado) book openBook path', () => {
  it('opens a 阅读 book: legadoGetChapterList → menus, legadoGetContent → first screen', async () => {
    const book = legadoBook({ progress: 1, chapterProgress: 2 })
    saveBook(book)
    await rc.openBook(book)
    expect(created).toHaveLength(1)
    created[0].cb(created[0].win)
    await flush()

    expect(api.legadoGetChapterList).toHaveBeenCalledWith(
      expect.objectContaining({ type: 1, url: 'http://h/' }),
      'https://x/book1',
    )
    expect(api.legadoGetContent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 1, url: 'http://h/' }),
      'https://x/book1',
      1,
    )
    // 不再提示「M2 后续任务」
    expect(utools.showNotification).not.toHaveBeenCalledWith(expect.stringContaining('M2'))

    const sent = cards()
    expect(sent[0].kind).toBe('init')
    expect(sent[0].bookType).toBe('阅读')
    expect(sent[1]).toMatchObject({ kind: 'content', text: CUR1.slice(2), dir: 'init', percent: 33.33 })

    const saved = getBook('r1')!
    expect(saved.progress).toBe(1)
    expect(saved.chapterProgress).toBe(2)
    expect(saved.chapterCount).toBe(3)
    expect(JSON.parse(store.get('reader/r1/menu-cache'))).toEqual(MENUS)
  })

  it('turn next at chapter end loads the next chapter via legadoGetContent (no fetchOnlineChapter)', async () => {
    const book = legadoBook()
    saveBook(book)
    await rc.openBook(book)
    created[0].cb(created[0].win)
    await flush()
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'init' }) // 到章末

    api.sendReaderMessage.mockClear()
    api.fetchOnlineChapter.mockClear()
    api.legadoGetContent.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()

    expect(api.fetchOnlineChapter).not.toHaveBeenCalled()
    expect(api.legadoGetContent).toHaveBeenCalledWith(expect.anything(), 'https://x/book1', 1)
    expect(getBook('r1')!.progress).toBe(1)
    const content = cards().filter((m) => m.kind === 'content').at(-1)!
    expect(content).toMatchObject({ text: CUR1, dir: 'next' })
  })

  it('notifies and closes the window when the Legado chapter list fails', async () => {
    const book = legadoBook()
    saveBook(book)
    api.legadoGetChapterList.mockResolvedValue(null)
    await rc.openBook(book)
    created[0].cb(created[0].win)
    await flush()
    expect(utools.showNotification).toHaveBeenCalled()
    expect(created[0].win.destroy).toHaveBeenCalled()
    expect(rc.getReadingBookId()).toBeNull()
  })
})
