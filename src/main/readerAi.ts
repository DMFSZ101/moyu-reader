// 阅读器 AI 功能（AI roadmap Step 3）：AI 划词解释 / 本章速览 / 前情提要。
//
// 这里放纯逻辑 + 读取 uTools 存储 / utools.ai 的薄封装（都可单测）：
// - prompt 构造：buildExplainMessages / buildChapterSummaryMessages / buildRecapMessages
// - 文本裁剪：normalizeSelection / buildSelectionContext / cropAiSource / buildRecapSource / limitAiText
// - 结果缓存：ui/ai-cache 字典（key = `${action}:${contentHash}`，value = { text, at }）
// - AI 设置：ui/ai-settings = { enabled, sendBookTitle }
// - utools.ai 流式 chunk 的「累计式 / 增量式」兼容：appendAiStreamText
// 真正把阅读器的 aiRequest 接到 utools.ai 的地方在 readerController（handleAiRequest）。

import type { ReaderAiAction } from '../shared/protocol'
import { aiCacheRef } from '../shared/cache-keys'
import { readCacheText, removeCacheText, writeCacheText } from './localCache'
export type { ReaderAiAction } from '../shared/protocol'

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** 选中的文字最多带 500 字（超出裁剪） */
export const AI_MAX_SELECTION = 500
/** 所有 AI 结果展示不超过 200 字 */
export const AI_MAX_OUTPUT_CHARS = 200
/** 划词上下文（选中处前后各 ~90 字） */
export const AI_MAX_CONTEXT_CHARS = 400
/** 本章速览送入的章节正文上限（超长章节取头 + 尾） */
export const AI_MAX_CHAPTER_CHARS = 8000
/** 前情提要送入的已读内容上限（超长取已读章节线索 + 开头 + 最近读到） */
export const AI_MAX_RECAP_CHARS = 6000
export const AI_CACHE_KEY = 'ui/ai-cache'
export const AI_SETTINGS_KEY = 'ui/ai-settings'
export const AI_CACHE_MAX_ENTRIES = 60

/* ----------------------------- 文本工具 ----------------------------- */

/** 从 utools.ai 的返回值 / chunk 里取文本（string 或 Message.content）。 */
export function asAiText(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (typeof o.content === 'string') return o.content
    if (typeof o.text === 'string') return o.text
  }
  return ''
}

/** 清掉模型偶尔带上的 BOM / 代码围栏 / 多余空行，返回可直接展示的纯文本。 */
export function sanitizeAiText(raw: unknown): string {
  let s = asAiText(raw).replace(/\uFEFF/g, '').replace(/\r\n?/g, '\n').trim()
  if (s.startsWith('```')) {
    s = s
      .replace(/^```[a-zA-Z0-9_-]*\s*\n?/, '')
      .replace(/\n?```\s*$/, '')
      .trim()
  }
  return s.replace(/\n{3,}/g, '\n\n')
}

/** 把 AI 文本按「字」截到 max 内（优先在句号 / 换行处收尾，否则加省略号）。 */
export function limitAiText(raw: unknown, max: number = AI_MAX_OUTPUT_CHARS): string {
  const s = sanitizeAiText(raw)
  const chars = Array.from(s)
  if (chars.length <= max) return s
  const budget = Math.max(1, max - 1)
  const head = chars.slice(0, budget).join('')
  let cut = -1
  for (const mark of ['\n', '。', '！', '？', '；', '.', '!', '?', ';']) {
    cut = Math.max(cut, head.lastIndexOf(mark))
  }
  if (cut >= Math.floor(budget * 0.5)) return head.slice(0, cut + 1).trimEnd()
  return `${head.trimEnd()}…`
}

/** 选中文字归一化：折叠空白 + trim；超过 500 字截断（末尾加 …）。空选区返回 ''。 */
export function normalizeSelection(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return ''
  const chars = Array.from(s)
  if (chars.length <= AI_MAX_SELECTION) return s
  return `${chars.slice(0, AI_MAX_SELECTION - 1).join('')}…`
}

/** 选中处前后文片段（给 prompt 的「上下文」用）：从当前页 textContent 里截前后各 radius 字。 */
export function buildSelectionContext(pageText: string, selection: string, radius = 90): string {
  const page = String(pageText ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!page) return ''
  const sel = String(selection ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!sel) return page.slice(0, Math.min(page.length, radius * 2))
  let idx = page.indexOf(sel)
  if (idx < 0) idx = page.toLowerCase().indexOf(sel.toLowerCase())
  if (idx < 0) return page.slice(0, Math.min(page.length, radius * 2))
  const start = Math.max(0, idx - radius)
  const end = Math.min(page.length, idx + sel.length + radius)
  return `${start > 0 ? '…' : ''}${page.slice(start, end)}${end < page.length ? '…' : ''}`
}

