import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  AI_CACHE_KEY,
  AI_CACHE_MAX_ENTRIES,
  AI_MAX_OUTPUT_CHARS,
  AI_MAX_SELECTION,
  AI_SETTINGS_KEY,
  DEFAULT_AI_SETTINGS,
  aiCacheKey,
  appendAiStreamText,
  buildChapterSummaryMessages,
  buildExplainMessages,
  buildRecapMessages,
  buildRecapSource,
  buildSelectionContext,
  clearAiCache,
  cropAiSource,
  extractAiChunkText,
  findChapterRange,
  getAiCachedText,
  getUtoolsAi,
  hashAiText,
  limitAiText,
  normalizeAiCache,
  normalizeAiSettings,
  normalizeSelection,
  readAiCache,
  readAiSettings,
  sanitizeAiText,
  saveAiSettings,
  setAiCachedText,
  writeAiCache,
} from '../src/main/readerAi'

/* ----------------------------- 文本工具 ----------------------------- */

describe('readerAi: normalizeSelection / context / 截断', () => {
  it('normalizeSelection collapses whitespace, trims and returns "" for empty', () => {
    expect(normalizeSelection('  萧炎\n\n  缓缓  吐气 ')).toBe('萧炎 缓缓 吐气')
    expect(normalizeSelection('   ')).toBe('')
    expect(normalizeSelection(null)).toBe('')
  })

  it('normalizeSelection clips a too-long selection to 500 chars (ending with …)', () => {
    const out = normalizeSelection('字'.repeat(900))
    expect(Array.from(out).length).toBe(AI_MAX_SELECTION)
    expect(out.endsWith('…')).toBe(true)
    expect(normalizeSelection('短句')).toBe('短句')
  })

  it('buildSelectionContext includes text before and after the selection', () => {
    const page = `${'前'.repeat(120)}【药老】${'后'.repeat(120)}`
    const ctx = buildSelectionContext(page, '药老')
    expect(ctx).toContain('药老')
    expect(ctx).toContain('前')
    expect(ctx).toContain('后')
    expect(ctx.startsWith('…')).toBe(true)
    expect(ctx.endsWith('…')).toBe(true)
  })

  it('buildSelectionContext tolerates whitespace differences and falls back to page start', () => {
    expect(buildSelectionContext('甲 乙\n丙 丁', '乙 丙')).toContain('乙 丙')
    expect(buildSelectionContext('只有一页文字', '没出现过')).toBe('只有一页文字')
    expect(buildSelectionContext('', '甲')).toBe('')
  })

  it('limitAiText keeps short text and caps long text at 200 chars', () => {
    expect(limitAiText('  短解释。  ')).toBe('短解释。')
    const long = '这是一段很长的解释。'.repeat(40)
    const out = limitAiText(long, AI_MAX_OUTPUT_CHARS)
    expect(Array.from(out).length).toBeLessThanOrEqual(AI_MAX_OUTPUT_CHARS)
    expect(out.length).toBeGreaterThan(50)
    expect(out.endsWith('。') || out.endsWith('…')).toBe(true)
  })

  it('limitAiText prefers to cut at the last sentence end', () => {
    const out = limitAiText(`${'甲'.repeat(100)}。${'乙'.repeat(150)}`, 200)
    expect(out.endsWith('。')).toBe(true)
    expect(Array.from(out).length).toBeLessThanOrEqual(200)
  })

  it('sanitizeAiText reads Message.content and strips code fences / extra blank lines', () => {
    expect(sanitizeAiText({ content: '  解释  ' })).toBe('解释')
    expect(sanitizeAiText('```text\n解释正文\n```')).toBe('解释正文')
    expect(sanitizeAiText('a\n\n\n\nb')).toBe('a\n\nb')
    expect(sanitizeAiText(null)).toBe('')
  })
})

