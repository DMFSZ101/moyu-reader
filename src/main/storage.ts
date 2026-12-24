// uTools 存储访问层（主窗口渲染进程使用）—— 键名与原版阅读器 v5.4.3 的后缀兼容。
import { DEFAULT_READER_CONFIG, type Book, type ReaderConfig } from '../shared/types'
import { filterJunkBooks } from './junkFilter'

const S = () => window.utools.dbStorage

/**
 * 深拷贝成纯 JSON 对象（JSON 往返）。
 * Vue reactive Proxy（如 App.vue 的 books = ref(listBooks()) 深响应式）等非普通原型对象
 * 直接传给 utools.dbStorage.setItem，uTools 内部 ipcSendSync 的 structured clone 会抛
 * "An object could not be cloned."。所有写 dbStorage 的对象都先过这里拍平。
 */
export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

/** 全部 reader/book/* 文档（不过滤垃圾书）：给清理迁移等底层逻辑用。 */
export function listAllBooks(): Book[] {
  return ((window.utools.db.allDocs('reader/book/') as any[]) || []).map(d => d.value).filter(Boolean)
}

/**
 * 书架：所有 reader/book/* 文档的 value（过滤掉 `_tmp_*`、隐藏文件、缓存文件等垃圾书）。
 * 垃圾书的识别规则见 junkFilter.ts；导入层和启动时的一次性清理也会拦。
 */
export function listBooks(): Book[] {
  return filterJunkBooks(listAllBooks())
}

export function getBook(id: string): Book | null {
  return S().getItem('reader/book/' + id) || null
}

export function saveBook(b: Book) {
  S().setItem('reader/book/' + b.id, plain(b))
}

/** 只有本地书（txt/epub/mobi）的 path 才是 utools.db 附件 key（reader/<id>/contentN）；在线/阅读书的 path 是 URL */
const LOCAL_BOOK_TYPES = new Set<Book['type']>(['txt', 'epub', 'mobi'])

/** db.remove 的 DbResult.ok === false 时记录日志（文档：DbResult.ok?: boolean）。 */
function removeDoc(id: string): void {
  const result = window.utools.db.remove(id)
  if (result?.ok === false) console.error('storage: db.remove 失败', id, result)
}

export function removeBook(id: string) {
  const b = getBook(id)
  if (b) {
    if (LOCAL_BOOK_TYPES.has(b.type)) {
      for (const p of String(b.path || '').split(',').filter(Boolean)) removeDoc(p)
    }
    if (b.cover) removeDoc(b.cover)
  }
  S().removeItem('reader/book/' + id)
  S().removeItem('reader/' + id + '/cache')
  S().removeItem('reader/' + id + '/menu-cache')
  S().removeItem('reader/' + id + '/book-source-list')
}

export function getReaderConfig(): ReaderConfig {
  const c = S().getItem('reader/config')
  return c && typeof c === 'object' ? { ...DEFAULT_READER_CONFIG, ...c } : { ...DEFAULT_READER_CONFIG }
}

export function saveReaderConfig(c: ReaderConfig) {
  S().setItem('reader/config', plain(c))
}

export function getTags(): string[] {
  return S().getItem('reader/book-tags') || ['全部']
}

export function saveTags(t: string[]) {
  S().setItem('reader/book-tags', plain(t))
}
