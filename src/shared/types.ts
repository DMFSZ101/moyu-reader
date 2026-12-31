// 墨玉 · 共享类型（主窗口 / 阅读器 / preload 共用）
// 数据字段与「原版阅读器 v5.4.3」保持兼容：迁移时把 <原版数据前缀>/* 文档复制为 moyuread/* 即可。

import type { BookSource, SearchResultItem } from './source-types'
import type { LegadoBookshelfResult } from '../../node/legado'
import type { CacheNamespace } from './cache-keys'

export type { CacheNamespace } from './cache-keys'

export type { BookSource, SearchResultItem } from './source-types'

export type BookFormat = 'txt' | 'epub' | 'mobi' | '在线' | '阅读'

export interface Book {
  id: string
  updateTime?: string | number
  type: BookFormat
  name: string
  path: string
  cover?: string
  kind?: string
  progress: number
  /** 本地书全文长度（字符数）。Task 6 本地导入器必须写入 text.length，书卡进度百分比依赖它 */
  textLength?: number
  chapterProgress?: number
  chapterCount?: number
  source?: BookSource
  book_id?: string
  localPath?: string
  md5?: string
  subType?: number
  legadoApi?: string
  author?: string
  /** 最近一次打开/阅读的时间（ms）：书架「阅读历史」排序用 */
  lastReadAt?: number
  /**
   * 在线书自动更新（「关注书籍更新 · 规则版」，不调 AI）状态：
   * - lastCheckAt：上次检查目录的时间（ms）
   * - justUpdatedAt：上次检测到 chapterCount 变化的时间（ms）
   * - newChapters：未看的新增章数 — >0 才显示「更新 +N 章」徽标。检测到 chapterCount 变大时
   *   按差值累加（多轮检查都没打开 → 累计）；打开书 / 翻章后清 0；章数变少（书源修目录）也清 0。
   * - lastReadChapterCount：最近一次打开 / 翻章读到的章序号 + 1（即「读到第几章」）
   * - followed：是否关注更新（默认 true；显式 false = 不参与徽标 /「有更新」筛选 / 启动提示）
   */
  onlineSync?: {
    lastCheckAt?: number
    justUpdatedAt?: number
    newChapters?: number
    lastReadChapterCount?: number
    followed?: boolean
  }
  [key: string]: unknown
}

export interface ChapterItem {
  name: string
  url: string
  index: number
  isCur?: boolean
  /** API 目录条目的 item_id（原版 menus[i].item_id：API 正文 next_url 的 ###item_id### 替换用） */
  item_id?: string
}

export interface OnlineInfo {
  menus?: ChapterItem[]
  prevContent?: string | null
  curContent?: string | null
  nextContent?: string | null
}

/** 阅读器配置（与 v5.4.3 的 state.user 字段一致，便于直接复用迁移来的 reader/config） */
export interface ReaderConfig {
  id: number
  name: string
  bgColor: string
  fontColor: string
  opacity: number
  fontSize: number
  fontFamily: string
  pageType: 1 | 2
  numOfPage: number
  winWidth: number
  winHeight: number
  x: number
  y: number
  autoPage: number
  prev: string
  prev1: string
  prev2: string
  next: string
  next1: string
  next2: string
  prevChapter: string
  nextChapter: string
  isMove: boolean
  intoDelay: number
  mouseType: number
  spacing: number
  spacingY: number
  wheelType: number
  wheelDelay: number
  keepFormat: boolean
  hideType: number
  smallIcon: string
  showPercent: boolean
  showReadAlert: boolean
  cachePath: string
  jfChange: number
  holdKeepPage: boolean
  simpleCover: boolean
  listMode: boolean
  customDrag: boolean
  searchRecommend: boolean
  chapterRegex: string
  /** TTS 朗读语速（0.8–2.0，默认 1.0） */
  ttsRate: number
}

export interface LegadoConfig {
  open: boolean
  showIcon: boolean
  type: 1 | 2
  accessToken: string
  url: string
}

/** preload parseLocalBook 的返回（ok 时附带文件 md5，由 preload 对已授权路径计算） */
export type LocalParseResult =
  | { ok: true; format: 'txt'; text: string; md5?: string | null }
  | { ok: true; format: 'epub'; text: string; chapters: { title: string; index: number }[]; cover?: number[]; md5?: string | null }
  | { ok: true; format: 'mobi'; text: string; cover?: number[]; md5?: string | null }
  | { ok: false; error: string }

