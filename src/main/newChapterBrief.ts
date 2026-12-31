// 「新章速览」—— 关注书籍更新（AI roadmap Step 1）的 AI 加法（AI roadmap Step 4）。
//
// 用户在有更新的书（onlineSync.newChapters > 0）上点「新章速览」才调用（永不自动）：
//   1. 新章范围 = 最新 chapterCount 章里的最后 newChapters 章（多章更新只送最新 3 章）；
//   2. 目录：传入 menus → reader/<id>/menu-cache → getChapters(book) → fetchOnlineMenus；
//   3. 正文：逐章 window.api.fetchOnlineChapter(book, index, menus)（有 batch-cache 就复用）；
//   4. prompt：只总结以下新章节内容，3 条短句 ≤200 字（reasoning_effort: 'none'）；
//   5. 缓存：utools.dbStorage 的 ui/ai-update-cache，key = 书 id : chapterCount : justUpdatedAt。
//      同一次更新（同一 chapterCount + justUpdatedAt）再次打开直接复用，不再取正文 / 不再调 AI。
// 本文件只放纯逻辑 + 薄编排（依赖可注入，便于单测）；弹窗在 components/dialogs/NewChapterBriefDialog.vue。

import type { Book, ChapterItem } from '../shared/types'
import { briefCacheRef } from '../shared/cache-keys'
import { readCacheText, removeCacheText, writeCacheText } from './localCache'
import type { AiChatMessage } from './readerAi'
import { buildAiCallOptions, getUtoolsAi, limitAiText, readAiSettings, sanitizeAiText } from './readerAi'
import { getChapters } from './chapters'
import { readOnlineMenuCache } from './readerOnline'
import { readBatchCacheEntry } from './batchCache'

/** 新章速览的结果缓存（与 Step 3 的 ui/ai-cache 分开，互不影响）。 */
export const NEW_CHAPTER_BRIEF_CACHE_KEY = 'ui/ai-update-cache'
/** 一次送进 prompt 的新章节最多几章（多章更新只送最新的几章）。 */
export const NEW_CHAPTER_BRIEF_MAX_CHAPTERS = 3
/** 单章正文送入 prompt 的上限（超长章节取头 + 尾，复用 crop 思路）。 */
export const NEW_CHAPTER_BRIEF_MAX_CHAPTER_CHARS = 1500
/** 所有新章节正文合计上限（防止多章把 prompt 撑爆）。 */
export const NEW_CHAPTER_BRIEF_MAX_CHARS = 4000
/** 输出上限：3 条短句，不超过 200 字。 */
export const NEW_CHAPTER_BRIEF_MAX_OUTPUT_CHARS = 200
/** ui/ai-update-cache 最多保留多少条（按 at 新→旧）。 */
export const NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES = 24

/* ----------------------------- 新章范围 ----------------------------- */

export interface NewChapterRange {
  /** 新章的起始章序号（0 起，含） */
  from: number
  /** 最后一章序号（0 起，含） */
  to: number
  /** 新章数（夹到 [1, total]） */
  count: number
}

/**
 * 这本书的「新章」范围：最新 chapterCount 章的最后 newChapters 章。
 * 例：chapterCount=100, newChapters=3 → 97..99（0 起）。没有新章 / 没有章数 → null。
 * total 可显式传入 menus.length（书上的 chapterCount 可能短时没同步）。
 */
export function getNewChapterRange(book: Book, total?: number): NewChapterRange | null {
  const n = Math.max(0, Math.floor(Number(book?.onlineSync?.newChapters) || 0))
  const count = Math.max(0, Math.floor(Number(total ?? book?.chapterCount) || 0))
  if (n <= 0 || count <= 0) return null
  const from = Math.max(0, count - n)
  if (from >= count) return null
  return { from, to: count - 1, count: count - from }
}

