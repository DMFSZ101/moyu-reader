// 墨玉 · 在线书籍目录自动更新
// 原版 checkOnlineBookUpdate / getBookCheckIntervalMs / applyOnlineMenuResult 语义（report-online.md §1.10）。
// 每 N 分钟扫一遍书架里的「在线」书：fetchOnlineMenus → chapterCount!==menus.length 时
// 更新 chapterCount / onlineSync，并把新目录写回 reader/<id>/menu-cache。
import type { Book, ChapterItem } from '../shared/types'
import { getBook, listBooks, saveBook } from './storage'
import { isBookUpdateFollowed } from './bookUpdates'
import { writeOnlineMenuCache } from './readerOnline'

/** 自动检查的固定节拍（原版：插件就绪 5 秒后跑一次，之后每 15 分钟一次）。 */
export const AUTO_UPDATE_INTERVAL_MIN = 15
/** 刚更新过的书 100 分钟内不再检查（原版 6e6 ms）。 */
export const JUST_UPDATED_COOLDOWN_MS = 6e6
/** 总并发 5（原版 wS(5)）。 */
export const AUTO_UPDATE_CONCURRENCY = 5
/** 同一个书源同时最多 2 个（原版 wS(2)）。 */
export const AUTO_UPDATE_PER_SOURCE_CONCURRENCY = 2

const DAY_MS = 24 * 60 * 60 * 1000

/* ------------------------- 书架刷新事件（关注更新 Step 1） ------------------------- */

type BooksUpdatedListener = () => void
const booksUpdatedListeners = new Set<BooksUpdatedListener>()

/**
 * 订阅「一轮自动检查里真的发现了更新（有书 chapterCount 变了）」。
 * App 订阅后 reload() 书架 —— 否则 autoUpdate 改了 storage，books ref 不会刷新（徽标 / 提示出不来）。
 * 返回取消订阅函数。
 */
export function onBooksUpdated(cb: BooksUpdatedListener): () => void {
  booksUpdatedListeners.add(cb)
  return () => {
    booksUpdatedListeners.delete(cb)
  }
}

function notifyBooksUpdated(): void {
  for (const cb of [...booksUpdatedListeners]) {
    try {
      cb()
    } catch (e) {
      console.error('booksUpdated listener error', e)
    }
  }
}

/** 原版 getBookCheckIntervalMs：按 book.updateTime 距今多久决定这本书的检查周期。 */
export function getBookCheckIntervalMs(book: Book, now: number = Date.now()): number {
  const t = book?.updateTime ? Number(book.updateTime) : 0
  if (!t) return DAY_MS
  const ageDays = (now - t) / DAY_MS
  if (ageDays <= 1) return 15 * 60 * 1000
  if (ageDays <= 7) return 30 * 60 * 1000
  if (ageDays <= 30) return 2 * 60 * 60 * 1000
  return DAY_MS
}

/**
 * 这本书这一轮该不该检查（原版 checkOnlineBookUpdate 的 filter）：
 * 只查「在线」书；距上次检查 >= 周期（插件后台时 x2）；距上次真的更新 >= 10 分钟。
 */
export function shouldCheckOnlineBook(
  book: Book,
  now: number = Date.now(),
  paused: boolean = false,
): boolean {
  if (!book || book.type !== '在线') return false
  const sync = book.onlineSync || {}
  const lastCheckAt = Number(sync.lastCheckAt) || 0
  const justUpdatedAt = Number(sync.justUpdatedAt) || 0
  const factor = paused ? 2 : 1
  if (now - lastCheckAt < getBookCheckIntervalMs(book, now) * factor) return false
  if (now - justUpdatedAt < JUST_UPDATED_COOLDOWN_MS) return false
  return true
}

export function pickBooksToCheck(books: Book[], now: number = Date.now(), paused: boolean = false): Book[] {
  return (books || []).filter(b => shouldCheckOnlineBook(b, now, paused))
}

export interface OnlineMenuUpdate {
  /** 更新后的 book（不改原对象） */
  book: Book
  /** chapterCount 变了（需要写回 menu-cache） */
  updated: boolean
}

/**
 * 原版 applyOnlineMenuResult（纯函数）：成功取到 menus 后
 * - 永远把 onlineSync.lastCheckAt 设为 now（保留其它 onlineSync 字段：newChapters / followed / ...）；
 * - chapterCount !== menus.length 时改 chapterCount，并把 justUpdatedAt 设为 now（updated=true）；
 *   - 章数变大 → newChapters = 原 newChapters + (menus.length − 旧 chapterCount)（累加：多轮都
 *     没打开看 → 累计未看新章）；徽标显示「更新 +N 章」就靠它。
 *   - 章数变小（书源修目录）→ newChapters 清 0（旧的「有更新」不再算数）。
 * - 没变时不动 chapterCount / justUpdatedAt / newChapters。
 */
