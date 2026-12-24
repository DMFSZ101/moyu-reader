// 墨玉 · 换源
// 原版 showChangeSource / setChangeSource 语义（report-online.md §1.11）：
// 用书名搜全部书源 → 只留名称相同/包含的候选 → 选中后改 book.path/source/book_id，
// 删旧 cover/cache/menu-cache → 存书并（若正在读）重开。
import type { Book } from '../shared/types'
import type { BookSource, SearchResultItem } from '../shared/source-types'
import { getBook, saveBook } from './storage'
import { getSources } from './sourceStore'
import { menuCacheKey } from './chapters'
import { onlineCacheKey } from './readerOnline'
import { getReadingBookId, reopenAt } from './readerController'

/** 换源候选列表的 dbStorage 键（原版同键）：reader/<id>/book-source-list */
export function sourceListKey(bookId: string): string {
  return `reader/${bookId}/book-source-list`
}

/** 原版 showChangeSource 的筛选：结果书名与当前书名相同，或包含当前书名。 */
export function filterSourceCandidates(items: SearchResultItem[], bookName: string): SearchResultItem[] {
  const name = String(bookName ?? '')
  if (!name) return []
  const out: SearchResultItem[] = []
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue
    const itemName = String(item.name ?? '')
    if (!itemName) continue
    if (itemName === name || itemName.includes(name)) out.push(item)
  }
  return out
}

export function readSourceCandidates(bookId: string): SearchResultItem[] {
  try {
    const raw = window.utools.dbStorage.getItem(sourceListKey(bookId))
    if (raw === null || raw === undefined || raw === '') return []
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(value) ? (value as SearchResultItem[]) : []
  } catch (e) {
    console.error('读取换源候选失败:', e)
    return []
  }
}

export function saveSourceCandidates(bookId: string, items: SearchResultItem[]): void {
  try {
    window.utools.dbStorage.setItem(sourceListKey(bookId), JSON.stringify(items))
  } catch (e) {
    console.error('保存换源候选失败:', e)
  }
}

/**
 * Step 1 的前半段：用书名调 window.api.searchOnline(book.name, sources)，
 * 筛出书名相同/包含的候选，并把候选缓存到 reader/<id>/book-source-list。
 */
export async function searchSourceCandidates(book: Book, sources?: BookSource[]): Promise<SearchResultItem[]> {
  if (!book || !book.name) return []
  const list = sources ?? getSources()
  let items: SearchResultItem[] = []
  try {
    const api = window.api
    if (!api || typeof api.searchOnline !== 'function') return []
    items = await api.searchOnline(book.name, list)
  } catch (e) {
    console.error('换源搜索失败:', e)
    return []
  }
  const candidates = filterSourceCandidates(Array.isArray(items) ? items : [], book.name)
  // 不管有没有结果都写：空数组用来清掉上一次搜索留下的旧候选，避免再点到陈旧候选。
  saveSourceCandidates(book.id, candidates)
  return candidates
}

/** 候选的书源名：优先 sourceSnapshot.source_name，其次 SearchResultItem.source。 */
export function candidateSourceName(item: SearchResultItem): string {
  return String(item?.sourceSnapshot?.source_name ?? item?.source ?? '')
}

/** 原版 setChangeSource 按 (url, source_name) 在候选列表里找回选中的那一条。 */
export function findSourceCandidate(
  items: SearchResultItem[],
  url: string,
  sourceName: string,
): SearchResultItem | null {
  for (const item of items || []) {
    if (!item) continue
    if (item.url === url && candidateSourceName(item) === sourceName) return item
  }
  return null
}

/** 当前书是否已经就是这个候选（同 path 同 source_name）→ 无需切换。 */
export function isSameSourceBook(book: Book, item: SearchResultItem): boolean {
  return book.path === item.url && String(book.source?.source_name ?? '') === candidateSourceName(item)
}

/** 换源要改的字段：name / path / source / book_id / cover（原版 setChangeSource 的字段）。 */
export function sourceSwitchPatch(book: Book, item: SearchResultItem): Partial<Book> {
  let snapshot: BookSource | undefined = item.sourceSnapshot
  if (!snapshot) {
    try {
      snapshot = getSources().find(s => s.source_name === item.source)
    } catch {
      /* 无 utools 环境：沿用 book.source */
    }
  }
  return {
    name: item.name || book.name,
    path: String(item.url || ''),
    source: snapshot ?? book.source,
    book_id: item.book_id || '',
    cover: item.cover || '',
  }
}

/** 删掉旧书的缓存：reader/<id>/cache 与 reader/<id>/menu-cache。返回删掉的键。 */
export function clearSourceSwitchCaches(bookId: string): string[] {
  const removed: string[] = []
  for (const key of [onlineCacheKey(bookId), menuCacheKey(bookId)]) {
    try {
      if (window.utools.dbStorage.getItem(key) != null) {
        window.utools.dbStorage.removeItem(key)
        removed.push(key)
      }
    } catch (e) {
      console.error('清除换源缓存失败:', e)
    }
  }
  return removed
}

export interface SwitchBookSourceDeps {
  /** 该书是否正在阅读器里（默认真实 readerController） */
  isReading?: (bookId: string) => boolean
  /** 重开阅读器（默认 reopenAt） */
  reopen?: (bookId: string) => void
}

/**
 * 换源：改 book.path/source/book_id（+name/cover）→ 删旧 cover/cache/menu-cache → saveBook
 * → 正在读就重开（原版 setChangeSource）。
 * 返回换源后的 book；书不存在 / 候选无效返回 null；已经同源时原样返回。
 */
export async function switchBookSource(
  bookId: string,
  item: SearchResultItem,
  deps: SwitchBookSourceDeps = {},
): Promise<Book | null> {
  const book = getBook(bookId)
  if (!book || !item || !item.url) return null
  if (isSameSourceBook(book, item)) return book

  const oldCover = book.cover
  clearSourceSwitchCaches(bookId)
  if (oldCover) {
    try {
      window.utools?.db?.remove?.(oldCover)
    } catch (e) {
      console.error('删除旧封面失败:', e)
    }
  }

  const next: Book = { ...book, ...sourceSwitchPatch(book, item) }
  saveBook(next)

  const isReading = deps.isReading ?? ((id: string) => getReadingBookId() === id)
  if (isReading(bookId)) {
    if (deps.reopen) deps.reopen(bookId)
    else reopenAt(bookId, {})
  }

  try {
    window.utools?.showNotification?.('书源切换成功')
  } catch {
    /* ignore */
  }
  return next
}

/** 原版 setChangeSource 的入口：从 reader/<id>/book-source-list 按 (url, source_name) 找回选中候选再切。 */
export async function switchBookSourceByChoice(
  bookId: string,
  url: string,
  sourceName: string,
): Promise<Book | null> {
  const candidate = findSourceCandidate(readSourceCandidates(bookId), url, sourceName)
  if (!candidate) return null
  return switchBookSource(bookId, candidate)
}
