// 墨玉 · Legado（阅读）同步：配置/选书存储 + 把 Legado 书架同步为 type:'阅读' 的本地书
// 语义来源：report-online.md §3.1 / §3.3（原版 showLegadoBooks / saveLegadoBookSelect / syncLegadoBooks / addBookLegado）。
import { DEFAULT_LEGADO_CONFIG, type Book, type LegadoConfig } from '../shared/types'
import type { LegadoBookItem } from '../../node/legado'
import { listBooks, removeBook, saveBook } from './storage'

/** 配置存 uTools dbStorage 的这个 key（计划 Task 10 指定：settings/legado）。 */
export const LEGADO_CONFIG_KEY = 'settings/legado'
/** 选中要同步的 Legado 书 URL 列表（沿用原版 key：syncLegadoBookUrls）。 */
export const LEGADO_SYNC_URLS_KEY = 'syncLegadoBookUrls'
/** 原版书架上限 300 本。 */
export const LEGADO_SHELF_MAX = 300

export function normalizeLegadoUrl(url: unknown): string {
  const s = String(url ?? '').trim()
  if (!s) return ''
  return s.endsWith('/') ? s : s + '/'
}

/** 把任意存下来的值整理成完整 LegadoConfig（缺省补 DEFAULT_LEGADO_CONFIG）。 */
export function normalizeLegadoConfig(raw: unknown): LegadoConfig {
  let v: any = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      v = null
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {}
  return {
    open: typeof v.open === 'boolean' ? v.open : DEFAULT_LEGADO_CONFIG.open,
    showIcon: typeof v.showIcon === 'boolean' ? v.showIcon : DEFAULT_LEGADO_CONFIG.showIcon,
    type: Number(v.type) === 2 ? 2 : 1,
    accessToken: typeof v.accessToken === 'string' ? v.accessToken : '',
    url: normalizeLegadoUrl(v.url),
  }
}

export function getLegadoConfig(): LegadoConfig {
  try {
    return normalizeLegadoConfig(window.utools?.dbStorage?.getItem(LEGADO_CONFIG_KEY))
  } catch {
    return { ...DEFAULT_LEGADO_CONFIG }
  }
}

/** 保存 Legado 配置：合并现有 → 规整（url 补 /）→ 写 `settings/legado`。返回落盘后的配置。 */
export function saveLegadoConfig(patch: Partial<LegadoConfig>): LegadoConfig {
  const next = normalizeLegadoConfig({ ...getLegadoConfig(), ...patch })
  try {
    window.utools.dbStorage.setItem(LEGADO_CONFIG_KEY, next)
  } catch (e) {
    console.error('保存 Legado 配置失败:', e)
  }
  return next
}

function toStringArray(raw: unknown): string[] {
  let v: any = raw
  if (typeof v === 'string' && v.trim()) {
    try {
      v = JSON.parse(v)
    } catch {
      v = null
    }
  }
  if (!Array.isArray(v)) return []
  return v.filter((x): x is string => typeof x === 'string' && !!x)
}

/** 读「要同步哪些 Legado 书」的 URL 列表（syncLegadoBookUrls）。 */
export function getLegadoBookUrls(): string[] {
  try {
    return toStringArray(window.utools?.dbStorage?.getItem(LEGADO_SYNC_URLS_KEY))
  } catch {
    return []
  }
}

export function saveLegadoBookUrls(urls: string[]): string[] {
  const clean = Array.from(new Set((urls || []).filter((u): u is string => typeof u === 'string' && !!u)))
  try {
    window.utools.dbStorage.setItem(LEGADO_SYNC_URLS_KEY, clean)
  } catch (e) {
    console.error('保存 Legado 选书失败:', e)
  }
  return clean
}

/** 还能再放多少本（原版：300 − 非「阅读」书的本数）。 */
export function legadoShelfCapacity(books: Book[] = listBooks()): number {
  let used = 0
  for (const b of books) if (b && b.type !== '阅读') used++
  return Math.max(0, LEGADO_SHELF_MAX - used)
}

/** 一条 Legado 书架项 → 本应用 type:'阅读' 的 Book（原版 addToDb + addBookLegado 的字段）。 */
export function makeLegadoBook(remote: LegadoBookItem, cfg: LegadoConfig, id: string): Book {
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  return {
    id: String(id),
    updateTime: String(id),
    type: '阅读',
    name: String(remote?.name ?? ''),
    author: String(remote?.author ?? ''),
    path: String(remote?.url ?? ''),
    cover: String(remote?.cover ?? ''),
    kind: '',
    progress: num(remote?.progress),
    chapterProgress: num(remote?.chapterProgress),
    chapterCount: num(remote?.chapterCount),
    subType: Number(cfg?.type) === 2 ? 2 : 1,
    legadoApi: String(cfg?.url ?? ''),
  }
}

