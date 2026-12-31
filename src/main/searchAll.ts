// 跨书全文搜索
//
// 遍历 listBooks()：本地书走 window.api.readBookText(book)（完整正文）；
// 在线 / 「阅读」书没有全文接口，只搜已有缓存 —— 批量缓存 reader/<id>/batch-cache/<i>
// 与当前章缓存 reader/<id>/cache。返回的每条命中：
//   { bookId, chapter, snippet, index, chapterIndex, offset }
// 本地书 index = 全文绝对下标（直接当 book.progress 用）；
// 在线书 index = 章节内偏移（offset 同值），chapterIndex = 章节序号（book.progress）。
// searchHitPatch(book, hit) 给出点击跳转要写回 book 的补丁。

import type { Book, ChapterItem } from '../shared/types'
import { menuRef } from '../shared/cache-keys'
import { isLocalBook } from './bookProgress'
import { chapterIndexAt, parseMenuCache, searchInBook } from './chapters'
import { readCacheText } from './localCache'
import { getReaderConfig, listBooks } from './storage'
import { splitChapters } from '../shared/chapterSplit'
import { readBatchCacheEntry, readBatchCacheIndices } from './batchCache'
import { readOnlineCache, readOnlineMenuCache } from './readerOnline'

export const SEARCH_ALL_MAX_HITS = 200
export const SEARCH_ALL_PER_BOOK = 50

export interface SearchAllHit {
  bookId: string
  bookName: string
  /** 章节名（本地书没有章节时为 ''） */
  chapter: string
  /** 命中词前后各 17 字的上下文 */
  snippet: string
  /** 本地书：全文绝对下标；在线书：章节内偏移 */
  index: number
  /** 章节序号（本地书按切章结果的下标；在线书就是章序号） */
  chapterIndex: number
  /** 章节内偏移（在线书跳转 chapterProgress 用） */
  offset: number
}

export interface SearchAllOptions {
  /** 每本书最多返回多少条（默认 SEARCH_ALL_PER_BOOK） */
  perBook?: number
  /** 总共最多返回多少条（默认 SEARCH_ALL_MAX_HITS） */
  maxHits?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** 测试用：直接给书列表（默认 listBooks()） */
  books?: Book[]
}

/** 一段可搜索文本：start 是它在书里的起始下标（本地书用；在线书为 0）。 */
export interface SearchSection {
  chapterIndex: number
  chapter: string
  start: number
  text: string
}

/** 本地书章节表：优先 menu-cache；没有就按 reader config 的 chapterRegex 现切。 */
function localChapters(book: Book, text: string): ChapterItem[] {
  try {
    const cached = parseMenuCache(readCacheText(menuRef(book.id)))
    if (cached && cached.length) return cached
  } catch {
    /* ignore */
  }
  try {
    const regex = (getReaderConfig().chapterRegex || '').trim()
    return splitChapters(text, regex).map((c) => ({ name: c.title, url: '', index: c.index }))
  } catch {
    return []
  }
}

/** 把本地书全文按章节切成 section（章节名 + 绝对起始位置）。 */
export function localSections(text: string, chapters: ChapterItem[]): SearchSection[] {
  if (!text) return []
  if (!chapters.length) return [{ chapterIndex: -1, chapter: '', start: 0, text }]
  const out: SearchSection[] = []
  const first = Math.max(0, Math.min(chapters[0].index, text.length))
  if (first > 0) out.push({ chapterIndex: -1, chapter: '', start: 0, text: text.slice(0, first) })
  for (let i = 0; i < chapters.length; i++) {
    const start = Math.max(0, Math.min(chapters[i].index, text.length))
    const end = i + 1 < chapters.length ? Math.max(start, Math.min(chapters[i + 1].index, text.length)) : text.length
    out.push({ chapterIndex: i, chapter: chapters[i].name || '', start, text: text.slice(start, end) })
  }
  return out
}

