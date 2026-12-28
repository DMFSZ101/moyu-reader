// 数据备份 / 导出
//
// 备份文件是一个 JSON：{ app: 'moyu-reader-v2', version, exportedAt, docs, meta }
// docs 来自 utools.db.allDocs('reader/')（dbStorage 的键值对也以 reader/* 文档存在），
// 另外把不在 reader/ 前缀下的自有 dbStorage 键（ui/reading-stats、settings/legado ...）也收进来；
// 有 _attachments 的文档（本地书正文分块 / 封面）把附件内容按 base64 内嵌进 _attachments[].data。
//
// importBackup 校验备份格式后把 docs 写回：有 value 的走 dbStorage.setItem，有附件的走
// utools.db.postAttachment。整个过程只读只写 utools 接口，不碰网络。

import { LEGADO_SYNC_URLS_KEY } from './legadoSync'

export const BACKUP_APP = 'moyu-reader-v2'
export const BACKUP_VERSION = 1
/** utools.db.allDocs 的前缀：reader/ 是书/配置/缓存；ui/ 与 settings/ 是其它自有设置。 */
export const BACKUP_PREFIXES = ['reader/', 'ui/', 'settings/']

export interface BackupAttachment {
  content_type?: string
  /** base64 编码的附件内容 */
  data: string
  digest?: string
  length?: number
}

export interface BackupDoc {
  _id: string
  value?: unknown
  _attachments?: Record<string, BackupAttachment>
  [key: string]: unknown
}

export interface BackupFile {
  app: string
  version: number
  exportedAt: string
  docs: BackupDoc[]
  meta: { docCount: number; attachmentCount: number }
}

export interface BackupValidation {
  ok: boolean
  error?: string
  backup?: BackupFile
}

export interface ExportBackupResult {
  ok: boolean
  canceled: boolean
  path: string
  error: string
  docCount: number
  attachmentCount: number
  bytes: number
}

export interface ImportBackupResult {
  ok: boolean
  error: string
  imported: number
  attachments: number
  skipped: number
  /** 每条失败文档的详细信息（`<id>: <原因>`） */
  errors: string[]
}

/** 备份文档 id 是否允许：只接受 BACKUP_PREFIXES 下的前缀，外加单独补的 Legado 同步选书 key。 */
export function isBackupDocId(id: string): boolean {
  return id === LEGADO_SYNC_URLS_KEY || BACKUP_PREFIXES.some((p) => id.startsWith(p))
}

/* ----------------------------- base64 小工具 ----------------------------- */

function bytesOf(data: unknown): Uint8Array | null {
  if (data == null) return null
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) {
    const v = data as ArrayBufferView
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  }
  if (Array.isArray(data)) {
    try {
      return Uint8Array.from(data as number[])
    } catch {
      return null
    }
  }
  if (typeof data === 'object' && data !== null && 'data' in (data as any)) {
    return bytesOf((data as any).data)
  }
  return null
}

/** Uint8Array / ArrayBuffer / number[] / string → base64 字符串。 */
export function toBase64(data: unknown): string {
  const bytes = bytesOf(data)
  if (!bytes) return ''
  const B = (globalThis as any).Buffer
  if (B && typeof B.from === 'function') return B.from(bytes).toString('base64')
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(s)
}