export const DEFAULT_READER_CONFIG: ReaderConfig = {
  id: 1,
  name: '默认配置',
  bgColor: 'rgb(244,245,247, 0.3)',
  fontColor: 'rgb(11,11,11,0.8)',
  opacity: 0.3,
  fontSize: 13,
  fontFamily: 'default',
  pageType: 1,
  numOfPage: 100,
  winWidth: 800,
  winHeight: 46,
  x: 300,
  y: 300,
  autoPage: 0,
  prev: '',
  prev1: '',
  prev2: '',
  next: '',
  next1: '',
  next2: '',
  prevChapter: '',
  nextChapter: '',
  isMove: true,
  intoDelay: 0,
  mouseType: 0,
  spacing: 0,
  spacingY: 1.4,
  wheelType: 1,
  wheelDelay: 600,
  keepFormat: false,
  hideType: 0,
  smallIcon: 'logo1.png',
  showPercent: false,
  showReadAlert: true,
  cachePath: '',
  jfChange: 0,
  holdKeepPage: true,
  simpleCover: false,
  listMode: false,
  customDrag: false,
  searchRecommend: true,
  chapterRegex: '',
  ttsRate: 1.0,
}

export const DEFAULT_LEGADO_CONFIG: LegadoConfig = {
  open: false,
  showIcon: true,
  type: 1,
  accessToken: '',
  url: '',
}

export interface PickLocalBooksResult {
  ok: boolean
  canceled: boolean
  error?: string
  files: { path: string; md5: string | null; result: LocalParseResult }[]
  /** 仅「导入当前文件夹」提供：本次读取的目录 */
  folder?: string
}

export interface LocalCacheStatsResult {
  supported: boolean
  files: number
  bytes: number
  namespaces: Record<string, { files: number; bytes: number }>
}

export interface LocalCacheClearResult {
  supported: boolean
  removed: number
  bytes: number
  error?: string
}

export interface LastExportInfo {
  exists: boolean
  name: string
  path: string
  kind: string
}

export interface ShareCardInput {
  title: string
  author?: string
  progress?: number
  quote: string
  theme?: 'light' | 'dark'
}

export interface ShareCardRenderResult {
  ok: boolean
  dataUrl?: string
  width?: number
  height?: number
  error?: string
}

/** preload（window.api）暴露给渲染层的 API 契约 */
export interface PreloadApi {
  // ---- 本地文件（路径只来自 preload 自己的对话框 / uTools 文件入口）----
  /** preload 自己弹文件选择框并解析本次选中的文件 → 解析结果 + md5 */
  pickLocalBooks(): Promise<{
    ok: boolean
    canceled: boolean
    error?: string
    files: { path: string; md5: string | null; result: LocalParseResult }[]
  }>
  /** 解析已授权路径（文件对话框选中的，或 uTools 文件入口 onPluginEnter 传入的）→ 全文 + 可选章节/封面 + md5 */
  parseLocalBook(path: string): Promise<LocalParseResult>
  /** 从 utools.db 附件重建本地书全文（book.path = 'reader/<id>/content0,...'） */
  readBookText(book: Pick<Book, 'type' | 'path'>): Promise<string | null>
  /** preload 自己弹保存框并写入文本（导出 TXT / 导出备份 / 导出书单） */
  saveTextFile(
    text: string,
    opts?: { title?: string; defaultName?: string; kind?: 'txt' | 'json' },
  ): Promise<{ ok: boolean; canceled: boolean; path: string; error: string }>
  /** preload 自己弹目录选择框（批量导出 TXT）→ 返回目录（之后只能写入该目录内） */
  pickExportDirectory(): Promise<string | null>
  /** 写入上一步选中的导出目录（只接受单个文件名，不能带路径分隔符 / ..） */
  saveTextFileInExportDir(fileName: string, text: string): Promise<{ ok: boolean; path: string; error: string }>
  /** 导出 TXT：在 worker_threads 里拼整本文本（不阻塞渲染），返回拼好的字符串 */
  buildExportText(parts: { title?: string; content?: string }[]): Promise<string>
  /** 写固定文件名的导入诊断日志到 os.tmpdir()（不接受调用方传入文件名/路径） */
  writeImportErrorLog(text: string): boolean

