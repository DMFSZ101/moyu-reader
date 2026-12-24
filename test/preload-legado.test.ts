import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  legadoGetBookshelf: vi.fn(),
  legadoGetBookshelfResult: vi.fn(),
  legadoGetChapterList: vi.fn(),
  legadoGetBookContent: vi.fn(),
  legadoSaveBookProgress: vi.fn(),
  legadoDeleteBook: vi.fn(),
}))

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))
vi.mock('../node/legado', () => mocks)

;(globalThis as any).window = { utools: {} }

async function loadApi(): Promise<any> {
  await import('../node/preload')
  return (globalThis as any).window.api
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset()
})

describe('window.api: Legado (阅读) service bridge', () => {
  it('exposes legadoGetBookshelf / legadoGetChapterList / legadoGetContent / legadoSaveProgress / legadoDeleteBook', async () => {
    const api = await loadApi()
    for (const name of [
      'legadoGetBookshelf',
      'legadoGetBookshelfResult',
      'legadoGetChapterList',
      'legadoGetContent',
      'legadoSaveProgress',
      'legadoDeleteBook',
    ]) {
      expect(typeof api[name]).toBe('function')
    }
  })

  it('forwards the config to node/legado functions', async () => {
    const api = await loadApi()
    const cfg = { type: 2, accessToken: 'tok', url: 'http://h/' }
    mocks.legadoGetBookshelf.mockResolvedValue([{ name: '书' }])
    expect(await api.legadoGetBookshelf(cfg)).toEqual([{ name: '书' }])
    expect(mocks.legadoGetBookshelf).toHaveBeenCalledWith(cfg)

    mocks.legadoGetBookshelfResult.mockResolvedValue({ ok: false, error: '请先登录' })
    expect(await api.legadoGetBookshelfResult(cfg)).toEqual({ ok: false, error: '请先登录' })
    expect(mocks.legadoGetBookshelfResult).toHaveBeenCalledWith(cfg)

    mocks.legadoGetChapterList.mockResolvedValue([{ name: '第一章', url: '0', index: 0 }])
    await api.legadoGetChapterList(cfg, 'https://x/book1')
    expect(mocks.legadoGetChapterList).toHaveBeenCalledWith(cfg, 'https://x/book1')

    mocks.legadoGetBookContent.mockResolvedValue('正文')
    await api.legadoGetContent(cfg, 'https://x/book1', 3)
    expect(mocks.legadoGetBookContent).toHaveBeenCalledWith(cfg, 'https://x/book1', 3)

    const book = { id: 'r1', type: '阅读', name: '书', path: 'https://x/book1', progress: 2 }
    mocks.legadoSaveBookProgress.mockResolvedValue(true)
    await api.legadoSaveProgress(cfg, book, '第二章')
    expect(mocks.legadoSaveBookProgress).toHaveBeenCalledWith(cfg, book, '第二章')

    mocks.legadoDeleteBook.mockResolvedValue(true)
    await api.legadoDeleteBook(cfg, 'https://x/book1')
    expect(mocks.legadoDeleteBook).toHaveBeenCalledWith(cfg, 'https://x/book1')
  })
})
