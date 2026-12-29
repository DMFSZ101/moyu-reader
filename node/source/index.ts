// 墨玉 · 在线书源：对外聚合入口
// 原版 getOnlineInfo 的最小语义：取目录 + 当前章 / 上一章 / 下一章正文。
// book.progress = 章节索引（0 起）；book.chapterProgress = 该章正文内的字符偏移。
import type { ChapterItem, OnlineInfo } from '../../src/shared/types'
import { clampOnlinePosition as clampOnlineInfoPosition } from '../../src/shared/onlinePosition'
import { fetchOnlineMenus, type MenuBook } from './menus'
import { fetchOnlineChapter, type ChapterBook, type ContentDeps } from './content'

export { clampOnlineInfoPosition }

// Legado JS 书源也从这个聚合入口转出，方便调用方统一从 node/source 取。
export {
  bookInfoLegado,
  chapterContentLegado,
  chapterListLegado,
  exploreLegado,
  fetchLegadoChapter,
  fetchLegadoMenus,
  loadLegadoSources,
  searchLegado,
} from './legadojs'

export interface OnlineInfoDeps extends ContentDeps {
  /** 是否同时取上一章/下一章正文（默认 true，原版 getOnlineInfo 语义）；false 只取当前章，省 2 次请求。 */
  neighbors?: boolean
}

/** fetchOnlineInfo 用到的 book 字段（Book 可直接传入；chapterProgress 是章内字符偏移）。 */
export interface OnlineInfoBook extends ChapterBook {
  chapterProgress?: number
}

/** 内存里的最近一次目录（clearMenuCache 清空；只给 needMenu=false 的重复调用复用）。 */
const menuMemo: Map<string, ChapterItem[]> = ((globalThis as any).__moyuMenuMemo ||= new Map())

function memoKey(book: MenuBook): string {
  return `${book?.book_id ?? ''}::${book?.path ?? ''}`
}

/** 清空内存目录缓存（书源/目录设置变更后调用）。 */
export function clearMenuCache(): void {
  menuMemo.clear()
}

/** 取内存目录缓存（测试/调用方可查）。 */
export function getMenuCache(book: MenuBook): ChapterItem[] | undefined {
  return menuMemo.get(memoKey(book))
}

function looksLikeMenus(value: unknown): value is ChapterItem[] {
  return Array.isArray(value) && value.length > 0 && typeof (value[0] as any)?.url === 'string'
}

/**
 * 取一本在线书的「当前阅读信息」（原版 getOnlineInfo）：
 * - needMenu=true：抓最新目录（并写入内存目录缓存）；
 * - 目录 + book.progress(章节索引) → fetchOnlineChapter 取 curContent；
 *   非首章再取 prevContent、非末章再取 nextContent（并行）；
 * - 进度越界（progress >= menus.length）夹到最后一章、chapterProgress 归零。
 *
 * 返回 `{ menus?, prevContent, curContent, nextContent }`；失败返回 null。
 * deps.get 可注入（测试 mock 网络）。
 */
export async function fetchOnlineInfo(
  book: OnlineInfoBook,
  needMenu: boolean = true,
  deps: OnlineInfoDeps = {},
): Promise<OnlineInfo | null> {
  const source = book?.source
  const path = String(book?.path ?? '').trim()
  if (!source || !path) return null

  let menus: ChapterItem[] | undefined = deps.menus
  if (!menus) {
    if (needMenu) {
      try {
        menus = (await fetchOnlineMenus(book, { get: deps.get })) ?? undefined
      } catch {
        return null
      }
      if (looksLikeMenus(menus)) menuMemo.set(memoKey(book), menus)
    } else {
      menus = getMenuCache(book)
      if (!menus) {
        try {
          menus = (await fetchOnlineMenus(book, { get: deps.get })) ?? undefined
        } catch {
          return null
        }
        if (looksLikeMenus(menus)) menuMemo.set(memoKey(book), menus)
      }
    }
  }
  if (!menus || menus.length <= 0) return null

  const { chapterIndex } = clampOnlineInfoPosition(book.progress, book.chapterProgress, menus.length)

  const readContent = async (index: number): Promise<string | null> => {
    if (index < 0 || index >= menus!.length) return null
    try {
      const chapter = await fetchOnlineChapter(book, index, { get: deps.get, menus })
      return chapter ? chapter.content : null
    } catch {
      return null
    }
  }

  const wantNeighbors = deps.neighbors !== false
  const [curContent, prevContent, nextContent] = await Promise.all([
    readContent(chapterIndex),
    wantNeighbors && chapterIndex > 0 ? readContent(chapterIndex - 1) : Promise.resolve(null),
    wantNeighbors && chapterIndex < menus.length - 1 ? readContent(chapterIndex + 1) : Promise.resolve(null),
  ])
  if (curContent === null) return null

  const info: OnlineInfo = {
    prevContent,
    curContent,
    nextContent,
  }
  if (needMenu) info.menus = menus
  return info
}
