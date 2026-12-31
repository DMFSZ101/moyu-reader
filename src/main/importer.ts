// 本地书籍导入：preload 解析（pickLocalBooks / 已授权路径的 parseLocalBook）→ 写 uTools 附件 → 组装 Book → saveBook。
import type { Book, ChapterItem, LocalParseResult } from '../shared/types'
import { menuRef } from '../shared/cache-keys'
import { getIgnorePatterns, isIgnoredFileName } from './junkFilter'
import { removeCacheText, writeCacheText } from './localCache'
import { listBooks, saveBook } from './storage'

/** 文件名（去掉目录与扩展名），与原版阅读器的书名一致 */
function baseName(p: string): string {
  const file = p.replace(/\\/g, '/').split('/').pop() || p
  return file.replace(/\.(txt|epub|mobi)$/i, '')
}

function idExists(id: string): boolean {
  try {
    return listBooks().some((b) => String(b.id) === id)
  } catch {
    return false
  }
}

/** 用 Date.now() 数字串当 id；同毫秒冲突（或已存在）时加 -1 / -2 … 去重后缀 */
const issuedIds = new Set<string>()

export function newId(): string {
  const base = String(Date.now())
  let id = base
  let n = 1
  while (issuedIds.has(id) || idExists(id)) id = `${base}-${n++}`
  issuedIds.add(id)
  return id
}

/** 测试用：清空已发放 id 记录，避免用例间相互影响 */
export function resetIssuedIdsForTests(): void {
  issuedIds.clear()
}

// ---- 逐文件导入错误诊断（UI 显示 + 临时日志用） ----
// 最近一次 importLocalPaths / importLocalPathsDetailed 中每个失败文件的原因。
let lastImportErrors: string[] = []
// 最近一次导入里被忽略规则跳过的文件路径（`_tmp_*` / 隐藏文件 / 缓存文件）。
let lastImportSkipped: string[] = []

/** 最近一次导入的逐文件错误（副本）。每次 importLocalPaths 开始时清空。 */
export function getLastImportErrors(): string[] {
  return lastImportErrors.slice()
}

/** 最近一次导入被忽略规则跳过的文件路径（副本）。 */
export function getLastImportSkipped(): string[] {
  return lastImportSkipped.slice()
}

function recordImportError(message: string): void {
  lastImportErrors.push(message)
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.name || String(e)
  if (e !== null && e !== undefined) return String(e)
  return '未知错误'
}

/** 路径最后一段（含扩展名），用于错误文案 */
function fileName(p: string): string {
  return p.replace(/\\/g, '/').split('/').pop() || p
}

/** postAttachment 失败结果里的可读原因 */
function attachmentErrorText(res: any): string {
  if (res === null || res === undefined) return '未知错误'
  if (typeof res === 'string') return res
  if (typeof res.message === 'string' && res.message) return res.message
  if (typeof res.error === 'string' && res.error) return res.error
  try {
    return JSON.stringify(res)
  } catch {
    return String(res)
  }
}

function coverOf(parsed: LocalParseResult): number[] | undefined {
  if (!parsed.ok || !('cover' in parsed)) return undefined
  return Array.isArray(parsed.cover) && parsed.cover.length ? parsed.cover : undefined
}

/** 写一个 uTools 附件并检查 DbResult：成功返回 null，失败返回可读原因（无结果 / ok === false / error / 抛异常都算失败）。 */
function writeAttachment(path: string, data: any, type: string): string | null {
  try {
    const res = window.utools.db.postAttachment(path, data, type)
    if (!res || typeof res !== 'object') {
      console.error('写入附件失败: postAttachment 无返回结果', path, res)
      return `写入附件失败: ${path}：postAttachment 无返回结果`
    }
    if (res.ok === false || res.error) {
      console.error('写入附件失败:', path, res)
      return `写入附件失败: ${path}：${attachmentErrorText(res)}`
    }
    return null
  } catch (e) {
    console.error('写入附件失败:', path, e)
    return `写入附件失败: ${path}：${errorMessage(e)}`
  }
}

export interface PickedLocalBookFile {
  path: string
  md5: string | null
  result: LocalParseResult
}