  // ---- 在线书源引擎 ----
  searchOnline(keyword: string, sources: BookSource[]): Promise<SearchResultItem[]>
  fetchOnlineInfo(book: Book, needMenu: boolean, opts?: { neighbors?: boolean }): Promise<OnlineInfo | null>
  fetchOnlineChapter(
    book: Book,
    chapterIndex: number,
    menus?: ChapterItem[],
  ): Promise<{ title?: string; content?: string } | null>
  fetchOnlineMenus(book: Book): Promise<ChapterItem[] | null>
  clearMenuCache(): void
  /** 书源测速：只请求已导入书源的 source_url（不接受任意 URL） */
  testBookSource(sourceName: string): Promise<{ ok: boolean; ms: number; status?: number; error?: string }>
  /** 从地址导入书源 JSON（只接受公网 http(s) + JSON 数组） */
  importSourceFromUrl(url: string): Promise<{ ok: boolean; sources?: unknown[]; error?: string }>
  /** Legado JS 书源：preload 自己弹目录选择框，只读用户选中目录里的 .js 文件 */
  loadLegadoSources(): Promise<{ ok: boolean; canceled?: boolean; error?: string; sources: BookSource[] }>

  // ---- Legado (阅读) 服务 ----
  legadoGetBookshelf(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>): Promise<any[] | null>
  /** 同 legadoGetBookshelf，但保留失败原因：{ok:false,error} 里是服务端 errorMsg（如「请先登录」） */
  legadoGetBookshelfResult(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>): Promise<LegadoBookshelfResult>
  legadoGetChapterList(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>, bookUrl: string): Promise<any[] | null>
  legadoGetContent(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>, bookUrl: string, index: number): Promise<string | null>
  legadoSaveProgress(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>, book: Book, chapterTitle?: string): Promise<boolean>
  legadoDeleteBook(cfg: Pick<LegadoConfig, 'type' | 'accessToken' | 'url'>, bookUrl: string): Promise<boolean>

  // ---- 阅读器窗口 IPC ----
  sendReaderMessage(win: any, msg: any): void
  onReaderMessage(cb: (msg: any) => void): void
  removeReaderSystemMenu(win: any): Promise<void>

  // ---- 本地缓存目录（固定用途：只接受白名单 namespace + 逻辑 key，不接受路径）----
  cacheGet(namespace: CacheNamespace, key: string): string | null
  cacheSet(namespace: CacheNamespace, key: string, rawJson: string): boolean
  cacheRemove(namespace: CacheNamespace, key: string): boolean
  cacheStats(): LocalCacheStatsResult
  cacheClear(namespace?: CacheNamespace): LocalCacheClearResult

  // ---- 系统导入辅助（只读 uTools 授权目录 / 类型图标）----
  /** 读取当前活动文件管理器目录里的直接子书文件（.txt/.epub/.mobi，最多 50 个）并解析 */
  pickCurrentFolderBooks(): Promise<PickLocalBooksResult>
  /** 文件类型图标（只接受固定扩展名/固定类型，不接受任意路径） */
  getBookFileIcons(): { txt: string; epub: string; mobi: string; folder: string }

  // ---- 最近导出的文件（零路径参数：只操作插件自己刚写出的文件）----
  getLastExportInfo(): LastExportInfo | null
  revealLastExport(): { ok: boolean; error?: string }
  copyLastExport(): { ok: boolean; error?: string }
  startDragLastExport(): { ok: boolean; error?: string }
  trashLastExport(): Promise<{ ok: boolean; error?: string }>

  // ---- 书卡（Sharp 在 preload 内生成，不接受路径；保存路径由 preload 对话框决定）----
  renderShareCard(input: ShareCardInput): Promise<ShareCardRenderResult>
  copyLastShareCard(): { ok: boolean; error?: string }
  saveLastShareCard(): Promise<{ ok: boolean; canceled: boolean; path: string; error: string }>

  // ---- 杂项 ----
  splitTextToChunks(text: string, chunkSize?: number): string[]
}
