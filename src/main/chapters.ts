// 章节列表 + 内容搜索（主窗口渲染层用；纯逻辑，可单测）。
import type { Book, ChapterItem } from '../shared/types'
import { menuRef } from '../shared/cache-keys'
import { splitChapters } from '../shared/chapterSplit'
import { readCacheText, removeCacheText, writeCacheText } from './localCache'
import { getReaderConfig } from './storage'
import { getLegadoConfig } from './legadoSync'

/** 章节列表每页条数（Task 11 Step 2：100/页）。 */
export const CHAPTER_PAGE_SIZE = 100
/** 内容搜索上下文：匹配词前后各取 17 字。 */
export const SEARCH_CONTEXT_CHARS = 17
/** 内容搜索一次最多返回的命中数（避免整本高频词把弹窗 DOM 撑爆）。 */
export const SEARCH_MAX_HITS = 200

/** 章节缓存的 uTools 存储键：reader/<id>/menu-cache */
export function menuCacheKey(bookId: string): string {
  return `reader/${bookId}/menu-cache`
}

/**
 * 把 menu-cache 的原始值（JSON 字符串或已是数组）解析成 ChapterItem[]。
 * 无法解析 / 非数组返回 null（调用方会重新切章）。空数组是合法缓存（书里没识别出章节）。
 */
export function parseMenuCache(raw: unknown): ChapterItem[] | null {
  if (raw === null || raw === undefined || raw === '') return null
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!Array.isArray(value)) return null
  const out: ChapterItem[] = []
  for (const row of value) {
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const name = typeof r.name === 'string' ? r.name : typeof r.title === 'string' ? r.title : ''
    const index =
      typeof r.index === 'number'
        ? r.index
        : typeof r.index === 'string' && r.index.trim() !== ''
          ? Number(r.index)
          : NaN
    if (!name.trim() || !Number.isFinite(index) || index < 0) continue
    out.push({ name: name.trim(), url: typeof r.url === 'string' ? r.url : '', index })
  }
  // chapterIndexAt 假定 index 升序：缓存里顺序乱了也排回来
  out.sort((a, b) => a.index - b.index)
  return out
}

function readMenuCache(bookId: string): ChapterItem[] | null {
  try {
    return parseMenuCache(readCacheText(menuRef(bookId)))
  } catch (e) {
    console.error('读取章节缓存失败:', e)
    return null
  }
}

function writeMenuCache(bookId: string, chapters: ChapterItem[]): void {
  try {
    if (!writeCacheText(menuRef(bookId), JSON.stringify(chapters))) throw new Error('写入本地章节缓存失败')
  } catch (e) {
    console.error('写入章节缓存失败:', e)
  }
}

/**
 * 清掉所有书的章节缓存 reader/<id>/menu-cache（chapterRegex 改变后调用）。
 * 清完下次 getChapters 会按新配置重新 splitChapters 并回写。
 * 新版本递归清理本地 menu 命名空间；同时扫同步库旧键，兼容回退/迁移残留。
 */
export function clearAllMenuCaches(): number {
  let cleared = 0
  try {
    const api = (globalThis as any).window?.api
    if (api && typeof api.cacheClear === 'function') {
      const r = api.cacheClear('menu')
      cleared += Number(r?.removed) || 0
    }
  } catch (e) {
    console.error('清除本地章节缓存失败:', e)
  }
  try {
    const allDocs = window.utools?.db?.allDocs
    if (typeof allDocs !== 'function') return cleared
    const docs = (allDocs('reader/') as any[]) || []
    for (const d of docs) {
      const id = String(d?._id ?? d?.id ?? '')
      if (!id.endsWith('/menu-cache')) continue
      try {
        window.utools.dbStorage.removeItem(id)
        cleared++
      } catch (e) {
        console.error('清除章节缓存失败:', e)
      }
    }
  } catch (e) {
    console.error('清除章节缓存失败:', e)
  }
  return cleared
}

/** 按 reader config 的 chapterRegex 切章；正则无效时退回默认规则（与 readerController 的容错一致）。 */
function splitForConfig(text: string): { title: string; index: number }[] {
  let regex = ''
  try {
    regex = (getReaderConfig().chapterRegex || '').trim()
  } catch {
    /* 非 uTools 环境：用默认规则 */
  }
  try {
    return splitChapters(text, regex)
  } catch {
    return splitChapters(text)
  }
}

