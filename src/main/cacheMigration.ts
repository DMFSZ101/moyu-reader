// 旧同步缓存键 → 本地缓存目录的一次性/持续兼容迁移（启动时调用）。
// 原则：只删「已写入本地并读回校验成功」的旧键；任何失败都保留旧键；不碰用户数据/附件。
import {
  isLegacyRebuildableCacheKey,
  parseLegacyCacheKey,
  type CacheNamespace,
  type CacheRef,
} from '../shared/cache-keys'

export const CACHE_MIGRATION_KEY = 'ui/cache-migration'

export interface CacheMigrationResult {
  supported: boolean
  migrated: number
  failed: number
  skipped: number
  errors: string[]
}

function getUtools(): any {
  try {
    return (globalThis as any).window?.utools ?? null
  } catch {
    return null
  }
}

function getApi(): any {
  try {
    return (globalThis as any).window?.api ?? null
  } catch {
    return null
  }
}

function cacheAvailable(): boolean {
  const a = getApi()
  return !!(a && typeof a.cacheGet === 'function' && typeof a.cacheSet === 'function' && typeof a.cacheRemove === 'function')
}

interface Candidate {
  legacyKey: string
  ref: CacheRef
  raw: string
  docValue?: unknown
}

function toRawString(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v)
  } catch {
    return null
  }
}

/** 收集候选旧缓存键（枚举 reader/ docs + 三个固定 ui 缓存）。 */
export function collectLegacyCacheCandidates(): Candidate[] {
  const u = getUtools()
  const ds = u?.dbStorage
  if (!ds || typeof ds.getItem !== 'function') return []
  const out: Candidate[] = []
  const seen = new Set<string>()
  const push = (legacyKey: string, docValue?: unknown): void => {
    if (seen.has(legacyKey) || !isLegacyRebuildableCacheKey(legacyKey)) return
    const ref = parseLegacyCacheKey(legacyKey)
    if (!ref) return
    let rawVal: unknown
    try {
      rawVal = ds.getItem(legacyKey)
    } catch {
      rawVal = undefined
    }
    if ((rawVal === undefined || rawVal === null) && docValue !== undefined) rawVal = docValue
    const raw = toRawString(rawVal)
    if (raw === null || raw === '') return // 空/无法序列化：跳过，不删旧键
    seen.add(legacyKey)
    out.push({ legacyKey, ref, raw, docValue })
  }

  const fixed = ['ui/ai-cache', 'ui/daily-recommend', 'ui/ai-update-cache']
  for (const k of fixed) push(k)

  try {
    const docs = (u?.db?.allDocs?.('reader/') as any[]) || []
    for (const d of docs) {
      const id = String(d?._id ?? d?.id ?? '')
      if (!id || !isLegacyRebuildableCacheKey(id)) continue
      push(id, d?.value)
    }
  } catch {
    /* 枚举失败时至少迁移固定 ui 键 */
  }
  return out
}

function verifyLocal(a: any, ref: CacheRef, raw: string): boolean {
  try {
    const got = a.cacheGet(ref.ns, ref.key)
    if (typeof got !== 'string') return false
    return got === raw
  } catch {
    return false
  }
}

/**
 * 执行迁移。batch 以一本书为原子单元：index 与本次发现的全部 entry 都校验成功才删除旧键；
 * 其它缓存逐键校验删除。失败不写成功标记；旧键保留供回退/下次重试。
 */
