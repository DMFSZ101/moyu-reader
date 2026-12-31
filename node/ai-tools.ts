// 墨玉阅读只读 AI/MCP 工具运行时（preload 注册 handler；单测可直接构造）。
// 只读：reader/book/* 文档、本地书附件正文、本地 batch/online 缓存；不写任何存储、不联网、不接受路径/URL。
import { batchEntryRef, batchIndexRef, type CacheNamespace } from '../src/shared/cache-keys'
import { splitChapters } from '../src/shared/chapterSplit'
import type { Book } from '../src/shared/types'
import { getBookProgress } from '../src/main/bookProgress'
import { getNewChapterCount, hasBookUpdate } from '../src/main/bookUpdates'
import { filterJunkBooks } from '../src/main/junkFilter'

export const TOOL_MAX_SEARCH_TEXT_CHARS = 2_000_000
export const TOOL_MAX_SEARCH_LOCAL_BOOKS = 20
export const TOOL_MAX_CHAPTER_CHARS = 20_000
export const TOOL_MAX_HITS_PER_BOOK = 3

export interface MoyuToolDeps {
  utools: any
  /** 读本地缓存（preload 传入含旧键回退的适配器）；测试可注入内存 Map */
  cacheGet?: (ns: CacheNamespace, key: string) => string | null
}

export type MoyuToolHandler = (params?: unknown, ctx?: unknown) => unknown

export interface MoyuToolRuntime {
  handlers: Record<string, MoyuToolHandler>
  names: string[]
}

function fail(message: string): never {
  throw new Error(message)
}

function asParams(params: unknown, allowed: string[]): Record<string, unknown> {
  if (params === undefined || params === null) return {}
  if (typeof params !== 'object' || Array.isArray(params)) fail('参数必须是对象')
  const o = params as Record<string, unknown>
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) fail(`不支持的参数：${k}`)
  }
  return o
}

function parseLimit(raw: unknown, def: number, max: number): number {
  if (raw === undefined || raw === null) return def
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > max) fail(`limit 必须是 1–${max} 的整数`)
  return n
}

function parseBookId(raw: unknown, optional = false): string | undefined {
  if (raw === undefined || raw === null) {
    if (optional) return undefined
    fail('缺少 bookId')
  }
  if (typeof raw !== 'string') fail('bookId 必须是字符串')
  const id = raw.trim()
  if (!id || id.length > 128) fail('bookId 长度必须为 1–128')
  return id
}

function parseChapterIndex(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0 || n > 100000) fail('chapterIndex 必须是 0–100000 的整数')
  return n
}

function parseQuery(raw: unknown): string {
  if (typeof raw !== 'string') fail('query 必须是字符串')
  const q = raw.trim()
  if (!q) fail('query 不能为空')
  if (q.length > 80) fail('query 最长 80 个字符')
  return q
}

function readBooks(utools: any): Book[] {
  // 搜索框推送与工具共用只读书架读取
  let docs: any[] = []
  try {
    const list = utools?.db?.allDocs?.('reader/book/')
    docs = Array.isArray(list) ? list : []
  } catch {
    docs = []
  }
  const books: Book[] = []
  for (const d of docs) {
    let v: any = d?.value
    if (typeof v === 'string') {
      try {
        v = JSON.parse(v)
      } catch {
        continue
      }
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue
    if (typeof v.id !== 'string' || !v.id) continue
    if (typeof v.name !== 'string' || !v.name) continue
    books.push(v as Book)
  }
  try {
    return filterJunkBooks(books)
  } catch {
    return books
  }
}

/** 只读读取书架（过滤垃圾书）；供搜索框推送（preload）复用。 */
export { readBooks as readShelfBooks }

function safeText(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function isLocalType(type: unknown): boolean {
  return type === 'txt' || type === 'epub' || type === 'mobi'
}

function bookSummary(b: Book): Record<string, unknown> {
  const prog = getBookProgress(b)
  return {
    id: String(b.id),
    name: safeText(b.name) || '未命名',
    author: safeText(b.author),
    kind: safeText(b.kind),
    type: safeText(b.type),
    progressPercent: prog.percent,
    chapterCount: Math.max(0, Math.floor(Number(b.chapterCount) || 0)),
    newChapters: getNewChapterCount(b),
    hasUpdate: hasBookUpdate(b),
    lastReadAt: Math.max(0, Number(b.lastReadAt) || 0),
  }
}

function readLocalBookText(utools: any, book: Book, maxChars: number): { text: string; truncated: boolean } {
  const paths = String(book.path || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  let out = ''
  let truncated = false
  for (const p of paths) {
    let raw: any = null
    try {
      raw = utools?.db?.getAttachment?.(p)
    } catch {
      raw = null
    }
    if (raw === null || raw === undefined) continue
    let s = ''
    try {
      if (typeof raw === 'string') s = raw
      else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) s = raw.toString('utf8')
      else if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) s = Buffer.from(raw as any).toString('utf8')
      else if (Array.isArray(raw)) s = Buffer.from(raw).toString('utf8')
    } catch {
      s = ''
    }
    if (!s) continue
    if (out.length + s.length > maxChars) {
      out += s.slice(0, Math.max(0, maxChars - out.length))
      truncated = true
      break
    }
    out += s
  }
  return { text: out, truncated }
}

function chaptersOf(book: Book, text: string): Array<{ title: string; index: number }> {
  try {
    const list = splitChapters(text)
      .map((c) => ({ title: String(c.title || '').trim(), index: Number(c.index) || 0 }))
      .filter((c) => c.title && c.index >= 0)
      .sort((a, b) => a.index - b.index)
    if (list.length) return list
  } catch {
    /* fall through */
  }
  return [{ title: safeText(book.name) || '正文', index: 0 }]
}

function chapterAtPos(chapters: Array<{ title: string; index: number }>, pos: number): number {
  let found = 0
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].index <= pos) found = i
    else break
  }
  return found
}

