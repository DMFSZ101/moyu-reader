import { describe, it, expect, beforeEach, vi } from 'vitest'
import { reactive } from 'vue'
import type { Book, ChapterItem } from '../src/shared/types'
import { DEFAULT_READER_CONFIG } from '../src/shared/types'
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
  { name: '第一章', url: 'https://x/1', index: 0 },
  { name: '第二章', url: 'https://x/2', index: 1 },
  { name: '第三章', url: 'https://x/3', index: 2 },
]

const CUR0 = 'A'.repeat(10)
const CUR1 = 'B'.repeat(20)

function onlineBook(patch: Partial<Book> = {}): Book {
  return {
    id: 'o1',
    type: '在线',
    name: '在线书',
    path: 'https://x/book',
    progress: 0,
    chapterProgress: 0,
    chapterCount: 0,
    ...patch,
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** 开一本在线书并走完「窗口创建回调 → 取数 → 发第一屏」。 */
async function openOnlineAt(
  book: Book,
  info: { menus?: ChapterItem[]; curContent?: string; prevContent?: string | null; nextContent?: string | null } | null = {
    menus: MENUS,
    curContent: CUR0,
  },
) {
  saveBook(book)
  api.fetchOnlineInfo.mockResolvedValue(info)
  await rc.openBook(book)
  expect(created).toHaveLength(1)
  const rec = created[0]
  rec.cb(rec.win)
  await flush()
  return rec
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

describe('readerController: 在线书 openBook', () => {
  it('fetches online info, sends init(bookType 在线) + first content, sets chapterCount/progress/chapterProgress', async () => {
    const book = onlineBook({ progress: 1, chapterProgress: 3 })
    await openOnlineAt(book, { menus: MENUS, curContent: CUR1, prevContent: 'p', nextContent: 'n' })

    expect(api.fetchOnlineInfo).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1' }), true, {
      neighbors: false,
    })
    const sent = cards()
    expect(sent[0].kind).toBe('init')
    expect(sent[0].bookType).toBe('在线')
    expect(sent[1]).toMatchObject({
      kind: 'content',
      text: CUR1.slice(3),
      dir: 'init',
      percent: 33.33,
      chapterTitle: '第二章',
      chapterIndex: 1,
      chapterCount: 3,
    })

    const saved = getBook('o1')!
    expect(saved.progress).toBe(1)
    expect(saved.chapterProgress).toBe(3)
    expect(saved.chapterCount).toBe(3)

    // 缓存：menu-cache = menus JSON；cache = {curChapter, curContent...}
    expect(JSON.parse(store.get('reader/o1/menu-cache'))).toEqual(MENUS)
    expect(JSON.parse(store.get('reader/o1/cache'))).toMatchObject({ curChapter: 1, curContent: CUR1 })
  })

  it('opens an online book whose nested source is a Vue reactive Proxy (blank online reader regression)', async () => {
    // 复现：App.vue 的 books = ref(listBooks()) 是深响应式 → book.source 是嵌套 Proxy。
    // 浅展开 {...book} 的 snapshot 直接 saveBook → dbStorage.setItem 的 structured clone 抛
    // "An object could not be cloned." → onOnlineReaderWindowCreated 拒绝 → 没发第一屏（窗口空白）。
    const reactiveBook = reactive(onlineBook({ source: { source_name: '源', source_url: 'https://x' } as any })) as Book
    expect(() => structuredClone(reactiveBook)).toThrow()
    const ds = utools.dbStorage
    const original = ds.setItem
    ds.setItem = (k: string, v: any) => {
      structuredClone(v) // 模拟 uTools ipcSendSync 的 structured clone 约束
      store.set(k, v)
    }
    try {
      await openOnlineAt(reactiveBook, { menus: MENUS, curContent: CUR0 })
    } finally {
      ds.setItem = original
    }
    expect(cards().some((m: any) => m.kind === 'content')).toBe(true)
    expect(getBook('o1')!.chapterCount).toBe(3)
    expect((getBook('o1') as any).source).toEqual({ source_name: '源', source_url: 'https://x' })
  })

  it('clamps an out-of-range chapter index to the last chapter', async () => {
    const book = onlineBook({ progress: 99, chapterProgress: 5 })
    await openOnlineAt(book, { menus: MENUS, curContent: CUR1 })
    expect(getBook('o1')!.progress).toBe(2)
    expect(getBook('o1')!.chapterProgress).toBe(0)
  })

  it('notifies and closes the window when online info fails', async () => {
    const book = onlineBook()
    saveBook(book)
    api.fetchOnlineInfo.mockResolvedValue(null)
    await rc.openBook(book)
    created[0].cb(created[0].win)
    await flush()
    expect(utools.showNotification).toHaveBeenCalled()
    expect(created[0].win.destroy).toHaveBeenCalled()
    expect(rc.getReadingBookId()).toBeNull()
  })

  it('ignores a stale online info result from an older window', async () => {
    const first = onlineBook({ id: 'o1' })
    saveBook(first)

    let resolveFirst!: (v: any) => void
    api.fetchOnlineInfo
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }) as any)
      .mockResolvedValueOnce({ menus: MENUS, curContent: CUR0 })

    await rc.openBook(first)
    created[0].cb(created[0].win)

    const second = onlineBook({ id: 'o2' })
    saveBook(second)
    await rc.openBook(second)
    created[1].cb(created[1].win)
    await flush()
    expect(rc.getReadingBookId()).toBe('o2')

    resolveFirst({ menus: MENUS, curContent: 'stale' })
    await flush()
    expect(rc.getReadingBookId()).toBe('o2')
    expect(getBook('o2')!.progress).toBe(0)
  })
})