export function applyOnlineMenuResult(
  book: Book,
  menus: ChapterItem[],
  now: number = Date.now(),
): OnlineMenuUpdate {
  const prevSync = book.onlineSync || {}
  const onlineSync = { ...prevSync, lastCheckAt: now }
  const changed = Array.isArray(menus) && book.chapterCount !== menus.length
  if (!changed) return { book: { ...book, onlineSync }, updated: false }
  const prevCount = Number(book.chapterCount) || 0
  const added = menus.length - prevCount
  const prevNew = Math.max(0, Math.floor(Number(prevSync.newChapters) || 0))
  const newChapters = added > 0 ? prevNew + added : 0
  return {
    book: {
      ...book,
      chapterCount: menus.length,
      onlineSync: { ...onlineSync, justUpdatedAt: now, newChapters },
    },
    updated: true,
  }
}

export interface OnlineUpdateOutcome {
  bookId: string
  /** 这一本是否真的请求过目录（false = 跳过 / 失败） */
  checked: boolean
  /** chapterCount 是否变了（菜单已写回 menu-cache） */
  updated: boolean
  chapterCount: number
}

function outcomeOf(book: Book, checked: boolean, updated: boolean): OnlineUpdateOutcome {
  return { bookId: book.id, checked, updated, chapterCount: Number(book.chapterCount) || 0 }
}

/**
 * 检查一本在线书：window.api.fetchOnlineMenus(book) → applyOnlineMenuResult →
 * 有变化就把 menus 写回 reader/<id>/menu-cache → saveBook。
 * 取不到目录（null/异常）时不改 onlineSync（下一轮还会试）。
 *
 * await 期间 book 可能已经变了：readerController.updateOnlineProgress 会 saveBook 进度，
 * 换源/删书会让这本书消失。所以 await 之后必须重新 getBook(book.id)，只在最新对象上改
 * chapterCount / onlineSync（不能拿旧快照整本 saveBook 回去，否则会覆盖进度、复活已删的书）。
 */
export async function checkOnlineBook(
  book: Book,
  now: number = Date.now(),
  opts: { persistCheck?: boolean } = {},
): Promise<OnlineUpdateOutcome> {
  let menus: ChapterItem[] | null = null
  try {
    const api = window.api
    if (!api || typeof api.fetchOnlineMenus !== 'function') return outcomeOf(book, false, false)
    menus = await api.fetchOnlineMenus(book)
  } catch (e) {
    console.error('fetchOnlineMenus error:', e)
    return outcomeOf(book, false, false)
  }
  if (!Array.isArray(menus)) return outcomeOf(book, false, false)

  let fresh: Book | null = null
  try {
    fresh = getBook(book.id)
  } catch (e) {
    console.error('getBook error:', e)
    return outcomeOf(book, false, false)
  }
  // await 期间书被删 → 丢弃这次结果，不能 saveBook 把它复活
  if (!fresh) return outcomeOf(book, true, false)

  const result = applyOnlineMenuResult(fresh, menus, now)
  if (result.updated) {
    writeOnlineMenuCache(book.id, menus)
    saveBook(result.book)
  } else if (opts.persistCheck !== false) {
    // 默认保持旧 autoUpdate 语义；后台定时任务传 persistCheck:false → 无变化不写同步库
    saveBook(result.book)
  }
  return outcomeFromUpdate(result)
}

function outcomeFromUpdate(result: OnlineMenuUpdate): OnlineUpdateOutcome {
  return {
    bookId: result.book.id,
    checked: true,
    updated: result.updated,
    chapterCount: Number(result.book.chapterCount) || 0,
  }
}

let checking = false
let currentRun: Promise<OnlineUpdateOutcome[]> | null = null
let autoPaused = false

/** 插件转后台时置 true（原版 _onlineCheckPaused：检查周期翻倍）。 */
export function setAutoUpdatePaused(value: boolean): void {
  autoPaused = !!value
}

export function isAutoUpdatePaused(): boolean {
  return autoPaused
}

interface Limiter {
  acquire(): Promise<void>
  release(): void
}

/** 计数信号量：release 时把名额直接交给正在等的人（否则减一）。 */
function createLimiter(limit: number): Limiter {
  let active = 0
  const waiters: Array<() => void> = []
  return {
    acquire() {
      if (active < limit) {
        active++
        return Promise.resolve()
      }
      return new Promise<void>(resolve => waiters.push(resolve))
    },
    release() {
      const next = waiters.shift()
      if (next) next()
      else active--
    },
  }
}

