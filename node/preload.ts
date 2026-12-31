// 主窗口 preload：把只有 Node 才能做的本地能力暴露为 window.api。
//
// 安全边界（审核整改）：
// - 不向前端暴露「任意路径读写」：本地书的读取只接受「preload 自己弹文件对话框选中的文件」
//   或「uTools onPluginEnter 文件入口登记的文件」（preload 自己注册 onPluginEnter 捕获，
//   再通过 DOM 事件转发给渲染层，渲染层无法伪造白名单）；导出/保存由 preload 自己弹
//   showSaveDialog 并写入，不接受渲染层传入的目标路径。
// - 不向前端暴露「任意 URL 抓取」：window.api 不再有 httpGet / getImageData 这类通用抓取；
//   书源测速与「从地址导入书源」由专门的 preload 方法完成（仅公网 http(s)，测速只抓已导入
//   书源的 source_url）。
import { ipcRenderer } from 'electron'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { isSourceScriptAllowed } from '../src/shared/sourceScripts'
import { legacyKeyFor, type CacheNamespace } from '../src/shared/cache-keys'
import { buildMainPushItems, parseQuickAction } from '../src/shared/main-push'
import { createLocalCache, localCacheFromRoot } from './local-cache'
import { createMoyuToolHandlers, readShelfBooks } from './ai-tools'
import { buildShareCardSvg, SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH } from './share-card'
import {
  searchOnline as searchOnlineImpl,
  parseLocalBook as parseLocalBookImpl,
  fetchOnlineInfo as fetchOnlineInfoImpl,
  clearMenuCache as clearMenuCacheImpl,
  fetchOnlineChapter as fetchOnlineChapterImpl,
  fetchOnlineMenus as fetchOnlineMenusImpl,
  httpGet as httpGetImpl,
  loadLegadoSources as loadLegadoSourcesImpl,
  legadoGetBookshelf as legadoGetBookshelfImpl,
  legadoGetBookshelfResult as legadoGetBookshelfResultImpl,
  legadoGetChapterList as legadoGetChapterListImpl,
  legadoGetBookContent as legadoGetBookContentImpl,
  legadoSaveBookProgress as legadoSaveBookProgressImpl,
  legadoDeleteBook as legadoDeleteBookImpl,
} from './source-api.js'
import type { BookSource } from '../src/shared/source-types'
import type { ChapterItem, LocalParseResult } from '../src/shared/types'

/**
 * 按 UTF-8 字节数把长文本分块（uTools 附件有大小上限）。
 * 不能先按 Buffer 字节切再 toString —— 多字节字符会被切坏；
 * 这里按「字符」累加，保证每块 Buffer.byteLength(chunk) <= n。
 */
export function splitTextToChunks(text: string, n = 9_500_000): string[] {
  const chunks: string[] = []
  let start = 0
  while (start < text.length) {
    let end = start
    let bytes = 0
    while (end < text.length) {
      const cp = text.codePointAt(end) as number
      const step = cp > 0xffff ? 2 : 1
      const size = Buffer.byteLength(text.slice(end, end + step), 'utf8')
      if (bytes + size > n) break
      bytes += size
      end += step
    }
    // n 小到连一个字符都放不下时，仍前进一个字符，避免死循环
    if (end === start) end = start + ((text.codePointAt(start) as number) > 0xffff ? 2 : 1)
    chunks.push(text.slice(start, end))
    start = end
  }
  return chunks
}

// ---------------------------------------------------------------------------
// 诊断层：uTools 没有插件日志，preload 出错时把原因写到 os.tmpdir() 的日志文件 +
// window.__moyuPreloadError，主窗口 App.vue 会把 __moyuPreloadError 显示成红色横幅。
// ---------------------------------------------------------------------------
/** preload 出错时追加写入的日志文件（Windows: %TEMP%\moyu-reader-v2-preload-error.log） */
export const PRELOAD_ERROR_LOG = join(tmpdir(), 'moyu-reader-v2-preload-error.log')

/** 导入失败诊断日志的固定文件名（写在 os.tmpdir() 下；不接受调用方传入文件名） */
export const IMPORT_ERROR_LOG_NAME = 'moyu-reader-v2-import-error.log'

function preloadErrorDetail(e: unknown): string {
  if (e instanceof Error) return e.stack || e.message
  return String(e)
}

function preloadErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.name || 'Error'
  return String(e)
}

/** 一行日志：时间戳 + 场景 + 堆栈（单独导出方便单测） */
export function formatPreloadErrorLine(scope: string, e: unknown, now: Date = new Date()): string {
  return `[${now.toISOString()}] [${scope}] ${preloadErrorDetail(e)}\n`
}

/** 记一条 preload 诊断：追加日志文件 → window.__moyuPreloadError → console.error。本身绝不抛。 */
export function recordPreloadError(scope: string, e: unknown): string {
  const message = preloadErrorMessage(e)
  try {
    appendFileSync(PRELOAD_ERROR_LOG, formatPreloadErrorLine(scope, e), 'utf8')
  } catch {
    // 写日志失败也不能影响正常流程
  }
  try {
    ;(window as any).__moyuPreloadError = message
  } catch {}
  try {
    console.error('[moyu-reader-v2 preload]', scope, e)
  } catch {}
  return message
}

