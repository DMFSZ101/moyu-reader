import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Book } from '../src/shared/types'
import { MOYU_TOOL_DEFS, MOYU_TOOL_NAMES, moyuAiTools } from '../src/shared/ai-tools-schema'
import { createMoyuToolHandlers } from '../node/ai-tools'
import { buildAiCallOptions, DEFAULT_AI_SETTINGS, normalizeAiSettings } from '../src/main/readerAi'
import { loadAiModels, modelOptionLabel, normalizeAiModels } from '../src/main/aiModels'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')) as any

const B1_TEXT = '第一章 开端\n你好世界，这是本地正文。\n第二章 转折\n世界很大，你好读者。\n'
const localBook: Book = { id: 'b1', type: 'txt', name: '本地书', author: '作者甲', kind: '玄幻', path: 'reader/b1/content0', progress: 0, textLength: B1_TEXT.length, lastReadAt: 10 }
const onlineBook: Book = {
  id: 'b2',
  type: '在线',
  name: '在线书',
  path: 'https://example.test/book',
  progress: 1,
  chapterCount: 2,
  lastReadAt: 20,
  onlineSync: { newChapters: 1 },
}

function makeDeps(cache: Record<string, string> = {}) {
  const utools = {
    db: {
      allDocs: (prefix: string) => (prefix === 'reader/book/' ? [{ _id: 'reader/book/b1', value: localBook }, { _id: 'reader/book/b2', value: onlineBook }] : []),
      getAttachment: (p: string) => (p === 'reader/b1/content0' ? new Uint8Array(Buffer.from(B1_TEXT, 'utf8')) : null),
    },
  }
  return {
    utools,
    cacheGet: (ns: string, key: string) => cache[`${ns}:${key}`] ?? null,
  }
}

const defaultCache: Record<string, string> = {
  'batch:b2:index': JSON.stringify([1]),
  'batch:b2:1': JSON.stringify({ index: 1, title: '第二话', content: '在线缓存正文' }),
}