/** 送进 prompt 的正文裁剪：不超 max 原样；超长取 60% 开头 + 40% 结尾，中间用「……」略去。 */
export function cropAiSource(raw: unknown, max: number = AI_MAX_CHAPTER_CHARS): string {
  const s = String(raw ?? '').trim()
  if (s.length <= max) return s
  const head = Math.floor(max * 0.6)
  const tail = Math.max(0, max - head - 5)
  return `${s.slice(0, head)}\n……\n${s.slice(-tail)}`
}

export interface RecapChapterRef {
  title: string
  index: number
}

/**
 * 前情提要的「已读内容」：
 * - readEnd 之前的文字才是已读（不把后文送出去 —— 防剧透）；
 * - 已读不超过 max 时原样；超长时：已读章节清单 + 开头 + 最近读到（末尾）三段。
 * 不读入的章节标题会暴露后文章名 → 只列 index < readEnd 的章。
 */
export function buildRecapSource(input: {
  text: string
  readEnd: number
  chapters?: RecapChapterRef[]
  maxChars?: number
}): string {
  const text = String(input.text ?? '')
  const end = Math.max(0, Math.min(Math.floor(Number(input.readEnd) || 0), text.length))
  const max = input.maxChars ?? AI_MAX_RECAP_CHARS
  const read = text.slice(0, end).trim()
  if (!read) return ''
  if (read.length <= max) return read

  const chapters = (input.chapters ?? []).filter((c) => c.index < end)
  const outline = chapters.length
    ? `已读章节：${chapters
        .slice(0, 8)
        .map((c) => c.title)
        .join('、')}${chapters.length > 8 ? ` …（共 ${chapters.length} 章）` : ''}`
    : ''
  const tailBudget = Math.floor(max * 0.62)
  const headBudget = Math.max(200, max - tailBudget - outline.length - 40)
  const out = [outline, '【开头】', read.slice(0, headBudget).trim(), '……', '【最近读到】', read.slice(-tailBudget).trim()]
    .filter(Boolean)
    .join('\n')
  return out.length > max ? `${out.slice(0, max - 1)}…` : out
}

export interface ChapterRange {
  index: number
  title: string
  start: number
  end: number
  text: string
}

/** 全文里 pos 所在的章节（最后一个 index <= pos 的章节）；无章节表返回 null。 */
export function findChapterRange(
  text: string,
  chapters: Array<{ title: string; index: number }>,
  pos: number,
): ChapterRange | null {
  if (!chapters || chapters.length === 0) return null
  let idx = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].index <= pos) idx = i
    else break
  }
  if (idx < 0) idx = 0
  const start = chapters[idx].index
  const end = idx + 1 < chapters.length ? chapters[idx + 1].index : text.length
  return { index: idx, title: chapters[idx].title, start, end, text: text.slice(start, end) }
}

/* ----------------------------- prompt 构造 ----------------------------- */

const EXPLAIN_SYSTEM = [
  '你是「墨玉阅读」的 AI 划词解释助手。',
  '用户在阅读时选中了一段文字，请结合上下文，用简明中文解释它在当前语境中的含义。',
  '要求：',
  '1. 只解释选中文字在上下文中的意思（字词、人名地名的指代、术语、典故、文言词句等），不要脱离上下文。',
  '2. 用 1-3 句白话说明，不超过 200 字。',
  '3. 直接输出解释正文：不要复述原文，不要 markdown，不要标题、序号或开场白。',
].join('\n')

const CHAPTER_SUMMARY_SYSTEM = [
  '你是「墨玉阅读」的本章速览助手。',
  '请根据下面提供的章节正文，用 3-5 条短句概括本章的主要情节。',
  '要求：',
  '1. 用 3-5 条分点列出，每条一行，以「· 」开头。',
  '2. 只概括本章正文里写明的内容，不要推测，不要剧透后文。',
  '3. 全文不超过 200 字；直接输出要点，不要标题、开场白或 markdown 代码块。',
].join('\n')

const RECAP_SYSTEM = [
  '你是「墨玉阅读」的前情提要助手。',
  '请帮读者快速回忆此前读过的剧情。只根据用户给出的已读内容总结，不得推测、不得剧透未读剧情。',
  '要求：',
  '1. 只根据以下已读内容，不得推测或剧透未读剧情。',
  '2. 用 1 段话或 3 条以内的短句，不超过 200 字。',
  '3. 直接输出前情提要正文，不要标题、开场白或 markdown 代码块。',
].join('\n')

export interface ExplainPromptInput {
  selection: string
  context?: string
  chapterTitle?: string
  bookName?: string
}