function cacheJson<T>(deps: MoyuToolDeps, ns: CacheNamespace, key: string): T | null {
  try {
    const raw = deps.cacheGet?.(ns, key)
    if (typeof raw !== 'string' || !raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function contentSnippet(text: string, pos: number, len: number): string {
  const before = Math.max(0, pos - 30)
  const after = Math.min(text.length, pos + len + 30)
  return text.slice(before, after).replace(/\s+/g, ' ').trim()
}

/** 构造四个只读 handler（同步；错误以抛出明确 Error 或 {ok:false,error} 返回）。 */
export function createMoyuToolHandlers(deps: MoyuToolDeps): MoyuToolRuntime {
  const getBooks = (): Book[] => readBooks(deps.utools)

  const handlers: Record<string, MoyuToolHandler> = {
    moyu_get_bookshelf(params?: unknown): unknown {
      const p = asParams(params, ['limit'])
      const limit = parseLimit(p.limit, 20, 50)
      const books = getBooks()
      const sorted = books
        .map((b, i) => ({ b, i }))
        .sort((x, y) => (Number(y.b.lastReadAt) || 0) - (Number(x.b.lastReadAt) || 0) || x.i - y.i)
        .map((x) => x.b)
      return { ok: true, total: books.length, books: sorted.slice(0, limit).map(bookSummary) }
    },

    moyu_get_reading_progress(params?: unknown): unknown {
      const p = asParams(params, ['bookId'])
      const bookId = parseBookId(p.bookId, true)
      const books = getBooks()
      const sorted = books
        .map((b, i) => ({ b, i }))
        .sort((x, y) => (Number(y.b.lastReadAt) || 0) - (Number(x.b.lastReadAt) || 0) || x.i - y.i)
        .map((x) => x.b)
      if (bookId) {
        const b = books.find((x) => String(x.id) === bookId)
        if (!b) return { ok: false, error: '未找到书籍' }
        return { ok: true, book: bookSummary(b) }
      }
      return {
        ok: true,
        current: sorted.length ? bookSummary(sorted[0]) : null,
        recent: sorted.slice(0, 10).map(bookSummary),
      }
    },

    moyu_search_books(params?: unknown): unknown {
      const p = asParams(params, ['query', 'limit'])
      const query = parseQuery(p.query)
      const limit = parseLimit(p.limit, 10, 30)
      const qLower = query.toLowerCase()
      const books = getBooks()
      const results: Array<Record<string, unknown>> = []
      let truncated = false

      // 1) 元数据匹配（所有书）
      for (const b of books) {
        const name = safeText(b.name)
        const hay = `${name} ${safeText(b.author)} ${safeText(b.kind)}`.toLowerCase()
        if (!hay.includes(qLower)) continue
        results.push({
          bookId: String(b.id),
          bookName: name,
          type: safeText(b.type),
          source: 'metadata',
          snippet: `${name}${b.author ? ' · ' + b.author : ''}${b.kind ? ' · ' + b.kind : ''}`.slice(0, 160),
        })
        if (results.length >= limit) {
          truncated = true
          break
        }
      }

      // 2) 本地书正文匹配（最多前 20 本，单本最多前 2,000,000 字符，每本最多 3 条）
      if (results.length < limit) {
        let checked = 0
        for (const b of books) {
          if (checked >= TOOL_MAX_SEARCH_LOCAL_BOOKS) {
            truncated = true
            break
          }
          if (!isLocalType(b.type)) continue
          checked++
          const read = readLocalBookText(deps.utools, b, TOOL_MAX_SEARCH_TEXT_CHARS)
          if (read.truncated) truncated = true
          const text = read.text
          if (!text) continue
          const low = text.toLowerCase()
          let from = 0
          let hits = 0
          while (hits < TOOL_MAX_HITS_PER_BOOK && results.length < limit) {
            const pos = low.indexOf(qLower, from)
            if (pos < 0) break
            const chapters = chaptersOf(b, text)
            const ci = chapterAtPos(chapters, pos)
            results.push({
              bookId: String(b.id),
              bookName: safeText(b.name),
              type: safeText(b.type),
              source: 'content',
              snippet: contentSnippet(text, pos, query.length),
              chapterIndex: ci,
              chapterTitle: chapters[ci]?.title || '',
            })
            hits++
            from = pos + Math.max(1, query.length)
          }
          if (results.length >= limit) {
            // 还有可能命中但达到上限：保守标记截断
            truncated = true
            break
          }
        }
      }

      return { ok: true, query, total: results.length, truncated, results }
    },

    moyu_get_chapter_text(params?: unknown): unknown {
      const p = asParams(params, ['bookId', 'chapterIndex'])
      const bookId = parseBookId(p.bookId, false) as string
      const requested = parseChapterIndex(p.chapterIndex)
      const books = getBooks()
      const b = books.find((x) => String(x.id) === bookId)
      if (!b) return { ok: false, error: '未找到书籍' }
      const bookName = safeText(b.name)

      if (isLocalType(b.type)) {
        const read = readLocalBookText(deps.utools, b, TOOL_MAX_SEARCH_TEXT_CHARS)
        if (!read.text.trim()) {
          return { ok: true, available: false, bookId, bookName, reason: '本地书正文不可用（附件未找到或为空）' }
        }
        const chapters = chaptersOf(b, read.text)
        const progressIdx = chapterAtPos(chapters, Math.max(0, Number(b.progress) || 0))
        const idx = requested === undefined ? progressIdx : requested
        if (idx < 0 || idx >= chapters.length) {
          return { ok: false, error: `章节序号超出范围（共 ${chapters.length} 章）` }
        }
        const start = Math.max(0, Math.min(chapters[idx].index, read.text.length))
        const end = idx + 1 < chapters.length ? Math.max(start, Math.min(chapters[idx + 1].index, read.text.length)) : read.text.length
        let content = read.text.slice(start, end).trim()
        const cut = content.length > TOOL_MAX_CHAPTER_CHARS
        if (cut) content = content.slice(0, TOOL_MAX_CHAPTER_CHARS)
        return {
          ok: true,
          available: true,
          bookId,
          bookName,
          chapterIndex: idx,
          chapterTitle: chapters[idx].title || bookName,
          chapterCount: chapters.length,
          text: content,
          truncated: cut || read.truncated,
        }
      }

      // 在线 / 阅读：只读本地已缓存章节（batch 优先，其次当前章 online 缓存），不抓网
      const idx = requested === undefined ? Math.max(0, Math.floor(Number(b.progress) || 0)) : requested
      const indicesRaw = deps.cacheGet?.('batch', batchIndexRef(bookId).key) || null
      let indices: number[] = []
      if (indicesRaw) {
        try {
          const parsed = JSON.parse(indicesRaw)
          if (Array.isArray(parsed)) indices = parsed.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x >= 0)
        } catch {
          indices = []
        }
      }
      if (indices.includes(idx)) {
        const entry = cacheJson<{ title?: string; content?: string }>(deps, 'batch', batchEntryRef(bookId, idx).key)
        if (entry && typeof entry.content === 'string' && entry.content.length) {
          const cut = entry.content.length > TOOL_MAX_CHAPTER_CHARS
          return {
            ok: true,
            available: true,
            bookId,
            bookName,
            chapterIndex: idx,
            chapterTitle: safeText(entry.title) || `第 ${idx + 1} 章`,
            chapterCount: Math.max(0, Math.floor(Number(b.chapterCount) || 0)),
            text: cut ? entry.content.slice(0, TOOL_MAX_CHAPTER_CHARS) : entry.content,
            truncated: cut,
          }
        }
      }
      const online = cacheJson<{ curChapter?: number; curContent?: string }>(deps, 'online', bookId)
      if (online && Number(online.curChapter) === idx && typeof online.curContent === 'string' && online.curContent) {
        const cut = online.curContent.length > TOOL_MAX_CHAPTER_CHARS
        return {
          ok: true,
          available: true,
          bookId,
          bookName,
          chapterIndex: idx,
          chapterTitle: `第 ${idx + 1} 章`,
          chapterCount: Math.max(0, Math.floor(Number(b.chapterCount) || 0)),
          text: cut ? online.curContent.slice(0, TOOL_MAX_CHAPTER_CHARS) : online.curContent,
          truncated: cut,
        }
      }
      return {
        ok: true,
        available: false,
        bookId,
        bookName,
        chapterIndex: idx,
        chapterCount: Math.max(0, Math.floor(Number(b.chapterCount) || 0)),
        reason: '该章节尚未在本地缓存，请先在墨玉阅读中打开或批量缓存后再试',
      }
    },
  }

  return { handlers, names: Object.keys(handlers) }
}
