// 墨玉 · 批量缓存 / 导出 TXT
// 在线书（type '在线'）与「阅读」书（type '阅读'）的批量缓存：逐章取正文写 uTools dbStorage；
// 导出时把全部章节拼成整本 txt 落盘。
//
// 存储（沿用 reader/ 前缀）：
//   reader/<id>/batch-cache         → JSON number[]（已缓存的章节 index 清单）
//   reader/<id>/batch-cache/<index> → JSON BatchCacheEntry { index, title, content }
// 每章一条的好处：中途取消/失败时已完成的章节仍保留，不必每章把整本 JSON 重新序列化一遍。
import type { Book, ChapterItem } from '../shared/types'
import { getLegadoConfig } from './legadoSync'
import { fetchLegadoChapter } from './readerLegado'
import { getChapters } from './chapters'
import { readOnlineMenuCache } from './readerOnline'

export const BATCH_CACHE_DEFAULT_CONCURRENCY = 2
export const BATCH_CACHE_MAX_CONCURRENCY = 20

export function batchCacheKey(bookId: string): string {
  return `reader/${bookId}/batch-cache`
}

export function batchCacheEntryKey(bookId: string, index: number): string {
  return `reader/${bookId}/batch-cache/${index}`
}

export interface BatchCacheEntry {
  index: number
  title: string
  content: string
}

/** 解析 reader/<id>/batch-cache/<index> 的原始值（JSON 字符串或对象）；无效返回 null。 */
export function parseBatchCacheEntry(raw: unknown): BatchCacheEntry | null {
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
  const index = Number(o.index)
  if (!Number.isInteger(index) || index < 0) return null
  if (typeof o.content !== 'string') return null
  return {
    index,
    title: typeof o.title === 'string' ? o.title : '',
    content: o.content,
  }
}

/** 解析 reader/<id>/batch-cache 的 index 清单（JSON number[]），无效返回 []。 */
export function parseBatchCacheIndices(raw: unknown): number[] {
  if (raw === null || raw === undefined || raw === '') return []
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(value)) return []
  const out: number[] = []
  for (const x of value) {
    const n = Number(x)
    if (Number.isInteger(n) && n >= 0 && !out.includes(n)) out.push(n)
  }
  return out.sort((a, b) => a - b)
}

export function readBatchCacheIndices(bookId: string): number[] {
  try {
    return parseBatchCacheIndices(window.utools.dbStorage.getItem(batchCacheKey(bookId)))
  } catch (e) {
    console.error('读取批量缓存清单失败:', e)
    return []
  }
}

export function readBatchCacheEntry(bookId: string, index: number): BatchCacheEntry | null {
  try {
    const entry = parseBatchCacheEntry(window.utools.dbStorage.getItem(batchCacheEntryKey(bookId, index)))
    return entry && entry.index === index ? entry : null
  } catch (e) {
    console.error('读取批量缓存失败:', e)
    return null
  }
}

/** 写一章批量缓存（单章 JSON）+ 把 index 记进清单。成功 true，失败 false。 */
export function writeBatchCacheEntry(bookId: string, index: number, title: string, content: string): boolean {
  try {
    const entry: BatchCacheEntry = { index, title: String(title ?? ''), content: String(content ?? '') }
    window.utools.dbStorage.setItem(batchCacheEntryKey(bookId, index), JSON.stringify(entry))
    const indices = readBatchCacheIndices(bookId)
    if (!indices.includes(index)) {
      indices.push(index)
      indices.sort((a, b) => a - b)
      window.utools.dbStorage.setItem(batchCacheKey(bookId), JSON.stringify(indices))
    }
    return true
  } catch (e) {
    console.error('写入批量缓存失败:', e)
    return false
  }
}