/**
 * 从新章范围里挑出真正送进 prompt 的章序号（升序）。
 * 新章不超过 max 章全送；多章更新只送**最新**的 max 章（读者最关心刚更的内容）。
 */
export function pickNewChapterIndices(range: NewChapterRange, max: number = NEW_CHAPTER_BRIEF_MAX_CHAPTERS): number[] {
  const limit = Math.max(1, Math.floor(Number(max) || 1))
  const out: number[] = []
  for (let i = range.to; i >= range.from && out.length < limit; i--) out.push(i)
  return out.reverse()
}

/** 送进 prompt 的一章：index=0 起章序号，title=章名，content=正文。 */
export interface NewChapterBriefChapter {
  index?: number
  title?: string
  content: string
}

/* ----------------------------- 缓存键 / 缓存读写 ----------------------------- */

/**
 * 新章速览缓存键：书 id + chapterCount + justUpdatedAt。
 * 同一次更新（chapterCount 与 justUpdatedAt 都不变）→ 同键 → 复用缓存，不重复调 AI；
 * 下一次更新 chapterCount / justUpdatedAt 变了 → 新键。
 */
export function newChapterBriefCacheKey(book: Book): string {
  const id = String(book?.id ?? '')
  const count = Math.max(0, Math.floor(Number(book?.chapterCount) || 0))
  const at = Math.max(0, Math.floor(Number(book?.onlineSync?.justUpdatedAt) || 0))
  return `${id}:${count}:${at}`
}

export interface NewChapterBriefCacheEntry {
  text: string
  at: number
  /** 生成时概括的章名（缓存命中时弹窗标题里还要显示章名） */
  chapterTitles?: string[]
}
export type NewChapterBriefCache = Record<string, NewChapterBriefCacheEntry>

function briefStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

/** 解析 ui/ai-update-cache 的原始值（JSON 字符串或对象）；容错：裸字符串当 {text}；垃圾 → {}。 */
export function normalizeNewChapterBriefCache(raw: unknown): NewChapterBriefCache {
  let v: unknown = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return {}
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: NewChapterBriefCache = {}
  for (const [key, val] of Object.entries(v as Record<string, unknown>)) {
    if (!key) continue
    if (typeof val === 'string') {
      if (val.trim()) out[key] = { text: val, at: 0 }
    } else if (val && typeof val === 'object') {
      const e = val as Record<string, unknown>
      if (typeof e.text !== 'string' || !e.text.trim()) continue
      const entry: NewChapterBriefCacheEntry = { text: e.text, at: Number(e.at) || 0 }
      if (Array.isArray(e.chapterTitles)) {
        const titles = e.chapterTitles.map((t) => String(t ?? '').trim()).filter(Boolean)
        if (titles.length) entry.chapterTitles = titles.slice(0, NEW_CHAPTER_BRIEF_MAX_CHAPTERS)
      }
      out[key] = entry
    }
  }
  return out
}

export function readNewChapterBriefCache(): NewChapterBriefCache {
  try {
    const raw = readCacheText(briefCacheRef())
    if (raw == null) return {}
    return normalizeNewChapterBriefCache(raw)
  } catch {
    return {}
  }
}

export function writeNewChapterBriefCache(cache: NewChapterBriefCache): void {
  try {
    writeCacheText(briefCacheRef(), JSON.stringify(cache))
  } catch {
    /* 缓存写失败不影响展示 */
  }
}

export function getNewChapterBriefCached(key: string): NewChapterBriefCacheEntry | null {
  if (!key) return null
  const hit = readNewChapterBriefCache()[key]
  return hit && hit.text.trim() ? hit : null
}

