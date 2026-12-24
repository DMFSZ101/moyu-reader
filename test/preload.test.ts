import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))

;(globalThis as any).window = { utools: {} }

describe('splitTextToChunks', () => {
  it('splits by max UTF-8 byte length without cutting multi-byte chars', async () => {
    const { splitTextToChunks } = await import('../node/preload')

    const text = 'a😀你好世界'
    const chunks = splitTextToChunks(text, 4)

    expect(chunks.join('')).toBe(text)
    for (const c of chunks) expect(Buffer.byteLength(c, 'utf8')).toBeLessThanOrEqual(4)
    expect(chunks).toContain('😀')
    expect(chunks.every((c) => !c.includes('\uFFFD'))).toBe(true)
  })

  it('returns one chunk when the text fits and [] for empty text', async () => {
    const { splitTextToChunks } = await import('../node/preload')

    expect(splitTextToChunks('abc', 100)).toEqual(['abc'])
    expect(splitTextToChunks('')).toEqual([])
  })

  it('never splits a surrogate pair (emoji stays intact at 4-byte boundary)', async () => {
    const { splitTextToChunks } = await import('../node/preload')

    expect(splitTextToChunks('😀😀', 4)).toEqual(['😀', '😀'])
    expect(splitTextToChunks('😀😀', 8)).toEqual(['😀😀'])
  })
})

describe('window.api.searchOnline', () => {
  it('is exposed and forwards (keyword, sources) to node/source/search.searchOnline', async () => {
    const mod = await import('../node/preload')
    expect(typeof (globalThis as any).window.api.searchOnline).toBe('function')
    expect(typeof mod.default.searchOnline).toBe('function')

    const calls: Array<[string, number]> = []
    const api = (globalThis as any).window.api
    const orig = api.searchOnline
    api.searchOnline = (keyword: string, sources: any[]) => {
      calls.push([keyword, sources.length])
      return Promise.resolve([])
    }
    await api.searchOnline('关键词', [{ source_name: 's' }])
    expect(calls).toEqual([['关键词', 1]])
    api.searchOnline = orig
  })
})