function sourceKeyOf(book: Book): string {
  return String(book?.source?.source_name || book?.source?.item_url_base || 'unknown')
}

/**
 * 跑一轮：挑出到期的在线书并逐本检查（总并发 5，同一书源最多 2，原版 wS(5)/wS(2)）。
 * 返回每本的结果（与 targets 顺序一致）。
 */
export async function checkOnlineBookUpdate(
  books?: Book[],
  now: number = Date.now(),
  paused: boolean = autoPaused,
  opts: { force?: boolean; limit?: number; persistCheck?: boolean } = {},
): Promise<OnlineUpdateOutcome[]> {
  // 普通调用沿用旧语义：正在检查则直接返回空。
  // 定时任务的 force 调用若与自动更新重叠，先等当前一轮结束再补扫一轮，避免丢通知（审查 M1）。
  if (checking) {
    if (!opts.force) return []
    const prev = currentRun
    if (prev) {
      try {
        await prev
      } catch {
        /* ignore */
      }
    }
    if (checking) return []
  }
  checking = true
  let run: Promise<OnlineUpdateOutcome[]> | null = null
  run = (async (): Promise<OnlineUpdateOutcome[]> => {
    try {
      let all: Book[] = books || []
      if (!books) {
        try {
          all = listBooks()
        } catch (e) {
          console.error('listBooks error:', e)
          all = []
        }
      }
      let targets: Book[]
      if (opts.force) {
        // 定时任务：强制检查所有关注中的在线书（忽略 lastCheckAt 间隔），按最近阅读/更新时间优先
        const limit = Math.max(1, Math.floor(Number(opts.limit) || 60))
        targets = (all || [])
          .filter((b) => b && b.type === '在线' && isBookUpdateFollowed(b))
          .sort(
            (a, b) =>
              (Number(b.lastReadAt) || 0) - (Number(a.lastReadAt) || 0) ||
              (Number(b.updateTime) || 0) - (Number(a.updateTime) || 0),
          )
          .slice(0, limit)
      } else {
        targets = pickBooksToCheck(all, now, paused)
      }
      const total = createLimiter(AUTO_UPDATE_CONCURRENCY)
      const perSource = new Map<string, Limiter>()
      const outcomes = await Promise.all(
        targets.map(async b => {
          const key = sourceKeyOf(b)
          let sourceLimit = perSource.get(key)
          if (!sourceLimit) {
            sourceLimit = createLimiter(AUTO_UPDATE_PER_SOURCE_CONCURRENCY)
            perSource.set(key, sourceLimit)
          }
          await sourceLimit.acquire()
          await total.acquire()
          try {
            try {
              return await checkOnlineBook(b, now, { persistCheck: opts.persistCheck })
            } catch (e) {
              console.error('checkOnlineBook error:', e)
              return outcomeOf(b, false, false)
            }
          } finally {
            total.release()
            sourceLimit.release()
          }
        }),
      )
      // 有书真的更新了 → 通知订阅者（App reload 书架）：徽标 / 启动行内提示才会出现
      if (outcomes.some(o => o.updated)) notifyBooksUpdated()
      return outcomes
    } finally {
      checking = false
      if (currentRun === run) currentRun = null
    }
  })()
  currentRun = run
  return run
}

let timer: ReturnType<typeof setInterval> | null = null
let firstTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 启动自动更新：5 秒后先跑一次，之后每 intervalMin 分钟跑一次（原版 15 分钟）。
 * 已在跑时重复调用无效果（stopAutoUpdate 停掉）。
 */
export function startAutoUpdate(intervalMin: number = AUTO_UPDATE_INTERVAL_MIN): void {
  if (timer !== null || firstTimer !== null) return
  const minutes = Number(intervalMin)
  const ms = (Number.isFinite(minutes) && minutes > 0 ? minutes : AUTO_UPDATE_INTERVAL_MIN) * 60_000
  firstTimer = setTimeout(() => {
    firstTimer = null
    void checkOnlineBookUpdate()
  }, 5000)
  timer = setInterval(() => {
    void checkOnlineBookUpdate()
  }, ms)
}

export function stopAutoUpdate(): void {
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  if (firstTimer !== null) {
    clearTimeout(firstTimer)
    firstTimer = null
  }
}

export function isAutoUpdateRunning(): boolean {
  return timer !== null || firstTimer !== null
}

/** 测试用：清掉定时器与模块状态（不产生真实 timer 泄漏）。 */
export function resetAutoUpdateForTests(): void {
  stopAutoUpdate()
  checking = false
  currentRun = null
  autoPaused = false
  booksUpdatedListeners.clear()
}