/** 写一条新章速览缓存；超过 NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES 按 at 新→旧 只留前 N 条。 */
export function setNewChapterBriefCached(key: string, text: string, chapterTitles: string[] = []): void {
  if (!key || !text) return
  const rec = readNewChapterBriefCache()
  const entry: NewChapterBriefCacheEntry = { text, at: Date.now() }
  const titles = (chapterTitles || []).map((t) => String(t ?? '').trim()).filter(Boolean)
  if (titles.length) entry.chapterTitles = titles.slice(0, NEW_CHAPTER_BRIEF_MAX_CHAPTERS)
  rec[key] = entry
  const kept = Object.entries(rec)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .slice(0, NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES)
  writeNewChapterBriefCache(Object.fromEntries(kept) as NewChapterBriefCache)
}

export function clearNewChapterBriefCache(): void {
  try {
    removeCacheText(briefCacheRef())
  } catch {
    /* ignore */
  }
}

/* ----------------------------- prompt 构造 ----------------------------- */

const NEW_CHAPTER_BRIEF_SYSTEM = [
  '你是「墨玉阅读」的新章速览助手。',
  '请只总结以下新章节内容，用 3 条短句告诉读者新章节讲了什么。',
  '要求：',
  '1. 用 3 条分点列出，每条一行，以「· 」开头。',
  '2. 只总结以下新章节内容，不要推测，不要剧透未写的内容。',
  '3. 全文不超过 200 字；直接输出要点，不要标题、开场白或 markdown 代码块。',
].join('\n')

/** 单章正文裁剪：不超 max 原样；超长取 60% 开头 + 40% 结尾（同 cropAiSource 思路）。 */
export function cropNewChapterText(raw: unknown, max: number = NEW_CHAPTER_BRIEF_MAX_CHAPTER_CHARS): string {
  const s = String(raw ?? '').trim()
  if (s.length <= max) return s
  const head = Math.floor(max * 0.6)
  const tail = Math.max(0, max - head - 5)
  return `${s.slice(0, head)}\n……\n${s.slice(-tail)}`
}

export interface NewChapterBriefPromptInput {
  bookName?: string
  chapters: NewChapterBriefChapter[]
  /** 这次一共更新了几章（> chapters.length 时 prompt 里说明「以下是其中最新的 N 章」） */
  totalNewChapters?: number
}

/**
 * 新章速览的 utools.ai messages（system + user）。
 * - system 写死「只总结以下新章节内容」+ 3 条分点 + ≤200 字 + 不推测不剧透；
 * - user 给书名（可选，隐私设置 sendBookTitle 才带）、每章的章名与裁剪后的正文。
 */
export function buildNewChapterBriefMessages(input: NewChapterBriefPromptInput): AiChatMessage[] {
  const chapters = Array.isArray(input.chapters) ? input.chapters : []
  const lines: string[] = []
  if (input.bookName) lines.push(`【书名】《${input.bookName}》`)
  const total = Math.max(0, Math.floor(Number(input.totalNewChapters) || 0))
  if (total > chapters.length && chapters.length > 0) {
    lines.push(`【更新】共更新 ${total} 章，以下是其中最新的 ${chapters.length} 章：`)
  }
  chapters.forEach((ch, i) => {
    const idx = Number(ch.index)
    const title = String(ch.title ?? '').trim() || (Number.isFinite(idx) ? `第 ${idx + 1} 章` : `新章节 ${i + 1}`)
    lines.push(`【章节 ${i + 1}】${title}`, '【正文】', cropNewChapterText(ch.content))
  })
  lines.push('', '请用 3 条短句概括以上新章节内容（不超过 200 字）。')
  return [
    { role: 'system', content: NEW_CHAPTER_BRIEF_SYSTEM },
    { role: 'user', content: lines.join('\n') },
  ]
}

/* ----------------------------- 输出解析 ----------------------------- */

/** 清理 + 限长到 200 字（代码围栏 / BOM / 多余空行交给 sanitizeAiText & limitAiText）。 */
export function parseNewChapterBriefText(raw: unknown): string {
  return limitAiText(raw, NEW_CHAPTER_BRIEF_MAX_OUTPUT_CHARS)
}