export function migrateLegacyCaches(now: number = Date.now()): CacheMigrationResult {
  const result: CacheMigrationResult = { supported: false, migrated: 0, failed: 0, skipped: 0, errors: [] }
  if (!cacheAvailable()) return result
  result.supported = true
  const u = getUtools()
  const ds = u?.dbStorage
  const a = getApi()
  if (!ds || typeof ds.removeItem !== 'function') {
    result.supported = false
    return result
  }

  let candidates: Candidate[] = []
  try {
    candidates = collectLegacyCacheCandidates()
  } catch (e: any) {
    result.errors.push(String(e?.message || e || '枚举旧缓存失败'))
    return result
  }

  const notifyDelete = (legacyKey: string): boolean => {
    try {
      ds.removeItem(legacyKey)
      return true
    } catch (e: any) {
      result.errors.push(`${legacyKey}: ${String(e?.message || e || '删除旧键失败')}`)
      return false
    }
  }

  // 1) batch 按书分组
  const batchGroups = new Map<string, Candidate[]>()
  const singles: Candidate[] = []
  for (const c of candidates) {
    if (c.ref.ns === 'batch') {
      const m = c.ref.key.match(/^(.*):(index|\d+)$/)
      const bookId = m ? m[1] : c.ref.key
      const list = batchGroups.get(bookId) || []
      list.push(c)
      batchGroups.set(bookId, list)
    } else {
      singles.push(c)
    }
  }

  const processGroup = (group: Candidate[]): void => {
    let ok = true
    for (const c of group) {
      try {
        const existing = a.cacheGet(c.ref.ns, c.ref.key)
        if (existing === null || existing === undefined) {
          if (a.cacheSet(c.ref.ns, c.ref.key, c.raw) !== true) {
            ok = false
            result.errors.push(`${c.legacyKey}: 写入本地缓存失败`)
            break
          }
        }
        // 无论本次写入还是本地已有，都要求本地读回一致（本地不同的旧值视为本地优先，可删旧键）
        if (!verifyLocal(a, c.ref, c.raw)) {
          // 本地已有不同版本（例如已重新抓取）：本地优先，不需要旧值
          try {
            const nowLocal = a.cacheGet(c.ref.ns, c.ref.key)
            if (typeof nowLocal === 'string' && nowLocal.length > 0) continue
          } catch {
            /* ignore */
          }
          ok = false
          result.errors.push(`${c.legacyKey}: 本地读回校验失败`)
          break
        }
      } catch (e: any) {
        ok = false
        result.errors.push(`${c.legacyKey}: ${String(e?.message || e || '迁移失败')}`)
        break
      }
    }
    if (!ok) {
      result.failed += group.length
      return
    }
    let removedAll = true
    for (const c of group) {
      if (notifyDelete(c.legacyKey)) result.migrated++
      else {
        removedAll = false
        result.failed++
      }
    }
    if (!removedAll) {
      /* 删除失败的旧键会在下次重试 */
    }
  }

  for (const group of batchGroups.values()) processGroup(group)

  // 2) 单键缓存
  for (const c of singles) {
    try {
      const existing = a.cacheGet(c.ref.ns, c.ref.key)
      if (existing === null || existing === undefined) {
        if (a.cacheSet(c.ref.ns, c.ref.key, c.raw) !== true) {
          result.failed++
          result.errors.push(`${c.legacyKey}: 写入本地缓存失败`)
          continue
        }
        if (!verifyLocal(a, c.ref, c.raw)) {
          result.failed++
          result.errors.push(`${c.legacyKey}: 本地读回校验失败`)
          continue
        }
      } else if (existing !== c.raw) {
        // 本地已有更新值：本地优先，可删旧键
        result.skipped++
      }
      if (notifyDelete(c.legacyKey)) result.migrated++
      else result.failed++
    } catch (e: any) {
      result.failed++
      result.errors.push(`${c.legacyKey}: ${String(e?.message || e || '迁移失败')}`)
    }
  }

  // 3) 仅全部成功时记录迁移元信息（一次性小写入，不参与周期写）
  if (result.failed === 0) {
    try {
      const prev = ds.getItem?.(CACHE_MIGRATION_KEY)
      if (result.migrated > 0 || !prev) {
        ds.setItem?.(CACHE_MIGRATION_KEY, {
          version: 1,
          at: now,
          migrated: result.migrated,
        })
      }
    } catch {
      /* 元信息写失败不影响迁移结果 */
    }
  }
  return result
}

/** 测试/诊断用：当前是否还有旧缓存键。 */
export function countLegacyCacheCandidates(): number {
  return collectLegacyCacheCandidates().length
}

export function cacheNamespaceLabel(ns: CacheNamespace): string {
  return { batch: '批量章节', menu: '目录', online: '在线章节', ai: 'AI 结果', daily: '每日推荐', brief: '新章速览' }[ns] || ns
}