describe('readerController: 在线书 pageShown / 翻页', () => {
  it('pageShown updates chapterProgress (not chapter progress) and saves', async () => {
    await openOnlineAt(onlineBook({ progress: 1, chapterProgress: 3 }), { menus: MENUS, curContent: CUR1 })
    messageHandler!({ kind: 'pageShown', count: 5, dir: 'init' })
    const saved = getBook('o1')!
    expect(saved.progress).toBe(1) // 章节索引没动
    expect(saved.chapterProgress).toBe(8)
  })

  it('turn next within a chapter sends the slice from chapterProgress', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    messageHandler!({ kind: 'pageShown', count: 4, dir: 'init' })
    api.sendReaderMessage.mockClear()

    messageHandler!({ kind: 'turn', dir: 'next' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.text).toBe(CUR0.slice(4))
    expect(msg.dir).toBe('next')

    messageHandler!({ kind: 'pageShown', count: 6, dir: 'next' })
    expect(getBook('o1')!.chapterProgress).toBe(10)
  })

  it('turn next at chapter end loads the next chapter via fetchOnlineChapter', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'init' }) // 到章末

    api.fetchOnlineChapter.mockResolvedValue({ title: '第二章', content: CUR1 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()

    expect(api.fetchOnlineChapter).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1' }), 1, MENUS)
    const saved = getBook('o1')!
    expect(saved.progress).toBe(1)
    expect(saved.chapterProgress).toBe(0)

    const content = cards().filter((m) => m.kind === 'content').at(-1)!
    expect(content).toMatchObject({ text: CUR1, dir: 'next', percent: 33.33 })
    expect(JSON.parse(store.get('reader/o1/cache'))).toMatchObject({ curChapter: 1, curContent: CUR1 })
  })

  it('turn prev at chapter start loads the previous chapter from its end', async () => {
    await openOnlineAt(onlineBook({ progress: 1, chapterProgress: 0 }), { menus: MENUS, curContent: CUR1 })
    api.fetchOnlineChapter.mockResolvedValue({ title: '第一章', content: CUR0 })
    api.sendReaderMessage.mockClear()

    messageHandler!({ kind: 'turn', dir: 'prev' })
    await flush()

    expect(api.fetchOnlineChapter).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1' }), 0, MENUS)
    expect(getBook('o1')!.progress).toBe(0)
    expect(getBook('o1')!.chapterProgress).toBe(CUR0.length)
    const content = cards().filter((m) => m.kind === 'content').at(-1)!
    expect(content).toMatchObject({ text: CUR0, dir: 'prev' })

    messageHandler!({ kind: 'pageShown', count: 4, dir: 'prev' })
    expect(getBook('o1')!.chapterProgress).toBe(CUR0.length - 4)
  })

  it('turn prev within a chapter sends text up to chapterProgress', async () => {
    await openOnlineAt(onlineBook({ progress: 1, chapterProgress: 5 }), { menus: MENUS, curContent: CUR1 })
    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'prev' })
    const msg = api.sendReaderMessage.mock.calls[0][1]
    expect(msg.kind).toBe('content')
    expect(msg.dir).toBe('prev')
    expect(msg.text).toBe(CUR1.slice(0, 5))
  })

  it('turn next at the last chapter end shows a tip and does not fetch', async () => {
    await openOnlineAt(onlineBook({ progress: 2, chapterProgress: CUR0.length }), { menus: MENUS, curContent: CUR0 })
    api.sendReaderMessage.mockClear()
    api.fetchOnlineChapter.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()
    const tip = cards().find((m) => m.kind === 'tip')
    expect(tip?.text).toContain('已经看完了')
    expect(api.fetchOnlineChapter).not.toHaveBeenCalled()
  })

  it('turn nextChapter / prevChapter load the neighbouring chapter', async () => {
    await openOnlineAt(onlineBook({ progress: 1 }), { menus: MENUS, curContent: CUR1 })
    api.fetchOnlineChapter.mockResolvedValue({ title: '第三章', content: CUR0 })
    messageHandler!({ kind: 'turn', dir: 'nextChapter' })
    await flush()
    expect(api.fetchOnlineChapter).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'o1' }), 2, MENUS)
    expect(getBook('o1')!.progress).toBe(2)

    api.fetchOnlineChapter.mockResolvedValue({ title: '第二章', content: CUR1 })
    messageHandler!({ kind: 'turn', dir: 'prevChapter' })
    await flush()
    expect(getBook('o1')!.progress).toBe(1)
  })

  it('progress listeners fire for online chapterProgress updates', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    const seen: number[] = []
    const off = rc.onReaderProgressChanged(() => seen.push(getBook('o1')!.chapterProgress || 0))
    messageHandler!({ kind: 'pageShown', count: 4, dir: 'init' })
    off()
    expect(seen).toEqual([4])
  })

  it('drops a stale chapter load result when a newer turn starts (load seq guard)', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'init' }) // 到章末

    let resolveFirst!: (v: any) => void
    let resolveSecond!: (v: any) => void
    api.fetchOnlineChapter
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }) as any)
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r }) as any)

    api.sendReaderMessage.mockClear()
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()
    expect(api.fetchOnlineChapter).toHaveBeenCalledTimes(2)

    resolveSecond({ title: '第二章', content: CUR1 })
    await flush()
    expect(getBook('o1')!.progress).toBe(1)
    expect(getBook('o1')!.chapterProgress).toBe(0)

    // 旧请求晚回来：丢掉，不能再改 session.text / 再发一次 content
    resolveFirst({ title: '旧', content: 'OLD'.repeat(10) })
    await flush()
    expect(getBook('o1')!.progress).toBe(1)
    const contents = cards().filter((m) => m.kind === 'content')
    expect(contents).toHaveLength(1)
    expect(contents[0].text).toBe(CUR1)
  })

  it('shows loading while fetching and tips on chapter load failure', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'init' })
    api.fetchOnlineChapter.mockResolvedValueOnce(null)
    api.sendReaderMessage.mockClear()

    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()

    const all = cards()
    expect(all.some((m) => m.kind === 'loading' && m.show === true)).toBe(true)
    expect(all.some((m) => m.kind === 'loading' && m.show === false)).toBe(true)
    expect(all.find((m) => m.kind === 'tip')?.text).toContain('章节内容获取失败')
    expect(getBook('o1')!.progress).toBe(0)
  })
})

