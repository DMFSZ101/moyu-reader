// 主窗口 ↔ 阅读器窗口 编排：开窗、发内容、收消息、进度保存、窗口几何与拖拽。
import type { Book, ChapterItem, ReaderConfig } from '../shared/types'
import type { MainToReaderMsg, ReaderBoundsMsg, ReaderContentMsg, ReaderDragMsg } from '../shared/protocol'
import { splitChapters } from '../shared/chapterSplit'
import { getBook, getReaderConfig, saveBook, saveReaderConfig } from './storage'
import {
  changeChapterOnline,
  changePageOnline,
  onlinePercent,
  openOnlineBook,
  readOnlineCache,
  writeOnlineCache,
} from './readerOnline'
import { fetchLegadoChapter, openLegadoBook } from './readerLegado'
import { getLegadoConfig } from './legadoSync'
import { getMaskSettings } from './mask'
import { moyuAiTools } from '../shared/ai-tools-schema'
import { recordReading } from './stats'
import { markOnlineBookSeen } from './bookUpdates'
import { readBatchCacheEntry } from './batchCache'
import {
  AI_MAX_OUTPUT_CHARS,
  aiCacheKey,
  appendAiStreamText,
  buildAiCallOptions,
  buildChapterSummaryMessages,
  buildExplainMessages,
  buildRecapMessages,
  buildRecapSource,
  cropAiSource,
  findChapterRange,
  getAiCachedText,
  getUtoolsAi,
  limitAiText,
  normalizeSelection,
  readAiSettings,
  setAiCachedText,
  type AiChatMessage,
  type ReaderAiAction,
} from './readerAi'

/** 每次 content 最多带 2 万字符；阅读器自己再按窗口尺寸分页。 */
const CHUNK = 20000
/** 两次 pageShown 之间最多计 5 分钟，避免挂机时长被算进阅读时长。 */
const MAX_READING_GAP_MS = 5 * 60 * 1000

/**
 * IPC 消息过 Electron 的 structured clone（webContents.send）。Vue 响应式代理、
 * uTools dbStorage 返回的对象等非普通原型的对象过不去，会抛 "An object could not be cloned."。
 * 统一 JSON 往返拍平成纯对象（IPC 消息里只有 JSON 值，JSON 足够）。
 */
export function wire<T>(msg: T): T {
  return JSON.parse(JSON.stringify(msg)) as T
}

type Dir = 'init' | 'next' | 'prev' | 'jump'

interface Session {
  book: Book
  text: string
  /** 在线书 / 「阅读」书：text = 当前章正文；menus = 目录（有这个字段就说明是按在线流程走的会话） */
  online?: { menus: ChapterItem[] }
  /** 本地书章节表缓存（首次用到时按当前 chapterRegex 切一次），给顶部章节行用 */
  chapters?: { title: string; index: number }[]
}

/**
 * 最近一次 content 的锚点。
 * pageShown 时：next/jump/init → anchor + count；prev → anchor - count。
 * 对 prev 而言 anchor 是「这次切页前的 progress（上一页的末尾）」，不是 slice 起点。
 */
interface Pending {
  anchor: number
  dir: Dir
}

interface DragInfo {
  sx: number
  sy: number
  wx: number
  wy: number
}

let readerWin: any = null
let session: Session | null = null
let pending: Pending | null = null
/** 本地书：当前显示页的起始 / 结束（不含）下标，由 pageShown 的 count 反推。 */
let lastPageStart: number | null = null
let lastPageEnd: number | null = null
let listening = false
let autoPageOn = false
let dragInfo: DragInfo | null = null
let reopenSeq = 0
/** 在线书取章令牌：每次取章自增，只有最新一次请求的结果能落地。 */
let onlineLoadSeq = 0
/** 上一次 pageShown 的时间（Date.now()）；0 = 还没有（不把开窗等待算进阅读时长）。 */
let lastPageShownAt = 0
/** 阅读器是否被隐藏/最小化（只计前台阅读：隐藏期间 pageShown 不记统计）。 */
let readerHidden = false
/** 在线书当前显示页的「已读到」章内偏移（pageShown 后才知道；用于前情提要的已读范围）。 */
let lastOnlinePageEnd: number | null = null
/** 正在进行中的 AI 请求（同时间只留一个：新请求/取消会把旧的 abort 掉）。 */
interface AiJob {
  id: string
  abort?: () => void
}
let aiJob: AiJob | null = null
let aiJobSeq = 0

type ProgressListener = () => void
const progressListeners = new Set<ProgressListener>()

/** 订阅阅读进度变化（书架刷新用）；返回取消订阅函数。 */
export function onReaderProgressChanged(cb: ProgressListener): () => void {
  progressListeners.add(cb)
  return () => {
    progressListeners.delete(cb)
  }
}

type ToastListener = (text: string) => void
const toastListeners = new Set<ToastListener>()

/** 订阅主窗口内的提示条（App 用）；返回取消订阅函数。 */
export function onReaderToast(cb: ToastListener): () => void {
  toastListeners.add(cb)
  return () => {
    toastListeners.delete(cb)
  }
}

/* ----------------------------- 小工具 ----------------------------- */

function isWinPlatform(): boolean {
  try {
    if (typeof window.utools?.isWindows === 'function') return !!window.utools.isWindows()
  } catch {
    /* ignore */
  }
  return typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
}

function winAlive(): boolean {
  if (!readerWin) return false
  try {
    return typeof readerWin.isDestroyed === 'function' ? !readerWin.isDestroyed() : true
  } catch {
    return true
  }
}

