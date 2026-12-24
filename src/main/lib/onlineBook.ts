// 在线搜书「加入书架」：把一条 SearchResultItem 变成 book 记录（原版 addBookOnline/addToDb 语义）。
import type { Book } from '../../shared/types'
import type { SearchResultItem } from '../../shared/source-types'

/** 原版 addBookOnline 的书名上限：>50 字截断后补 "..."。 */
export function onlineBookName(name: string): string {
  const text = String(name ?? '')
  return text.length > 50 ? text.substring(0, 50) + '...' : text
}

/**
 * SearchResultItem → Book（type '在线'）。
 * id 用当前毫秒时间戳字符串（原版 new Date().getTime().toString()）；调用方可传固定 id 便于测试。
 */
export function makeOnlineBook(item: SearchResultItem, id: number | string = Date.now()): Book {
  const bid = String(id)
  return {
    id: bid,
    updateTime: bid,
    type: '在线',
    name: onlineBookName(item.name),
    author: item.author || '',
    path: String(item.url || ''),
    cover: item.cover || '',
    kind: '',
    progress: 0,
    chapterProgress: 0,
    chapterCount: 0,
    source: item.sourceSnapshot,
    book_id: item.book_id || '',
  }
}
