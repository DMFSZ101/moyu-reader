// 书架增强：排序（阅读历史 / 字数 / 进度 / 书名）+ 多选批量操作（分类 / 删除 / 导出）。
import type { Book } from '../shared/types'
import { getBookProgress, isLocalBook } from './bookProgress'
import { getBook, removeBook, saveBook } from './storage'
import { exportTxt } from './batchCache'

export type BookSortMode = 'default' | 'recent' | 'chars' | 'progress' | 'title'

export const BOOK_SORT_OPTIONS: { value: BookSortMode; label: string }[] = [
  { value: 'default', label: '默认排序' },
  { value: 'recent', label: '阅读历史' },
  { value: 'chars', label: '字数' },
  { value: 'progress', label: '阅读进度' },
  { value: 'title', label: '书名' },
]

/** 最近阅读时间：lastReadAt（readerController 打开/翻页时写入）；
 *  旧数据没有 lastReadAt 时，只有已开始读（progress > 0）的书才退回 updateTime；
 *  从未读过的书返回 0 → 列表显示「未读」而不是一个假时间。 */
export function bookLastReadAt(book: Book): number {
  const t = Number(book.lastReadAt) || 0
  if (t) return t
  const progress = Number(book.progress) || 0
  if (progress > 0) return Number(book.updateTime) || 0
  return 0
}

/** 绝对日期 YYYY-MM-DD（>= 30 天的「最近阅读」列用）。 */
export function absoluteReadDate(ts: number): string {
  const d = new Date(Number(ts) || 0)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 「最近阅读」的悬停完整时间：YYYY-MM-DD HH:mm。 */
export function readTimeTitle(ts: number): string {
  const t = Number(ts) || 0
  if (!t) return '还没有阅读记录'
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 字数：本地书 textLength（导入时写入）；在线书没有正文字数 → 0（排最后）。 */
export function bookWordCount(book: Book): number {
  const n = Number(book.textLength)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * v11 列表视图「最近阅读」列（P0-4）：
 *   < 24h：刚刚 / 今天 / N 小时前
 *   < 30 天：N 天前
 *   >= 30 天：绝对日期（2025-09-18）
 *   没有阅读记录（0）：未读
 */
export function relativeReadLabel(ts: number, now: number = Date.now()): string {
  const t = Number(ts) || 0
  if (!t) return '未读'
  const diff = now - t
  if (diff < 0) return absoluteReadDate(t)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return '今天'
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return absoluteReadDate(t)
}

/** P1-1 封面长书名排版分档：≤5 字大、6–9 字中、≥10 字小。 */
export type CoverTitleTier = 'large' | 'medium' | 'small'

export function coverTitleTier(name: string): CoverTitleTier {
  const len = Array.from(String(name ?? '')).length
  return len <= 5 ? 'large' : len <= 9 ? 'medium' : 'small'
}

export function coverTitleSize(name: string): number {
  const tier = coverTitleTier(name)
  return tier === 'large' ? 26 : tier === 'medium' ? 21 : 17
}

/**
 * v11 列表视图「阅读进度」列的章节副标题。
 * 在线书：第 N / 总 章（未开始 → 共 N 章 · 未开始）；
 * 本地书：章数（有 chapterCount）或字数；都没有 → —。
 */
export function bookChapterLabel(book: Book): string {
  if (isLocalBook(book.type)) {
    const n = Number(book.chapterCount) || 0
    if (n > 0) return `共 ${n} 章`
    const len = bookWordCount(book)
    if (len > 0) return len >= 10000 ? `${(len / 10000).toFixed(1)} 万字` : `${len} 字`
    return '—'
  }
  const total = Number(book.chapterCount) || 0
  const pos = Number(book.progress) || 0
  if (total > 0) return pos > 0 ? `第 ${pos} / ${total} 章` : `共 ${total} 章 · 未开始`
  return '—'
}

/** 书架搜索：按书名 / 作者 / 分类做不区分大小写的包含匹配；空查询返回原列表。 */
export function filterBooksByQuery(books: Book[], query: string): Book[] {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return books
  return books.filter((b) =>
    [b.name, b.author, b.kind].some((field) => String(field ?? '').toLowerCase().includes(q)),
  )
}

/** 返回排过序的新数组（不改 books；相等时保持原顺序）。 */
export function sortBooks(books: Book[], mode: BookSortMode = 'default'): Book[] {
  const list = [...books]
  switch (mode) {
    case 'recent':
      return list.sort((a, b) => bookLastReadAt(b) - bookLastReadAt(a))
    case 'chars':
      return list.sort((a, b) => bookWordCount(b) - bookWordCount(a))
    case 'progress':
      return list.sort((a, b) => getBookProgress(b).percent - getBookProgress(a).percent)
    case 'title':
      return list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans'))
    default:
      return list
  }
}

/* ----------------------------- 多选批量操作 ----------------------------- */

/** 批量改分类：逐本 getBook → saveBook({...book, kind})；返回成功改掉的条数。 */
export function batchSetKind(ids: string[], kind: string): number {
  let n = 0
  for (const id of ids) {
    const b = getBook(id)
    if (!b) continue
    saveBook({ ...b, kind })
    n++
  }
  return n
}

/** 批量删除：逐本 removeBook；返回删掉的条数。 */
export function batchRemoveBooks(ids: string[]): number {
  let n = 0
  for (const id of ids) {
    if (!getBook(id)) continue
    removeBook(id)
    n++
  }
  return n
}

export interface BatchExportResult {
  ok: number
  failed: number
  dir: string
}

/** 批量导出 TXT 到 dir（每本「书名.txt」，同名单本覆盖）。 */
export async function batchExportBooks(books: Book[], dir: string): Promise<BatchExportResult> {
  const base = String(dir || '').replace(/[\\/]+$/, '')
  let ok = 0
  let failed = 0
  for (const book of books) {
    try {
      // 实际写入目录由 preload 的目录对话框白名单约束（这里只要求写到该目录）
      const res = await exportTxt(book, { intoExportDir: true })
      if (res.ok) ok++
      else failed++
    } catch (e) {
      console.error('批量导出失败:', book?.name, e)
      failed++
    }
  }
  return { ok, failed, dir: base }
}
