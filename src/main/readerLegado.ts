// 墨玉 · Legado（阅读）书籍阅读路径
// 「阅读」书复用在线阅读流程：book.progress = 章节索引（0 起）；book.chapterProgress = 章内字符偏移。
// 「阅读」书的字段：subType = legado 服务类型（1/2）、legadoApi = 服务地址、path = Legado bookUrl。
import type { Book, ChapterItem, LegadoConfig } from '../shared/types'
import {
  clampOnlinePosition,
  readOnlineCache,
  readOnlineMenuCache,
  writeOnlineCache,
  writeOnlineMenuCache,
  type OnlineOpenData,
} from './readerOnline'

/** window.api.legadoGetChapterList / legadoGetContent 需要的 cfg 子集。 */
export interface LegadoReaderConfig {
  type: 1 | 2
  accessToken: string
  url: string
}

/** 「阅读」书上的两个 Legado 字段（subType/legadoApi）。 */
export interface LegadoBookFields {
  subType?: number
  legadoApi?: string
}

/** 「阅读」书（subType/legadoApi）+ 当前 Legado 配置（accessToken）→ 请求 cfg。 */
export function legadoReaderConfig(
  book: LegadoBookFields,
  current?: Partial<Pick<LegadoConfig, 'accessToken' | 'url'>> | null,
): LegadoReaderConfig {
  return {
    type: Number(book?.subType) === 2 ? 2 : 1,
    accessToken: String(current?.accessToken ?? ''),
    url: String(book?.legadoApi || current?.url || ''),
  }
}

/**
 * getChapterList 的 data（node/legado 的 LegadoChapterItem {name,url,index}，也容忍 {title,index}）
 * → 在线阅读用的 ChapterItem[]（index = 数组序 0..n-1，book.progress 就是它）。
 */
export function toLegadoMenus(raw: unknown): ChapterItem[] | null {
  if (!Array.isArray(raw)) return null
  const out: ChapterItem[] = []
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as Record<string, any> | null
    if (!r || typeof r !== 'object') continue
    const name = String(r.name ?? r.title ?? '')
    if (!name.trim()) continue
    out.push({ name: name.trim(), url: String(r.url ?? i), index: i })
  }
  return out.length ? out : null
}

/** 取「阅读」书目录：window.api.legadoGetChapterList(cfg, book.path) → ChapterItem[]（失败 null）。 */
export async function fetchLegadoMenus(
  book: Book,
  current?: Partial<Pick<LegadoConfig, 'accessToken' | 'url'>> | null,
): Promise<ChapterItem[] | null> {
  const api = window.api
  if (!api || typeof api.legadoGetChapterList !== 'function') return null
  try {
    return toLegadoMenus(await api.legadoGetChapterList(legadoReaderConfig(book, current), book.path))
  } catch (e) {
    console.error('legadoGetChapterList error:', e)
    return null
  }
}

/** 取「阅读」书第 index 章正文：window.api.legadoGetContent(cfg, book.path, index) → {content}（失败 null）。 */
export async function fetchLegadoChapter(
  book: Book,
  index: number,
  current?: Partial<Pick<LegadoConfig, 'accessToken' | 'url'>> | null,
): Promise<{ title?: string; content?: string } | null> {
  const api = window.api
  if (!api || typeof api.legadoGetContent !== 'function') return null
  try {
    const content = await api.legadoGetContent(legadoReaderConfig(book, current), book.path, index)
    if (typeof content !== 'string') return null
    return { content }
  } catch (e) {
    console.error('legadoGetContent error:', e)
    return null
  }
}

/**
 * 打开一本「阅读」书要的数据（同 openOnlineBook 的返回形状）：
 * legadoGetChapterList(cfg, book.path) → menus；legadoGetContent(cfg, book.path, 章节索引) → 当前章正文。
 * 写 reader/<id>/menu-cache 与 reader/<id>/cache；失败退回同章节的临时缓存；都没有 null。
 */
export async function openLegadoBook(
  book: Book,
  current?: Partial<Pick<LegadoConfig, 'accessToken' | 'url'>> | null,
): Promise<OnlineOpenData | null> {
  const menus = await fetchLegadoMenus(book, current)
  if (menus && menus.length > 0) {
    const pos = clampOnlinePosition(book.progress, book.chapterProgress, menus.length)
    const chapter = await fetchLegadoChapter(book, pos.chapterIndex, current)
    if (chapter && typeof chapter.content === 'string') {
      const chapterProgress = Math.max(0, Math.min(pos.chapterProgress, chapter.content.length))
      writeOnlineMenuCache(book.id, menus)
      writeOnlineCache(book.id, {
        curChapter: pos.chapterIndex,
        curContent: chapter.content,
        prevContent: null,
        nextContent: null,
        chapterProgress,
      })
      return {
        menus,
        curContent: chapter.content,
        prevContent: null,
        nextContent: null,
        chapterIndex: pos.chapterIndex,
        chapterProgress,
      }
    }
  }

  // 网络失败：同章序号的临时缓存还能顶上（同 openOnlineBook）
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