// 全局兜底：preload 里任何未捕获异常/未处理 Promise 都写同一份日志（只注册一次）
const preloadGlobal = globalThis as any
if (!preloadGlobal.__moyuPreloadHandlersInstalled) {
  preloadGlobal.__moyuPreloadHandlersInstalled = true
  try {
    process.on('uncaughtException', (err) => {
      try {
        recordPreloadError('uncaughtException', err)
      } catch {}
    })
    process.on('unhandledRejection', (err) => {
      try {
        recordPreloadError('unhandledRejection', err)
      } catch {}
    })
  } catch {}
}

// ---------------------------------------------------------------------------
// uTools 访问 & 文件授权状态
// ---------------------------------------------------------------------------
interface UtoolsLike {
  showOpenDialog?: (opts: unknown) => string[] | undefined
  showSaveDialog?: (opts: unknown) => string | undefined
  onPluginEnter?: (cb: (action: unknown) => void) => void
  dbStorage?: { getItem?: (key: string) => unknown }
}

function getUtools(): UtoolsLike | undefined {
  const w = (globalThis as any).window
  const u = (w && w.utools) || (globalThis as any).utools
  return u as UtoolsLike | undefined
}

function getUtoolsAny(): any {
  return getUtools() as any
}

/** 归一化路径用于白名单比对（Windows 大小写不敏感） */
function normPath(p: unknown): string {
  const raw = String(p ?? '').trim()
  if (!raw) return ''
  try {
    const abs = resolve(raw)
    return process.platform === 'win32' ? abs.toLowerCase() : abs
  } catch {
    return raw
  }
}

/** 允许读取的文件路径：只来自 preload 自己的文件对话框，或 uTools 文件入口（onPluginEnter） */
const allowedReadPaths = new Set<string>()
/** 允许批量导出到的目录：只来自 preload 自己的目录选择对话框 */
let allowedExportDir = ''
/** 允许读取 Legado .js 书源的目录：只来自 preload 自己的目录选择对话框 */
let allowedLegadoDir = ''
/** 最近一次由本插件写出的导出文件（只用于固定用途的定位/复制/拖拽/回收站；不接受渲染层传路径） */
let lastExport: { path: string; kind: string } | null = null
/** 最近一次生成的书卡（内存 PNG，不落盘；保存/复制都只操作它） */
let lastShareCard: { buffer: Buffer; width: number; height: number } | null = null

function showOpenDialogSafe(opts: unknown): string[] {
  const u = getUtools()
  const fn = u?.showOpenDialog
  if (typeof fn !== 'function') throw new Error('uTools showOpenDialog 不可用')
  const res = fn.call(u, opts)
  return Array.isArray(res) ? res.map((x) => String(x)).filter(Boolean) : []
}

function showSaveDialogSafe(opts: unknown): string {
  const u = getUtools()
  const fn = u?.showSaveDialog
  if (typeof fn !== 'function') throw new Error('uTools showSaveDialog 不可用')
  const res = fn.call(u, opts)
  return typeof res === 'string' ? res : ''
}

function filePathsOfPluginEnter(action: any): string[] {
  const out: string[] = []
  if (!action || action.type !== 'files' || !Array.isArray(action.payload)) return out
  for (const f of action.payload) {
    if (typeof f === 'string') {
      if (f) out.push(f)
      continue
    }
    if (!f || typeof f !== 'object') continue
    if (f.isDirectory === true) continue
    if (typeof f.path === 'string' && f.path) out.push(f.path)
  }
  return out
}

function onPluginEnterCaptured(action: unknown): void {
  try {
    // 每次进入重新登记：只有本次进入时 uTools 传入的文件才在白名单里
    allowedReadPaths.clear()
    for (const p of filePathsOfPluginEnter(action)) allowedReadPaths.add(normPath(p))
  } catch {}
  try {
    // uTools 的 onPluginEnter 只能保存一个回调（后注册覆盖先注册），所以由 preload 统一注册、
    // 把事件通过 DOM 事件转发给渲染层（src/main/pluginEvents.ts 监听 moyu:plugin-enter）。
    const w = (globalThis as any).window
    if (w && typeof w.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      w.dispatchEvent(new CustomEvent('moyu:plugin-enter', { detail: action }))
    }
  } catch {
    // 转发失败不能影响文件白名单登记
  }
}

// ---------------------------------------------------------------------------
// 文件能力（全部限制在用户通过对话框选中的文件 / 目录内）
// ---------------------------------------------------------------------------
/** 解析/导出进度：通过 DOM 事件 moyu:local-book-progress 通知渲染层（无 DOM 时静默） */
function emitLocalBookProgress(detail: { phase: 'parse' | 'export'; done: number; total: number; path?: string }): void {
  try {
    const w = (globalThis as any).window
    if (w && typeof w.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      w.dispatchEvent(new CustomEvent('moyu:local-book-progress', { detail }))
    }
  } catch {}
}

function md5OfFile(p: string): string | null {
  try {
    return createHash('md5').update(readFileSync(p)).digest('hex')
  } catch {
    return null
  }
}

/**
 * 在 worker_threads 里跑本地书解析 / 导出文本拼接（不阻塞主线程）。
 * worker 文件：dist/local-book-worker.js（与 preload.js 同目录）；失败时回退到主线程同步实现。
 */