/**
 * 把 AI 的 3 条要点拆成可展示的 bullet 文本：
 * 逐行去掉行首的「· 」「• 」「- 」「* 」或「1. 」「1、」等前缀；空行忽略。
 */
export function splitNewChapterBriefBullets(text: unknown): string[] {
  const out: string[] = []
  for (const line of sanitizeAiText(text).split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    const cleaned = t.replace(/^(?:[·•●▪\-*–—]\s*|\d+\s*[.、)）]\s*)/, '').trim()
    if (cleaned) out.push(cleaned)
  }
  return out
}

/* ----------------------------- 编排（点击时才调） ----------------------------- */

export interface NewChapterBriefAiOptions {
  messages: AiChatMessage[]
  model?: string
  reasoning_effort?: 'none'
}
export type NewChapterBriefAi = (options: NewChapterBriefAiOptions) => unknown

export type NewChapterBriefErrorCode =
  | 'disabled'
  | 'unsupported'
  | 'no-update'
  | 'no-menus'
  | 'no-content'
  | 'empty'
  | 'error'

export interface NewChapterBriefSuccess {
  ok: true
  text: string
  chapterTitles: string[]
  cached: boolean
}
export interface NewChapterBriefFailure {
  ok: false
  code: NewChapterBriefErrorCode
  message: string
}
export type NewChapterBriefOutcome = NewChapterBriefSuccess | NewChapterBriefFailure

export type NewChapterBriefChapterFetcher = (
  book: Book,
  index: number,
  menus: ChapterItem[],
) => Promise<{ title?: string; content?: string } | null>

export interface GenerateNewChapterBriefOptions {
  book: Book
  /** 显式传目录（省一次缓存读）；不传 → readOnlineMenuCache → getChapters → fetchOnlineMenus */
  menus?: ChapterItem[] | null
  /** 测试注入；默认 window.api.fetchOnlineChapter(book, index, menus) */
  fetchChapter?: NewChapterBriefChapterFetcher
  /** 不传 = 用 window.utools.ai；传 null = 明确不用 AI */
  ai?: NewChapterBriefAi | null
  /** 不传 = readAiSettings().enabled（阅读设置 → AI 功能） */
  enabled?: boolean
  /** 不传 = readAiSettings().sendBookTitle（默认 false：不带书名） */
  sendBookTitle?: boolean
}

function fail(code: NewChapterBriefErrorCode, message: string): NewChapterBriefFailure {
  return { ok: false, code, message }
}

function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e)
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

function defaultFetchChapter(book: Book, index: number, menus: ChapterItem[]): Promise<{ title?: string; content?: string } | null> {
  try {
    const api = (globalThis as any).window?.api
    if (!api || typeof api.fetchOnlineChapter !== 'function') return Promise.resolve(null)
    return Promise.resolve(api.fetchOnlineChapter(book, index, menus))
  } catch {
    return Promise.resolve(null)
  }
}

/** 目录来源：显式 menus → reader/<id>/menu-cache → getChapters(book) → fetchOnlineMenus(book)。 */
async function resolveBriefMenus(book: Book, given?: ChapterItem[] | null): Promise<ChapterItem[]> {
  if (Array.isArray(given) && given.length) return given
  const cached = readOnlineMenuCache(book.id)
  if (cached && cached.length) return cached
  try {
    const api = (globalThis as any).window?.api
    // getChapters 对本地书要 readBookText；没有 preload 的测试环境就别硬调（会打出无意义的报错）
    if (book.type === '阅读' || (api && typeof api.readBookText === 'function')) {
      const list = await getChapters(book)
      if (Array.isArray(list) && list.length) return list
    }
  } catch {
    /* ignore */
  }
  try {
    const api = (globalThis as any).window?.api
    if (book.type === '在线' && api && typeof api.fetchOnlineMenus === 'function') {
      const list = await api.fetchOnlineMenus(book)
      if (Array.isArray(list) && list.length) return list
    }
  } catch {
    /* ignore */
  }
  return []
}