function notify(text: string): void {
  try {
    window.utools?.showNotification?.(text)
  } catch {
    /* ignore */
  }
  for (const cb of [...toastListeners]) {
    try {
      cb(text)
    } catch (e) {
      console.error('toast listener error', e)
    }
  }
}

function send(msg: MainToReaderMsg): void {
  if (!winAlive()) return
  try {
    window.api.sendReaderMessage(readerWin, wire(msg))
  } catch (e) {
    console.error('sendReaderMessage error', e)
  }
}

function sendTip(text: string, ms = 2400): void {
  send({ kind: 'tip', text, ms })
}

function percentOf(pos: number, total: number): number {
  if (!total) return 0
  return Number(((Math.max(0, Math.min(pos, total)) / total) * 100).toFixed(2))
}

function notifyProgressListeners(): void {
  for (const cb of [...progressListeners]) {
    try {
      cb()
    } catch (e) {
      console.error('progress listener error', e)
    }
  }
}

/** 更新 session 里的 book 并写回存储（本地书：progress = 全文下标） */
function updateProgress(progress: number): void {
  if (!session) return
  const capped = Math.max(0, Math.min(progress, session.text.length))
  session.book = { ...session.book, progress: capped, lastReadAt: Date.now() }
  saveBook(session.book)
  notifyProgressListeners()
}

/** 在线书：progress = 章节索引（不变），chapterProgress = 该章正文的字符偏移。 */
function updateOnlineProgress(chapterIndex: number, chapterProgress: number): void {
  if (!session) return
  const capped = Math.max(0, Math.min(Number(chapterProgress) || 0, session.text.length))
  // 翻章 / 翻页即「看到这里」：newChapters 清 0，lastReadChapterCount = 章序号 + 1
  session.book = markOnlineBookSeen(
    { ...session.book, progress: chapterIndex, chapterProgress: capped, lastReadAt: Date.now() },
    chapterIndex,
  )
  saveBook(session.book)
  notifyProgressListeners()
}

/* ----------------------------- 顶部章节行 ----------------------------- */

/** 章节信息（content 消息的可选字段）：阅读器顶部显示「{title} · {index+1}/{count}」。 */
type ChapterHead = Pick<ReaderContentMsg, 'chapterTitle' | 'chapterIndex' | 'chapterCount'>

/** 本地书章节表：按当前 chapterRegex 切 session.text 一次并缓存（chapterStarts 也复用）。 */
function localChapters(): { title: string; index: number }[] {
  if (!session) return []
  if (!session.chapters) {
    try {
      session.chapters = splitChapters(session.text, (getReaderConfig().chapterRegex || '').trim())
    } catch {
      // 自定义正则无效 → 退回默认规则（与 chapters.ts 的 splitForConfig 容错一致）
      session.chapters = splitChapters(session.text)
    }
  }
  return session.chapters
}

/** 本地书：progress（全文下标）所在章 = 最后一个 index <= progress 的章节。 */
function localChapterHead(pos: number): ChapterHead {
  const chapters = localChapters()
  if (!chapters.length) return {}
  let idx = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].index <= pos) idx = i
    else break
  }
  if (idx < 0) return {}
  return { chapterTitle: chapters[idx].title, chapterIndex: idx, chapterCount: chapters.length }
}

/** 在线书 / 「阅读」书：book.progress 就是章节索引，标题取目录的 name。 */
function onlineChapterHead(): ChapterHead {
  if (!session?.online) return {}
  const menus = session.online.menus
  if (!menus.length) return {}
  const idx = Math.max(0, Math.min(Number(session.book.progress) || 0, menus.length - 1))
  const title = menus[idx]?.name
  if (!title) return {}
  return { chapterTitle: title, chapterIndex: idx, chapterCount: menus.length }
}

/* ----------------------------- 发送本地书内容 ----------------------------- */

function sendLocal(dir: Dir, anchor: number): void {
  if (!session) return
  const text = session.text
  const total = text.length

  if (dir === 'prev') {
    // 上一页：给的是以当前进度结尾的一段，阅读器从这段的末尾往前排（measureSuffix）。
    const end = Math.max(0, Math.min(anchor, total))
    const from = Math.max(0, end - CHUNK)
    pending = { anchor: end, dir: 'prev' }
    send({
      kind: 'content',
      text: text.slice(from, end),
      percent: percentOf(from, total),
      dir: 'prev',
      // end 是开区间（不含）；end-1 才是这页最后一个字，章节标题要取它所在的章。
      ...localChapterHead(Math.max(0, end - 1)),
    })
    return
  }

  const from = Math.max(0, Math.min(anchor, total))
  pending = { anchor: from, dir }
  send({
    kind: 'content',
    text: text.slice(from, from + CHUNK),
    percent: percentOf(from, total),
    dir,
    ...localChapterHead(from),
  })
}

/* ----------------------------- 发送在线书内容 ----------------------------- */

/** 在线书的翻页输入：progress=章节索引、chapterProgress=章内偏移、text=当前章正文。 */
function onlineTurnState() {
  return {
    chapterIndex: Number(session?.book.progress) || 0,
    chapterProgress: Number(session?.book.chapterProgress) || 0,
    contentLength: session?.text.length ?? 0,
    menuCount: session?.online?.menus.length ?? 0,
  }
}