/** 在线 / 「阅读」书的可搜索文本：批量缓存各章 + 当前章缓存（同章优先批量缓存）。 */
export function onlineSections(book: Book): SearchSection[] {
  const menus = (() => {
    try {
      return readOnlineMenuCache(book.id) || []
    } catch {
      return []
    }
  })()
  const byIndex = new Map<number, SearchSection>()

  try {
    for (const i of readBatchCacheIndices(book.id)) {
      const e = readBatchCacheEntry(book.id, i)
      if (!e || typeof e.content !== 'string' || !e.content) continue
      byIndex.set(i, {
        chapterIndex: i,
        chapter: e.title || menus[i]?.name || '',
        start: 0,
        text: e.content,
      })
    }
  } catch {
    /* ignore */
  }

  try {
    const cache = readOnlineCache(book.id)
    if (cache && typeof cache.curContent === 'string' && cache.curContent && !byIndex.has(cache.curChapter)) {
      byIndex.set(cache.curChapter, {
        chapterIndex: cache.curChapter,
        chapter: menus[cache.curChapter]?.name || '',
        start: 0,
        text: cache.curContent,
      })
    }
  } catch {
    /* ignore */
  }

  return [...byIndex.values()].sort((a, b) => a.chapterIndex - b.chapterIndex)
}

/** 取一本书的可搜索文本段；本地书读 readBookText，其余用缓存。读不到返回 []。 */
export async function loadSearchSections(book: Book): Promise<SearchSection[]> {
  if (isLocalBook(book.type)) {
    let text: string | null = null
    try {
      text = await window.api.readBookText(book)
    } catch (e) {
      console.error('跨书搜索：readBookText 失败', book?.name, e)
      return []
    }
    if (!text) return []
    return localSections(text, localChapters(book, text))
  }
  return onlineSections(book)
}

/**
 * 跨书全文搜索：依次搜每本书（本地 handle 全部；在线只搜缓存），命中带书名 / 章节 / 片段。
 * 空关键词 / 全空白 → []。
 */
export async function searchAllBooks(keyword: string, options: SearchAllOptions = {}): Promise<SearchAllHit[]> {
  const kw = String(keyword ?? '').trim()
  if (!kw) return []
  const books = options.books ?? safeListBooks()
  const perBook = Math.max(1, Math.floor(Number(options.perBook) || SEARCH_ALL_PER_BOOK))
  const maxHits = Math.max(1, Math.floor(Number(options.maxHits) || SEARCH_ALL_MAX_HITS))
  const out: SearchAllHit[] = []

  for (let i = 0; i < books.length; i++) {
    if (out.length >= maxHits) break
    if (options.signal?.aborted) break
    const book = books[i]
    let sections: SearchSection[] = []
    try {
      sections = await loadSearchSections(book)
    } catch (e) {
      console.error('跨书搜索失败:', book?.name, e)
      sections = []
    }
    let found = 0
    for (const sec of sections) {
      if (found >= perBook || out.length >= maxHits) break
      const limit = Math.min(perBook - found, maxHits - out.length)
      if (limit <= 0 || !sec.text) continue
      const hits = searchInBook(sec.text, kw, limit)
      for (const h of hits) {
        out.push({
          bookId: book.id,
          bookName: book.name,
          chapter: sec.chapter,
          snippet: h.snippet,
          index: isLocalBook(book.type) ? sec.start + h.index : h.index,
          chapterIndex: sec.chapterIndex,
          offset: h.index,
        })
        found++
      }
    }
    try {
      options.onProgress?.(i + 1, books.length)
    } catch {
      /* ignore */
    }
  }
  return out
}

function safeListBooks(): Book[] {
  try {
    return listBooks()
  } catch {
    return []
  }
}

/** 点击一条跨书搜索命中时，写回 book 的补丁（本地书 = 全文下标；在线 = 章序号 + 章内偏移）。 */
export function searchHitPatch(book: Book, hit: SearchAllHit): Partial<Book> {
  if (isLocalBook(book.type)) return { progress: Math.max(0, Number(hit.index) || 0) }
  return { progress: Math.max(0, Number(hit.chapterIndex) || 0), chapterProgress: Math.max(0, Number(hit.offset) || 0) }
}

/** 把 snippet 按关键词切成 pre / match / post 三段（对话框高亮用；空关键词整段当 pre）。 */
export function splitSnippet(snippet: string, keyword: string): { pre: string; match: string; post: string } {
  const s = String(snippet ?? '')
  const kw = String(keyword ?? '')
  if (!kw) return { pre: s, match: '', post: '' }
  const i = s.indexOf(kw)
  if (i < 0) return { pre: s, match: '', post: '' }
  return { pre: s.slice(0, i), match: kw, post: s.slice(i + kw.length) }
}

/** 命中所在章节名（本地书的 section 已经填了；这个函数给需要从 chapters 反查的调用方）。 */
export function chapterNameAt(chapters: ChapterItem[], index: number): string {
  const i = chapterIndexAt(chapters, index)
  return i >= 0 ? chapters[i].name || '' : ''
}
