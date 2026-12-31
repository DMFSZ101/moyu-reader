// 墨玉 · 在线阅读集成
// 在线书的进度约定：book.progress = 章节索引（0 起）；book.chapterProgress = 当前章正文内的字符偏移。
// 本模块放纯逻辑（可单测）：缓存读写、进度夹取、翻页/换章的状态转移、打开在线书的取数。
// 阅读器窗口的创建/消息收发仍在 readerController（它调用这里的函数）。
import type { Book, ChapterItem, OnlineInfo } from '../shared/types'
import { menuRef, onlineRef } from '../shared/cache-keys'
import { clampOnlinePosition } from '../shared/onlinePosition'
import { menuCacheKey, parseMenuCache } from './chapters'
import { readCacheText, writeCacheText } from './localCache'

export { clampOnlinePosition }

/** 在线书临时缓存（reader/<id>/cache）的形状（原版 updateOnLineCache 的最小集合）。 */
export interface OnlineCache {
  curChapter: number
  curContent: string
  prevContent?: string | null
  nextContent?: string | null
  chapterProgress?: number
}

/** openOnlineBook 的返回：menus + 当前章正文 + 夹好的章序号 / 章内偏移。 */
export interface OnlineOpenData {
  menus: ChapterItem[]
  curContent: string
  prevContent?: string | null
  nextContent?: string | null
  chapterIndex: number
  chapterProgress: number
}

/** 翻页 / 换章状态转移的输入。 */
export interface OnlineTurnState {
  chapterIndex: number
  chapterProgress: number
  contentLength: number
  menuCount: number
}

export type OnlineTurnPlan =
  | { kind: 'page' }
  | { kind: 'load'; chapterIndex: number; atEnd: boolean }
  | { kind: 'tip'; text: string }

export function onlineCacheKey(bookId: string): string {
  return `reader/${bookId}/cache`
}

/* ----------------------------- 缓存读写 ----------------------------- */

/** 解析 reader/<id>/cache 的原始值（JSON 字符串或对象）。无效返回 null。 */
export function parseOnlineCache(raw: unknown): OnlineCache | null {
  if (raw === null || raw === undefined || raw === '') return null
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  const curChapter = Number(o.curChapter)
  if (!Number.isFinite(curChapter) || curChapter < 0) return null
  if (typeof o.curContent !== 'string') return null
  return {
    curChapter: Math.floor(curChapter),
    curContent: o.curContent,
    prevContent: typeof o.prevContent === 'string' ? o.prevContent : null,
    nextContent: typeof o.nextContent === 'string' ? o.nextContent : null,
    chapterProgress:
      typeof o.chapterProgress === 'number' && Number.isFinite(o.chapterProgress)
        ? o.chapterProgress
        : undefined,
  }
}

export function readOnlineCache(bookId: string): OnlineCache | null {
  try {
    return parseOnlineCache(readCacheText(onlineRef(bookId)))
  } catch (e) {
    console.error('读取在线书缓存失败:', e)
    return null
  }
}

export function writeOnlineCache(bookId: string, cache: OnlineCache): void {
  try {
    writeCacheText(onlineRef(bookId), JSON.stringify(cache))
  } catch (e) {
    console.error('写入在线书缓存失败:', e)
  }
}

/** 读 reader/<id>/menu-cache 的在线目录（复用 chapters.parseMenuCache）。 */
export function readOnlineMenuCache(bookId: string): ChapterItem[] | null {
  try {
    return parseMenuCache(readCacheText(menuRef(bookId)))
  } catch (e) {
    console.error('读取在线目录缓存失败:', e)
    return null
  }
}

export function writeOnlineMenuCache(bookId: string, menus: ChapterItem[]): void {
  try {
    writeCacheText(menuRef(bookId), JSON.stringify(menus))
  } catch (e) {
    console.error('写入在线目录缓存失败:', e)
  }
}

/* ----------------------------- 进度数学 ----------------------------- */

/** 章序号 → 0-100 百分比（原版：progress / menus.length * 100，保留 2 位）。 */
export function onlinePercent(chapterIndex: number, menuCount: number): number {
  if (!menuCount || menuCount <= 0) return 0
  const index = Math.max(0, Number(chapterIndex) || 0)
  return Number(((index / menuCount) * 100).toFixed(2))
}

/* ----------------------------- 翻页 / 换章 状态转移 ----------------------------- */

