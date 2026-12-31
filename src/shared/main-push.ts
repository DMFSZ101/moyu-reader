// 搜索框动态推送（feature.mainPush）纯逻辑：不依赖 DOM / Node / uTools。
import type { Book } from './types'
import { getBookProgress } from '../main/bookProgress'
import { getNewChapterCount, hasBookUpdate } from '../main/bookUpdates'

export interface MainPushResult {
  icon?: string
  text: string
  title?: string
}

export const MAIN_PUSH_ICON = 'logo.png'
export const QUICK_MAX_AGE_MS = 30_000

export type QuickAction =
  | { kind: 'continue'; bookName: string }
  | { kind: 'updates' }
  | { kind: 'open' }

export type PendingQuickAction = QuickAction & { at: number }

/** 选「继续阅读」的那本：最近打开过（lastReadAt 最大）；都没有记录则第一本。 */
export function pickContinueBook(books: Book[]): Book | null {
  const list = (books || []).filter((b) => b && b.id)
  if (!list.length) return null
  let best = list[0]
  let bestAt = Number(best.lastReadAt) || 0
  for (const b of list) {
    const at = Number(b.lastReadAt) || 0
    if (at > bestAt) {
      best = b
      bestAt = at
    }
  }
  return best
}

export function continueBookMeta(book: Book): string {
  const percent = getBookProgress(book).percent
  if (book.type === '在线' || book.type === '阅读') {
    const chapterNo = Math.max(0, Math.floor(Number(book.progress) || 0)) + 1
    return `第 ${chapterNo} 章 · 已读 ${percent}%`
  }
  return `已读 ${percent}%`
}

export function buildMainPushItems(books: Book[]): MainPushResult[] {
  const list = (books || []).filter((b) => b && b.id)
  const updated = list.filter(hasBookUpdate).length
  const items: MainPushResult[] = []
  if (!list.length) {
    items.push({
      icon: MAIN_PUSH_ICON,
      text: '打开墨玉阅读 · 导入第一本书',
      title: '书架为空，进入墨玉阅读导入本地书或添加书源',
    })
    return items
  }
  const current = pickContinueBook(list)
  if (current) {
    items.push({
      icon: MAIN_PUSH_ICON,
      text: `继续阅读《${current.name}》 · ${continueBookMeta(current)}`,
      title: `在墨玉阅读中打开《${current.name}》`,
    })
  }
  if (updated > 0) {
    items.push({
      icon: MAIN_PUSH_ICON,
      text: `有更新 ${updated} 本 · 查看更新书架`,
      title: '打开书架并筛选有更新的关注书籍',
    })
  }
  return items.slice(0, 3)
}

/** 从用户选中的推送文本解析动作；不依赖整串精确匹配，优先取《书名》与关键词。 */
export function parseQuickAction(optionText: unknown): QuickAction | null {
  const text = String(optionText ?? '').trim()
  if (!text) return null
  if (text.includes('有更新') && (text.includes('本') || text.includes('查看'))) return { kind: 'updates' }
  const m = text.match(/继续阅读\s*《([^》]+)》/)
  if (m && m[1].trim()) return { kind: 'continue', bookName: m[1].trim() }
  if (text.includes('继续阅读') && text.includes('《')) {
    const start = text.indexOf('《')
    const end = text.indexOf('》', start + 1)
    if (end > start + 1) return { kind: 'continue', bookName: text.slice(start + 1, end).trim() }
  }
  if (text.includes('打开墨玉阅读') || text.includes('导入第一本书')) return { kind: 'open' }
  return null
}

export function isFreshQuickAction(action: unknown, now: number = Date.now()): action is PendingQuickAction {
  if (!action || typeof action !== 'object') return false
  const a = action as any
  if (a.kind !== 'continue' && a.kind !== 'updates' && a.kind !== 'open') return false
  const at = Number(a.at) || 0
  return at > 0 && now - at >= 0 && now - at <= QUICK_MAX_AGE_MS
}

export function sumNewChapters(books: Book[]): number {
  return (books || []).reduce((sum, b) => sum + getNewChapterCount(b), 0)
}