/** 发一段在线书正文：next/jump/init 从 anchor 往后，prev 取 [anchor-CHUNK, anchor)。percent = 章节进度。 */
function sendOnlineContent(dir: Dir, anchor: number): void {
  if (!session?.online) return
  const text = session.text
  const total = text.length
  const percent = onlinePercent(Number(session.book.progress) || 0, session.online.menus.length)
  const head = onlineChapterHead()
  if (dir === 'prev') {
    const end = Math.max(0, Math.min(anchor, total))
    const from = Math.max(0, end - CHUNK)
    pending = { anchor: end, dir: 'prev' }
    send({ kind: 'content', text: text.slice(from, end), percent, dir: 'prev', ...head })
    return
  }
  const from = Math.max(0, Math.min(anchor, total))
  pending = { anchor: from, dir }
  send({ kind: 'content', text: text.slice(from, from + CHUNK), percent, dir, ...head })
}

/** 在线书换章：window.api.fetchOnlineChapter(book, index, menus) → 替换 session.text → 发内容。 */
async function loadOnlineChapter(index: number, dir: 'next' | 'prev'): Promise<void> {
  if (!session?.online) return
  const ssn = session
  const menus = session.online.menus
  const seq = ++onlineLoadSeq
  send({ kind: 'loading', show: true })
  let chapter: { title?: string; content?: string } | null = null
  try {
    if (ssn.book.type === '阅读') {
      // 「阅读」书（Legado）正文：window.api.legadoGetContent(cfg, book.path, index)
      chapter = await fetchLegadoChapter(ssn.book, index, getLegadoConfig())
    } else {
      // 带上 session 的目录：否则 node 侧 fetchOnlineChapter 会重抓整份 TOC（book_menu_multi 最多 20 页/次）
      chapter = await window.api.fetchOnlineChapter(ssn.book, index, menus)
    }
  } catch (e) {
    console.error('fetchOnlineChapter error:', e)
    chapter = null
  }
  // 取章节期间可能已关窗/换书，或又发起了更新的取章请求：过期结果直接丢弃（不落 text、不发 content）
  if (session !== ssn || seq !== onlineLoadSeq) return
  send({ kind: 'loading', show: false })
  if (!chapter || typeof chapter.content !== 'string' || !chapter.content) {
    sendTip('章节内容获取失败')
    return
  }
  ssn.text = chapter.content
  // 从后一章往前翻：新章从「末尾」开始排版（reader 的 measureSuffix），所以 anchor = 章长
  const cp = dir === 'prev' ? chapter.content.length : 0
  updateOnlineProgress(index, cp)
  writeOnlineCache(ssn.book.id, {
    curChapter: index,
    curContent: chapter.content,
    chapterProgress: cp,
  })
  sendOnlineContent(dir, cp)
}

async function turnOnline(dir: 'next' | 'prev'): Promise<void> {
  if (!session?.online) return
  const state = onlineTurnState()
  const plan = changePageOnline(state, dir)
  if (plan.kind === 'tip') {
    sendTip(plan.text)
    return
  }
  if (plan.kind === 'load') {
    await loadOnlineChapter(plan.chapterIndex, plan.atEnd ? 'prev' : 'next')
    return
  }
  sendOnlineContent(dir, state.chapterProgress)
}

async function turnOnlineChapter(dir: 'next' | 'prev'): Promise<void> {
  if (!session?.online) return
  const plan = changeChapterOnline(onlineTurnState(), dir)
  if (plan.kind === 'tip') {
    sendTip(plan.text)
    return
  }
  if (plan.kind === 'load') await loadOnlineChapter(plan.chapterIndex, 'next')
}

/* ----------------------------- 翻页 / 跳转 ----------------------------- */

function turnNext(): void {
  if (!session) return
  if (session.online) {
    void turnOnline('next')
    return
  }
  // lastPageEnd = 当前显示页的结束下标（下一页的起点）。从后往前翻过之后 progress 指向当前页首，不能直接用。
  const p = lastPageEnd ?? (Number(session.book.progress) || 0)
  if (p >= session.text.length) {
    sendTip('已经看完了，没有更多内容了')
    return
  }
  sendLocal('next', p)
}

function turnPrev(): void {
  if (!session) return
  if (session.online) {
    void turnOnline('prev')
    return
  }
  const p = Number(session.book.progress) || 0
  // 上一页的末尾 = 当前显示页的起点（pageShown 时算好的 lastPageStart）。
  // 不能用 progress：next 之后它已经是「下一页」的起点了。
  const start = lastPageStart ?? p
  if (start <= 0 || p <= 0) {
    sendTip('已经是第一页了，前面没有更多内容了')
    return
  }
  sendLocal('prev', start)
}

function handleJump(percent: number): void {
  if (!session) return
  if (session.online) {
    const pct = Math.max(0, Math.min(100, Number(percent) || 0))
    const count = session.online.menus.length
    if (count > 0) void loadOnlineChapter(Math.min(count - 1, Math.floor((count * pct) / 100)), 'next')
    return
  }
  const pct = Math.max(0, Math.min(100, Number(percent) || 0))
  const target = Math.floor((session.text.length * pct) / 100)
  sendLocal('jump', target)
}

/** 章节起始下标（config.chapterRegex 可自定义，默认「第…章/节/卷/篇/回/话」）。 */
function chapterStarts(): number[] {
  return localChapters().map((c) => c.index)
}

function turnChapter(dir: 'next' | 'prev'): void {
  if (!session) return
  if (session.online) {
    void turnOnlineChapter(dir)
    return
  }
  const starts = chapterStarts()
  if (!starts.length) {
    sendTip('切换章节失败，未能解析书籍章节列表')
    return
  }
  const p = Number(session.book.progress) || 0
  let target: number | null = null
  if (dir === 'next') {
    for (const s of starts) {
      if (s > p) {
        target = s
        break
      }
    }
  } else {
    for (let i = starts.length - 1; i >= 0; i--) {
      if (starts[i] < p) {
        target = starts[i]
        break
      }
    }
  }
  if (target === null) {
    sendTip(dir === 'next' ? '已经是最后一章了' : '已经是第一章了')
    return
  }
  sendLocal('jump', target)
}