/** 清掉一本书的批量缓存（index 清单 + 每章条目）。返回清掉的章节数。 */
export function clearBatchCache(bookId: string): number {
  try {
    const indices = readBatchCacheIndices(bookId)
    for (const i of indices) window.utools.dbStorage.removeItem(batchCacheEntryKey(bookId, i))
    window.utools.dbStorage.removeItem(batchCacheKey(bookId))
    return indices.length
  } catch (e) {
    console.error('清空批量缓存失败:', e)
    return 0
  }
}

/** 把 0 起的闭区间 [from, to] 裁到 [0, count-1]；无效区间返回 {from:0,to:-1}（total 0）。 */
export function clampBatchRange(from: number, to: number, count: number): { from: number; to: number } {
  if (!Number.isFinite(count) || count <= 0) return { from: 0, to: -1 }
  const f = Math.floor(Number(from))
  const t = Math.floor(Number(to))
  if (!Number.isFinite(f) || !Number.isFinite(t)) return { from: 0, to: -1 }
  const start = Math.max(0, f)
  const end = Math.min(count - 1, t)
  if (end < start) return { from: 0, to: -1 }
  return { from: start, to: end }
}

/** 并发数夹到 1..20；缺省/非法回默认 2。 */
export function clampBatchConcurrency(n: number): number {
  const v = Math.floor(Number(n))
  if (!Number.isFinite(v) || v < 1) return BATCH_CACHE_DEFAULT_CONCURRENCY
  return Math.min(v, BATCH_CACHE_MAX_CONCURRENCY)
}

/** 取章节目录：传入的 menus → reader/<id>/menu-cache → getChapters(book) → fetchOnlineMenus(book)。 */
async function resolveMenus(book: Book, given?: ChapterItem[]): Promise<ChapterItem[]> {
  if (Array.isArray(given) && given.length) return given
  const cached = readOnlineMenuCache(book.id)
  if (cached && cached.length) return cached
  try {
    const list = await getChapters(book)
    if (list.length) return list
  } catch (e) {
    console.error('读取章节目录失败:', e)
  }
  try {
    if (book.type === '在线' && typeof window.api?.fetchOnlineMenus === 'function') {
      const list = await window.api.fetchOnlineMenus(book)
      if (Array.isArray(list) && list.length) return list
    }
  } catch (e) {
    console.error('fetchOnlineMenus error:', e)
  }
  return []
}

/** 取一章正文：在线书走 window.api.fetchOnlineChapter(book, index, menus)；「阅读」书走 legadoGetContent。 */
async function fetchChapterForBook(
  book: Book,
  index: number,
  menus: ChapterItem[],
): Promise<{ title?: string; content?: string } | null> {
  if (book.type === '阅读') return fetchLegadoChapter(book, index, getLegadoConfig())
  const api = window.api
  if (!api || typeof api.fetchOnlineChapter !== 'function') return null
  return api.fetchOnlineChapter(book, index, menus)
}

export interface BatchCacheProgress {
  done: number
  total: number
  success: number
  failed: number
  skipped: number
}

export interface BatchCacheOptions {
  /** 已有章节列表（省一次目录请求；ChapterListDialog 的 chapters 直接传） */
  menus?: ChapterItem[]
  /** 每完成一章回调一次（开始时也会以 done=0 调一次） */
  onProgress?: (progress: BatchCacheProgress) => void
  /** 取消：abort 后不再开始新章节，已完成的保留 */
  signal?: AbortSignal
  /** 已缓存的章节是否跳过（默认 true） */
  skipCached?: boolean
}

export interface BatchCacheResult extends BatchCacheProgress {
  cancelled: boolean
  failedIndices: number[]
}

/**
 * 批量缓存 [from, to]（0 起的闭区间，含两端）的章节：按 concurrency 并发调 fetchOnlineChapter，
 * 成功写 reader/<id>/batch-cache/<index>，进度用 options.onProgress 回调。
 * 单章失败（返回 null / 抛错）计入 failed 并继续；已缓存章节默认跳过计入 skipped。
 */