async function importOne(
  filePath: string,
  prepared?: { parsed: LocalParseResult; md5?: string | null },
): Promise<Book | null> {
  // prepared：来自 preload 的 pickLocalBooks（已弹过文件选择框并解析）；否则按已授权路径解析（uTools 文件入口）
  const parsed = prepared ? prepared.parsed : await window.api.parseLocalBook(filePath)
  if (!parsed.ok) {
    console.error('本地书解析失败:', filePath, parsed.error)
    recordImportError(`${fileName(filePath)}: ${parsed.error}`)
    return null
  }

  const text = parsed.text
  const id = newId()

  // 已成功写入的附件，失败时整体回滚
  const writtenChunks: string[] = []
  let cover: string | undefined

  const rollback = () => {
    for (const p of writtenChunks) {
      try {
        window.utools.db.remove(p)
      } catch (e) {
        console.error('回滚附件失败:', p, e)
        recordImportError(`${fileName(filePath)}: 回滚附件失败 ${p}: ${errorMessage(e)}`)
      }
    }
    if (cover) {
      try {
        window.utools.db.remove(cover)
      } catch (e) {
        console.error('回滚封面失败:', cover, e)
        recordImportError(`${fileName(filePath)}: 回滚封面失败 ${cover}: ${errorMessage(e)}`)
      }
    }
    try {
      removeCacheText(menuRef(id))
    } catch (e) {
      console.error('回滚 menu-cache 失败:', e)
      recordImportError(`${fileName(filePath)}: 回滚 menu-cache 失败: ${errorMessage(e)}`)
    }
  }

  // 正文分块写附件：reader/<id>/content0, content1, ...
  // uTools 的 postAttachment 只接受二进制（Uint8Array），传 JS 字符串会被拒绝 → 按 UTF-8 编码
  const chunks = window.api.splitTextToChunks(text)
  if (chunks.length === 0) {
    recordImportError(`${fileName(filePath)}: 正文为空，未切出任何分块`)
    return null
  }
  for (let i = 0; i < chunks.length; i++) {
    const p = `reader/${id}/content${i}`
    const attachError = writeAttachment(p, new TextEncoder().encode(chunks[i]), 'text/plain')
    if (attachError) {
      rollback()
      recordImportError(`${fileName(filePath)}: 第 ${i + 1}/${chunks.length} 块${attachError}（已回滚）`)
      return null
    }
    writtenChunks.push(p)
  }

  // 封面：渲染进程没有 Node 的全局对象，postAttachment 同时接受 Uint8Array
  const coverBytes = coverOf(parsed)
  if (coverBytes) {
    cover = `reader/${id}/cover`
    const attachError = writeAttachment(cover, new Uint8Array(coverBytes), 'image/png')
    if (attachError) {
      rollback()
      recordImportError(`${fileName(filePath)}: 封面${attachError}（已回滚）`)
      return null
    }
  }

  // epub 自带章节数据：转成 ChapterItem（name/url/index）存 menu-cache JSON
  if (parsed.format === 'epub' && parsed.chapters?.length) {
    const chapters: ChapterItem[] = parsed.chapters.map((c) => ({
      name: c.title,
      url: '',
      index: c.index,
    }))
    try {
      if (!writeCacheText(menuRef(id), JSON.stringify(chapters))) throw new Error('写入缓存失败')
    } catch (e) {
      console.error('写入 menu-cache 失败:', e)
      recordImportError(`${fileName(filePath)}: 写入 menu-cache 失败: ${errorMessage(e)}`)
    }
  }

  // 文件 md5 由 preload 在解析已授权文件时一并计算（渲染层不再直接读文件）
  const md5: string | null = prepared?.md5 ?? (parsed as any).md5 ?? null

  const book: Book = {
    id,
    type: parsed.format,
    name: baseName(filePath),
    path: writtenChunks.join(','),
    cover,
    localPath: filePath,
    md5: md5 ?? undefined,
    progress: 0,
    textLength: text.length,
    updateTime: id,
  }
  try {
    saveBook(book)
  } catch (e) {
    console.error('保存书籍失败:', e)
    rollback()
    recordImportError(`${fileName(filePath)}: 保存书籍失败: ${errorMessage(e)}（已回滚）`)
    return null
  }
  return book
}

export interface ImportLocalPathsDetailedResult {
  books: Book[]
  errors: string[]
  /** 命中忽略规则、没有尝试解析的路径（`_tmp_*` / 隐藏文件 / 缓存文件等） */
  skipped: string[]
}

interface ImportItem {
  path: string
  prepared?: { parsed: LocalParseResult; md5?: string | null }
}

async function runImport(items: ImportItem[]): Promise<ImportLocalPathsDetailedResult> {
  lastImportErrors = []
  lastImportSkipped = []
  const books: Book[] = []
  const patterns = getIgnorePatterns()
  for (const item of items) {
    const p = item.path
    // P0-1：`_tmp_*`、隐藏文件（.DS_Store 等）与已知缓存文件在导入层直接忽略
    if (isIgnoredFileName(fileName(String(p)), patterns)) {
      lastImportSkipped.push(String(p))
      continue
    }
    try {
      const book = await importOne(p, item.prepared)
      if (book) books.push(book)
    } catch (e) {
      console.error('importLocalPaths failed:', p, e)
      recordImportError(`${p}: ${errorMessage(e)}`)
    }
  }
  return { books, errors: lastImportErrors.slice(), skipped: lastImportSkipped.slice() }
}

/** importLocalPaths 的详细版：除成功导入的 Book 外，还带逐文件错误 */
export async function importLocalPathsDetailed(paths: string[]): Promise<ImportLocalPathsDetailedResult> {
  return runImport((paths || []).map((p) => ({ path: String(p) })))
}

/**
 * 导入 preload.pickLocalBooks 的结果（文件选择框已在 preload 内弹过并解析）。
 * 渲染层只负责写 uTools 附件与保存书籍记录。
 */
export async function importPickedLocalBooks(
  files: PickedLocalBookFile[],
): Promise<ImportLocalPathsDetailedResult> {
  return runImport(
    (files || []).map((f) => ({
      path: String(f.path),
      prepared: { parsed: f.result, md5: f.md5 ?? null },
    })),
  )
}

/** 导入一批本地书籍路径，返回成功导入的 Book 列表 */
export async function importLocalPaths(paths: string[]): Promise<Book[]> {
  const { books } = await importLocalPathsDetailed(paths)
  return books
}
