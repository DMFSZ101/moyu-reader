// 书架数据卫生（2026-12-21 UI 评审 P0-1）：过滤临时文件 / 隐藏文件 / 已知缓存文件，
// 并负责「忽略文件名单」设置的读写。
//
// 纯函数在这里（可以在 Node 单测里直接调）；读 storage 的清理逻辑在 junkCleanup.ts。
import type { Book } from '../shared/types'

export const IGNORE_FILES_KEY = 'ui/ignore-files'

/** 默认忽略名单（简单 glob：* / ?，不区分大小写）。
 *  - `_tmp_*`：临时文件（如 `_tmp_signatures`）
 *  - `.*`：隐藏文件（.DS_Store、.gitkeep …）
 *  - 系统 / 缓存垃圾文件
 */
export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  '_tmp_*',
  '.*',
  'Thumbs.db',
  'desktop.ini',
  '~$*',
  '*.tmp',
  '*.bak',
  '*.part',
  '*.crdownload',
]

function dbStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

/** 把用户填的忽略名单规整成去重后的字符串数组（支持换行 / 逗号分隔）。 */
export function normalizeIgnorePatterns(raw: unknown): string[] {
  let arr: unknown[] = []
  if (Array.isArray(raw)) arr = raw
  else if (typeof raw === 'string') arr = raw.split(/[\n,，;；]+/)
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of arr) {
    const s = String(x ?? '').trim()
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  return out
}

/** 用户自定义的忽略名单（不含默认规则）。 */
export function getCustomIgnorePatterns(): string[] {
  try {
    return normalizeIgnorePatterns(dbStorage()?.getItem(IGNORE_FILES_KEY))
  } catch {
    return []
  }
}

/** 保存用户自定义的忽略名单，返回规整后的数组。 */
export function saveCustomIgnorePatterns(list: unknown): string[] {
  const clean = normalizeIgnorePatterns(list)
  try {
    dbStorage()?.setItem(IGNORE_FILES_KEY, clean)
  } catch (e) {
    console.error('保存忽略文件名单失败:', e)
  }
  return clean
}

/** 生效的忽略名单 = 默认规则 + 用户自定义规则。 */
export function getIgnorePatterns(): string[] {
  return [...DEFAULT_IGNORE_PATTERNS, ...getCustomIgnorePatterns()]
}

/** 简单 glob 匹配（只支持 * / ?），用于文件名。 */
export function matchIgnorePattern(fileName: string, pattern: string): boolean {
  const name = String(fileName ?? '').toLowerCase()
  const pat = String(pattern ?? '').trim().toLowerCase()
  if (!name || !pat) return false
  const rx = '^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
  try {
    return new RegExp(rx).test(name)
  } catch {
    return false
  }
}

function baseName(p: string): string {
  return String(p ?? '').replace(/\\/g, '/').split('/').pop() || ''
}

/** 文件名是否命中忽略规则（传路径也行，只看最后一段）。 */
export function isIgnoredFileName(fileName: string, patterns: string[] = getIgnorePatterns()): boolean {
  const leaf = baseName(fileName)
  if (!leaf) return false
  return patterns.some((p) => matchIgnorePattern(leaf, p))
}

/** 是否是「垃圾书」：本地书的书名或 localPath 文件名命中忽略规则。 */
export function isJunkBook(book: Book | null | undefined, patterns: string[] = getIgnorePatterns()): boolean {
  if (!book) return false
  const type = String((book as any).type ?? '')
  if (type && !['txt', 'epub', 'mobi'].includes(type)) return false
  const candidates = [String(book.name ?? ''), book.localPath ? baseName(String(book.localPath)) : '']
  return candidates.some((n) => !!n && isIgnoredFileName(n, patterns))
}

/** 过滤掉垃圾书（返回新数组，不改原数组）。 */
export function filterJunkBooks(books: Book[], patterns: string[] = getIgnorePatterns()): Book[] {
  return (books || []).filter((b) => !isJunkBook(b, patterns))
}
