// 主窗口 preload：把只有 Node 才能做的本地书能力暴露为 window.api。
import { ipcRenderer } from 'electron'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isSourceScriptAllowed } from '../src/shared/sourceScripts'
async function loadLocalBookApi(): Promise<any> {
  if (typeof process !== 'undefined' && process.env && process.env.VITEST) return await import('./local-book-api')
  // @ts-ignore -- esbuild ESM splitting output is .mjs
  return await import('./local-book-api.mjs')
}
import {
  searchOnline as searchOnlineImpl,
  fetchOnlineInfo as fetchOnlineInfoImpl,
  clearMenuCache as clearMenuCacheImpl,
  fetchOnlineChapter as fetchOnlineChapterImpl,
  fetchOnlineMenus as fetchOnlineMenusImpl,
  httpGet as httpGetImpl,
  httpGetBuffer,
  loadLegadoSources as loadLegadoSourcesImpl,
  legadoGetBookshelf as legadoGetBookshelfImpl,
  legadoGetBookshelfResult as legadoGetBookshelfResultImpl,
  legadoGetChapterList as legadoGetChapterListImpl,
  legadoGetBookContent as legadoGetBookContentImpl,
  legadoSaveBookProgress as legadoSaveBookProgressImpl,
  legadoDeleteBook as legadoDeleteBookImpl,
} from './source-api.js'
import type { BookSource } from '../src/shared/source-types'
import type { ChapterItem } from '../src/shared/types'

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

let api: any
try {
  api = {
    parseLocalBook: async (p: string) => (await loadLocalBookApi()).parseLocalBook(p),
    fileExists: (p: string) => existsSync(p),
    getFileMd5: async (p: string) =>
      existsSync(p) ? createHash('md5').update(readFileSync(p)).digest('hex') : null,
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
    /** 写文本文件（导出 TXT 用）；成功 true，失败 false（不抛） */
    writeFile: (p: string, text: string): boolean => {
      try {
        writeFileSync(p, text, 'utf8')
        return true
      } catch (e) {
        console.error('writeFile error:', e)
        return false
      }
    },
    /** 写临时诊断日志到 os.tmpdir()/<name>（覆盖写，utf8）；成功 true，失败 false（不抛） */
    writeTempLog: (name: string, text: string): boolean => {
      try {
        writeFileSync(join(tmpdir(), name), text, 'utf8')
        return true
      } catch (e) {
        console.error('writeTempLog error:', e)
        return false
      }
    },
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
    /** Legado JS 书源：只读用户本地目录的 .js 文件（node/source/legadojs.loadLegadoSources） */
    loadLegadoSources: (options?: { dir?: string }) => loadLegadoSourcesImpl(options),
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
    /** 在线图片 → 字节数组（number[]）；失败 null */
    getImageData: async (url: string) => {
      try {
        const res = await httpGetBuffer(url, {
          timeout: 6000,
          strictSSL: false,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
          },
        })
        if (!res.ok) return null
        return Array.from(res.buf)
      } catch {
        return null
      }
    },
    /** 抓 URL 文本：成功返回 text，失败抛错（书源测速 / 从地址导入书源用） */
    httpGet: async (url: string, timeout?: number) => {
      const res = await httpGetImpl(url, timeout === undefined ? {} : { timeout })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return res.text
    },
    sendReaderMessage: (win: any, msg: any) => win.webContents.send('ping', msg),
    onReaderMessage: (cb: (m: any) => void) => ipcRenderer.on('pong', (_e, m) => cb(m)),
  }
  ;(window as any).api = api
} catch (e) {
  // api 构建/赋值失败：写日志 + 让主窗口横幅显示原因（window.api 仍是 undefined）
  recordPreloadError('preload api init', e)
}
export default api