/**
 * 生成一本书的「新章速览」（只应由用户点击触发）：
 * 缓存命中 → 直接返回（cached:true，不再取正文 / 不再调 AI）；
 * 否则：新章范围 → 目录 → fetchOnlineChapter 取最新新章正文 → utools.ai → 写 ui/ai-update-cache。
 * 所有失败都返回 { ok:false, code, message }，不抛异常（弹窗里原样显示 message）。
 */
export async function generateNewChapterBrief(opts: GenerateNewChapterBriefOptions): Promise<NewChapterBriefOutcome> {
  const book = opts.book
  const settings = readAiSettings()
  const enabled = opts.enabled === undefined ? settings.enabled : opts.enabled
  if (!enabled) return fail('disabled', 'AI 功能未开启：阅读设置 → AI 功能')

  const key = newChapterBriefCacheKey(book)
  const hit = getNewChapterBriefCached(key)
  if (hit) return { ok: true, text: hit.text, chapterTitles: hit.chapterTitles || [], cached: true }

  const newCount = Math.max(0, Math.floor(Number(book?.onlineSync?.newChapters) || 0))
  if (newCount <= 0) return fail('no-update', '这本书没有新章节')

  const menus = await resolveBriefMenus(book, opts.menus)
  if (!menus.length) return fail('no-menus', '没有找到章节目录，请点书卡的「刷新目录」后再试')

  const range = getNewChapterRange(book, menus.length)
  if (!range) return fail('no-update', '这本书没有新章节')
  const indices = pickNewChapterIndices(range)

  const fetchChapter = opts.fetchChapter || defaultFetchChapter
  const chapters: NewChapterBriefChapter[] = []
  for (const idx of indices) {
    const menuItem = menus.find((m) => Number(m.index) === idx)
    let title = String(menuItem?.name ?? '').trim()
    let content = ''
    try {
      const cachedEntry = readBatchCacheEntry(book.id, idx)
      if (cachedEntry && cachedEntry.content.trim()) {
        content = cachedEntry.content
        if (cachedEntry.title.trim()) title = cachedEntry.title.trim()
      }
    } catch {
      /* ignore */
    }
    if (!content.trim()) {
      try {
        const got = await fetchChapter(book, idx, menus)
        if (got && typeof got.content === 'string' && got.content.trim()) {
          content = got.content
          if (got.title && String(got.title).trim()) title = String(got.title).trim()
        }
      } catch (e) {
        console.error('fetchOnlineChapter error:', e)
      }
    }
    if (!content.trim()) continue
    chapters.push({ index: idx, title: title || `第 ${idx + 1} 章`, content })
  }
  if (!chapters.length) return fail('no-content', '获取新章节内容失败，请稍后重试')

  const ai = opts.ai === undefined ? (getUtoolsAi() as NewChapterBriefAi | null) : opts.ai
  if (typeof ai !== 'function') return fail('unsupported', '当前 uTools 不支持 AI')

  const sendBookTitle = opts.sendBookTitle === undefined ? settings.sendBookTitle : opts.sendBookTitle
  const messages = buildNewChapterBriefMessages({
    bookName: sendBookTitle ? String(book.name || '') : '',
    chapters,
    totalNewChapters: newCount,
  })

  try {
    const res: any = await ai(buildAiCallOptions({ ...settings, sendBookTitle }, messages))
    const raw = typeof res === 'string' ? res : res && typeof res.content === 'string' ? res.content : ''
    const text = parseNewChapterBriefText(raw)
    if (!text) return fail('empty', 'AI 没有返回内容，请再试一次')
    const chapterTitles = chapters.map((c) => String(c.title || '')).filter(Boolean)
    setNewChapterBriefCached(key, text, chapterTitles)
    return { ok: true, text, chapterTitles, cached: false }
  } catch (e) {
    return fail('error', `AI 调用失败：${errorText(e)}`)
  }
}