describe('readerAi: prompt builders', () => {
  it('buildExplainMessages: system + user, includes selection, context, chapter, book name only when given', () => {
    const msgs = buildExplainMessages({
      selection: '药老',
      context: '……神秘的声音响起：药老？',
      chapterTitle: '第一章 陨落的天才',
      bookName: '斗破苍穹',
    })
    expect(msgs).toHaveLength(2)
    expect(msgs[0].role).toBe('system')
    expect(msgs[0].content).toContain('划词解释')
    expect(msgs[0].content).toContain('200 字')
    expect(msgs[0].content).toContain('不要 markdown')
    expect(msgs[1].content).toContain('药老')
    expect(msgs[1].content).toContain('神秘的声音响起')
    expect(msgs[1].content).toContain('第一章 陨落的天才')
    expect(msgs[1].content).toContain('《斗破苍穹》')

    const noBook = buildExplainMessages({ selection: '药老', context: '' })
    expect(noBook[1].content).not.toContain('【书名】')
    expect(noBook[1].content).not.toContain('【上下文】')
  })

  it('buildChapterSummaryMessages asks for 3-5 bullets within 200 chars and no spoilers', () => {
    const msgs = buildChapterSummaryMessages({ chapterTitle: '第二章 退婚', chapterText: '正文内容' })
    expect(msgs[0].content).toContain('本章速览')
    expect(msgs[0].content).toContain('3-5 条')
    expect(msgs[0].content).toContain('200 字')
    expect(msgs[0].content).toContain('不要剧透后文')
    expect(msgs[1].content).toContain('第二章 退婚')
    expect(msgs[1].content).toContain('正文内容')
    expect(buildChapterSummaryMessages({ chapterText: 'x' })[1].content).toContain('当前章节')
  })

  it('buildRecapMessages explicitly says no speculation about unread plot', () => {
    const msgs = buildRecapMessages({ recapText: '已读的剧情', chapterTitle: '第三章' })
    expect(msgs[0].content).toContain('前情提要')
    expect(msgs[0].content).toContain('不得推测或剧透未读剧情')
    expect(msgs[0].content).toContain('200 字')
    expect(msgs[1].content).toContain('已读的剧情')
    expect(msgs[1].content).toContain('不得推测或剧透未读剧情')
  })

  it('cropAiSource keeps short text and head+tail-crops long text to max', () => {
    expect(cropAiSource('abc')).toBe('abc')
    const out = cropAiSource('甲'.repeat(20000), 8000)
    expect(out.length).toBeLessThanOrEqual(8000)
    expect(out).toContain('……')
    expect(out.startsWith('甲甲')).toBe(true)
  })
})

describe('readerAi: buildRecapSource / findChapterRange', () => {
  const chapters = [
    { title: '第一章 开端', index: 0 },
    { title: '第二章 发展', index: 100 },
    { title: '第三章 结局', index: 200 },
  ]

  it('only takes text before readEnd (never leaks unread text)', () => {
    const text = '已读文字'.repeat(50) + '未读剧透'.repeat(50)
    const out = buildRecapSource({ text, readEnd: 200, chapters })
    expect(out).not.toContain('未读剧透')
    expect(out.length).toBe(200)
  })

  it('crops a huge read range: 已读章节 outline + 开头 + 最近读到, all within max', () => {
    const text = '甲'.repeat(20000)
    const out = buildRecapSource({ text, readEnd: 15000, chapters, maxChars: 6000 })
    expect(out.length).toBeLessThanOrEqual(6000)
    expect(out).toContain('已读章节：第一章 开端')
    expect(out).toContain('【开头】')
    expect(out).toContain('【最近读到】')
    // 只列 index < readEnd 的章节（第三章在 200 < 15000 也算已读，所以都会被列出）
    expect(out).toContain('第二章 发展')
  })

  it('does not list future chapter titles in the outline', () => {
    const text = `${'甲'.repeat(500)}${'乙'.repeat(500)}`
    const withFuture = [{ title: '第一章 开端', index: 0 }, { title: '第四章 未来', index: 600 }]
    const out = buildRecapSource({ text, readEnd: 500, chapters: withFuture, maxChars: 100 })
    expect(out).not.toContain('第四章 未来')
    expect(out).toContain('第一章 开端')
  })

  it('returns "" for readEnd 0 and clamps out-of-range readEnd', () => {
    expect(buildRecapSource({ text: 'abc', readEnd: 0 })).toBe('')
    expect(buildRecapSource({ text: 'abc', readEnd: 9999 })).toBe('abc')
  })

  it('findChapterRange returns the last chapter start <= pos and slices to the next', () => {
    const text = `${'甲'.repeat(100)}${'乙'.repeat(100)}${'丙'.repeat(50)}`
    const r = findChapterRange(text, chapters, 150)
    expect(r?.index).toBe(1)
    expect(r?.title).toBe('第二章 发展')
    expect(r?.start).toBe(100)
    expect(r?.end).toBe(200)
    expect(r?.text.length).toBe(100)
    expect(findChapterRange(text, [], 0)).toBeNull()
    expect(findChapterRange(text, chapters, 999)?.index).toBe(2)
  })
})

/* ----------------------------- 缓存 / 设置 ----------------------------- */

const store = new Map<string, any>()
let prevWindow: any

beforeEach(() => {
  store.clear()
  prevWindow = (globalThis as any).window
  ;(globalThis as any).window = {
    utools: {
      dbStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: any) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    },
  }
})

afterEach(() => {
  ;(globalThis as any).window = prevWindow
})