/* ----------------------------- 阅读器回传处理 ----------------------------- */

/** 阅读器窗口是否在前台：被隐藏/最小化，或窗口没有焦点（给了 isFocused 时）→ 不记统计。 */
function isReaderForeground(): boolean {
  if (readerHidden) return false
  try {
    if (typeof readerWin?.isFocused === 'function') return !!readerWin.isFocused()
  } catch {
    /* ignore */
  }
  return true
}

/**
 * 阅读统计：每次 pageShown 记一笔（chars = 本页字数，ms = 距上次 pageShown 的间隔）。
 * 只计前台阅读——readerHidden（toggleReaderVisible 隐藏 / minimize 最小化）时不计数。
 */
function recordPageShownStats(count: number): void {
  const now = Date.now()
  const gap = lastPageShownAt > 0 ? Math.max(0, now - lastPageShownAt) : 0
  lastPageShownAt = now
  if (!isReaderForeground() || !session) return
  const ms = Math.min(gap, MAX_READING_GAP_MS)
  if (ms <= 0 && count <= 0) return
  recordReading({ bookId: session.book.id, bookName: session.book.name, chars: count, ms })
}

function handlePageShown(count: number): void {
  if (!session) return
  // 没有对应的 content 请求（重复/迟到的 pageShown）直接忽略，避免 ±count 叠加造成进度漂移
  if (!pending) return
  const n = Math.max(0, Number(count) || 0)
  const dir = pending.dir
  const anchor = pending.anchor
  const next = dir === 'prev' ? anchor - n : anchor + n
  // 记下这次 pageShown 后实际显示页的 [start, end)：prev 的锚点是该页末尾，要往前减 n。
  if (!session.online) {
    const start = Math.max(0, dir === 'prev' ? anchor - n : anchor)
    lastPageStart = start
    lastPageEnd = Math.max(start, dir === 'prev' ? anchor : anchor + n)
  } else {
    // 在线书没有 lastPage* 变量：单独记「已读到」的章内偏移（前情提要用）。
    lastOnlinePageEnd = Math.max(0, dir === 'prev' ? anchor : anchor + n)
  }
  pending = null
  recordPageShownStats(n)
  if (session.online) {
    // 在线书：anchor 是章内偏移（progress=章节索引不动）
    updateOnlineProgress(Number(session.book.progress) || 0, next)
    return
  }
  updateProgress(next)
  if (dir === 'prev') {
    // prev 的 content.percent 是按切片起点算的（from = anchor - CHUNK，通常是 0），
    // 实际显示的页首要到 pageShown 才知道 → 补发准确百分比，让右下角显示的是页首而非切片头。
    send({ kind: 'percent', percent: percentOf(next, session.text.length) })
  }
}

function handleBounds(msg: ReaderBoundsMsg): void {
  const cfg = getReaderConfig()
  const next: ReaderConfig = { ...cfg }
  if (typeof msg.x === 'number' && Number.isFinite(msg.x)) next.x = Math.round(msg.x)
  if (typeof msg.y === 'number' && Number.isFinite(msg.y)) next.y = Math.round(msg.y)
  if (!msg.onlyPosition) {
    if (typeof msg.width === 'number' && Number.isFinite(msg.width) && msg.width >= 10) {
      next.winWidth = Math.round(msg.width)
    }
    if (typeof msg.height === 'number' && Number.isFinite(msg.height) && msg.height >= 10) {
      next.winHeight = Math.round(msg.height)
    }
  }
  saveReaderConfig(next)
}

function handleMinimize(): void {
  readerHidden = true
  lastPageShownAt = 0
  if (!winAlive()) return
  const cfg = getReaderConfig()
  try {
    readerWin.setContentBounds({ x: cfg.x, y: cfg.y, width: 30, height: 30 })
  } catch (e) {
    console.error('minimize bounds error', e)
  }
}

function handleRecovery(): void {
  readerHidden = false
  lastPageShownAt = 0
  if (!winAlive()) return
  const cfg = getReaderConfig()
  try {
    readerWin.setContentBounds({ x: cfg.x, y: cfg.y, width: cfg.winWidth, height: cfg.winHeight })
  } catch (e) {
    console.error('recovery bounds error', e)
  }
}

function windowPosition(): [number, number] {
  try {
    if (typeof readerWin?.getPosition === 'function') {
      const pos = readerWin.getPosition()
      if (Array.isArray(pos) && pos.length >= 2) return [Number(pos[0]) || 0, Number(pos[1]) || 0]
    }
  } catch {
    /* ignore */
  }
  const cfg = getReaderConfig()
  return [cfg.x, cfg.y]
}

function handleDrag(msg: ReaderDragMsg): void {
  if (!winAlive()) return
  try {
    if (msg.phase === 'start') {
      const cur = window.utools?.getCursorScreenPoint?.()
      if (cur) {
        const [wx, wy] = windowPosition()
        dragInfo = { sx: cur.x, sy: cur.y, wx, wy }
      }
      return
    }
    if (msg.phase === 'move') {
      if (dragInfo) {
        const cur = window.utools?.getCursorScreenPoint?.()
        if (cur) {
          readerWin.setPosition(
            dragInfo.wx + (cur.x - dragInfo.sx),
            dragInfo.wy + (cur.y - dragInfo.sy),
          )
        }
      } else if (typeof msg.x === 'number' && typeof msg.y === 'number') {
        readerWin.setPosition(msg.x, msg.y)
      }
      return
    }
    if (msg.phase === 'end') {
      dragInfo = null
      const [x, y] = windowPosition()
      saveReaderConfig({ ...getReaderConfig(), x, y })
    }
  } catch (e) {
    console.error('drag error', e)
  }
}

