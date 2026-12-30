import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { formatImportError, IMPORT_EMPTY_MESSAGE, IMPORT_ERROR_LOG_FILE } from '../src/main/importError'

describe('formatImportError', () => {
  it('formats an Error message as 导入失败：<message>', () => {
    expect(formatImportError(new Error('boom'))).toBe('导入失败：boom')
  })

  it('uses String() for non-Error values and 未知错误 when empty', () => {
    expect(formatImportError('字符串错误')).toBe('导入失败：字符串错误')
    expect(formatImportError(42)).toBe('导入失败：42')
    expect(formatImportError(null)).toBe('导入失败：未知错误')
    expect(formatImportError(new Error(''))).toBe('导入失败：Error')
  })

  it('exposes the 0-imported message', () => {
    expect(IMPORT_EMPTY_MESSAGE).toBe('没有导入成功（0 本）')
  })

  it('exposes the per-file import error log file name', () => {
    expect(IMPORT_ERROR_LOG_FILE).toBe('moyu-reader-v2-import-error.log')
  })
})

describe('ImportButton.vue visible import error state', () => {
  const src = readFileSync(new URL('../src/main/components/ImportButton.vue', import.meta.url), 'utf8')

  it('has an importError ref and a role=alert element near the button', () => {
    expect(src).toContain('const importError = ref')
    expect(src).toContain('class="import-error" role="alert"')
  })

  it('formats showOpenDialog / importLocalPaths exceptions and the 0-imported case', () => {
    expect(src).toContain('importError.value = formatImportError(e)')
    expect(src).toContain('importError.value = IMPORT_EMPTY_MESSAGE')
    expect(src).toContain('imported.length === 0')
  })

  it('asks preload to pick local books (dialog + read live in preload, renderer passes no path)', () => {
    expect(src).toContain('pickLocalBooks')
    expect(src).toContain('window as any).api')
    expect(src).not.toContain('showOpenDialog')
    expect(src).not.toContain('utoolsShowOpenDialog')
  })

  it('appends per-file getLastImportErrors details and writes the temp log via the fixed-name preload method', () => {
    expect(src).toContain('getLastImportErrors')
    expect(src).toContain('writeImportErrorLog')
    expect(src).not.toContain('writeTempLog')
  })
})