function runLocalBookWorker<T>(request: { kind: 'parse'; path: string } | { kind: 'exportText'; parts: any[] }): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let worker: Worker
    try {
      worker = new Worker(join(__dirname, 'local-book-worker.js'), { workerData: request })
    } catch (e) {
      rejectPromise(e)
      return
    }
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      try { void worker.terminate() } catch {}
      fn()
    }
    worker.once('message', (msg: any) => {
      finish(() => {
        if (msg && msg.ok) resolvePromise(msg as T)
        else rejectPromise(new Error(String(msg?.error || '本地书 worker 失败')))
      })
    })
    worker.once('error', (err: any) => finish(() => rejectPromise(err)))
    worker.once('exit', (code: number) => {
      if (!settled) finish(() => rejectPromise(new Error('本地书 worker 提前退出: ' + code)))
    })
  })
}

/**
 * 解析本地书（优先 worker_threads；worker 不可用时回退主线程 parseLocalBookImpl）。
 * 解析期间通过 progress 回调上报进度（preload 写 DOM 事件，渲染层可显示进度）。
 */
async function parseLocalBookWithWorker(p: string): Promise<LocalParseResult> {
  try {
    const res: any = await runLocalBookWorker({ kind: 'parse', path: p })
    if (res && res.result) return res.result as LocalParseResult
  } catch {
    // worker 不可用（如 dist 缺 local-book-worker.js）→ 回退主线程
  }
  return await parseLocalBookImpl(p)
}

type ParseWithMd5 = LocalParseResult & { md5?: string | null }

async function parseAllowedFile(p: string): Promise<ParseWithMd5> {
  let parsed: LocalParseResult
  try {
    emitLocalBookProgress({ phase: 'parse', done: 0, total: 1, path: p })
    parsed = await parseLocalBookWithWorker(p)
    emitLocalBookProgress({ phase: 'parse', done: 1, total: 1, path: p })
  } catch (e) {
    parsed = { ok: false, error: preloadErrorMessage(e) }
  }
  if (!parsed || !parsed.ok) return parsed as ParseWithMd5
  return { ...(parsed as any), md5: md5OfFile(p) }
}

export interface PickedLocalBook {
  path: string
  md5: string | null
  result: LocalParseResult
}

export interface PickLocalBooksResult {
  ok: boolean
  canceled: boolean
  error?: string
  files: PickedLocalBook[]
  /** 仅「导入当前文件夹」返回本次读取的目录 */
  folder?: string
}

/** 让 preload 自己弹文件选择框，记住本次允许的路径并解析（选择 + 读取合并） */
async function pickLocalBooks(): Promise<PickLocalBooksResult> {
  let paths: string[] = []
  try {
    paths = showOpenDialogSafe({
      title: '导入本地书籍',
      filters: [{ name: '电子书', extensions: ['txt', 'epub', 'mobi'] }],
      properties: ['openFile', 'multiSelections'],
    })
  } catch (e) {
    return { ok: false, canceled: false, error: preloadErrorMessage(e), files: [] }
  }
  if (!paths.length) return { ok: true, canceled: true, files: [] }

  const files: PickedLocalBook[] = []
  for (const p of paths) {
    if (!p) continue
    allowedReadPaths.add(normPath(p))
    const parsed = await parseAllowedFile(p)
    files.push({ path: p, md5: (parsed as any).md5 ?? null, result: parsed })
  }
  return { ok: true, canceled: false, files }
}

/** 解析已授权路径（来自 preload 的文件对话框，或 uTools 文件入口 onPluginEnter） */
async function parseLocalBook(path: unknown): Promise<ParseWithMd5> {
  const p = String(path ?? '')
  const key = normPath(p)
  if (!key || !allowedReadPaths.has(key)) {
    return { ok: false, error: '未授权的文件路径：只能读取通过文件对话框或 uTools 文件入口选择的文件' }
  }
  return parseAllowedFile(p)
}

function sanitizeDefaultName(name: unknown, kind: 'txt' | 'json'): string {
  let n = basename(String(name ?? '')).replace(/[\r\n\t]+/g, ' ').trim()
  if (!n || n === '.' || n === '..') n = kind === 'json' ? 'moyu-reader-backup.json' : 'moyu-export.txt'
  if (kind === 'txt' && !/\.txt$/i.test(n)) n += '.txt'
  if (kind === 'json' && !/\.json$/i.test(n)) n += '.json'
  return n
}

/**
 * 导出 TXT 文本拼接：大段文本用 worker 拼（不阻塞主线程），失败回退主线程实现。
 */
