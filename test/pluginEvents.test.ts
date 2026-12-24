import { describe, it, expect, beforeEach, vi } from 'vitest'

const readerMock = vi.hoisted(() => ({
  closeReader: vi.fn(),
  toggleReaderVisible: vi.fn(),
  toggleAutoPage: vi.fn(),
  toggleMoveMode: vi.fn(),
  changePage: vi.fn(),
  changeChapter: vi.fn(),
}))

const importMock = vi.hoisted(() => vi.fn(async (_paths: string[]) => []))

vi.mock('../src/main/readerController', () => readerMock)
vi.mock('../src/main/importer', () => ({ importLocalPaths: importMock }))

import {
  handlePluginEnter,
  installPluginEvents,
  resetPluginEventsForTests,
} from '../src/main/pluginEvents'

let enterHandler: ((a: unknown) => void) | null = null
let utools: any

beforeEach(() => {
  vi.clearAllMocks()
  resetPluginEventsForTests()
  enterHandler = null
  utools = {
    onPluginEnter: vi.fn((cb: any) => {
      enterHandler = cb
    }),
    onPluginOut: vi.fn(),
  }
  ;(globalThis as any).window = { utools }
})

describe('pluginEvents: handlePluginEnter', () => {
  it('files type imports local paths from MatchFile[] payload', () => {
    handlePluginEnter({
      type: 'files',
      payload: [
        { isFile: true, isDirectory: false, name: 'a.txt', path: 'C:\\a.txt' },
        { isFile: true, isDirectory: false, name: 'b.epub', path: 'C:\\b.epub' },
      ],
    })
    expect(importMock).toHaveBeenCalledWith(['C:\\a.txt', 'C:\\b.epub'])
    expect(readerMock.closeReader).not.toHaveBeenCalled()
  })

  it('files type skips directories in MatchFile[] payload', () => {
    handlePluginEnter({
      type: 'files',
      payload: [
        { isFile: false, isDirectory: true, name: 'docs', path: 'C:\\docs' },
        { isFile: true, isDirectory: false, name: 'a.txt', path: 'C:\\a.txt' },
      ],
    })
    expect(importMock).toHaveBeenCalledWith(['C:\\a.txt'])
  })

  it('files type still accepts the legacy string[] payload', () => {
    handlePluginEnter({ type: 'files', payload: ['a.txt', 3, null] })
    expect(importMock).toHaveBeenCalledWith(['a.txt'])
  })

  it('files type ignores malformed entries', () => {
    handlePluginEnter({ type: 'files', payload: [{ isDirectory: false }, { path: 3 }, null, 'b.txt'] })
    expect(importMock).toHaveBeenCalledWith(['b.txt'])
  })

  it('secret-reader is a no-op', () => {
    handlePluginEnter({ code: 'secret-reader', type: 'text', payload: 'read' })
    expect(importMock).not.toHaveBeenCalled()
    expect(readerMock.closeReader).not.toHaveBeenCalled()
  })

  it.each([
    ['close-reader', 'closeReader'],
    ['toggle-reader', 'toggleReaderVisible'],
    ['toggle-auto', 'toggleAutoPage'],
    ['toggle-move', 'toggleMoveMode'],
  ] as const)('%s -> %s', (code, fn) => {
    handlePluginEnter({ code })
    expect((readerMock as any)[fn]).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['my-close', 'closeReader'],
    ['my-toggle', 'toggleReaderVisible'],
    ['my-auto', 'toggleAutoPage'],
    ['my-move', 'toggleMoveMode'],
  ] as const)('moyu-reader-next alias %s -> %s', (code, fn) => {
    handlePluginEnter({ code })
    expect((readerMock as any)[fn]).toHaveBeenCalledTimes(1)
  })

  it('my-page / my-chapter read prev from the text payload, otherwise next', () => {
    handlePluginEnter({ code: 'my-page', type: 'text', payload: 'myread-prev-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('prev')
    handlePluginEnter({ code: 'my-page', type: 'text', payload: 'myread-next-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('next')
    handlePluginEnter({ code: 'my-chapter', type: 'text', payload: 'myread-prev-chapter' })
    expect(readerMock.changeChapter).toHaveBeenLastCalledWith('prev')
    handlePluginEnter({ code: 'my-chapter', type: 'text', payload: 'myread-next-chapter' })
    expect(readerMock.changeChapter).toHaveBeenLastCalledWith('next')
  })

  it('change-page reads prev from the text payload, otherwise next', () => {
    handlePluginEnter({ code: 'change-page', payload: 'secret-reader-prev-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('prev')
    handlePluginEnter({ code: 'change-page', payload: 'secret-reader-next-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('next')
    handlePluginEnter({ code: 'change-page', payload: '上一页' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('prev')
    handlePluginEnter({ code: 'change-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('next')
  })

  it('change-chapter reads prev from the text payload, otherwise next', () => {
    handlePluginEnter({ code: 'change-chapter', payload: 'secret-reader-prev-chapter' })
    expect(readerMock.changeChapter).toHaveBeenLastCalledWith('prev')
    handlePluginEnter({ code: 'change-chapter', payload: 'secret-reader-next-chapter' })
    expect(readerMock.changeChapter).toHaveBeenLastCalledWith('next')
    handlePluginEnter({ code: 'change-chapter', payload: '上一章' })
    expect(readerMock.changeChapter).toHaveBeenLastCalledWith('prev')
  })

  it('ignores undocumented action.cmd / action.value fields', () => {
    handlePluginEnter({ code: 'change-page', cmd: 'secret-reader-prev-page', value: 'secret-reader-prev-page' })
    expect(readerMock.changePage).toHaveBeenLastCalledWith('next')
  })

  it('unknown code is ignored and non-object actions do not throw', () => {
    expect(() => handlePluginEnter(null)).not.toThrow()
    expect(() => handlePluginEnter('x')).not.toThrow()
    expect(() => handlePluginEnter({ code: 'wat' })).not.toThrow()
  })
})

describe('pluginEvents: installPluginEvents', () => {
  it('registers onPluginEnter once and dispatches to handlePluginEnter', () => {
    installPluginEvents()
    installPluginEvents()
    expect(utools.onPluginEnter).toHaveBeenCalledTimes(1)
    expect(utools.onPluginOut).toHaveBeenCalledTimes(1)
    enterHandler!({ code: 'close-reader' })
    expect(readerMock.closeReader).toHaveBeenCalledTimes(1)
  })
})
