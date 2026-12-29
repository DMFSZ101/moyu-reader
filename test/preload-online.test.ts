import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  fetchOnlineInfo: vi.fn(),
  clearMenuCache: vi.fn(),
  fetchOnlineChapter: vi.fn(),
  fetchOnlineMenus: vi.fn(),
  httpGet: vi.fn(),
  httpGetBuffer: vi.fn(),
}))

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))
vi.mock('../node/source/index', () => ({
  fetchOnlineInfo: mocks.fetchOnlineInfo,
  clearMenuCache: mocks.clearMenuCache,
}))
vi.mock('../node/source/content', () => ({ fetchOnlineChapter: mocks.fetchOnlineChapter }))
vi.mock('../node/source/menus', () => ({ fetchOnlineMenus: mocks.fetchOnlineMenus }))
vi.mock('../node/source/http', () => ({ httpGet: mocks.httpGet, httpGetBuffer: mocks.httpGetBuffer }))

;(globalThis as any).window = { utools: {} }

async function loadApi(): Promise<any> {
  await import('../node/preload')
  return (globalThis as any).window.api
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset()
})

describe('window.api: 在线阅读 bridge', () => {
  it('exposes fetchOnlineInfo / fetchOnlineChapter / getImageData / httpGet / fetchOnlineMenus / clearMenuCache', async () => {
    const api = await loadApi()
    for (const name of ['fetchOnlineInfo', 'fetchOnlineChapter', 'getImageData', 'httpGet', 'fetchOnlineMenus', 'clearMenuCache']) {
      expect(typeof api[name]).toBe('function')
    }
  })

  it('fetchOnlineInfo(book, needMenu) forwards to node/source/index.fetchOnlineInfo', async () => {
    const api = await loadApi()
    mocks.fetchOnlineInfo.mockResolvedValue({ menus: [], curContent: 'x' })
    const book = { id: 'b1', type: '在线' }
    const res = await api.fetchOnlineInfo(book, true)
    expect(mocks.fetchOnlineInfo).toHaveBeenCalledWith(book, true)
    expect(res).toEqual({ menus: [], curContent: 'x' })
  })

  it('fetchOnlineInfo forwards the optional neighbors option', async () => {
    const api = await loadApi()
    mocks.fetchOnlineInfo.mockResolvedValue({ menus: [], curContent: 'x' })
    const book = { id: 'b1', type: '在线' }
    await api.fetchOnlineInfo(book, true, { neighbors: false })
    expect(mocks.fetchOnlineInfo).toHaveBeenCalledWith(book, true, { neighbors: false })
  })

  it('fetchOnlineChapter(book, index) forwards to node/source/content.fetchOnlineChapter', async () => {
    const api = await loadApi()
    mocks.fetchOnlineChapter.mockResolvedValue({ title: 't', content: 'c' })
    expect(await api.fetchOnlineChapter({ id: 'b1' }, 2)).toEqual({ title: 't', content: 'c' })
    expect(mocks.fetchOnlineChapter).toHaveBeenCalledWith({ id: 'b1' }, 2)
  })

  it('fetchOnlineChapter(book, index, menus) passes menus through (skips a TOC refetch)', async () => {
    const api = await loadApi()
    mocks.fetchOnlineChapter.mockResolvedValue({ title: 't', content: 'c' })
    const menus = [{ name: '第一章', url: 'https://x/1', index: 0 }]
    expect(await api.fetchOnlineChapter({ id: 'b1' }, 0, menus)).toEqual({ title: 't', content: 'c' })
    expect(mocks.fetchOnlineChapter).toHaveBeenCalledWith({ id: 'b1' }, 0, { menus })
  })

  it('httpGet returns the text on success and throws on non-2xx', async () => {
    const api = await loadApi()
    mocks.httpGet.mockResolvedValue({ ok: true, status: 200, text: 'hello', finalUrl: 'https://x' })
    expect(await api.httpGet('https://x')).toBe('hello')

    mocks.httpGet.mockResolvedValue({ ok: false, status: 404, text: '', finalUrl: 'https://x' })
    await expect(api.httpGet('https://x')).rejects.toThrow('404')
  })

  it('httpGet passes a timeout option when provided', async () => {
    const api = await loadApi()
    mocks.httpGet.mockResolvedValue({ ok: true, status: 200, text: '', finalUrl: '' })
    await api.httpGet('https://x', 1234)
    expect(mocks.httpGet).toHaveBeenCalledWith('https://x', { timeout: 1234 })
  })

  it('getImageData returns a number[] for ok responses and null otherwise', async () => {
    const api = await loadApi()
    mocks.httpGetBuffer.mockResolvedValue({ ok: true, status: 200, buf: Buffer.from([1, 2, 3]), finalUrl: '' })
    expect(await api.getImageData('https://x/img.png')).toEqual([1, 2, 3])

    mocks.httpGetBuffer.mockResolvedValue({ ok: false, status: 404, buf: Buffer.alloc(0), finalUrl: '' })
    expect(await api.getImageData('https://x/img.png')).toBeNull()

    mocks.httpGetBuffer.mockRejectedValue(new Error('net'))
    expect(await api.getImageData('https://x/img.png')).toBeNull()
  })

  it('clearMenuCache clears the shared global menu memo (dispatcher does not import the whole reader bundle)', async () => {
    ;(globalThis as any).__moyuMenuMemo = new Map<string, unknown>([['x', []]])
    const api = await loadApi()
    api.clearMenuCache()
    expect((globalThis as any).__moyuMenuMemo.size).toBe(0)
  })

  it('writeFile writes utf8 text to disk (exportTxt uses it)', async () => {
    const api = await loadApi()
    const dir = mkdtempSync(join(tmpdir(), 'moyu-preload-write-'))
    try {
      const file = join(dir, 'out.txt')
      expect(api.writeFile(file, '你好, text')).toBe(true)
      expect(readFileSync(file, 'utf8')).toBe('你好, text')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
