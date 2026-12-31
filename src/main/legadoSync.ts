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

function utoolsAny(): any {
  try {
    return (globalThis as any).window?.utools ?? (globalThis as any).utools ?? null
  } catch {
    return null
  }
}

/** 读取 settings/legado 的原始对象（保留 accessTokenEnc 等存储专用字段）。 */
function readStoredLegadoRaw(): Record<string, any> {
  try {
    let v: any = utoolsAny()?.dbStorage?.getItem?.(LEGADO_CONFIG_KEY)
    if (typeof v === 'string') {
      try {
        v = JSON.parse(v)
      } catch {
        v = null
      }
    }
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {}
  } catch {
    return {}
  }
}

export function legadoEncryptionSupported(): boolean {
  const u = utoolsAny()
  return !!(u && typeof u.localEncrypt === 'function' && typeof u.localDecrypt === 'function')
}

function bytesToBase64(bytes: Uint8Array): string {
  const B = (globalThis as any).Buffer
  if (B && typeof B.from === 'function') return B.from(bytes).toString('base64')
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

function base64ToBytes(b64: string): Uint8Array {
  const B = (globalThis as any).Buffer
  if (B && typeof B.from === 'function') return new Uint8Array(B.from(b64, 'base64'))
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function encryptLegadoToken(token: string): string | null {
  const u = utoolsAny()
  if (!u || typeof u.localEncrypt !== 'function') return null
  try {
    const enc = u.localEncrypt(token)
    if (enc === null || enc === undefined) return null
    const bytes = enc instanceof Uint8Array ? enc : new Uint8Array(enc)
    if (!bytes.length) return null
    return bytesToBase64(bytes)
  } catch {
    return null
  }
}

function decryptLegadoToken(b64: string): { ok: boolean; token: string } {
  const u = utoolsAny()
  if (!u || typeof u.localDecrypt !== 'function') return { ok: false, token: '' }
  try {
    const dec = u.localDecrypt(base64ToBytes(b64))
    const bytes = dec instanceof Uint8Array ? dec : new Uint8Array(dec)
    const token = new TextDecoder('utf-8').decode(bytes)
    return { ok: true, token }
  } catch {
    return { ok: false, token: '' }
  }
}

export interface LegadoConfigState {
  config: LegadoConfig
  encrypted: boolean
  decryptFailed: boolean
  encryptionSupported: boolean
}

/** 读取配置并说明令牌状态（加密/解密失败/不支持），供 UI 提示与迁移判断。 */
export function getLegadoConfigDetailed(): LegadoConfigState {
  const raw = readStoredLegadoRaw()
  const base = normalizeLegadoConfig(raw)
  const supported = legadoEncryptionSupported()
  const enc = typeof raw.accessTokenEnc === 'string' ? raw.accessTokenEnc.trim() : ''
  if (enc) {
    const dec = decryptLegadoToken(enc)
    if (dec.ok) {
      return { config: { ...base, accessToken: dec.token }, encrypted: true, decryptFailed: false, encryptionSupported: supported }
    }
    return { config: { ...base, accessToken: '' }, encrypted: true, decryptFailed: true, encryptionSupported: supported }
  }
  return { config: base, encrypted: false, decryptFailed: false, encryptionSupported: supported }
}

export function getLegadoConfig(): LegadoConfig {
  try {
    return getLegadoConfigDetailed().config
  } catch {
    return { ...DEFAULT_LEGADO_CONFIG }
  }
}

export interface SaveLegadoOptions {
  /** 明确清除已保存令牌（保留其它配置） */
  clearToken?: boolean
}

/**
 * 保存 Legado 配置：合并现有 → 规整 → 写 `settings/legado`。
 * 有 localEncrypt/localDecrypt 时只写 accessTokenEnc（不写明文）；旧版无加密 API 才回退明文。
 * 换机解密失败且用户没输入新令牌时保留原密文（不因改 URL 而擦除）；加密失败抛错不写半截。
 */
export function saveLegadoConfig(patch: Partial<LegadoConfig>, options: SaveLegadoOptions = {}): LegadoConfig {
  const raw = readStoredLegadoRaw()
  const before = getLegadoConfigDetailed()
  const merged = normalizeLegadoConfig({ ...before.config, ...patch })
  const supported = before.encryptionSupported
  const hadEnc = typeof raw.accessTokenEnc === 'string' && !!raw.accessTokenEnc.trim()
  const incomingToken = typeof patch.accessToken === 'string' ? patch.accessToken.trim() : merged.accessToken.trim()

  const nextStored: Record<string, any> = {
    open: merged.open,
    showIcon: merged.showIcon,
    type: merged.type,
    url: merged.url,
  }
  let savedToken = ''

  if (options.clearToken) {
    savedToken = ''
  } else if (!incomingToken) {
    if (hadEnc && before.decryptFailed) {
      // 保留无法在本机解密的密文，等用户重新输入后再替换
      nextStored.accessTokenEnc = String(raw.accessTokenEnc)
      savedToken = ''
    } else {
      savedToken = ''
    }
  } else if (supported) {
    const enc = encryptLegadoToken(incomingToken)
    if (!enc) throw new Error('本地加密失败，访问令牌未保存')
    const verify = decryptLegadoToken(enc)
    if (!verify.ok || verify.token !== incomingToken) throw new Error('本地加密校验失败，访问令牌未保存')
    nextStored.accessTokenEnc = enc
    savedToken = incomingToken
  } else {
    // 旧版 uTools 无本地加密：保持旧行为（明文），UI 会提示
    nextStored.accessToken = incomingToken
    savedToken = incomingToken
  }

  try {
    utoolsAny()?.dbStorage?.setItem?.(LEGADO_CONFIG_KEY, nextStored)
  } catch (e) {
    console.error('保存 Legado 配置失败:', e)
  }
  const out = normalizeLegadoConfig({ ...merged, accessToken: savedToken })
  out.accessToken = savedToken
  return out
}

/** 显式清除保存的访问令牌（加密/明文都删，保留 URL/开关等）。 */
export function clearLegadoAccessToken(): LegadoConfig {
  const raw = readStoredLegadoRaw()
  const base = normalizeLegadoConfig(raw)
  const next: Record<string, any> = {
    open: base.open,
    showIcon: base.showIcon,
    type: base.type,
    url: base.url,
  }
  try {
    utoolsAny()?.dbStorage?.setItem?.(LEGADO_CONFIG_KEY, next)
  } catch (e) {
    console.error('清除 Legado 令牌失败:', e)
  }
  return { ...base, accessToken: '' }
}

export interface LegadoSecretMigrationResult {
  status: 'migrated' | 'none' | 'unsupported' | 'failed'
}

/**
 * 老明文令牌迁移：先加密 → 解密校验与原值一致 → 才写回不含明文的存储。
 * 任一失败保持原明文不动；无加密 API 返回 unsupported；已有密文返回 none。
 */
export function migrateLegadoSecret(): LegadoSecretMigrationResult {
  const raw = readStoredLegadoRaw()
  const plain = typeof raw.accessToken === 'string' ? raw.accessToken.trim() : ''
  const hadEnc = typeof raw.accessTokenEnc === 'string' && !!raw.accessTokenEnc.trim()
  if (hadEnc || !plain) return { status: 'none' }
  if (!legadoEncryptionSupported()) return { status: 'unsupported' }
  const enc = encryptLegadoToken(plain)
  if (!enc) return { status: 'failed' }
  const verify = decryptLegadoToken(enc)
  if (!verify.ok || verify.token !== plain) return { status: 'failed' }
  const next: Record<string, any> = { ...raw, accessTokenEnc: enc }
  delete next.accessToken
  try {
    utoolsAny()?.dbStorage?.setItem?.(LEGADO_CONFIG_KEY, next)
    return { status: 'migrated' }
  } catch {
    return { status: 'failed' }
  }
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