async function buildExportTextInWorker(parts: any[]): Promise<string> {
  try {
    const res: any = await runLocalBookWorker({ kind: 'exportText', parts: Array.isArray(parts) ? parts : [] })
    if (res && typeof res.text === 'string') return res.text
  } catch {
    // worker 不可用 → 回退主线程
  }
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

export interface SaveTextResult {
  ok: boolean
  canceled: boolean
  path: string
  error: string
}

/** 让 preload 自己弹保存框并把文本写入用户选中的路径（不接受渲染层传入路径） */
async function saveTextFile(
  text: unknown,
  opts: { title?: string; defaultName?: string; kind?: 'txt' | 'json' } = {},
): Promise<SaveTextResult> {
  const body = String(text ?? '')
  const kind: 'txt' | 'json' = opts && opts.kind === 'json' ? 'json' : 'txt'
  const filters =
    kind === 'json'
      ? [{ name: 'JSON 备份文件', extensions: ['json'] }]
      : [{ name: '文本文件', extensions: ['txt'] }]
  const defaultName = sanitizeDefaultName(opts && opts.defaultName, kind)
  // 新一次保存开始：清掉旧导出指针，取消/失败后不会指向旧文件
  lastExport = null
  let picked = ''
  try {
    picked = showSaveDialogSafe({
      title: (opts && opts.title) || (kind === 'json' ? '保存文件' : '保存为 TXT'),
      defaultPath: defaultName,
      filters,
    })
  } catch (e) {
    return { ok: false, canceled: false, path: '', error: preloadErrorMessage(e) }
  }
  if (!picked) return { ok: false, canceled: true, path: '', error: '' }
  try {
    writeFileSync(picked, body, 'utf8')
    lastExport = { path: picked, kind }
    return { ok: true, canceled: false, path: picked, error: '' }
  } catch (e) {
    return { ok: false, canceled: false, path: picked, error: '写入文件失败：' + preloadErrorMessage(e) }
  }
}

/** 让 preload 自己弹目录选择框（批量导出 TXT 用），记住本次允许的导出目录 */
async function pickExportDirectory(): Promise<string | null> {
  lastExport = null
  try {
    const picked = showOpenDialogSafe({
      title: '选择导出目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    const dir = picked.length ? String(picked[0]) : ''
    allowedExportDir = dir ? resolve(dir) : ''
    return allowedExportDir || null
  } catch {
    return null
  }
}

export interface SaveToExportDirResult {
  ok: boolean
  path: string
  error: string
}

/** 写到上一步由对话框选中的导出目录（只接受单个文件名，不能带路径分隔符/..） */
async function saveTextFileInExportDir(fileName: unknown, text: unknown): Promise<SaveToExportDirResult> {
  if (!allowedExportDir) return { ok: false, path: '', error: '尚未选择导出目录' }
  const raw = String(fileName ?? '')
  if (/[\\/]/.test(raw) || raw.includes('..')) {
    return { ok: false, path: '', error: '文件名不合法' }
  }
  let safe = basename(raw).replace(/[\r\n\t]+/g, ' ').trim()
  if (!safe || safe === '.' || safe === '..') return { ok: false, path: '', error: '文件名不合法' }
  // 导出目录只用于导出 TXT：文件名统一以 .txt 结尾
  if (!/\.txt$/i.test(safe)) safe += '.txt'
  const target = join(allowedExportDir, safe)
  if (resolve(target) !== resolve(allowedExportDir, safe)) {
    return { ok: false, path: '', error: '目标路径不在导出目录内' }
  }
  try {
    writeFileSync(target, String(text ?? ''), 'utf8')
    lastExport = { path: target, kind: 'batch' }
    return { ok: true, path: target, error: '' }
  } catch (e) {
    return { ok: false, path: '', error: '写入文件失败：' + preloadErrorMessage(e) }
  }
}

/** 写固定文件名的导入诊断日志到 os.tmpdir()（不接受调用方传入文件名/路径） */
function writeImportErrorLog(text: unknown): boolean {
  try {
    writeFileSync(join(tmpdir(), IMPORT_ERROR_LOG_NAME), String(text ?? ''), 'utf8')
    return true
  } catch (e) {
    console.error('writeImportErrorLog error:', e)
    return false
  }
}

// ---------------------------------------------------------------------------
// 网络能力（仅限书源相关用途；不暴露通用抓取）
// ---------------------------------------------------------------------------
function storedBookSources(): any[] {
  try {
    const raw = getUtools()?.dbStorage?.getItem?.('reader/source')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export interface TestSourceResult {
  ok: boolean
  ms: number
  status?: number
  error?: string
}

/** 给已导入书源测速：只请求该已导入书源的 source_url，不接受任意 URL */
async function testBookSource(sourceName: unknown): Promise<TestSourceResult> {
  const name = String(sourceName ?? '')
  const src = storedBookSources().find((s: any) => s && String(s.source_name ?? '') === name)
  if (!src) return { ok: false, ms: 0, error: '书源不存在' }
  const url = String(src.source_url ?? '').trim()
  if (!url) return { ok: false, ms: 0, error: '书源缺少地址' }
  const t0 = Date.now()
  try {
    const res = await httpGetImpl(url, { timeout: 8000 })
    return {
      ok: !!res.ok,
      ms: Date.now() - t0,
      status: res.status,
      error: res.ok ? '' : 'HTTP ' + res.status,
    }
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: preloadErrorMessage(e) }
  }
}

export interface ImportSourceFromUrlResult {
  ok: boolean
  sources?: unknown[]
  error?: string
}

/** 从地址导入书源 JSON：只接受公网 http(s)，且响应必须是 JSON 数组（仅用于导入书源） */
async function importSourceFromUrl(url: unknown): Promise<ImportSourceFromUrlResult> {
  const raw = String(url ?? '').trim()
  if (!raw) return { ok: false, error: '请输入书源地址' }
  if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '书源地址必须是 http(s) URL' }
  try {
    const res = await httpGetImpl(raw, { timeout: 10_000 })
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status }
    const text = String(res.text ?? '').replace(/^\uFEFF/, '').trim()
    if (!text.startsWith('[')) {
      return { ok: false, error: '从地址导入只支持 JSON 书源（以 [ 开头）' }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return { ok: false, error: '书源 JSON 解析失败：' + preloadErrorMessage(e) }
    }
    if (!Array.isArray(parsed)) return { ok: false, error: '书源格式不正确：必须是 JSON 数组' }
    return { ok: true, sources: parsed }
  } catch (e) {
    return { ok: false, error: preloadErrorMessage(e) }
  }
}

export interface LoadLegadoSourcesResult {
  ok: boolean
  canceled?: boolean
  error?: string
  sources: BookSource[]
}

/** 载入 Legado JS 书源：由 preload 自己弹目录选择框，只读取用户选中的目录（不接受渲染层传目录） */
async function loadLegadoSources(): Promise<LoadLegadoSourcesResult> {
  let picked: string[] = []
  try {
    const defaultDir = join(homedir(), '.moyu-reader', 'legado-js')
    const opts: Record<string, unknown> = { title: '选择 Legado JS 书源目录', properties: ['openDirectory'] }
    if (existsSync(defaultDir)) opts.defaultPath = defaultDir
    picked = showOpenDialogSafe(opts)
  } catch (e) {
    return { ok: false, error: preloadErrorMessage(e), sources: [] }
  }
  const dir = picked.length ? String(picked[0]) : ''
  if (!dir) return { ok: true, canceled: true, sources: [] }
  allowedLegadoDir = resolve(dir)
  try {
    const sources = await loadLegadoSourcesImpl({ dir: allowedLegadoDir })
    return { ok: true, sources: Array.isArray(sources) ? sources : [] }
  } catch (e) {
    return { ok: false, error: preloadErrorMessage(e), sources: [] }
  }
}

// ---------------------------------------------------------------------------
// 本地缓存目录（固定用途；根目录永远来自 getPluginLocalDataPath）
// ---------------------------------------------------------------------------
const localCache = localCacheFromRoot(() => {
  try {
    const u = getUtoolsAny()
    return typeof u?.getPluginLocalDataPath === 'function' ? String(u.getPluginLocalDataPath() || '') : ''
  } catch {
    return ''
  }
})

function localCacheEnabled(): boolean {
  return typeof getUtoolsAny()?.getPluginLocalDataPath === 'function'
}

// ---------------------------------------------------------------------------
// 系统导入辅助：当前文件夹批量导入 / 文件类型图标
// ---------------------------------------------------------------------------
const CURRENT_FOLDER_MAX_FILES = 50
const CURRENT_FOLDER_EXTS = new Set(['.txt', '.epub', '.mobi'])

/** 只读 uTools readCurrentFolderPath() 返回目录的直接子书文件；不递归、跳过隐藏/临时文件、最多 50 个。 */
async function pickCurrentFolderBooks(): Promise<PickLocalBooksResult> {
  const u = getUtoolsAny()
  if (!u || typeof u.readCurrentFolderPath !== 'function') {
    return { ok: false, canceled: false, error: '当前 uTools 不支持读取当前文件夹，请用「选择本地文件」', files: [] }
  }
  let dir = ''
  try {
    dir = String((await u.readCurrentFolderPath()) || '').trim()
  } catch (e) {
    return { ok: false, canceled: false, error: '读取当前文件夹失败：请先切到文件资源管理器窗口再试', files: [] }
  }
  if (!dir) {
    return { ok: false, canceled: false, error: '未读取到当前文件夹：请先切到文件资源管理器窗口再试', files: [] }
  }
  let names: string[] = []
  try {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile()) continue
      const name = String(ent.name || '')
      if (!name || name.startsWith('.') || name.startsWith('_tmp_')) continue
      if (!CURRENT_FOLDER_EXTS.has(extname(name).toLowerCase())) continue
      names.push(name)
    }
  } catch (e) {
    return { ok: false, canceled: false, error: '读取文件夹失败：' + preloadErrorMessage(e), files: [], folder: dir }
  }
  names.sort((a, b) => a.localeCompare(b))
  names = names.slice(0, CURRENT_FOLDER_MAX_FILES)
  if (!names.length) {
    return { ok: false, canceled: false, error: '当前文件夹里没有可导入的 TXT / EPUB / MOBI 文件', files: [], folder: dir }
  }
  const files: PickedLocalBook[] = []
  for (const name of names) {
    const p = join(dir, name)
    allowedReadPaths.add(normPath(p))
    const parsed = await parseAllowedFile(p)
    files.push({ path: p, md5: (parsed as any).md5 ?? null, result: parsed })
  }
  return { ok: true, canceled: false, files, folder: dir }
}