/* ----------------------------- AI：划词解释 / 本章速览 / 前情提要 ----------------------------- */

function aiReplyError(id: string, error: string, message: string): void {
  send({ kind: 'aiResult', id, ok: false, error, message })
}

function cancelAiJob(id?: string): void {
  const job = aiJob
  if (!job) return
  if (id !== undefined && job.id !== id) return
  aiJob = null
  aiJobSeq++
  try {
    job.abort?.()
  } catch {
    /* ignore */
  }
}

/** 当前显示页所在章节的标题 + 正文（本地书按章节表切；在线书 session.text 就是当前章）。 */
function currentChapterForAi(): { title: string; text: string } | null {
  if (!session) return null
  if (session.online) return { title: onlineChapterHead().chapterTitle || '', text: session.text }
  const chapters = localChapters()
  if (chapters.length) {
    const pos = lastPageStart ?? Math.max(0, (Number(session.book.progress) || 0) - 1)
    const range = findChapterRange(session.text, chapters, Math.max(0, pos))
    if (range) return { title: range.title, text: range.text }
  }
  return { title: session.book.name || '', text: session.text }
}

/** 已读范围（前情提要）：到当前显示页末尾为止，绝不带未读后文。 */
function recapSourceForAi(): string {
  if (!session) return ''
  if (session.online) {
    const readEnd = Math.max(
      0,
      Math.min(lastOnlinePageEnd ?? (Number(session.book.chapterProgress) || 0), session.text.length),
    )
    let source = buildRecapSource({ text: session.text, readEnd })
    const index = Number(session.book.progress) || 0
    let prev = ''
    if (index > 0) {
      try {
        const cached = readBatchCacheEntry(session.book.id, index - 1)
        if (cached && cached.content) prev = cached.content
      } catch {
        /* ignore */
      }
      if (!prev) {
        const oc = readOnlineCache(session.book.id)
        if (oc && oc.curChapter === index && typeof oc.prevContent === 'string') prev = oc.prevContent
      }
    }
    if (prev) source = `【上一章】\n${cropAiSource(prev, 2000)}\n\n【当前章（已读）】\n${source}`
    return source
  }
  const readEnd = Math.max(0, Math.min(lastPageEnd ?? (Number(session.book.progress) || 0), session.text.length))
  return buildRecapSource({ text: session.text, readEnd, chapters: localChapters() })
}

function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e)
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

function handleAiRequest(m: Record<string, unknown>): void {
  const id = String(m.id ?? '')
  if (!id) return
  if (!session) {
    aiReplyError(id, 'no-session', '没有打开的书')
    return
  }
  const action = String(m.action ?? '') as ReaderAiAction
  if (action !== 'explain' && action !== 'chapterSummary' && action !== 'recap') {
    aiReplyError(id, 'bad-action', '未知的 AI 操作')
    return
  }

  const settings = readAiSettings()
  if (!settings.enabled) {
    aiReplyError(id, 'disabled', 'AI 功能未开启：阅读设置 → AI 功能')
    return
  }
  const bookName = settings.sendBookTitle ? String(session.book.name || '') : ''

  let messages: AiChatMessage[]
  let cacheContent = ''

  if (action === 'explain') {
    const selection = normalizeSelection(m.selection)
    if (!selection) {
      aiReplyError(id, 'empty', '请先选择要解释的文字')
      return
    }
    const context = String(m.context ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1000)
    const chapterTitle = String(m.chapterTitle ?? '').trim()
    messages = buildExplainMessages({ selection, context, chapterTitle, bookName })
    cacheContent = `${selection}\n${context}`
  } else if (action === 'chapterSummary') {
    const chapter = currentChapterForAi()
    const source = cropAiSource(chapter?.text ?? '')
    if (!source.trim()) {
      aiReplyError(id, 'empty', '当前章节没有可概括的正文')
      return
    }
    messages = buildChapterSummaryMessages({
      chapterTitle: chapter?.title || String(m.chapterTitle ?? '').trim(),
      chapterText: source,
      bookName,
    })
    cacheContent = source
  } else {
    const source = recapSourceForAi()
    if (!source.trim()) {
      aiReplyError(id, 'empty', '还没有已读内容可以总结')
      return
    }
    const chapter = currentChapterForAi()
    messages = buildRecapMessages({
      recapText: source,
      chapterTitle: chapter?.title || String(m.chapterTitle ?? '').trim(),
      bookName,
    })
    cacheContent = source
  }

  const key = aiCacheKey(action, cacheContent)
  const cached = getAiCachedText(key)
  if (cached) {
    send({ kind: 'aiResult', id, ok: true, text: cached, cached: true })
    return
  }

  const ai = getUtoolsAi()
  if (!ai) {
    aiReplyError(id, 'unsupported', '当前 uTools 不支持 AI')
    return
  }

  cancelAiJob()
  const seq = ++aiJobSeq
  aiJob = { id }
  let full = ''
  let promise: any
  try {
    const aiOptions = buildAiCallOptions(settings, messages, {
      tools: settings.allowTools && typeof window.utools?.registerTool === 'function' ? moyuAiTools() : undefined,
    })
    promise = ai(aiOptions, (chunk: unknown) => {
      if (seq !== aiJobSeq) return
      full = appendAiStreamText(full, chunk)
      if (full) send({ kind: 'aiStream', id, text: limitAiText(full, AI_MAX_OUTPUT_CHARS) })
    })
  } catch (e) {
    aiJob = null
    aiReplyError(id, 'error', `AI 调用失败：${errorText(e)}`)
    return
  }
  if (promise && typeof promise.abort === 'function') {
    aiJob.abort = () => promise.abort()
  }

  void (async () => {
    try {
      const res: any = await promise
      if (seq !== aiJobSeq) return
      const raw = full || (typeof res === 'string' ? res : res && typeof res.content === 'string' ? res.content : '')
      const text = limitAiText(raw, AI_MAX_OUTPUT_CHARS)
      if (!text) {
        aiReplyError(id, 'empty', 'AI 没有返回内容，请再试一次')
        return
      }
      setAiCachedText(key, text)
      send({ kind: 'aiResult', id, ok: true, text, cached: false })
    } catch (e) {
      if (seq !== aiJobSeq) return
      aiReplyError(id, 'error', `AI 调用失败：${errorText(e)}`)
    } finally {
      if (seq === aiJobSeq) aiJob = null
    }
  })()
}