describe('readerAi: cache (ui/ai-cache)', () => {
  it('hashAiText is stable and content-sensitive; aiCacheKey includes the action', () => {
    expect(hashAiText('abc')).toBe(hashAiText('abc'))
    expect(hashAiText('abc')).not.toBe(hashAiText('abd'))
    expect(aiCacheKey('chapterSummary', 'abc')).toBe(`chapterSummary:${hashAiText('abc')}`)
    expect(aiCacheKey('recap', 'abc')).not.toBe(aiCacheKey('chapterSummary', 'abc'))
  })

  it('set / get round-trips through dbStorage ui/ai-cache', () => {
    const key = aiCacheKey('chapterSummary', '正文')
    expect(getAiCachedText(key)).toBeNull()
    setAiCachedText(key, '摘要文字')
    expect(getAiCachedText(key)).toBe('摘要文字')
    expect(store.has(AI_CACHE_KEY)).toBe(true)
    const raw = store.get(AI_CACHE_KEY)
    expect(raw[key].text).toBe('摘要文字')
    expect(typeof raw[key].at).toBe('number')
  })

  it('normalizeAiCache tolerates JSON strings, bare strings and junk', () => {
    expect(normalizeAiCache('{"a":{"text":"x","at":1}}')).toMatchObject({ a: { text: 'x', at: 1 } })
    expect(normalizeAiCache({ a: '直接文本' })).toMatchObject({ a: { text: '直接文本' } })
    expect(normalizeAiCache(null)).toEqual({})
    expect(normalizeAiCache('not json')).toEqual({})
    expect(readAiCache()).toEqual({})
  })

  it('caps the cache to AI_CACHE_MAX_ENTRIES (oldest dropped)', () => {
    const rec: any = {}
    for (let i = 0; i < AI_CACHE_MAX_ENTRIES; i++) rec[`k${i}`] = { text: 't', at: i + 1 }
    writeAiCache(rec)
    setAiCachedText('new', '新')
    const after = readAiCache()
    expect(Object.keys(after).length).toBe(AI_CACHE_MAX_ENTRIES)
    expect(after.new).toBeTruthy()
    expect(after.k0).toBeUndefined()
  })

  it('clearAiCache removes the key', () => {
    setAiCachedText('k', 't')
    clearAiCache()
    expect(store.has(AI_CACHE_KEY)).toBe(false)
    expect(getAiCachedText('k')).toBeNull()
  })
})

describe('readerAi: settings (ui/ai-settings)', () => {
  it('defaults: enabled true (explicit user trigger), sendBookTitle false, default model/non-thinking/no tools', () => {
    expect(DEFAULT_AI_SETTINGS).toEqual({
      enabled: true,
      sendBookTitle: false,
      model: '',
      thinking: false,
      allowTools: false,
    })
    expect(readAiSettings()).toEqual(DEFAULT_AI_SETTINGS)
  })

  it('normalizeAiSettings fills defaults for invalid/missing fields', () => {
    expect(normalizeAiSettings(undefined)).toEqual(DEFAULT_AI_SETTINGS)
    expect(normalizeAiSettings({ enabled: false })).toEqual({ ...DEFAULT_AI_SETTINGS, enabled: false })
    expect(normalizeAiSettings('{"sendBookTitle":true}')).toEqual({ ...DEFAULT_AI_SETTINGS, sendBookTitle: true })
    expect(normalizeAiSettings({ enabled: 'nope' })).toEqual(DEFAULT_AI_SETTINGS)
  })

  it('normalizes new model/thinking/allowTools fields with invalid-value fallbacks', () => {
    const s = normalizeAiSettings({ model: '  deepseek-chat  ', thinking: true, allowTools: 'yes' })
    expect(s.model).toBe('deepseek-chat')
    expect(s.thinking).toBe(true)
    expect(s.allowTools).toBe(false)
    expect(normalizeAiSettings({ model: 'x'.repeat(200) }).model).toHaveLength(120)
  })

  it('saveAiSettings → readAiSettings round-trip through dbStorage', () => {
    saveAiSettings({ enabled: false, sendBookTitle: true, model: 'm1', thinking: true, allowTools: true })
    expect(store.has(AI_SETTINGS_KEY)).toBe(true)
    expect(readAiSettings()).toEqual({ enabled: false, sendBookTitle: true, model: 'm1', thinking: true, allowTools: true })
  })
})

describe('readerAi: utools.ai streaming helpers', () => {
  it('extractAiChunkText reads string or Message.content', () => {
    expect(extractAiChunkText('abc')).toBe('abc')
    expect(extractAiChunkText({ content: 'abc' })).toBe('abc')
    expect(extractAiChunkText(null)).toBe('')
  })

  it('appendAiStreamText handles both cumulative and delta chunks', () => {
    expect(appendAiStreamText('', { content: '第一' })).toBe('第一')
    expect(appendAiStreamText('第一', { content: '第一点' })).toBe('第一点') // 累计式
    expect(appendAiStreamText('第一', { content: '点' })).toBe('第一点') // 增量式
    expect(appendAiStreamText('a', { content: 'a' })).toBe('a')
    expect(appendAiStreamText('a', null)).toBe('a')
  })

  it('getUtoolsAi returns a callable wrapper when window.utools.ai exists, else null', () => {
    const ai = (globalThis as any).window.utools
    expect(getUtoolsAi()).toBeNull()
    ai.ai = (opts: any, cb?: any) => 'ok'
    const fn = getUtoolsAi()
    expect(typeof fn).toBe('function')
    expect(fn!({ messages: [], reasoning_effort: 'none' })).toBe('ok')
  })
})