/** 只接受固定扩展名/固定类型，不接受任意路径（避免探测任意文件是否存在）。 */
function getBookFileIcons(): { txt: string; epub: string; mobi: string; folder: string } {
  const out = { txt: '', epub: '', mobi: '', folder: '' }
  const u = getUtoolsAny()
  const fn = u?.getFileIcon
  if (typeof fn !== 'function') return out
  const args: Record<keyof typeof out, string> = { txt: '.txt', epub: '.epub', mobi: '.mobi', folder: 'folder' }
  for (const key of Object.keys(out) as Array<keyof typeof out>) {
    try {
      out[key] = String(fn.call(u, args[key]) || '')
    } catch {
      out[key] = ''
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 最近导出文件动作（零路径参数：只操作 lastExport）
// ---------------------------------------------------------------------------
function lastExportIsFile(): boolean {
  if (!lastExport) return false
  try {
    return existsSync(lastExport.path) && statSync(lastExport.path).isFile()
  } catch {
    return false
  }
}

function getLastExportInfo(): { exists: boolean; name: string; path: string; kind: string } | null {
  if (!lastExport) return null
  return { exists: lastExportIsFile(), name: basename(lastExport.path), path: lastExport.path, kind: lastExport.kind }
}

function revealLastExport(): { ok: boolean; error?: string } {
  if (!lastExportIsFile()) return { ok: false, error: '没有可定位的导出文件（文件可能已被移动或删除）' }
  const u = getUtoolsAny()
  if (typeof u?.shellShowItemInFolder !== 'function') return { ok: false, error: '当前 uTools 不支持在文件夹中显示' }
  try {
    u.shellShowItemInFolder(lastExport!.path)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: '定位文件失败：' + preloadErrorMessage(e) }
  }
}

function copyLastExport(): { ok: boolean; error?: string } {
  if (!lastExportIsFile()) return { ok: false, error: '没有可复制的导出文件（文件可能已被移动或删除）' }
  const u = getUtoolsAny()
  if (typeof u?.copyFile !== 'function') return { ok: false, error: '当前 uTools 不支持复制文件到剪贴板' }
  try {
    const ok = u.copyFile(lastExport!.path)
    return ok === false ? { ok: false, error: '复制文件失败' } : { ok: true }
  } catch (e) {
    return { ok: false, error: '复制文件失败：' + preloadErrorMessage(e) }
  }
}

function startDragLastExport(): { ok: boolean; error?: string } {
  if (!lastExportIsFile()) return { ok: false, error: '没有可拖拽的导出文件' }
  const u = getUtoolsAny()
  if (typeof u?.startDrag !== 'function') return { ok: false, error: '当前 uTools 不支持拖拽文件' }
  try {
    u.startDrag(lastExport!.path)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: '拖拽文件失败：' + preloadErrorMessage(e) }
  }
}

async function trashLastExport(): Promise<{ ok: boolean; error?: string }> {
  if (!lastExportIsFile()) return { ok: false, error: '没有可清理的导出文件（文件可能已被移动或删除）' }
  const u = getUtoolsAny()
  if (typeof u?.shellTrashItem !== 'function') return { ok: false, error: '当前 uTools 不支持移入回收站' }
  const target = lastExport!
  try {
    await u.shellTrashItem(target.path)
    if (lastExport === target) lastExport = null
    return { ok: true }
  } catch (e) {
    return { ok: false, error: '移入回收站失败：' + preloadErrorMessage(e) }
  }
}

// ---------------------------------------------------------------------------
// 书卡：自绘 SVG → utools.sharp PNG（纯本地；保存/复制只操作内存中的最近一张）
// ---------------------------------------------------------------------------
async function renderShareCard(input: unknown): Promise<{ ok: boolean; dataUrl?: string; width?: number; height?: number; error?: string }> {
  try {
    const svg = buildShareCardSvg(input)
    const u = getUtoolsAny()
    if (!u || typeof u.sharp !== 'function') {
      return { ok: false, error: '当前 uTools 不支持书卡生成（需要内置 Sharp）' }
    }
    const out = await u.sharp(Buffer.from(svg, 'utf8')).png().toBuffer()
    const buf = Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array)
    if (!buf.length || buf.length > 20 * 1024 * 1024) return { ok: false, error: '书卡生成结果异常' }
    lastShareCard = { buffer: buf, width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT }
    return {
      ok: true,
      dataUrl: 'data:image/png;base64,' + buf.toString('base64'),
      width: SHARE_CARD_WIDTH,
      height: SHARE_CARD_HEIGHT,
    }
  } catch (e) {
    return { ok: false, error: '生成书卡失败：' + preloadErrorMessage(e) }
  }
}