describe('ai-tools: MCP/Function Calling read-only handlers', () => {
  const { handlers } = createMoyuToolHandlers(makeDeps(defaultCache))

  it('moyu_get_bookshelf: returns summaries sorted by lastReadAt with limit, no paths', () => {
    const res: any = handlers.moyu_get_bookshelf({ limit: 1 })
    expect(res.ok).toBe(true)
    expect(res.total).toBe(2)
    expect(res.books).toHaveLength(1)
    expect(res.books[0]).toMatchObject({ id: 'b2', name: '在线书', type: '在线', progressPercent: 50, newChapters: 1, hasUpdate: true })
    expect(JSON.stringify(res)).not.toContain('reader/b1')
    expect(JSON.stringify(res)).not.toContain('https://example.test')
    expect(res.books[0].path).toBeUndefined()
    const all: any = handlers.moyu_get_bookshelf({})
    expect(all.books.map((b: any) => b.id)).toEqual(['b2', 'b1'])
    expect(JSON.parse(JSON.stringify(all))).toEqual(all)
  })

  it('moyu_get_bookshelf rejects invalid limit / unknown params', () => {
    expect(() => handlers.moyu_get_bookshelf({ limit: 0 })).toThrow(/limit/)
    expect(() => handlers.moyu_get_bookshelf({ limit: 51 })).toThrow(/limit/)
    expect(() => handlers.moyu_get_bookshelf({ limit: 1.5 })).toThrow(/limit/)
    expect(() => handlers.moyu_get_bookshelf({ path: '/etc/passwd' })).toThrow(/不支持/)
    expect(() => handlers.moyu_get_bookshelf('x')).toThrow(/对象/)
  })

  it('moyu_get_reading_progress: one book / most recent / not found', () => {
    const one: any = handlers.moyu_get_reading_progress({ bookId: 'b1' })
    expect(one).toMatchObject({ ok: true, book: { id: 'b1', name: '本地书', progressPercent: 0 } })
    const current: any = handlers.moyu_get_reading_progress({})
    expect(current.ok).toBe(true)
    expect(current.current.id).toBe('b2')
    expect(current.recent.map((b: any) => b.id)).toEqual(['b2', 'b1'])
    expect(handlers.moyu_get_reading_progress({ bookId: 'nope' })).toEqual({ ok: false, error: '未找到书籍' })
    expect(() => handlers.moyu_get_reading_progress({ bookId: '' })).toThrow(/bookId/)
    expect(() => handlers.moyu_get_reading_progress({ bookId: 'x'.repeat(200) })).toThrow(/bookId/)
  })

  it('moyu_search_books: metadata + local full-text content hits with snippets & chapter info', () => {
    const content: any = handlers.moyu_search_books({ query: '世界' })
    expect(content.ok).toBe(true)
    expect(content.results.some((r: any) => r.source === 'content' && r.bookId === 'b1')).toBe(true)
    const hit = content.results.find((r: any) => r.source === 'content')
    expect(hit.snippet).toContain('世界')
    expect(hit.chapterIndex).toBeGreaterThanOrEqual(0)
    expect(hit.chapterTitle).toMatch(/^第/)

    const meta: any = handlers.moyu_search_books({ query: '在线' })
    expect(meta.results.every((r: any) => r.source === 'metadata')).toBe(true)
    expect(meta.results[0]).toMatchObject({ bookId: 'b2', bookName: '在线书', source: 'metadata' })

    const none: any = handlers.moyu_search_books({ query: '不存在的词' })
    expect(none.results).toEqual([])
    expect(none.total).toBe(0)
    expect(() => handlers.moyu_search_books({ query: '' })).toThrow(/query/)
    expect(() => handlers.moyu_search_books({ query: 'x', limit: 31 })).toThrow(/limit/)
  })

  it('moyu_get_chapter_text: local default progress chapter + explicit chapter, with chapter count', () => {
    const first: any = handlers.moyu_get_chapter_text({ bookId: 'b1' })
    expect(first).toMatchObject({ ok: true, available: true, bookId: 'b1', chapterIndex: 0, chapterTitle: '第一章 开端', chapterCount: 2, truncated: false })
    expect(first.text).toContain('你好世界')
    expect(first.text).not.toContain('世界很大')
    const second: any = handlers.moyu_get_chapter_text({ bookId: 'b1', chapterIndex: 1 })
    expect(second.chapterTitle).toBe('第二章 转折')
    expect(second.text).toContain('世界很大')
    expect(handlers.moyu_get_chapter_text({ bookId: 'b1', chapterIndex: 99 })).toMatchObject({ ok: false })
    expect(() => handlers.moyu_get_chapter_text({})).toThrow(/bookId/)
    expect(() => handlers.moyu_get_chapter_text({ bookId: 'b1', chapterIndex: -1 })).toThrow(/chapterIndex/)
    expect(handlers.moyu_get_chapter_text({ bookId: 'nope' })).toEqual({ ok: false, error: '未找到书籍' })
  })

  it('moyu_get_chapter_text: online uses local batch cache or returns available:false without network', () => {
    const cached: any = handlers.moyu_get_chapter_text({ bookId: 'b2' })
    expect(cached).toMatchObject({ ok: true, available: true, chapterIndex: 1, chapterTitle: '第二话', text: '在线缓存正文', truncated: false })
    const uncached: any = handlers.moyu_get_chapter_text({ bookId: 'b2', chapterIndex: 0 })
    expect(uncached).toMatchObject({ ok: true, available: false, chapterIndex: 0 })
    expect(uncached.reason).toContain('尚未在本地缓存')
  })

  it('truncates long local chapter text to 20000 chars', async () => {
    const longText = '第一章 长章\n' + '甲'.repeat(25000)
    const deps = makeDeps()
    deps.utools.db.getAttachment = (p: string) => (p === 'reader/b1/content0' ? new Uint8Array(Buffer.from(longText, 'utf8')) : null)
    const h = createMoyuToolHandlers(deps).handlers
    const res: any = h.moyu_get_chapter_text({ bookId: 'b1' })
    expect(res.truncated).toBe(true)
    expect(res.text.length).toBe(20000)
  })
})