/** base64 字符串 → Uint8Array（空串 → 空数组）。 */
export function fromBase64(b64: string): Uint8Array {
  const s = String(b64 || '')
  if (!s) return new Uint8Array(0)
  const B = (globalThis as any).Buffer
  if (B && typeof B.from === 'function') return new Uint8Array(B.from(s, 'base64'))
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/* ----------------------------- 纯函数：构造 / 校验 ----------------------------- */

/** 把 allDocs 的原始文档整理成可 JSON 序列化的备份文档（去掉 _rev，附件转 base64 data）。 */
function normalizeDoc(raw: unknown): { doc: BackupDoc; attachments: number } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = typeof r._id === 'string' && r._id ? r._id : ''
  if (!id) return null

  const doc: BackupDoc = { _id: id }
  for (const [k, v] of Object.entries(r)) {
    if (k === '_rev' || k === '_attachments' || k === '_id') continue
    doc[k] = v
  }
  let attachments = 0
  if (r._attachments && typeof r._attachments === 'object') {
    const out: Record<string, BackupAttachment> = {}
    for (const [name, att] of Object.entries(r._attachments as Record<string, unknown>)) {
      if (!att || typeof att !== 'object') continue
      const a = att as Record<string, unknown>
      const data = typeof a.data === 'string' ? a.data : toBase64(a.data)
      if (!data) continue
      const item: BackupAttachment = { data }
      if (typeof a.content_type === 'string') item.content_type = a.content_type
      if (typeof a.digest === 'string') item.digest = a.digest
      if (typeof a.length === 'number') item.length = a.length
      out[name] = item
      attachments++
    }
    if (Object.keys(out).length) doc._attachments = out
  }
  return { doc, attachments }
}

/** 把一组 allDocs 文档（附件已带 base64 data）整理成 BackupFile。now 用于 exportedAt。 */
export function buildBackup(docs: unknown[] = [], now: Date = new Date()): BackupFile {
  const out: BackupDoc[] = []
  const seen = new Set<string>()
  let attachmentCount = 0
  for (const raw of docs || []) {
    const n = normalizeDoc(raw)
    if (!n) continue
    if (seen.has(n.doc._id)) continue
    seen.add(n.doc._id)
    out.push(n.doc)
    attachmentCount += n.attachments
  }
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    docs: out,
    meta: { docCount: out.length, attachmentCount },
  }
}

/** 校验任意（已 JSON.parse 的）值是否为可导入的备份；返回规整后的 BackupFile。 */
export function validateBackup(raw: unknown): BackupValidation {
  let value: unknown = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return { ok: false, error: '备份不是合法的 JSON' }
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: '备份格式不正确' }
  }
  const o = value as Record<string, unknown>
  if (o.app !== BACKUP_APP) return { ok: false, error: '不是墨玉的备份文件' }
  if (typeof o.version === 'number' && o.version > BACKUP_VERSION) {
    return { ok: false, error: `备份版本过高（${o.version} > ${BACKUP_VERSION}），请升级墨玉后再导入` }
  }
  if (!Array.isArray(o.docs)) return { ok: false, error: '备份文件缺少 docs' }

  const docs: BackupDoc[] = []
  const seen = new Set<string>()
  let attachmentCount = 0
  for (const d of o.docs as unknown[]) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, error: '备份文件包含无效文档' }
    const r = d as Record<string, unknown>
    if (typeof r._id !== 'string' || !r._id) return { ok: false, error: '备份文件包含缺少 _id 的文档' }
    if (!isBackupDocId(r._id)) return { ok: false, error: `备份文件包含不允许的文档 id：${r._id}` }
    if (seen.has(r._id)) continue
    seen.add(r._id)
    const doc: BackupDoc = { _id: r._id }
    if ('value' in r) doc.value = r.value
    for (const [k, v] of Object.entries(r)) {
      if (k === '_id' || k === '_rev' || k === '_attachments' || k === 'value') continue
      doc[k] = v
    }
    if (r._attachments && typeof r._attachments === 'object') {
      const atts: Record<string, BackupAttachment> = {}
      for (const [name, att] of Object.entries(r._attachments as Record<string, unknown>)) {
        if (!att || typeof att !== 'object') continue
        const a = att as Record<string, unknown>
        if (typeof a.data !== 'string') continue
        atts[name] = {
          data: a.data,
          ...(typeof a.content_type === 'string' ? { content_type: a.content_type } : {}),
        }
        attachmentCount++
      }
      if (Object.keys(atts).length) doc._attachments = atts
    }
    docs.push(doc)
  }

  return {
    ok: true,
    backup: {
      app: BACKUP_APP,
      version: typeof o.version === 'number' ? o.version : BACKUP_VERSION,
      exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : '',
      docs,
      meta: { docCount: docs.length, attachmentCount },
    },
  }
}