function copyLastShareCard(): { ok: boolean; error?: string } {
  if (!lastShareCard) return { ok: false, error: '请先生成书卡' }
  const u = getUtoolsAny()
  if (typeof u?.copyImage !== 'function') return { ok: false, error: '当前 uTools 不支持复制图片' }
  try {
    const ok = u.copyImage(lastShareCard.buffer)
    return ok === false ? { ok: false, error: '复制图片失败' } : { ok: true }
  } catch (e) {
    return { ok: false, error: '复制图片失败：' + preloadErrorMessage(e) }
  }
}

async function saveLastShareCard(): Promise<{ ok: boolean; canceled: boolean; path: string; error: string }> {
  if (!lastShareCard) return { ok: false, canceled: false, path: '', error: '请先生成书卡' }
  lastExport = null
  let picked = ''
  try {
    picked = showSaveDialogSafe({
      title: '保存书卡',
      defaultPath: '墨玉书卡.png',
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
  } catch (e) {
    return { ok: false, canceled: false, path: '', error: preloadErrorMessage(e) }
  }
  if (!picked) return { ok: false, canceled: true, path: '', error: '' }
  try {
    writeFileSync(picked, lastShareCard.buffer)
    lastExport = { path: picked, kind: 'card' }
    return { ok: true, canceled: false, path: picked, error: '' }
  } catch (e) {
    return { ok: false, canceled: false, path: picked, error: '写入书卡失败：' + preloadErrorMessage(e) }
  }
}

// ---------------------------------------------------------------------------
// uTools 集成：定时任务 / 搜索框推送 / AI 工具注册（分别探测、互不阻断）
// ---------------------------------------------------------------------------
const integrationFlags = { enter: false, schedule: false, mainPush: false, tools: false }

function pendingScheduleQueue(): any[] {
  const w = (globalThis as any).window || (globalThis as any)
  if (!Array.isArray(w.__moyuPendingSchedules)) w.__moyuPendingSchedules = []
  return w.__moyuPendingSchedules
}

function onScheduleTriggerCaptured(action: unknown): void {
  try {
    const code = String((action as any)?.code ?? '')
    if (!code) return
    const w = (globalThis as any).window || (globalThis as any)
    const q = pendingScheduleQueue().filter((x: any) => x && x.code !== code)
    q.push({ code, at: Date.now() })
    w.__moyuPendingSchedules = q.slice(-20)
    if (typeof w.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      w.dispatchEvent(new CustomEvent('moyu:schedule-trigger', { detail: { code } }))
    }
  } catch {
    /* 捕获失败不能影响主流程 */
  }
}

function onMainPushQuery(action: unknown): Array<{ icon?: string; text: string; title?: string }> {
  try {
    if (String((action as any)?.code ?? '') !== 'moyu-quick') return []
    const u = getUtoolsAny()
    return buildMainPushItems(readShelfBooks(u))
  } catch {
    return []
  }
}

function onMainPushSelect(action: unknown): boolean | undefined {
  try {
    const a = action as any
    const text = typeof a?.option?.text === 'string' ? a.option.text : ''
    const parsed = parseQuickAction(text)
    if (!parsed) return undefined
    const w = (globalThis as any).window || (globalThis as any)
    w.__moyuQuickAction = { ...parsed, at: Date.now() }
    return true as any
  } catch {
    return undefined
  }
}

function legacyCacheGet(ns: CacheNamespace, key: string): string | null {
  try {
    const legacy = legacyKeyFor(ns, key)
    if (!legacy) return null
    const raw = getUtoolsAny()?.dbStorage?.getItem?.(legacy)
    if (raw === null || raw === undefined) return null
    return typeof raw === 'string' ? raw : JSON.stringify(raw)
  } catch {
    return null
  }
}

function toolCacheGet(ns: CacheNamespace, key: string): string | null {
  const local = localCache.get(ns, key)
  return typeof local === 'string' ? local : legacyCacheGet(ns, key)
}

function registerMoyuTools(): void {
  const u = getUtoolsAny()
  if (!u || typeof u.registerTool !== 'function') return
  const runtime = createMoyuToolHandlers({ utools: u, cacheGet: toolCacheGet })
  for (const [name, handler] of Object.entries(runtime.handlers)) {
    try {
      u.registerTool(name, handler)
    } catch (e) {
      console.error('[moyu] registerTool 失败:', name, e)
    }
  }
}

/** 统一集成入口：utools 可能稍晚注入，最多重试约 1s；各项独立探测/注册。 */
function installUtoolsIntegrations(attempt = 0): void {
  let pending = false
  try {
    const u = getUtoolsAny()
    if (!u) {
      if (attempt < 20) setTimeout(() => installUtoolsIntegrations(attempt + 1), 50)
      return
    }
    if (!integrationFlags.enter) {
      if (typeof u.onPluginEnter === 'function') {
        u.onPluginEnter(onPluginEnterCaptured)
        integrationFlags.enter = true
      } else pending = true
    }
    if (!integrationFlags.schedule) {
      if (typeof u.onScheduleTrigger === 'function') {
        u.onScheduleTrigger(onScheduleTriggerCaptured)
        integrationFlags.schedule = true
      } else pending = true
    }
    if (!integrationFlags.mainPush) {
      if (typeof u.onMainPush === 'function') {
        try {
          u.onMainPush(onMainPushQuery, onMainPushSelect)
          integrationFlags.mainPush = true
        } catch {
          /* onMainPush 参数/实现异常不影响其它能力 */
        }
      } else pending = true
    }
    if (!integrationFlags.tools) {
      if (typeof u.registerTool === 'function') {
        registerMoyuTools()
        integrationFlags.tools = true
      } else pending = true
    }
  } catch {
    pending = true
  }
  if (pending && attempt < 20) setTimeout(() => installUtoolsIntegrations(attempt + 1), 50)
}

/** 测试用：重置注册标记/模块级导出状态（不重置 window.api）。 */
export function resetPreloadIntegrationStateForTests(): void {
  integrationFlags.enter = false
  integrationFlags.schedule = false
  integrationFlags.mainPush = false
  integrationFlags.tools = false
  lastExport = null
  lastShareCard = null
}

// ---------------------------------------------------------------------------
// window.api
// ---------------------------------------------------------------------------
let api: any
try {
  api = {
    // ---- 本地文件（路径全部来自 preload 自己的对话框或 uTools 文件入口）----
    /** 弹文件选择框 → 只读取/解析用户本次选中的文件（返回解析结果 + 文件 md5） */
    pickLocalBooks,
    /** 解析已授权路径（文件对话框选中的，或 uTools 文件入口 onPluginEnter 传入的） */
    parseLocalBook,
    /** 从 utools.db 附件重建本地书全文（book.path = 'reader/<id>/content0,...'） */
    readBookText: async (book: any) => {
      const paths = String(book?.path || '')
        .split(',')
        .filter(Boolean)
      const bufs = paths
        .map((p: string) => (window as any).utools.db.getAttachment(p))
        .filter(Boolean) as Buffer[]
      return bufs.length ? Buffer.concat(bufs).toString('utf8') : null
    },
    splitTextToChunks,
    /** 弹保存框并由 preload 写入文本（导出 TXT / 导出备份 / 导出书单） */
    saveTextFile,
    /** 弹目录选择框（批量导出 TXT）→ 返回目录；之后的写入只允许落在该目录内 */
    pickExportDirectory,
    /** 把文本写入上一步选中的导出目录（单个文件名） */
    saveTextFileInExportDir,
    /** 导出 TXT：在 worker 里拼整本文本（不阻塞渲染）；返回拼好的字符串 */
    buildExportText: (parts: any[]) => buildExportTextInWorker(parts),
    /** 写固定文件名的导入诊断日志（os.tmpdir()/moyu-reader-v2-import-error.log） */
    writeImportErrorLog,
    /** 在线搜书：跨书源 buildSearchUrl → httpGet → parseSearchResult（node/source/search.searchOnline） */
    searchOnline: (keyword: string, sources: BookSource[]) =>
      searchOnlineImpl(keyword, (Array.isArray(sources) ? sources : []).filter((s) => isSourceScriptAllowed(s))),
    /** 在线书信息：目录 + 当前章/相邻章正文（node/source/index.fetchOnlineInfo） */
    fetchOnlineInfo: async (book: any, needMenu: boolean, opts?: { neighbors?: boolean }) => {
      // 审核整改：书源自带可执行脚本且用户未确认 → 不允许执行（返回 null）
      if (!isSourceScriptAllowed(book?.source)) return null
      return opts === undefined ? fetchOnlineInfoImpl(book, needMenu) : fetchOnlineInfoImpl(book, needMenu, opts)
    },
    /** 在线书第 index 章正文（node/source/content.fetchOnlineChapter）；menus 可省一次目录抓取 */
    fetchOnlineChapter: async (book: any, index: number, menus?: ChapterItem[]) => {
      if (!isSourceScriptAllowed(book?.source)) return null
      return menus === undefined ? fetchOnlineChapterImpl(book, index) : fetchOnlineChapterImpl(book, index, { menus })
    },
    /** 在线书目录（node/source/menus.fetchOnlineMenus） */
    fetchOnlineMenus: async (book: any) => {
      if (!isSourceScriptAllowed(book?.source)) return null
      return fetchOnlineMenusImpl(book)
    },
    /** 清空 node 侧内存目录缓存 */
    clearMenuCache: () => clearMenuCacheImpl(),
    /** 书源测速：只请求已导入书源的 source_url */
    testBookSource,
    /** 从地址导入书源 JSON（只接受公网 http(s) + JSON 数组） */
    importSourceFromUrl,
    /** Legado JS 书源：preload 自弹目录选择框，只读用户选中的目录里的 .js 文件 */
    loadLegadoSources,
    // ---- 本地缓存（旧版 uTools 没有本地目录 API 时不挂载，渲染层自动回退 dbStorage）----
    ...(localCacheEnabled()
      ? {
          cacheGet: (namespace: CacheNamespace, key: string) => localCache.get(namespace, key),
          cacheSet: (namespace: CacheNamespace, key: string, rawJson: string) => localCache.set(namespace, key, rawJson),
          cacheRemove: (namespace: CacheNamespace, key: string) => localCache.remove(namespace, key),
          cacheStats: () => localCache.stats(),
          cacheClear: (namespace?: CacheNamespace) =>
            namespace === undefined ? localCache.clear() : localCache.clear(namespace),
        }
      : {}),
    // ---- 系统导入 / 最近导出动作（零路径参数）----
    pickCurrentFolderBooks,
    getBookFileIcons,
    getLastExportInfo,
    revealLastExport,
    copyLastExport,
    startDragLastExport,
    trashLastExport,
    // ---- 书卡 ----
    renderShareCard,
    copyLastShareCard,
    saveLastShareCard,
    /** Legado（阅读）同步服务客户端（node/legado.ts） */
    legadoGetBookshelf: (cfg: any) => legadoGetBookshelfImpl(cfg),
    /** getBookshelf 带错误详情：{ok:true,books} | {ok:false,error}（UI 原样显示 errorMsg，如「请先登录」） */
    legadoGetBookshelfResult: (cfg: any) => legadoGetBookshelfResultImpl(cfg),
    legadoGetChapterList: (cfg: any, bookUrl: string) => legadoGetChapterListImpl(cfg, bookUrl),
    legadoGetContent: (cfg: any, bookUrl: string, index: number) =>
      legadoGetBookContentImpl(cfg, bookUrl, index),
    legadoSaveProgress: (cfg: any, book: any, chapterTitle?: string) =>
      legadoSaveBookProgressImpl(cfg, book, chapterTitle),
    legadoDeleteBook: (cfg: any, bookUrl: string) => legadoDeleteBookImpl(cfg, bookUrl),
    sendReaderMessage: (win: any, msg: any) => win.webContents.send('ping', msg),
    onReaderMessage: (cb: (m: any) => void) => ipcRenderer.on('pong', (_e, m) => cb(m)),
  }
  ;(window as any).api = api
  // 文件入口授权 / 定时任务 / 搜索框推送 / AI 工具注册统一入口（各项独立探测）
  installUtoolsIntegrations()
} catch (e) {
  // api 构建/赋值失败：写日志 + 让主窗口横幅显示原因（window.api 仍是 undefined）
  recordPreloadError('preload api init', e)
}
export default api
