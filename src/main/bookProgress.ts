// 书卡进度数学：total / pos / percent / label 只在这里算一次，BookCard 只负责展示。
import type { Book } from '../shared/types'

export interface BookProgress {
  total: number
  pos: number
  percent: number
  label: string
}

const LOCAL_BOOK_TYPES = new Set<Book['type']>(['txt', 'epub', 'mobi'])

export function isLocalBook(type: Book['type']): boolean {
  return LOCAL_BOOK_TYPES.has(type)
}

export function getBookProgress(book: Book): BookProgress {
  const pos = Number(book.progress) || 0
  const local = isLocalBook(book.type)
  // 本地书 progress 是全文下标（字符）；textLength 由 Task 6 导入器写为 text.length
  const total = local ? Number(book.textLength) || 0 : Number(book.chapterCount) || 0
  const percent = total > 0 && pos > 0 ? Math.max(0, Math.min(100, Math.round((pos / total) * 100))) : 0

  let label: string
  if (local) {
    const tag = String(book.type).toUpperCase()
    label = percent > 0 ? `${tag} · ${percent}%` : `${tag} · 未开始`
  } else if (pos <= 0) {
    label = total > 0 ? `未开始 · 共 ${total} 章` : '未开始'
  } else if (total > 0) {
    label = `${pos} / ${total} 章 · ${percent}%`
  } else {
    label = `第 ${pos} 章 · ${percent}%`
  }

  return { total, pos, percent, label }
}