export async function addBatchCacheTask(
  book: Book,
  from: number,
  to: number,
  concurrency: number = BATCH_CACHE_DEFAULT_CONCURRENCY,
  options: BatchCacheOptions = {},
): Promise<BatchCacheResult> {
  const menus = await resolveMenus(book, options.menus)
  const range = clampBatchRange(from, to, menus.length)
  const total = range.to - range.from + 1
  const state: BatchCacheProgress = { done: 0, total: total > 0 ? total : 0, success: 0, failed: 0, skipped: 0 }
  const failedIndices: number[] = []
  const emit = (): void => {
    try {
      options.onProgress?.({ ...state })
    } catch (e) {
      console.error('batchCache onProgress error:', e)
    }
  }

  emit()
  if (total <= 0) return { ...state, cancelled: false, failedIndices }

  const skipCached = options.skipCached !== false
  const width = clampBatchConcurrency(concurrency)
  let next = range.from
  let cancelled = false

  const worker = async (): Promise<void> => {
    for (;;) {
      if (cancelled) return
      if (options.signal?.aborted) {
        cancelled = true
        return
      }
      if (next > range.to) return
      const index = next
      next += 1

      if (skipCached && readBatchCacheEntry(book.id, index)) {
        state.skipped += 1
        state.done += 1
        emit()
        continue
      }

      let chapter: { title?: string; content?: string } | null = null
      try {
        chapter = await fetchChapterForBook(book, index, menus)
      } catch (e) {
        console.error('批量缓存章节失败:', index, e)
        chapter = null
      }
      if (options.signal?.aborted) cancelled = true

      if (chapter && typeof chapter.content === 'string' && chapter.content.length > 0) {
        const title = typeof chapter.title === 'string' && chapter.title ? chapter.title : (menus[index]?.name ?? '')
        if (writeBatchCacheEntry(book.id, index, title, chapter.content)) state.success += 1
        else {
          state.failed += 1
          failedIndices.push(index)
        }
      } else {
        state.failed += 1
        failedIndices.push(index)
      }
      state.done += 1
      emit()
    }
  }

  await Promise.all(Array.from({ length: Math.min(width, total) }, () => worker()))
  if (options.signal?.aborted) cancelled = true
  return { ...state, cancelled, failedIndices }
}

/* ----------------------------- 导出 TXT ----------------------------- */

export interface ExportChapterPart {
  title?: string
  content?: string
}

/** 把章节拼成整本 txt：每章「标题\n正文」，章与章之间空一行。 */
export function buildExportText(parts: ExportChapterPart[]): string {
  const blocks: string[] = []
  for (const part of parts || []) {
    const title = String(part?.title ?? '').trim()
    const content = String(part?.content ?? '')
    const hasContent = content.trim().length > 0
    if (!title && !hasContent) continue
    blocks.push(title && hasContent ? `${title}\n${content}` : title || content)
  }
  return blocks.join('\n\n')
}

/** 去掉 Windows 文件名非法字符 / 首尾空白和点；空名兜底「未命名」，最长 80 字。 */
export function sanitizeFileName(name: string): string {
  let s = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  s = s.replace(/[. ]+$/, '')
  if (!s) s = '未命名'
  if (s.length > 80) s = s.slice(0, 80).replace(/[. ]+$/, '')
  if (!s) s = '未命名'
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = `_${s}`
  return s
}

export function exportTxtFileName(bookName: string): string {
  return `${sanitizeFileName(bookName)}.txt`
}

export interface ExportTxtProgress {
  done: number
  total: number
}

export interface ExportTxtOptions {
  menus?: ChapterItem[]
  onProgress?: (progress: ExportTxtProgress) => void
  signal?: AbortSignal
  /** 批量导出：写入已通过 preload 目录对话框选中的导出目录（文件名由本函数生成） */
  intoExportDir?: boolean
}

export interface ExportTxtResult {
  ok: boolean
  canceled: boolean
  path: string
  error: string
  total: number
  fromCache: number
  fetched: number
  failed: number
  chars: number
}

