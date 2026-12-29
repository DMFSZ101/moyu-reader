import { beforeEach, describe, expect, it } from 'vitest'
import type { BookSource } from '../src/shared/source-types'
import {
  collectSourceScripts,
  sourceNeedsScriptConsent,
  sourceScriptFingerprint,
  isSourceScriptConfirmed,
  isSourceScriptAllowed,
  approveSourceScripts,
  getSourceScriptConsentList,
  SOURCE_SCRIPT_CONSENT_KEY,
} from '../src/shared/sourceScripts'
import { getSources, getUsableSources, importSourceFromTextOrUrl, saveSources } from '../src/main/sourceStore'

const store = new Map<string, any>()
;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  },
}

function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    book_name: '.book h1',
    book_menu: '.menu a',
    chapter_content: '#content',
    search_url: 'https://example.com/search?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    ...over,
  }
}

beforeEach(() => {
  store.clear()
})

describe('sourceScripts: collect executable script fields', () => {
  it('collects book_id_parse / book_menu_next_url / has_next / next_url / <js> / legado_js', () => {
    const s = makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', book_id_parse: "return book_id.split('_')[1]" },
      book_menu_next_url: "$('a.next').attr('href')",
      has_next: 'result.data.next',
      next_url: 'result.data.nextUrl',
      search_url: 'https://example.com/search?q=<js>1+1<js>',
      legado_js: 'async function search() { return [] }',
    } as any)
    const fields = collectSourceScripts(s).map((p) => p.field)
    expect(fields).toContain('search_result.book_id_parse')
    expect(fields).toContain('book_menu_next_url')
    expect(fields).toContain('has_next')
    expect(fields).toContain('next_url')
    expect(fields).toContain('search_url')
    expect(fields).toContain('legado_js')
    expect(sourceNeedsScriptConsent(s)).toBe(true)
  })

  it('plain rule source has no scripts', () => {
    expect(collectSourceScripts(makeSource())).toEqual([])
    expect(sourceNeedsScriptConsent(makeSource())).toBe(false)
    expect(isSourceScriptAllowed(makeSource())).toBe(true)
  })
})

describe('sourceScripts: consent gate', () => {
  it('unconfirmed script source is not usable; after approval it is', () => {
    const s = makeSource({ book_menu_next_url: "$('a.next').attr('href')" })
    saveSources([s])
    expect(getUsableSources()).toHaveLength(0)
    expect(isSourceScriptAllowed(s)).toBe(false)
    approveSourceScripts([s])
    expect(getUsableSources()).toHaveLength(1)
    expect(isSourceScriptConfirmed(s)).toBe(true)
    expect(getSourceScriptConsentList()).toContain(sourceScriptFingerprint(s))
    expect(store.get(SOURCE_SCRIPT_CONSENT_KEY)).toBeTruthy()
  })

  it('changing the source URL also invalidates old consent (URL + script fingerprint)', () => {
    const a = makeSource({ has_next: 'result.data.next' })
    const b = makeSource({ has_next: 'result.data.next', source_url: 'https://another.example/' })
    approveSourceScripts([a])
    expect(isSourceScriptConfirmed(a)).toBe(true)
    expect(isSourceScriptConfirmed(b)).toBe(false)
    expect(sourceScriptFingerprint(a)).not.toBe(sourceScriptFingerprint(b))
  })

  it('changing the script text invalidates old consent (fingerprint changes)', () => {
    const a = makeSource({ has_next: 'result.data.next' })
    const b = makeSource({ has_next: 'result.data.more' })
    approveSourceScripts([a])
    expect(isSourceScriptConfirmed(a)).toBe(true)
    expect(isSourceScriptConfirmed(b)).toBe(false)
    expect(sourceScriptFingerprint(a)).not.toBe(sourceScriptFingerprint(b))
  })

  it('importing a script source throws SOURCE_SCRIPT_CONFIRM_REQUIRED until allowScripts', async () => {
    const s = makeSource({ book_menu_next_url: 'null' })
    await expect(importSourceFromTextOrUrl(JSON.stringify([s]))).rejects.toMatchObject({
      code: 'SOURCE_SCRIPT_CONFIRM_REQUIRED',
    })
    expect(getSources()).toHaveLength(0)
    const r = await importSourceFromTextOrUrl(JSON.stringify([s]), { allowScripts: true })
    expect(r.added).toBe(1)
    expect(getUsableSources()).toHaveLength(1)
  })

  it('plain source import needs no consent', async () => {
    const r = await importSourceFromTextOrUrl(JSON.stringify([makeSource()]))
    expect(r.added).toBe(1)
    expect(getUsableSources()).toHaveLength(1)
  })
})