/**
 * 「阅读」书（Legado）的目录：window.api.legadoGetChapterList(cfg, book.path) → ChapterItem[]。
 * cfg 的 type/url 来自书上的 subType/legadoApi（同步时写入）；accessToken 取当前 Legado 配置。
 */
async function fetchLegadoChapters(book: Book): Promise<ChapterItem[]> {
  try {
    const api = window.api
    if (!api || typeof api.legadoGetChapterList !== 'function') return []
    const all = getLegadoConfig()
    const cfg = {
      type: Number(book.subType) === 2 ? (2 as const) : (1 as const),
      accessToken: all.accessToken,
      url: String(book.legadoApi || all.url || ''),
    }
    const raw = await api.legadoGetChapterList(cfg, book.path)
    if (!Array.isArray(raw)) return []
    const out: ChapterItem[] = []
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i] as any
      if (!r || typeof r !== 'object') continue
      const name = String(r.name ?? r.title ?? '')
      if (!name.trim()) continue
      out.push({ name: name.trim(), url: String(r.url ?? i), index: i })
    }
    return out
  } catch (e) {
    console.error('获取 Legado 目录失败:', e)
    return []
  }
}

/**
 * 取一本书的章节列表（ChapterItem.index = 章节标题在全文中的起始字符下标）。
 * 优先读 reader/<id>/menu-cache（importer 给 epub 写入、或之前切过的缓存），
 * 没有就 readBookText(book) → splitChapters(text, config.chapterRegex) → 回写 menu-cache。
 */
export async function getChapters(book: Book): Promise<ChapterItem[]> {
  const cached = readMenuCache(book.id)
  if (cached) return cached

  // 「阅读」书（Legado）的目录来自服务端 getChapterList，不是 readBookText 的全文
  if (book.type === '阅读') {
    const menus = await fetchLegadoChapters(book)
    if (menus.length) writeMenuCache(book.id, menus)
    return menus
  }

  let text: string | null = null
  try {
    text = await window.api.readBookText(book)
  } catch (e) {
    console.error('读取书籍正文失败:', e)
    // 交给 ChapterListDialog 的 try/catch 显示 loadError（否则会被当成“未识别到章节”）
    throw e
  }
  if (!text) return []

  const chapters: ChapterItem[] = splitForConfig(text).map((c) => ({
    name: c.title,
    url: '',
    index: c.index,
  }))
  writeMenuCache(book.id, chapters)
  return chapters
}

/** 章节列表第 page 页（0 起）的章节。 */
export function chapterPage(chapters: ChapterItem[], page: number): ChapterItem[] {
  const p = Math.max(0, Math.floor(page) || 0)
  return chapters.slice(p * CHAPTER_PAGE_SIZE, (p + 1) * CHAPTER_PAGE_SIZE)
}

/** 章节列表总页数（至少 1 页，便于显示「第 1 / 1 页」）。 */
export function chapterPageCount(total: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / CHAPTER_PAGE_SIZE))
}

/**
 * 根据阅读进度找当前章：返回 chapters 的数组下标（最后一个 index <= progress 的章节）。
 * 进度在第一章之前时返回 -1。
 */
export function chapterIndexAt(chapters: ChapterItem[], progress: number): number {
  const pos = Number(progress) || 0
  let found = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].index <= pos) found = i
    else break
  }
  return found
}

/** 内容搜索的一条命中：index 是匹配词在全文中的起始下标（点击即 book.progress = index）。 */
export interface BookSearchHit {
  index: number
  /** 匹配词前最多 17 字 */
  before: string
  /** 命中的关键词 */
  match: string
  /** 匹配词后最多 17 字 */
  after: string
  /** before + match + after（不高亮时可直接显示） */
  snippet: string
}

/**
 * 全文搜 keyword：返回每处命中及其前后各 17 字的上下文。
 * 空关键词返回 []；命中不能和上一处重叠（从 index + keyword.length 继续找）。
 */
export function searchInBook(text: string, keyword: string, limit: number = SEARCH_MAX_HITS): BookSearchHit[] {
  if (!text || !keyword) return []
  const hits: BookSearchHit[] = []
  let from = 0
  while (hits.length < limit) {
    const index = text.indexOf(keyword, from)
    if (index < 0) break
    const start = Math.max(0, index - SEARCH_CONTEXT_CHARS)
    const end = Math.min(text.length, index + keyword.length + SEARCH_CONTEXT_CHARS)
    const before = text.slice(start, index)
    const after = text.slice(index + keyword.length, end)
    hits.push({ index, before, match: keyword, after, snippet: before + keyword + after })
    from = index + keyword.length
  }
  return hits
}