function emptyExportResult(): ExportTxtResult {
  return { ok: false, canceled: false, path: '', error: '', total: 0, fromCache: 0, fetched: 0, failed: 0, chars: 0 }
}

/**
 * 导出整本书为 txt：优先读 reader/<id>/batch-cache/<index>，缺的章节现取（取到顺手写回缓存）；
 * 拼成整本 → window.api.saveTextFile（由 preload 自己弹保存对话框并写入）落盘；
 * intoExportDir 时走 window.api.saveTextFileInExportDir（只写入 preload 已选中的导出目录）。
 * 本地书（txt/epub/mobi）直接 readBookText 全文导出。
 */
export async function exportTxt(book: Book, options: ExportTxtOptions = {}): Promise<ExportTxtResult> {
  const result = emptyExportResult()
  try {
    const parts: ExportChapterPart[] = []
    const isOnline = book.type === '在线' || book.type === '阅读'

    if (isOnline) {
      const menus = await resolveMenus(book, options.menus)
      result.total = menus.length
      if (!menus.length) {
        result.error = '未获取到章节目录'
        return result
      }

      for (let i = 0; i < menus.length; i++) {
        if (options.signal?.aborted) {
          result.canceled = true
          return result
        }
        const cached = readBatchCacheEntry(book.id, i)
        if (cached && cached.content) {
          parts.push({ title: cached.title || menus[i].name, content: cached.content })
          result.fromCache += 1
        } else {
          let chapter: { title?: string; content?: string } | null = null
          try {
            chapter = await fetchChapterForBook(book, i, menus)
          } catch (e) {
            console.error('导出时取章节失败:', i, e)
          }
          if (chapter && typeof chapter.content === 'string' && chapter.content.length > 0) {
            const title = typeof chapter.title === 'string' && chapter.title ? chapter.title : menus[i].name
            parts.push({ title, content: chapter.content })
            result.fetched += 1
            writeBatchCacheEntry(book.id, i, title, chapter.content)
          } else {
            result.failed += 1
          }
        }
        try {
          options.onProgress?.({ done: i + 1, total: menus.length })
        } catch (e) {
          console.error('exportTxt onProgress error:', e)
        }
      }
    } else {
      const text = await window.api.readBookText(book)
      result.total = 1
      if (typeof text === 'string' && text.length > 0) {
        parts.push({ content: text })
        result.fetched = 1
      } else {
        result.error = '未获取到可导出的内容'
        return result
      }
      try {
        options.onProgress?.({ done: 1, total: 1 })
      } catch {
        /* ignore */
      }
    }

    const text = buildExportText(parts)
    result.chars = text.length
    if (!text) {
      result.error = '未获取到可导出的章节内容'
      return result
    }

    const api = (window as any).api
    if (options.intoExportDir) {
      const saveToDir = api?.saveTextFileInExportDir
      if (typeof saveToDir !== 'function') {
        result.error = '当前环境不支持写入文件'
        return result
      }
      const res = await saveToDir(exportTxtFileName(book.name), text)
      if (res && res.ok) {
        result.ok = true
        result.path = String(res.path || '')
      } else {
        result.error = String(res?.error || '写入文件失败')
      }
      return result
    }

    const saveTextFile = api?.saveTextFile
    if (typeof saveTextFile !== 'function') {
      result.error = '当前环境不支持写入文件'
      return result
    }
    // 审核整改：保存对话框由 preload 自己弹，渲染层不传目标路径
    const res = await saveTextFile(text, {
      title: '保存为 TXT',
      defaultName: exportTxtFileName(book.name),
      kind: 'txt',
    })
    if (res && res.canceled) {
      result.canceled = true
      return result
    }
    if (res && res.ok) {
      result.ok = true
      result.path = String(res.path || '')
    } else {
      result.error = String(res?.error || '写入文件失败')
    }
    return result
  } catch (e: any) {
    result.error = String(e?.message || e || '导出失败')
    return result
  }
}
