import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUILTIN_SOURCE_COUNT, cloneBuiltinSources } from '../src/main/builtinSources'
import { isValidBookSource, mergeSources, normalizeSources } from '../src/main/sourceStore'

const snapshot = JSON.parse(
  readFileSync(new URL('../src/main/data/builtin-sources.json', import.meta.url), 'utf8'),
) as unknown[]

describe('builtin book-source snapshot', () => {
  it('ships the 78-entry snapshot (raw JSON)', () => {
    expect(Array.isArray(snapshot)).toBe(true)
    expect(snapshot).toHaveLength(78)
    expect(BUILTIN_SOURCE_COUNT).toBe(78)
  })

  it('all 78 entries pass isValidBookSource and survive normalizeSources', () => {
    expect(snapshot.every(isValidBookSource)).toBe(true)
    expect(normalizeSources(snapshot)).toHaveLength(78)
  })

  it('merging the builtin snapshot into an empty source list yields 78 sources', () => {
    const merged = mergeSources([], normalizeSources(snapshot))
    expect(merged.added).toBe(78)
    expect(merged.updated).toBe(0)
    expect(merged.sources).toHaveLength(78)
  })

  it('cloneBuiltinSources returns a fresh copy with 78 valid sources', () => {
    const a = cloneBuiltinSources()
    const b = cloneBuiltinSources()
    expect(a).toHaveLength(78)
    expect(a).not.toBe(b)
    expect(a[0]).not.toBe(b[0])
    expect(normalizeSources(a)).toHaveLength(78)
  })
})

describe('SourceManagerDialog: 载入内置书源 wiring', () => {
  const dialogSrc = readFileSync(
    new URL('../src/main/components/dialogs/SourceManagerDialog.vue', import.meta.url),
    'utf8',
  )

  it('loadBuiltin merges the builtin snapshot via sourceStore and updates the list', () => {
    expect(dialogSrc).toContain('cloneBuiltinSources()')
    expect(dialogSrc).toContain('normalizeSources(')
    expect(dialogSrc).toContain('mergeSources(')
    expect(dialogSrc).toContain('saveSources(')
    expect(dialogSrc).toContain('reload()')
    expect(dialogSrc).toContain('已载入内置书源')
    expect(dialogSrc).not.toContain('尚未随包提供')
  })
})