describe('ai-tools: schema and manifest consistency', () => {
  it('plugin.json tools declare exactly the four runtime tools with valid description/inputSchema', () => {
    const declared = Object.keys(manifest.tools || {}).sort()
    expect(declared).toEqual([...MOYU_TOOL_NAMES].sort())
    expect(declared).toEqual(['moyu_get_bookshelf', 'moyu_get_chapter_text', 'moyu_get_reading_progress', 'moyu_search_books'])
    for (const def of MOYU_TOOL_DEFS) {
      const t = manifest.tools[def.name]
      expect(t.description).toBe(def.description)
      expect(t.inputSchema).toEqual(def.inputSchema)
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(JSON.parse(JSON.stringify(moyuAiTools().find((x) => x.function.name === def.name)))).toEqual({
        type: 'function',
        function: { name: def.name, description: def.description, parameters: def.inputSchema },
      })
    }
  })

  it('output samples are JSON-serializable and satisfy required outputSchema keys', () => {
    const { handlers } = createMoyuToolHandlers(makeDeps(defaultCache))
    const samples: Record<string, any[]> = {
      moyu_get_bookshelf: [handlers.moyu_get_bookshelf({})],
      moyu_get_reading_progress: [handlers.moyu_get_reading_progress({}), handlers.moyu_get_reading_progress({ bookId: 'b1' })],
      moyu_search_books: [handlers.moyu_search_books({ query: '世界' })],
      moyu_get_chapter_text: [handlers.moyu_get_chapter_text({ bookId: 'b1' }), handlers.moyu_get_chapter_text({ bookId: 'b2', chapterIndex: 0 })],
    }
    for (const def of MOYU_TOOL_DEFS) {
      for (const sample of samples[def.name]) {
        expect(JSON.parse(JSON.stringify(sample))).toEqual(sample)
        for (const k of def.outputSchema.required || []) expect(sample).toHaveProperty(k)
      }
    }
  })
})

describe('AI settings: buildAiCallOptions + models', () => {
  it('defaults to model omitted, reasoning_effort none, no tools', () => {
    const opts = buildAiCallOptions(DEFAULT_AI_SETTINGS, [{ role: 'user', content: 'hi' }], { tools: moyuAiTools() })
    expect(opts).toEqual({ messages: [{ role: 'user', content: 'hi' }], reasoning_effort: 'none' })
    expect(opts.tools).toBeUndefined()
    expect(opts.model).toBeUndefined()
  })

  it('thinking mode omits reasoning_effort and passes selected model', () => {
    const s = { ...DEFAULT_AI_SETTINGS, model: 'model-x', thinking: true }
    const opts = buildAiCallOptions(s, [])
    expect(opts.model).toBe('model-x')
    expect('reasoning_effort' in opts).toBe(false)
    expect('tools' in opts).toBe(false)
  })

  it('allowTools only passes tools when allowed AND provided', () => {
    const tools = moyuAiTools()
    expect(buildAiCallOptions({ ...DEFAULT_AI_SETTINGS, allowTools: true }, [], { tools }).tools).toEqual(tools)
    expect(buildAiCallOptions({ ...DEFAULT_AI_SETTINGS, allowTools: true }, []).tools).toBeUndefined()
    expect(buildAiCallOptions({ ...DEFAULT_AI_SETTINGS, allowTools: false }, [], { tools }).tools).toBeUndefined()
  })

  it('normalizeAiModels filters junk, dedupes, caps and preserves cost/vision', () => {
    const models = normalizeAiModels([
      { id: 'm1', label: '模型一', icon: 'i', cost: 2, vision: true },
      { id: 'm1', label: '重复' },
      { id: '', label: 'x' },
      null,
      { id: 'm2', cost: -1, vision: 'yes' },
    ])
    expect(models).toEqual([
      { id: 'm1', label: '模型一', icon: 'i', cost: 2, vision: true },
      { id: 'm2', label: 'm2', icon: '' },
    ])
    expect(modelOptionLabel(models[0])).toContain('消耗 2')
    expect(modelOptionLabel(models[0])).toContain('视觉')
    expect(modelOptionLabel(models[1])).toBe('m2')
    expect(normalizeAiModels(Array.from({ length: 100 }, (_, i) => ({ id: 'm' + i }))).length).toBeLessThanOrEqual(80)
  })

  it('loadAiModels detects missing API / success / thrown error without throwing', async () => {
    const oldWindow = (globalThis as any).window
    try {
      ;(globalThis as any).window = { utools: {} }
      expect(await loadAiModels()).toMatchObject({ supported: false, models: [] })
      ;(globalThis as any).window = { utools: { allAiModels: async () => [{ id: 'a', label: 'A', icon: '' }] } }
      expect(await loadAiModels()).toMatchObject({ supported: true, models: [{ id: 'a', label: 'A' }] })
      ;(globalThis as any).window = { utools: { allAiModels: async () => { throw new Error('boom') } } }
      const failed = await loadAiModels()
      expect(failed.supported).toBe(false)
      expect(failed.error).toContain('boom')
    } finally {
      ;(globalThis as any).window = oldWindow
    }
  })
})