export function buildExplainMessages(input: ExplainPromptInput): AiChatMessage[] {
  const lines: string[] = []
  if (input.bookName) lines.push(`【书名】《${input.bookName}》`)
  if (input.chapterTitle) lines.push(`【章节】${input.chapterTitle}`)
  lines.push('【选中的文字】', input.selection)
  if (input.context && input.context.trim()) lines.push('', '【上下文】', input.context.trim())
  lines.push('', '请解释上面选中的文字在上下文中的意思。')
  return [
    { role: 'system', content: EXPLAIN_SYSTEM },
    { role: 'user', content: lines.join('\n') },
  ]
}

export interface ChapterSummaryPromptInput {
  chapterTitle?: string
  chapterText: string
  bookName?: string
}

export function buildChapterSummaryMessages(input: ChapterSummaryPromptInput): AiChatMessage[] {
  const lines: string[] = []
  if (input.bookName) lines.push(`【书名】《${input.bookName}》`)
  lines.push(`【章节】${input.chapterTitle || '当前章节'}`, '【正文】', input.chapterText.trim())
  lines.push('', '请用 3-5 条短句概括本章（不超过 200 字）。')
  return [
    { role: 'system', content: CHAPTER_SUMMARY_SYSTEM },
    { role: 'user', content: lines.join('\n') },
  ]
}

export interface RecapPromptInput {
  recapText: string
  chapterTitle?: string
  bookName?: string
}

export function buildRecapMessages(input: RecapPromptInput): AiChatMessage[] {
  const lines: string[] = []
  if (input.bookName) lines.push(`【书名】《${input.bookName}》`)
  if (input.chapterTitle) lines.push(`【当前章节】${input.chapterTitle}`)
  lines.push('【已读内容】', input.recapText.trim())
  lines.push('', '请只根据以上已读内容写前情提要，不得推测或剧透未读剧情。')
  return [
    { role: 'system', content: RECAP_SYSTEM },
    { role: 'user', content: lines.join('\n') },
  ]
}

/* ----------------------------- 缓存（ui/ai-cache） ----------------------------- */

export interface AiCacheEntry {
  text: string
  at: number
}
export type AiCacheRecord = Record<string, AiCacheEntry>

function aiStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

/** FNV-1a 32 位 hash（UTF-16 码元）+ 长度，base36 短字符串；同内容稳定。 */
export function hashAiText(text: string): string {
  const s = String(text ?? '')
  let h = 2166136261 >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return `${h.toString(36)}-${s.length.toString(36)}`
}

/** 缓存键：动作 + 内容 hash（同一章 / 同一选区同键）。 */
export function aiCacheKey(action: ReaderAiAction, content: string): string {
  return `${action}:${hashAiText(content)}`
}

export function normalizeAiCache(raw: unknown): AiCacheRecord {
  let v: unknown = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return {}
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: AiCacheRecord = {}
  for (const [key, val] of Object.entries(v as Record<string, unknown>)) {
    if (!key) continue
    if (typeof val === 'string') {
      if (val.trim()) out[key] = { text: val, at: 0 }
    } else if (val && typeof val === 'object') {
      const e = val as Record<string, unknown>
      if (typeof e.text === 'string' && e.text.trim()) out[key] = { text: e.text, at: Number(e.at) || 0 }
    }
  }
  return out
}

export function readAiCache(): AiCacheRecord {
  try {
    const raw = readCacheText(aiCacheRef())
    if (raw == null) return {}
    return normalizeAiCache(raw)
  } catch {
    return {}
  }
}

export function writeAiCache(cache: AiCacheRecord): void {
  try {
    // JSON 字符串写入（本地缓存目录或旧 dbStorage）；失败不影响展示
    writeCacheText(aiCacheRef(), JSON.stringify(cache))
  } catch {
    /* 缓存写失败不影响展示 */
  }
}

export function getAiCachedText(key: string): string | null {
  const rec = readAiCache()
  const hit = rec[key]
  return hit && hit.text.trim() ? hit.text : null
}

/** 写一条缓存；超过 AI_CACHE_MAX_ENTRIES 按 at 新→旧 只留前 60 条。 */
export function setAiCachedText(key: string, text: string): void {
  if (!key || !text) return
  const rec = readAiCache()
  rec[key] = { text, at: Date.now() }
  const kept = Object.entries(rec)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .slice(0, AI_CACHE_MAX_ENTRIES)
  writeAiCache(Object.fromEntries(kept) as AiCacheRecord)
}

export function clearAiCache(): void {
  try {
    removeCacheText(aiCacheRef())
  } catch {
    /* ignore */
  }
}

/* ----------------------------- AI 设置（ui/ai-settings） ----------------------------- */