export function handleReaderMessage(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return
  const m = raw as Record<string, unknown>
  const kind = String(m.kind ?? '')
  // AI 请求：没有 session 时也要回一条错误（不能静默吞掉，阅读器面板会一直转圈）
  if (kind === 'aiRequest') {
    handleAiRequest(m)
    return
  }
  if (kind === 'aiCancel') {
    cancelAiJob(String(m.id ?? ''))
    return
  }
  if (!session) return
  if (kind === 'pageShown') {
    handlePageShown(Number(m.count) || 0)
    return
  }
  switch (kind) {
    case 'turn': {
      const dir = String(m.dir ?? '')
      if (dir === 'next') turnNext()
      else if (dir === 'prev') turnPrev()
      else if (dir === 'nextChapter') turnChapter('next')
      else if (dir === 'prevChapter') turnChapter('prev')
      break
    }
    case 'jump':
      handleJump(Number(m.percent) || 0)
      break
    case 'bounds':
      handleBounds(m as unknown as ReaderBoundsMsg)
      break
    case 'minimize':
      handleMinimize()
      break
    case 'recovery':
      handleRecovery()
      break
    case 'drag':
      handleDrag(m as unknown as ReaderDragMsg)
      break
  }
}

/** 只在主窗口启动时调用一次：注册主进程转发来的阅读器消息。 */
export function initReaderController(): void {
  if (listening) return
  try {
    if (!window.api || typeof window.api.onReaderMessage !== 'function') return
    window.api.onReaderMessage((msg: any) => handleReaderMessage(msg))
    listening = true
  } catch (e) {
    console.error('initReaderController error', e)
  }
}

/* ----------------------------- 打开 / 关闭 ----------------------------- */

async function onReaderWindowCreated(win: any, book: Book, cfg: ReaderConfig): Promise<void> {
  try {
    win?.setAlwaysOnTop?.(true, 'screen-saver')
  } catch {
    /* ignore */
  }

  try {
    window.api.sendReaderMessage(win, wire({ kind: 'init', config: cfg, bookType: book.type }))
  } catch (e) {
    console.error('send init error', e)
  }

  let text: string | null = null
  try {
    text = await window.api.readBookText(book)
  } catch (e) {
    console.error('readBookText error', e)
  }
  // 读文本期间窗口可能已被替换/关闭（连续 openBook）：过期回调直接放弃，
  // 包括失败路径——此时 closeReader() 会关掉新窗口并清掉新会话。
  if (readerWin !== win) return

  if (text === null || text === undefined) {
    notify('读取本地书籍内容失败')
    closeReader()
    return
  }

  // wire()：book 可能来自 App.vue 的 books ref（Vue 深响应式 Proxy），浅展开后仍带嵌套 Proxy。
  // 快照要进 session / saveBook（dbStorage.setItem 走 structured clone），必须是纯对象。
  const snapshot: Book = wire({ ...book })
  if (typeof snapshot.textLength !== 'number') snapshot.textLength = text.length
  session = { book: snapshot, text }
  lastPageStart = null
  lastPageEnd = null
  lastOnlinePageEnd = null

  const start = Math.max(0, Math.min(Number(snapshot.progress) || 0, text.length))
  // 读到章末时 progress 是「下一页起点」== text.length：从末尾 init 会 slice 出空串 → 空白阅读器。
  // 用 prev 的 measureSuffix 让阅读器把最后一页排出来（之后 pageShown 会把 progress 归位到该页起点）。
  if (text.length > 0 && start >= text.length) sendLocal('prev', text.length)
  else sendLocal('init', start)
}

/**
 * 在线书开窗后的取数：openOnlineBook → fetchOnlineInfo(book,true) → menus + curContent
 * → 写 menu-cache / cache → session（progress=章节索引、chapterProgress=章内偏移）→ 发第一屏。
 */
