import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))
;(globalThis as any).window = { utools: {} }

describe('preload diagnostics', () => {
  it('formatPreloadErrorLine includes ISO timestamp, scope and the stack', async () => {
    const { formatPreloadErrorLine } = await import('../node/preload')
    const line = formatPreloadErrorLine(
      'preload api init',
      new Error('boom'),
      new Date('2026-01-02T03:04:05.000Z'),
    )
    expect(line).toContain('[2026-01-02T03:04:05.000Z]')
    expect(line).toContain('[preload api init]')
    expect(line).toContain('boom')
    expect(line.endsWith('\n')).toBe(true)
  })

  it('recordPreloadError appends to os.tmpdir() log + sets window.__moyuPreloadError', async () => {
    const { recordPreloadError, PRELOAD_ERROR_LOG } = await import('../node/preload')
    expect(PRELOAD_ERROR_LOG).toContain('moyu-reader-v2-preload-error.log')
    const prev = existsSync(PRELOAD_ERROR_LOG) ? readFileSync(PRELOAD_ERROR_LOG, 'utf8') : null
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const msg = recordPreloadError('test scope', new Error('boom-diag'))
      expect(msg).toBe('boom-diag')
      expect((globalThis as any).window.__moyuPreloadError).toBe('boom-diag')
      const text = readFileSync(PRELOAD_ERROR_LOG, 'utf8')
      expect(text).toContain('[test scope]')
      expect(text).toContain('boom-diag')
    } finally {
      spy.mockRestore()
      if (prev === null) unlinkSync(PRELOAD_ERROR_LOG)
      else writeFileSync(PRELOAD_ERROR_LOG, prev, 'utf8')
      delete (globalThis as any).window.__moyuPreloadError
    }
  })

  it('normal mount still sets window.api and installs the uncaughtException handler', async () => {
    await import('../node/preload')
    expect(typeof (globalThis as any).window.api).toBe('object')
    expect((globalThis as any).__moyuPreloadHandlersInstalled).toBe(true)
  })

  it('writeImportErrorLog writes text to the fixed os.tmpdir() log (no caller-supplied name)', async () => {
    const { default: api } = await import('../node/preload')
    const name = 'moyu-reader-v2-import-error.log'
    const file = join(tmpdir(), name)
    const prev = existsSync(file) ? readFileSync(file, 'utf8') : null
    try {
      expect(api.writeImportErrorLog('hello log')).toBe(true)
      expect(readFileSync(file, 'utf8')).toBe('hello log')
    } finally {
      if (prev === null) unlinkSync(file)
      else writeFileSync(file, prev, 'utf8')
    }
  })

  it('App.vue shows a #preload-diag banner when window.api is undefined and listens for runtime errors', () => {
    const src = readFileSync(new URL('../src/main/App.vue', import.meta.url), 'utf8')
    expect(src).toContain('id="preload-diag"')
    expect(src).toContain('preload 未生效：window.api 未定义')
    expect(src).toContain('window.api.parseLocalBook')
    expect(src).toContain("addEventListener('unhandledrejection'")
    expect(src).toContain("addEventListener('error'")
    expect(src).toContain('__moyuPreloadError')
  })
})