export interface AiSettings {
  /** 总开关。默认开：只有用户明确点 AI 入口才会用到（不会自动调用），方便开箱即用。 */
  enabled: boolean
  /** 是否把书名带进 prompt（默认关：隐私优先）。 */
  sendBookTitle: boolean
  /** 模型 id；空字符串 = 跟随 uTools 默认模型。 */
  model: string
  /** 思考模式：默认关（reasoning_effort:'none'，响应快）；开启时不传 reasoning_effort。 */
  thinking: boolean
  /** 是否允许 AI 通过只读工具查询书架/进度/章节片段；默认关，避免把用户数据传给模型。 */
  allowTools: boolean
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true,
  sendBookTitle: false,
  model: '',
  thinking: false,
  allowTools: false,
}

export function normalizeAiSettings(raw: unknown): AiSettings {
  let v: unknown = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      v = null
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_AI_SETTINGS }
  const r = v as Record<string, unknown>
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_AI_SETTINGS.enabled,
    sendBookTitle: typeof r.sendBookTitle === 'boolean' ? r.sendBookTitle : DEFAULT_AI_SETTINGS.sendBookTitle,
    model: typeof r.model === 'string' ? r.model.trim().slice(0, 120) : DEFAULT_AI_SETTINGS.model,
    thinking: typeof r.thinking === 'boolean' ? r.thinking : DEFAULT_AI_SETTINGS.thinking,
    allowTools: typeof r.allowTools === 'boolean' ? r.allowTools : DEFAULT_AI_SETTINGS.allowTools,
  }
}

export function readAiSettings(): AiSettings {
  try {
    const raw = aiStorage()?.getItem(AI_SETTINGS_KEY)
    if (raw == null) return { ...DEFAULT_AI_SETTINGS }
    return normalizeAiSettings(raw)
  } catch {
    return { ...DEFAULT_AI_SETTINGS }
  }
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    aiStorage()?.setItem(AI_SETTINGS_KEY, JSON.parse(JSON.stringify(normalizeAiSettings(settings))))
  } catch {
    /* ignore */
  }
}

/* ----------------------------- utools.ai 封装 ----------------------------- */

export interface ReaderAiCallOptions {
  messages: AiChatMessage[]
  model?: string
  reasoning_effort?: 'none'
  tools?: Array<{
    type: 'function'
    function: { name: string; description: string; parameters: Record<string, unknown> }
  }>
}
export type ReaderAiStreamCallback = (chunk: unknown) => void
export type ReaderAiCallable = (options: ReaderAiCallOptions, streamCallback?: ReaderAiStreamCallback) => unknown

/**
 * 统一的 utools.ai 选项：默认模型 + 非思考模式（none）；thinking=true 时不传 reasoning_effort（用模型默认）；
 * allowTools=true 且调用方提供 tools 时才传 tools（默认不向 AI 暴露任何书架数据）。
 */
export function buildAiCallOptions(
  settings: AiSettings,
  messages: AiChatMessage[],
  extra: { tools?: ReaderAiCallOptions['tools'] } = {},
): ReaderAiCallOptions {
  const out: ReaderAiCallOptions = { messages }
  const model = typeof settings?.model === 'string' ? settings.model.trim().slice(0, 120) : ''
  if (model) out.model = model
  if (!settings?.thinking) out.reasoning_effort = 'none'
  if (settings?.allowTools && Array.isArray(extra.tools) && extra.tools.length) out.tools = extra.tools
  return out
}

/** 是否具备 AI 工具注册能力（设置面板/调用方用于降级）。 */
export function aiToolsSupported(): boolean {
  try {
    const u = (globalThis as any).window?.utools
    return !!(u && typeof u.registerTool === 'function')
  } catch {
    return false
  }
}

/** 取 window.utools.ai（官方 API：utools.ai({messages, reasoning_effort:'none'}, cb?)）。 */
export function getUtoolsAi(): ReaderAiCallable | null {
  try {
    const u = (globalThis as any).window?.utools
    if (u && typeof u.ai === 'function') return (options, cb) => u.ai(options, cb)
  } catch {
    /* ignore */
  }
  return null
}

/** 从流式 chunk（string 或 Message）里取文本。 */
export function extractAiChunkText(chunk: unknown): string {
  if (typeof chunk === 'string') return chunk
  if (chunk && typeof chunk === 'object') {
    const c = (chunk as Record<string, unknown>).content
    if (typeof c === 'string') return c
  }
  return ''
}

/**
 * 流式累计：utools.ai 的 streamCallback 可能给「累计全文」也可能给「增量片段」。
 * - 若 chunk 以当前累计开头 → 当作累计全文；
 * - 否则拼到后面（增量）。
 */
export function appendAiStreamText(acc: string, chunk: unknown): string {
  const piece = extractAiChunkText(chunk)
  if (!piece) return acc
  if (piece === acc) return acc
  if (acc && piece.startsWith(acc)) return piece
  return acc + piece
}
