// 「关注书籍更新 · 规则版」（AI roadmap Step 1，不调 AI）的纯函数：
// 书卡徽标 /「有更新」筛选 / 启动行内提示共用同一套判定，避免各处各写一遍。
import type { Book } from '../shared/types'

/** 这本书是否关注更新：默认关注（只有显式 followed === false 才不关注）。 */
export function isBookUpdateFollowed(book: Book): boolean {
  return book?.onlineSync?.followed !== false
}

/** 未看的新增章数（onlineSync.newChapters，非法值 → 0）。 */
export function getNewChapterCount(book: Book): number {
  const n = Number(book?.onlineSync?.newChapters)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** 这本书现在算不算「有更新」：关注中 + newChapters > 0。徽标 / 筛选 / 启动提示统一用它。 */
export function hasBookUpdate(book: Book): boolean {
  return isBookUpdateFollowed(book) && getNewChapterCount(book) > 0
}

/** 「有更新」筛选：只留关注中且有未看新章的书（保持原顺序，不改原数组）。 */
export function filterUpdatedBooks(books: Book[]): Book[] {
  return (books || []).filter(hasBookUpdate)
}

/** 有更新的书数（筛选按钮 / 启动提示的计数）。 */
export function countUpdatedBooks(books: Book[]): number {
  return filterUpdatedBooks(books).length
}

/** 书卡徽标文案：「更新 +N 章」。没有更新时返回空串。 */
export function updateBadgeText(book: Book): string {
  const n = getNewChapterCount(book)
  return n > 0 ? `更新 +${n} 章` : ''
}

/** justUpdatedAt 是否在 withinMs 内（默认 24h）→ 可显示「刚刚更新」小字。 */
export function isJustUpdated(
  book: Book,
  now: number = Date.now(),
  withinMs: number = 24 * 60 * 60 * 1000,
): boolean {
  const t = Number(book?.onlineSync?.justUpdatedAt) || 0
  return t > 0 && now >= t && now - t <= withinMs
}

/**
 * 打开在线书 / 翻章后调用（纯函数，返回新对象）：
 * - newChapters 清 0（未看新章已读，徽标消失）；
 * - lastReadChapterCount 记成 chapterIndex + 1（0-based 章索引 → 读到第几章）。
 * 非「在线」书原样返回（「阅读」书不走自动更新）。
 */
export function markOnlineBookSeen(book: Book, chapterIndex: number = Number(book?.progress) || 0): Book {
  if (!book || book.type !== '在线') return book
  const sync = book.onlineSync || {}
  const seq = Math.max(0, Math.floor(Number(chapterIndex) || 0)) + 1
  return { ...book, onlineSync: { ...sync, newChapters: 0, lastReadChapterCount: seq } }
}

/** 切换「关注更新」：followed 写回 onlineSync，返回新 book（不落盘，调用方 saveBook）。 */
export function withUpdateFollowed(book: Book, followed: boolean): Book {
  const sync = book.onlineSync || {}
  return { ...book, onlineSync: { ...sync, followed: !!followed } }
}