/**
 * 在线书「翻一页」的状态转移（原版 changePageOnlineBook 的判断部分，纯函数）：
 * - next：chapterProgress 还没到章末 → page（继续发当前位置的切片）；
 *         到章末 → 下一章 load（atEnd=false → 新章从 0 开始）；已是最后一章 → tip。
 * - prev：chapterProgress > 0 → page；<= 0 → 上一章 load（atEnd=true → 从新章末尾开始）；
 *         已是第一章 → tip。
 */
export function changePageOnline(state: OnlineTurnState, dir: 'next' | 'prev'): OnlineTurnPlan {
  const { chapterIndex, chapterProgress, contentLength, menuCount } = state
  if (dir === 'next') {
    if (chapterProgress >= contentLength) {
      if (chapterIndex >= menuCount - 1) return { kind: 'tip', text: '已经看完了，没有更多内容了' }
      return { kind: 'load', chapterIndex: chapterIndex + 1, atEnd: false }
    }
    return { kind: 'page' }
  }
  if (chapterProgress <= 0) {
    if (chapterIndex <= 0) return { kind: 'tip', text: '已经是第一页了，前面没有更多内容了' }
    return { kind: 'load', chapterIndex: chapterIndex - 1, atEnd: true }
  }
  return { kind: 'page' }
}

/** 在线书「上一章 / 下一章」的状态转移（原版 changeChapterOnline）：越界返回 tip。 */
export function changeChapterOnline(state: OnlineTurnState, dir: 'next' | 'prev'): OnlineTurnPlan {
  const target = state.chapterIndex + (dir === 'next' ? 1 : -1)
  if (target < 0) return { kind: 'tip', text: '已经是第一章了' }
  if (target >= state.menuCount) return { kind: 'tip', text: '已经是最后一章了' }
  return { kind: 'load', chapterIndex: target, atEnd: false }
}

/* ----------------------------- 打开在线书：取数 + 写缓存 ----------------------------- */

/**
 * 打开一本在线书要的数据：`window.api.fetchOnlineInfo(book, true, { neighbors: false })`
 * → menus + curContent（不取上一章/下一章：open 时用不到，省 2 次章节请求）
 * → 写 `reader/<id>/menu-cache`（menus JSON）与 `reader/<id>/cache`（curChapter/curContent...）。
 * 返回夹好进度的 `OnlineOpenData`；网络失败时退回同章节的临时缓存；都没有返回 null。
 */
export async function openOnlineBook(book: Book): Promise<OnlineOpenData | null> {
  let info: OnlineInfo | null = null
  try {
    const api = window.api
    if (api && typeof api.fetchOnlineInfo === 'function') {
      info = await api.fetchOnlineInfo(book, true, { neighbors: false })
    }
  } catch (e) {
    console.error('fetchOnlineInfo error:', e)
  }

  if (info && Array.isArray(info.menus) && info.menus.length > 0 && typeof info.curContent === 'string') {
    const menus = info.menus
    const pos = clampOnlinePosition(book.progress, book.chapterProgress, menus.length)
    const chapterProgress = Math.max(0, Math.min(pos.chapterProgress, info.curContent.length))
    writeOnlineMenuCache(book.id, menus)
    writeOnlineCache(book.id, {
      curChapter: pos.chapterIndex,
      curContent: info.curContent,
      prevContent: info.prevContent ?? null,
      nextContent: info.nextContent ?? null,
      chapterProgress,
    })
    return {
      menus,
      curContent: info.curContent,
      prevContent: info.prevContent ?? null,
      nextContent: info.nextContent ?? null,
      chapterIndex: pos.chapterIndex,
      chapterProgress,
    }
  }

  // 网络失败：同章序号的临时缓存还能顶上（原版 cache.curChapter === book.progress 的语义）。
  const cached = readOnlineCache(book.id)
  const cachedMenus = readOnlineMenuCache(book.id)
  if (cached && cachedMenus && cachedMenus.length > 0) {
    const rawChapterProgress = book.chapterProgress ?? cached.chapterProgress
    const pos = clampOnlinePosition(book.progress, rawChapterProgress, cachedMenus.length)
    if (cached.curChapter === pos.chapterIndex) {
      return {
        menus: cachedMenus,
        curContent: cached.curContent,
        prevContent: cached.prevContent ?? null,
        nextContent: cached.nextContent ?? null,
        chapterIndex: pos.chapterIndex,
        chapterProgress: Math.max(0, Math.min(pos.chapterProgress, cached.curContent.length)),
      }
    }
  }

  return null
}
