import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  fetchOnlineInfo: vi.fn(),
  clearMenuCache: vi.fn(),
  fetchOnlineChapter: vi.fn(),
  fetchOnlineMenus: vi.fn(),
  httpGet: vi.fn(),
}))

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))
vi.mock('../node/source/index', () => ({
  fetchOnlineInfo: mocks.fetchOnlineInfo,
  clearMenuCache: mocks.clearMenuCache,
}))
vi.mock('../node/source/content', () => ({ fetchOnlineChapter: mocks.fetchOnlineChapter }))
vi.mock('../node/source/menus', () => ({ fetchOnlineMenus: mocks.fetchOnlineMenus }))
vi.mock('../node/source/http', () => ({ httpGet: mocks.httpGet }))

let utoolsMock: any
const sharedWindow: any = { utools: {}, dispatchEvent: vi.fn(), addEventListener: vi.fn() }
;(globalThis as any).window = sharedWindow

function setWindow(utools: any): void {
  utoolsMock = utools
  // 保持同一个 window 对象（preload 在 import 时把 window.api 挂在这个对象上）
  sharedWindow.utools = utools
  sharedWindow.dispatchEvent = vi.fn()
  sharedWindow.addEventListener = vi.fn()
}

async function loadApi(): Promise<any> {
  await import('../node/preload')
  return (globalThis as any).window.api
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset()
  utoolsMock = {
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
    onPluginEnter: vi.fn(),
    dbStorage: { getItem: vi.fn() },
  }
  setWindow(utoolsMock)
})