function freshBookId(taken: Set<string>): string {
  const base = Date.now()
  let id = String(base)
  let i = 1
  while (taken.has(id)) id = `${base}-${i++}`
  taken.add(id)
  return id
}

export interface LegadoSyncResult {
  added: number
  updated: number
  removed: number
  addedIds: string[]
}

/**
 * 把 Legado 书架（getBookshelf 的返回）同步进本地书架（原版 syncLegadoBooks，核心逻辑）：
 * 1) 只处理 syncLegadoBookUrls 里选中的书（选中的 remote 倒序，和原版一致）；
 * 2) 删掉本地「阅读」书里 subType / legadoApi 与当前配置不一致的，或 path 不在远程列表里的；
 * 3) 已存在的「阅读」书：updateTime 不晚于 remote.updateTime（或 remote 无 updateTime）时，
 *    回写 progress / chapterProgress；chapterCount 总是更新（进度回写方向：阅读 → 本地）；
 * 4) 不存在的书：addBookLegado → 新建 type:'阅读' book（带 subType / legadoApi / author）。
 */
export function syncLegadoBooks(
  remoteBooks: LegadoBookItem[],
  cfg: LegadoConfig = getLegadoConfig(),
  opts: { skipIds?: string[] } = {},
): LegadoSyncResult {
  const result: LegadoSyncResult = { added: 0, updated: 0, removed: 0, addedIds: [] }
  const selected = new Set(getLegadoBookUrls())
  if (selected.size === 0) return result

  const cfgType = Number(cfg?.type) === 2 ? 2 : 1
  const cfgUrl = normalizeLegadoUrl(cfg?.url)
  const remote = (Array.isArray(remoteBooks) ? remoteBooks : [])
    .filter((b) => b && b.url && selected.has(b.url))
    .slice()
    .reverse()
  const remoteUrls = new Set(remote.map((b) => b.url))

  for (const local of listBooks()) {
    if (!local || local.type !== '阅读') continue
    const stale = local.subType !== cfgType || local.legadoApi !== cfgUrl || !remoteUrls.has(local.path)
    if (stale) {
      removeBook(local.id)
      result.removed += 1
    }
  }

  const skip = new Set(opts.skipIds ?? [])
  const byPath = new Map<string, Book>()
  for (const b of listBooks()) if (b && b.type === '阅读') byPath.set(String(b.path), b)
  const taken = new Set(listBooks().map((b) => String(b.id)))

  for (const r of remote) {
    const local = byPath.get(r.url)
    if (local) {
      const remoteTime = Number(r.updateTime) || 0
      const localTime = Number(local.updateTime) || 0
      const next: Book = { ...local }
      // remote 没带 chapterCount（0/缺省）时不能把本地已知数量清成 0
      const chapterCount = Number(r.chapterCount) || 0
      if (chapterCount > 0) next.chapterCount = chapterCount
      if ((!remoteTime || localTime <= remoteTime) && !skip.has(String(local.id))) {
        next.progress = Number(r.progress) || 0
        next.chapterProgress = Number(r.chapterProgress) || 0
      }
      saveBook(next)
      result.updated += 1
    } else if (!local) {
      const id = freshBookId(taken)
      const book = makeLegadoBook(r, { ...cfg, type: cfgType, url: cfgUrl }, id)
      saveBook(book)
      byPath.set(r.url, book)
      result.added += 1
      result.addedIds.push(id)
    }
  }

  return result
}

/** 本地「阅读」书进度 → Legado 服务（原版 saveLegadoProgress 的调用封装；供阅读器等调用）。 */
export async function pushLegadoProgress(
  book: Book,
  chapterTitle?: string,
  cfg: LegadoConfig = getLegadoConfig(),
): Promise<boolean> {
  try {
    const api = window.api
    if (!api || typeof api.legadoSaveProgress !== 'function') return false
    return await api.legadoSaveProgress(
      { type: cfg.type, accessToken: cfg.accessToken, url: cfg.url },
      book,
      chapterTitle,
    )
  } catch (e) {
    console.error('回写 Legado 进度失败:', e)
    return false
  }
}