describe('readerController: 关注更新（规则版）', () => {
  it('打开在线书 → newChapters 清 0，lastReadChapterCount = 章序号 + 1', async () => {
    const book = onlineBook({
      chapterCount: 3,
      progress: 1,
      onlineSync: { newChapters: 5, lastCheckAt: 1, justUpdatedAt: 2, followed: true },
    })
    await openOnlineAt(book, { menus: MENUS, curContent: CUR1 })
    const saved = getBook('o1')!
    expect(saved.onlineSync).toMatchObject({ newChapters: 0, lastReadChapterCount: 2, followed: true })
  })

  it('翻到下一章 → newChapters 保持 0，lastReadChapterCount 跟着章序号走', async () => {
    await openOnlineAt(onlineBook({ onlineSync: { newChapters: 5 } }), { menus: MENUS, curContent: CUR0 })
    expect(getBook('o1')!.onlineSync).toMatchObject({ newChapters: 0, lastReadChapterCount: 1 })
    messageHandler!({ kind: 'pageShown', count: 10, dir: 'init' })
    api.fetchOnlineChapter.mockResolvedValue({ title: '第二章', content: CUR1 })
    messageHandler!({ kind: 'turn', dir: 'next' })
    await flush()
    expect(getBook('o1')!.onlineSync).toMatchObject({ newChapters: 0, lastReadChapterCount: 2 })
  })
})

describe('readerController: online AI (chapterSummary / recap)', () => {
  it('chapterSummary uses session.text (current chapter) and the current menu title', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    const ai: any = vi.fn(async () => ({ content: '· 要点' }))
    utools.ai = ai
    messageHandler!({ kind: 'aiRequest', id: 'os1', action: 'chapterSummary' })
    await flush()
    const messages = ai.mock.calls[0][0].messages
    expect(messages[1].content).toContain('第一章')
    expect(messages[1].content).toContain(CUR0)
    expect(cards().filter((m: any) => m.kind === 'aiResult').at(-1)).toMatchObject({ id: 'os1', ok: true })
  })

  it('recap only includes the part of the current chapter read so far', async () => {
    await openOnlineAt(onlineBook(), { menus: MENUS, curContent: CUR0 })
    messageHandler!({ kind: 'pageShown', count: 4, dir: 'init' })
    const ai: any = vi.fn(async () => ({ content: '前情' }))
    utools.ai = ai
    messageHandler!({ kind: 'aiRequest', id: 'or1', action: 'recap' })
    await flush()
    const user = ai.mock.calls[0][0].messages[1].content as string
    expect(user).toContain('AAAA')
    expect(user).not.toContain(CUR0)
  })
})

describe('readerController: chapter-end reopen blank-page regression', () => {
  it('online: chapterProgress == curContent.length opens via prev (last page) instead of empty init', async () => {
    const book = onlineBook({ progress: 1, chapterProgress: CUR1.length })
    await openOnlineAt(book, { menus: MENUS, curContent: CUR1 })
    const content = cards().find((m) => m.kind === 'content')
    expect(content).toMatchObject({ kind: 'content', dir: 'prev', text: CUR1, chapterTitle: '第二章' })
    messageHandler!({ kind: 'pageShown', count: 5, dir: 'prev' })
    expect(getBook('o1')!.chapterProgress).toBe(CUR1.length - 5)
  })
})