async function onOnlineReaderWindowCreated(win: any, book: Book, cfg: ReaderConfig): Promise<void> {
  try {
    win?.setAlwaysOnTop?.(true, 'screen-saver')
  } catch {
    /* ignore */
  }

  try {
    window.api.sendReaderMessage(win, wire({ kind: 'init', config: cfg, bookType: book.type }))
  } catch (e) {
    console.error('send init error', e)
  }

  let loaded: Awaited<ReturnType<typeof openOnlineBook>> = null
  try {
    loaded = await openOnlineBook(book)
  } catch (e) {
    console.error('openOnlineBook error:', e)
  }
  // 取数期间窗口可能已被替换/关闭（连续 openBook）：过期回调直接放弃
  if (readerWin !== win) return

  if (!loaded) {
    notify('读取在线书籍内容失败')
    closeReader()
    return
  }

  // 浅展开 {...book} 的嵌套字段（如 source: BookSource）仍是 Vue 响应式 Proxy；
  // 直接 saveBook → utools.dbStorage.setItem 会抛 "An object could not be cloned."（在线书空白根因）。
  // wire() 做深 JSON 往返，把 snapshot 拍成可 structured clone 的纯对象。
  const snapshot: Book = wire(
    markOnlineBookSeen(
      {
        ...book,
        progress: loaded.chapterIndex,
        chapterProgress: loaded.chapterProgress,
        chapterCount: loaded.menus.length,
      },
      loaded.chapterIndex,
    ),
  )
  session = { book: snapshot, text: loaded.curContent, online: { menus: loaded.menus } }
  lastOnlinePageEnd = null
  // 存档失败（理论上 plain() 后不会）也不能挡住第一屏：否则 async 拒绝后窗口空白
  try {
    saveBook(snapshot)
  } catch (e) {
    console.error('saveBook snapshot error', e)
  }
  if (loaded.curContent.length > 0 && loaded.chapterProgress >= loaded.curContent.length) {
    // 章末游标（上一页 pageShown 的「下一页起点」）→ 直接 init 会 slice 出空串（空白页）。
    // 用 prev 的 measureSuffix 回到本章最后一页；pageShown 会把 chapterProgress 归位到该页起点。
    sendOnlineContent('prev', loaded.chapterProgress)
  } else {
    sendOnlineContent('init', loaded.chapterProgress)
  }
}

/**
 * 「阅读」书（Legado）开窗后的取数：openLegadoBook → legadoGetChapterList + legadoGetContent
 * → 写 menu-cache / cache → session（progress=章节索引、chapterProgress=章内偏移）→ 发第一屏。
 * 复用在线阅读的翻页/换章流程（session.online.menus 存在即按在线书走）。
 */
async function onLegadoReaderWindowCreated(win: any, book: Book, cfg: ReaderConfig): Promise<void> {
  try {
    win?.setAlwaysOnTop?.(true, 'screen-saver')
  } catch {
    /* ignore */
  }

  try {
    window.api.sendReaderMessage(win, wire({ kind: 'init', config: cfg, bookType: book.type }))
  } catch (e) {
    console.error('send init error', e)
  }

  let loaded: Awaited<ReturnType<typeof openLegadoBook>> = null
  try {
    loaded = await openLegadoBook(book, getLegadoConfig())
  } catch (e) {
    console.error('openLegadoBook error:', e)
  }
  // 取数期间窗口可能已被替换/关闭（连续 openBook）：过期回调直接放弃
  if (readerWin !== win) return

  if (!loaded) {
    notify('读取「阅读」书籍内容失败')
    closeReader()
    return
  }

  const snapshot: Book = wire({
    ...book,
    progress: loaded.chapterIndex,
    chapterProgress: loaded.chapterProgress,
    chapterCount: loaded.menus.length,
  })
  session = { book: snapshot, text: loaded.curContent, online: { menus: loaded.menus } }
  lastOnlinePageEnd = null
  // 存档失败（理论上 plain() 后不会）也不能挡住第一屏：否则 async 拒绝后窗口空白
  try {
    saveBook(snapshot)
  } catch (e) {
    console.error('saveBook snapshot error', e)
  }
  if (loaded.curContent.length > 0 && loaded.chapterProgress >= loaded.curContent.length) {
    // 章末游标（上一页 pageShown 的「下一页起点」）→ 直接 init 会 slice 出空串（空白页）。
    // 用 prev 的 measureSuffix 回到本章最后一页；pageShown 会把 chapterProgress 归位到该页起点。
    sendOnlineContent('prev', loaded.chapterProgress)
  } else {
    sendOnlineContent('init', loaded.chapterProgress)
  }
}

function readerWindowOptions(cfg: ReaderConfig) {
  return {
    width: cfg.winWidth,
    height: cfg.winHeight,
    x: cfg.x,
    y: cfg.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    resizable: cfg.isMove && cfg.hideType === 0,
    webPreferences: { preload: 'reader-preload.js' },
  }
}

export async function openBook(bookOrId: Book | string): Promise<void> {
  reopenSeq++
  const source = typeof bookOrId === 'string' ? getBook(bookOrId) : bookOrId
  if (!source) return
  // 阅读历史排序：打开即记一次最近阅读时间
  // 关注更新：打开在线书 = 已看更新 → newChapters 清 0，lastReadChapterCount = 章序号 + 1
  const book: Book = markOnlineBookSeen({ ...source, lastReadAt: Date.now() }, Number(source.progress) || 0)
  try {
    saveBook(book)
  } catch (e) {
    console.error('saveBook lastReadAt error', e)
  }

  if (readerWin) closeReader()
  pending = null
  lastPageStart = null
  lastPageEnd = null
  lastOnlinePageEnd = null
  cancelAiJob()
  autoPageOn = false
  lastPageShownAt = 0
  readerHidden = false

  const cfg = getReaderConfig()
  const options = readerWindowOptions(cfg)

  try {
    // uTools 文档：createBrowserWindow(url[, options][, callback]) 的 callback 不声明参数，
    // 窗口实例要用返回值（官方示例也是 const win = utools.createBrowserWindow(...) 闭包引用）。
    // callback 无参时若直接 readerWin = 参数，会把已设好的窗口覆盖成 undefined → 发不出
    // init/content → 透明空窗口。这里用返回值兜底，同时兼容 callback 被传窗口参数的情况。
    let created: any = null
    created = window.utools.createBrowserWindow('reader.html', options, (argWin?: any) => {
      const win = argWin?.webContents ? argWin : created
      if (!win) return
      readerWin = win
      applyReaderContentProtection()
      if (book.type === '在线') void onOnlineReaderWindowCreated(win, book, cfg)
      else if (book.type === '阅读') void onLegadoReaderWindowCreated(win, book, cfg)
      else void onReaderWindowCreated(win, book, cfg)
    })
    if (created && !readerWin) {
      readerWin = created
      applyReaderContentProtection()
    }
  } catch (e) {
    console.error('createBrowserWindow error', e)
    notify('无法创建阅读器窗口')
  }
}