describe('window.api: 在线阅读 bridge', () => {
  it('exposes the online/reader APIs and no generic file/network fetch methods', async () => {
    const api = await loadApi()
    for (const name of [
      'fetchOnlineInfo',
      'fetchOnlineChapter',
      'fetchOnlineMenus',
      'clearMenuCache',
      'pickLocalBooks',
      'parseLocalBook',
      'saveTextFile',
      'pickExportDirectory',
      'saveTextFileInExportDir',
      'writeImportErrorLog',
      'testBookSource',
      'importSourceFromUrl',
      'loadLegadoSources',
    ]) {
      expect(typeof api[name]).toBe('function')
    }
    // 审核整改：不再向渲染层暴露通用文件 / 任意 URL 抓取
    for (const name of ['httpGet', 'getImageData', 'getImageUrl', 'writeFile', 'writeTempLog', 'fileExists', 'getFileMd5']) {
      expect(api[name]).toBeUndefined()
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

  it('clearMenuCache clears the shared global menu memo (dispatcher does not import the whole reader bundle)', async () => {
    ;(globalThis as any).__moyuMenuMemo = new Map<string, unknown>([['x', []]])
    const api = await loadApi()
    api.clearMenuCache()
    expect((globalThis as any).__moyuMenuMemo.size).toBe(0)
  })
})

describe('window.api: 本地文件均通过 preload 对话框 / 白名单', () => {
  it('parseLocalBook rejects any path not picked in the preload dialog or uTools file entry', async () => {
    const api = await loadApi()
    const res = await api.parseLocalBook('C:/Windows/win.ini')
    expect(res.ok).toBe(false)
    expect(String(res.error)).toContain('未授权')
  })

  it('pickLocalBooks opens the dialog in preload, parses picked files, returns md5, and allows re-parse of that path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moyu-pick-'))
    try {
      const file = join(dir, 'demo.txt')
      writeFileSync(file, '第一章\n你好世界', 'utf8')
      utoolsMock.showOpenDialog.mockReturnValue([file])
      const api = await loadApi()

      const picked = await api.pickLocalBooks()
      expect(utoolsMock.showOpenDialog).toHaveBeenCalledWith(
        expect.objectContaining({ properties: ['openFile', 'multiSelections'] }),
      )
      expect(picked.ok).toBe(true)
      expect(picked.canceled).toBe(false)
      expect(picked.files).toHaveLength(1)
      expect(picked.files[0].path).toBe(file)
      expect(picked.files[0].result.ok).toBe(true)
      expect(picked.files[0].result.text).toContain('你好世界')
      expect(picked.files[0].md5).toBe(createHash('md5').update(readFileSync(file)).digest('hex'))

      // 对话框本次选中的路径在允许列表里 → 可通过 parseLocalBook 再次解析
      const again = await api.parseLocalBook(file)
      expect(again.ok).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('pickLocalBooks reports canceled when the dialog returns undefined', async () => {
    utoolsMock.showOpenDialog.mockReturnValue(undefined)
    const api = await loadApi()
    const picked = await api.pickLocalBooks()
    expect(picked).toEqual({ ok: true, canceled: true, files: [] })
  })

  it('saveTextFile opens showSaveDialog itself and writes to the picked path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moyu-save-'))
    try {
      const out = join(dir, 'out.txt')
      utoolsMock.showSaveDialog.mockReturnValue(out)
      const api = await loadApi()
      const res = await api.saveTextFile('你好, text', { title: '导出', defaultName: '墨玉书单.txt', kind: 'txt' })
      expect(res.ok).toBe(true)
      expect(res.path).toBe(out)
      expect(readFileSync(out, 'utf8')).toBe('你好, text')
      expect(utoolsMock.showSaveDialog).toHaveBeenCalledWith(
        expect.objectContaining({ defaultPath: '墨玉书单.txt' }),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('saveTextFile reports canceled when showSaveDialog returns undefined and writes nothing', async () => {
    utoolsMock.showSaveDialog.mockReturnValue(undefined)
    const api = await loadApi()
    const res = await api.saveTextFile('x', { defaultName: 'a.txt' })
    expect(res.canceled).toBe(true)
    expect(res.ok).toBe(false)
  })

  it('pickExportDirectory + saveTextFileInExportDir write only inside the picked directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moyu-outdir-'))
    try {
      const api = await loadApi()
      const before = await api.saveTextFileInExportDir('a.txt', 'x')
      expect(before.ok).toBe(false)
      expect(String(before.error)).toContain('目录')

      utoolsMock.showOpenDialog.mockReturnValue([dir])
      const picked = await api.pickExportDirectory()
      expect(picked).toBe(dir)

      const ok = await api.saveTextFileInExportDir('测试书.txt', '正文')
      expect(ok.ok).toBe(true)
      expect(readFileSync(join(dir, '测试书.txt'), 'utf8')).toBe('正文')

      const bad = await api.saveTextFileInExportDir('../evil.txt', 'x')
      expect(bad.ok).toBe(false)
      expect(existsSync(join(dir, '..', 'evil.txt'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writeImportErrorLog writes a fixed file name under os.tmpdir()', async () => {
    const api = await loadApi()
    const file = join(tmpdir(), 'moyu-reader-v2-import-error.log')
    const prev = existsSync(file) ? readFileSync(file, 'utf8') : null
    try {
      expect(api.writeImportErrorLog('hello log')).toBe(true)
      expect(readFileSync(file, 'utf8')).toBe('hello log')
    } finally {
      if (prev === null) rmSync(file, { force: true })
      else writeFileSync(file, prev, 'utf8')
    }
  })
})

describe('window.api: 书源网络能力（仅书源用途）', () => {
  it('testBookSource only fetches the source_url of an imported source', async () => {
    utoolsMock.dbStorage.getItem.mockReturnValue([{ source_name: '示例源', source_url: 'https://example.com/' }])
    mocks.httpGet.mockResolvedValue({ ok: true, status: 200, text: 'ok', finalUrl: 'https://example.com/' })
    const api = await loadApi()
    const res = await api.testBookSource('示例源')
    expect(res.ok).toBe(true)
    expect(mocks.httpGet).toHaveBeenCalledWith('https://example.com/', { timeout: 8000 })

    const unknown = await api.testBookSource('不存在的源')
    expect(unknown.ok).toBe(false)
    expect(mocks.httpGet).toHaveBeenCalledTimes(1)
  })

  it('importSourceFromUrl only accepts public http(s) URLs returning a JSON array', async () => {
    const api = await loadApi()
    mocks.httpGet.mockResolvedValue({ ok: true, status: 200, text: '[{"source_name":"x"}]', finalUrl: '' })
    const ok = await api.importSourceFromUrl('https://example.com/sources.json')
    expect(ok.ok).toBe(true)
    expect(ok.sources).toEqual([{ source_name: 'x' }])

    mocks.httpGet.mockClear()
    const badScheme = await api.importSourceFromUrl('file:///etc/passwd')
    expect(badScheme.ok).toBe(false)
    expect(mocks.httpGet).not.toHaveBeenCalled()

    mocks.httpGet.mockResolvedValue({ ok: true, status: 200, text: 'not json', finalUrl: '' })
    const notArray = await api.importSourceFromUrl('https://example.com/a.txt')
    expect(notArray.ok).toBe(false)
  })

  it('loadLegadoSources opens a directory dialog in preload and records script path + sha256', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moyu-legado-'))
    try {
      const script = '// @name 本地脚本源\n// @url https://example.com/\nasync function search(k, p) { return [] }\n'
      writeFileSync(join(dir, 'demo.js'), script, 'utf8')
      utoolsMock.showOpenDialog.mockReturnValue([dir])
      const api = await loadApi()
      const res = await api.loadLegadoSources()
      expect(res.ok).toBe(true)
      expect(res.sources).toHaveLength(1)
      const s = res.sources[0]
      expect(s.source_name).toBe('本地脚本源')
      expect(s.legado_js_path).toBe(join(dir, 'demo.js'))
      expect(s.legado_js_hash).toBe(createHash('sha256').update(script).digest('hex'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('loadLegadoSources returns canceled when the directory dialog is dismissed', async () => {
    utoolsMock.showOpenDialog.mockReturnValue(undefined)
    const api = await loadApi()
    const res = await api.loadLegadoSources()
    expect(res.ok).toBe(true)
    expect(res.canceled).toBe(true)
    expect(res.sources).toEqual([])
  })
})

describe('window.api: 本地书解析走 worker_threads（不阻塞主线程）', () => {
  it('pickLocalBooks resolves a picked txt file (worker path in dist, main-thread fallback in vitest)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moyu-pick-worker-'))
    try {
      const file = join(dir, 'big.txt')
      writeFileSync(file, '第一章\n' + '正文'.repeat(500), 'utf8')
      utoolsMock.showOpenDialog.mockReturnValue([file])
      const api = await loadApi()
      const picked = await api.pickLocalBooks()
      expect(picked.ok).toBe(true)
      expect(picked.files[0].result.ok).toBe(true)
      expect(String((picked.files[0].result as any).text)).toContain('第一章')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('buildExportText concatenates chapters (worker path in dist)', async () => {
    const api = await loadApi()
    const text = await api.buildExportText([
      { title: '第一章', content: '正文一' },
      { title: '第二章', content: '正文二' },
    ])
    expect(text).toBe('第一章\n正文一\n\n第二章\n正文二')
  })
})