/** 导出文件名：moyu-reader-backup-YYYYMMDD-HHmmss.json（本地时间）。 */
export function backupFileName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    'moyu-reader-backup-' +
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.json`
  )
}

/* ----------------------------- utools 读写 ----------------------------- */

function utoolsAny(): any {
  try {
    return (globalThis as any).window?.utools ?? null
  } catch {
    return null
  }
}

/** 从 utools.db 收集备份（allDocs 读文档 + getAttachment 读附件内容）。 */
export function collectBackup(now: Date = new Date()): BackupFile {
  const u = utoolsAny()
  const db = u?.db
  const docs: any[] = []
  const seen = new Set<string>()

  const add = (d: any) => {
    if (!d || typeof d !== 'object') return
    const id = typeof d._id === 'string' ? d._id : ''
    if (!id || seen.has(id)) return
    seen.add(id)
    docs.push(d)
  }

  try {
    for (const prefix of BACKUP_PREFIXES) {
      const list = typeof db?.allDocs === 'function' ? db.allDocs(prefix) : null
      if (Array.isArray(list)) for (const d of list) add(d)
    }
  } catch (e) {
    console.error('备份：读取 allDocs 失败', e)
  }

  // 不在上述前缀里的自有 key（原版同步选书 URL 列表）单独用 dbStorage.getItem 补上
  try {
    const extraKeys = [LEGADO_SYNC_URLS_KEY]
    const ds = u?.dbStorage
    for (const key of extraKeys) {
      if (seen.has(key)) continue
      const v = ds?.getItem?.(key)
      if (v !== undefined && v !== null) add({ _id: key, value: v })
    }
  } catch {
    /* ignore */
  }

  // 有 _attachments 的文档：用 getAttachment 把附件内容取出来 → base64 内嵌
  const withData: any[] = []
  for (const d of docs) {
    const atts = d._attachments
    if (!atts || typeof atts !== 'object') {
      withData.push(d)
      continue
    }
    const copy: Record<string, any> = { ...d, _attachments: {} }
    let attachType: unknown = null
    try {
      // 文档：getAttachmentType(id: string) → MIME 类型（不存在返回 null）
      attachType = db?.getAttachmentType?.(d._id) ?? null
    } catch (e) {
      console.error('备份：读取附件类型失败', d._id, e)
    }
    for (const [name, meta] of Object.entries(atts as Record<string, any>)) {
      let data: any = null
      try {
        // 文档：getAttachment(id: string) 只接受附件文档 id（无第二个 name 参数）
        data = db?.getAttachment?.(d._id)
      } catch (e) {
        console.error('备份：读取附件失败', d._id, e)
      }
      if (data == null) continue
      copy._attachments[name] = {
        ...(meta && typeof meta === 'object' ? { content_type: meta.content_type, digest: meta.digest, length: meta.length } : {}),
        ...(typeof attachType === 'string' && attachType ? { content_type: attachType } : {}),
        data: toBase64(data),
      }
    }
    if (Object.keys(copy._attachments).length) {
      withData.push(copy)
    } else {
      // getAttachment 全返回 null 时不能把整条文档丢掉（静默丢数据）：退回不带附件的文档
      console.error('备份：附件读取失败，已按无附件文档导出', d._id)
      const bare: Record<string, any> = { ...d }
      delete bare._attachments
      withData.push(bare)
    }
  }

  return buildBackup(withData, now)
}

export interface BackupOverview {
  docCount: number
  attachmentCount: number
  bookCount: number
  /** 估算的 JSON 大小（按值的 JSON 字符串长度，附件按 base64 的大致 4/3 倍） */
  estimatedBytes: number
}

/** 只读 allDocs 元数据的概览（不读附件内容，打开弹窗时用来显示数量）。 */
export function getBackupOverview(): BackupOverview {
  const ut = utoolsAny()
  const db = ut?.db
  const seen = new Set<string>()
  let docCount = 0
  let attachmentCount = 0
  let bookCount = 0
  let estimatedBytes = 0
  try {
    for (const prefix of BACKUP_PREFIXES) {
      const list = typeof db?.allDocs === 'function' ? db.allDocs(prefix) : null
      if (!Array.isArray(list)) continue
      for (const d of list) {
        const id = String(d?._id ?? '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        docCount++
        if (id.startsWith('reader/book/')) bookCount++
        if (d?._attachments && typeof d._attachments === 'object') {
          for (const att of Object.values(d._attachments as Record<string, any>)) {
            attachmentCount++
            estimatedBytes += Math.ceil(((Number(att?.length) || 0) * 4) / 3)
          }
        }
        try {
          estimatedBytes += JSON.stringify(d?.value ?? null).length
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  // collectBackup 还会补一个不在前缀内的自有 key（原版 Legado 同步选书 URL 列表），概览要一致
  try {
    if (!seen.has(LEGADO_SYNC_URLS_KEY)) {
      const v = ut?.dbStorage?.getItem?.(LEGADO_SYNC_URLS_KEY)
      if (v !== undefined && v !== null) {
        seen.add(LEGADO_SYNC_URLS_KEY)
        docCount++
        try {
          estimatedBytes += JSON.stringify(v).length
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  return { docCount, attachmentCount, bookCount, estimatedBytes }
}

/**
 * 导出备份：collectBackup → JSON → utools.showSaveDialog 选路径 → window.api.writeFile。
 * options.savePath 可跳过弹窗（测试/自动化用）。
 */
export async function exportBackup(options: { savePath?: string; now?: Date } = {}): Promise<ExportBackupResult> {
  const empty: ExportBackupResult = {
    ok: false,
    canceled: false,
    path: '',
    error: '',
    docCount: 0,
    attachmentCount: 0,
    bytes: 0,
  }
  let backup: BackupFile
  try {
    backup = collectBackup(options.now ?? new Date())
  } catch (e: any) {
    return { ...empty, error: '收集备份数据失败：' + String(e?.message || e) }
  }
  const text = JSON.stringify(backup)

  let savePath = options.savePath || ''
  if (!savePath) {
    try {
      const dialog = utoolsAny()?.showSaveDialog
      if (typeof dialog !== 'function') return { ...empty, error: '当前环境不支持保存对话框' }
      let picked: unknown = dialog.call(utoolsAny(), {
        title: '导出数据备份',
        defaultPath: backupFileName(options.now ?? new Date()),
        filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      })
      if (picked && typeof (picked as any).then === 'function') picked = await (picked as Promise<unknown>)
      savePath = typeof picked === 'string' ? picked : ''
    } catch (e: any) {
      return { ...empty, error: '选择保存路径失败：' + String(e?.message || e) }
    }
  }
  if (!savePath) return { ...empty, canceled: true }

  let ok = false
  try {
    const writeFile = (globalThis as any).window?.api?.writeFile
    if (typeof writeFile === 'function') ok = !!writeFile(savePath, text)
  } catch (e: any) {
    return { ...empty, error: '写入备份文件失败：' + String(e?.message || e) }
  }
  if (!ok) return { ...empty, error: '写入备份文件失败', path: savePath }

  return {
    ok: true,
    canceled: false,
    path: savePath,
    error: '',
    docCount: backup.meta.docCount,
    attachmentCount: backup.meta.attachmentCount,
    bytes: new TextEncoder().encode(text).length,
  }
}

/** uTools DbResult 是否失败：null/undefined/非对象也算失败（同 importer writeAttachment），ok === false 或 error 为真。 */
function dbResultFailed(res: unknown): boolean {
  if (!res || typeof res !== 'object') return true
  return (res as any).ok === false || !!(res as any).error
}

function dbResultText(res: any): string {
  return String(res?.message || res?.name || '未知错误')
}

/**
 * 导入备份（传入备份文本或已解析的 BackupFile）：校验 → 逐文档写回 utools 存储。
 * - 有 value 的文档 → utools.dbStorage.setItem(_id, value)
 * - 有 _attachments 的文档 → 先 db.remove 旧文档再 db.postAttachment（uTools 附件只能创建不能更新）
 * - 其它文档 → utools.db.put(doc)
 */
export function importBackup(input: unknown): ImportBackupResult {
  const v = validateBackup(input)
  const failed: ImportBackupResult = {
    ok: false,
    error: v.error || '备份格式不正确',
    imported: 0,
    attachments: 0,
    skipped: 0,
    errors: [],
  }
  if (!v.ok || !v.backup) return failed

  const u = utoolsAny()
  const ds = u?.dbStorage
  const db = u?.db
  let imported = 0
  let attachments = 0
  let skipped = 0
  const errors: string[] = []

  for (const doc of v.backup.docs) {
    try {
      const atts = doc._attachments ? Object.entries(doc._attachments) : []

      if (atts.length) {
        if (typeof db?.postAttachment !== 'function') throw new Error('utools.db.postAttachment 不可用')
        if (typeof db?.remove !== 'function') throw new Error('utools.db.remove 不可用')
        // uTools 的附件只能创建不能更新：覆盖已有文档前先删掉旧文档（含旧附件）再重建
        const hasGet = typeof db?.get === 'function'
        const existing = hasGet ? db.get(doc._id) : undefined
        if (!hasGet || existing) {
          const rm = db.remove(doc._id)
          if (dbResultFailed(rm)) throw new Error('删除旧文档失败：' + dbResultText(rm))
        }
        if ('value' in doc) {
          if (typeof ds?.setItem !== 'function') throw new Error('utools.dbStorage 不可用')
          ds.setItem(doc._id, doc.value)
        }
        for (const [name, att] of atts) {
          const res = db.postAttachment(doc._id, fromBase64(att.data), att.content_type || 'text/plain')
          if (dbResultFailed(res)) throw new Error(`postAttachment(${name}) 失败：${dbResultText(res)}`)
          attachments++
        }
        imported++
        continue
      }

      let wrote = false
      if ('value' in doc) {
        if (typeof ds?.setItem !== 'function') throw new Error('utools.dbStorage 不可用')
        ds.setItem(doc._id, doc.value)
        wrote = true
      }
      if (!wrote) {
        if (typeof db?.put !== 'function') {
          skipped++
          continue
        }
        const { _attachments: _a, ...rest } = doc
        const res = db.put(rest)
        if (dbResultFailed(res)) throw new Error('utools.db.put 失败：' + dbResultText(res))
        wrote = true
      }
      if (wrote) imported++
    } catch (e: any) {
      errors.push(doc._id + ':' + String(e?.message || e))
      skipped++
    }
  }

  return {
    ok: errors.length === 0,
    error: errors.length ? `有 ${errors.length} 条文档导入失败` : '',
    imported,
    attachments,
    skipped,
    errors,
  }
}

/* ----------------------------- 清空本地数据 ----------------------------- */

export interface ClearLocalDataResult {
  ok: boolean
  removed: number
  error: string
}

/**
 * 清空墨玉阅读在本机 uTools 存储里的全部数据（书架/阅读进度/设置/书源/缓存/统计；含附件）。
 * 与「导出备份」配对：迁移或退役时用。删除不可恢复——调用方必须先让用户确认。
 */
export function clearAllLocalData(): ClearLocalDataResult {
  const u = utoolsAny()
  const db = u?.db
  const ds = u?.dbStorage
  const ids = new Set<string>()
  try {
    for (const prefix of BACKUP_PREFIXES) {
      const list = typeof db?.allDocs === 'function' ? db.allDocs(prefix) : null
      if (Array.isArray(list)) for (const d of list) if (d?._id) ids.add(String(d._id))
    }
    if (typeof ds?.getItem === 'function' && ds.getItem(LEGADO_SYNC_URLS_KEY) != null) ids.add(LEGADO_SYNC_URLS_KEY)
  } catch (e: any) {
    return { ok: false, removed: 0, error: String(e?.message || e) }
  }
  let removed = 0
  const errors: string[] = []
  for (const id of ids) {
    try {
      if (typeof db?.remove === 'function') db.remove(id)
      if (typeof ds?.removeItem === 'function') ds.removeItem(id)
      removed++
    } catch (e: any) {
      errors.push(id + ': ' + String(e?.message || e))
    }
  }
  return { ok: errors.length === 0, removed, error: errors.length ? errors.join('; ') : '' }
}