export function closeReader(): void {
  reopenSeq++
  cancelAiJob()
  const win = readerWin
  readerWin = null
  session = null
  pending = null
  lastPageStart = null
  lastPageEnd = null
  lastOnlinePageEnd = null
  dragInfo = null
  autoPageOn = false
  lastPageShownAt = 0
  readerHidden = false
  if (!win) return
  try {
    if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return
    if (isWinPlatform()) {
      if (typeof win.destroy === 'function') win.destroy()
      else win.close?.()
    } else if (typeof win.close === 'function') {
      win.close()
    } else {
      win.destroy?.()
    }
  } catch (e) {
    console.error('closeReader error', e)
  }
}

export function isReaderOpen(): boolean {
  return winAlive() && !!session
}

/**
 * 把「摸鱼模式」状态同步到阅读器自定义窗口的内容保护（Windows/macOS 的 BrowserWindow 方法）。
 * uTools 托管主窗口没有文档化的内容保护 API，因此只作用于本插件创建的阅读器窗口；API 缺失静默跳过。
 */
export function applyReaderContentProtection(): void {
  const win = readerWin as any
  if (!win) return
  let enable = false
  try {
    enable = getMaskSettings().enabled === true
  } catch {
    enable = false
  }
  try {
    if (typeof win.setContentProtection === 'function') win.setContentProtection(enable)
  } catch (e) {
    console.error('setContentProtection error', e)
  }
}

export function getReadingBookId(): string | null {
  return session?.book.id ?? null
}

/** 延迟 120ms 重开；这期间任何一次 openBook/closeReader 都会让该计时器失效。 */
function scheduleReopen(book: Book): void {
  const seq = ++reopenSeq
  window.setTimeout(() => {
    if (seq !== reopenSeq) return
    void openBook(book)
  }, 120)
}

/** 阅读设置保存后：关掉当前阅读器窗口并重新打开（让新配置生效）。 */
export function reopenIfOpen(): void {
  if (!session) return
  const snapshot: Book = { ...session.book }
  closeReader()
  scheduleReopen(snapshot)
}

/** 章节/搜索跳转：更新 book.progress 后重新打开阅读器。 */
export function reopenAt(bookId: string, patch: Partial<Book>): void {
  const found = getBook(bookId) ?? (session?.book.id === bookId ? session.book : null)
  if (!found) return
  const next: Book = { ...found, ...patch }
  // 在线书 / 「阅读」书跳章：progress 是章节索引，跳到新章应从章首开始
  if ((next.type === '在线' || next.type === '阅读') && typeof patch.progress === 'number' && patch.chapterProgress === undefined) {
    next.chapterProgress = 0
  }
  saveBook(next)
  if (session?.book.id === bookId) {
    closeReader()
    scheduleReopen(next)
  } else {
    void openBook(next)
  }
}

/* ----------------------------- 插件入口命令 ----------------------------- */

export function changePage(dir: 'next' | 'prev'): void {
  if (!session) return
  if (dir === 'next') turnNext()
  else turnPrev()
}

export function changeChapter(dir: 'next' | 'prev'): void {
  if (!session) return
  turnChapter(dir)
}

export function toggleReaderVisible(): void {
  if (!winAlive() || !session) return
  try {
    const visible = typeof readerWin.isVisible === 'function' ? !!readerWin.isVisible() : true
    if (visible) {
      send({ kind: 'visible', visible: false })
      readerWin.hide?.()
      readerHidden = true
    } else {
      send({ kind: 'visible', visible: true })
      readerWin.show?.()
      readerHidden = false
    }
    lastPageShownAt = 0
  } catch (e) {
    console.error('toggleReaderVisible error', e)
  }
}

export function toggleAutoPage(): void {
  if (!winAlive() || !session) return
  autoPageOn = !autoPageOn
  send({ kind: 'autoPage', on: autoPageOn })
}

export function getAutoPageOn(): boolean {
  return autoPageOn
}

export function toggleMoveMode(): boolean {
  const cfg = getReaderConfig()
  const next: ReaderConfig = { ...cfg, isMove: !cfg.isMove }
  saveReaderConfig(next)
  if (winAlive()) {
    send({ kind: 'move', isMove: next.isMove })
    try {
      readerWin.setResizable?.(next.isMove && next.hideType === 0)
    } catch {
      /* ignore */
    }
  }
  notify(next.isMove ? '已开启窗口移动模式' : '已关闭窗口移动模式')
  return next.isMove
}

export function sendTipToReader(text: string): void {
  sendTip(text)
}

/** 测试用：清空模块状态（窗口/会话/监听标记）。 */
export function resetReaderControllerForTests(): void {
  readerWin = null
  session = null
  pending = null
  lastPageStart = null
  lastPageEnd = null
  lastOnlinePageEnd = null
  aiJob = null
  aiJobSeq = 0
  listening = false
  autoPageOn = false
  dragInfo = null
  reopenSeq = 0
  onlineLoadSeq = 0
  lastPageShownAt = 0
  readerHidden = false
  progressListeners.clear()
  toastListeners.clear()
}
