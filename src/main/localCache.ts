// 渲染层缓存访问封装：优先本地缓存目录（window.api.cache*），缺失/失败回退旧 dbStorage 键。
// 旧测试只 mock dbStorage 时继续走回退；新测试 mock cache* 时验证本地路径。
import { isCacheNamespace, type CacheNamespace, type CacheRef } from '../shared/cache-keys'

function ds(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

function api(): any {
  try {
    return (globalThis as any).window?.api ?? null
  } catch {
    return null
  }
}

/** 动态探测（不缓存结果，避免测试/环境切换串扰）。 */
export function hasLocalCacheApi(): boolean {
  const a = api()
  return !!(a && typeof a.cacheGet === 'function' && typeof a.cacheSet === 'function' && typeof a.cacheRemove === 'function')
}

function legacyGet(ref: CacheRef): string | null {
  try {
    const raw = ds()?.getItem?.(ref.legacyKey)
    if (raw === null || raw === undefined) return null
    return typeof raw === 'string' ? raw : JSON.stringify(raw)
  } catch {
    return null
  }
}

function legacySet(ref: CacheRef, raw: string): boolean {
  try {
    const s = ds()
    if (!s || typeof s.setItem !== 'function') return false
    // 旧版这三类缓存以对象形态存 dbStorage（旧测试/旧备份契约）；无本地 API 时保持旧形态。
    if (ref.ns === 'ai' || ref.ns === 'daily' || ref.ns === 'brief') {
      try {
        s.setItem(ref.legacyKey, JSON.parse(raw))
        return true
      } catch {
        /* 非法 JSON 退回字符串 */
      }
    }
    s.setItem(ref.legacyKey, raw)
    return true
  } catch {
    return false
  }
}

function legacyRemove(ref: CacheRef): boolean {
  try {
    const s = ds()
    if (!s || typeof s.removeItem !== 'function') return false
    s.removeItem(ref.legacyKey)
    return true
  } catch {
    return false
  }
}

/** 读缓存：本地优先；本地缺失时回退旧同步键（迁移途中/失败/旧版 uTools）。 */
export function readCacheText(ref: CacheRef): string | null {
  const a = api()
  if (hasLocalCacheApi()) {
    try {
      const v = a.cacheGet(ref.ns, ref.key)
      if (typeof v === 'string') return v
    } catch {
      /* 读取异常走回退 */
    }
  }
  return legacyGet(ref)
}

/** 写缓存：本地 API 可用时只写本地（失败返回 false，不把缓存写回同步库）；否则写旧键。 */
export function writeCacheText(ref: CacheRef, raw: string): boolean {
  const a = api()
  if (hasLocalCacheApi()) {
    try {
      return a.cacheSet(ref.ns, ref.key, raw) === true
    } catch {
      return false
    }
  }
  return legacySet(ref, raw)
}

/** 删缓存：本地与旧键都清（清掉迁移残留）；返回是否至少删了一处。 */
export function removeCacheText(ref: CacheRef): boolean {
  let removed = false
  const a = api()
  if (hasLocalCacheApi()) {
    try {
      if (a.cacheRemove(ref.ns, ref.key) === true) removed = true
    } catch {
      /* ignore */
    }
  }
  if (legacyRemove(ref)) removed = true
  return removed
}

export interface LocalCacheStatsView {
  supported: boolean
  files: number
  bytes: number
  namespaces: Record<string, { files: number; bytes: number }>
}

export function getLocalCacheStats(): LocalCacheStatsView {
  const a = api()
  if (a && typeof a.cacheStats === 'function') {
    try {
      const s = a.cacheStats()
      if (s && typeof s === 'object') {
        return {
          supported: s.supported !== false,
          files: Number(s.files) || 0,
          bytes: Number(s.bytes) || 0,
          namespaces: s.namespaces && typeof s.namespaces === 'object' ? s.namespaces : {},
        }
      }
    } catch {
      /* ignore */
    }
  }
  return { supported: false, files: 0, bytes: 0, namespaces: {} }
}

/** 清空本地缓存目录（所有白名单 namespace）。旧版无 API 时返回不支持。 */
export function clearLocalCache(ns?: CacheNamespace): { supported: boolean; removed: number; bytes: number; error?: string } {
  const a = api()
  if (!a || typeof a.cacheClear !== 'function') return { supported: false, removed: 0, bytes: 0 }
  if (ns !== undefined && !isCacheNamespace(ns)) return { supported: true, removed: 0, bytes: 0, error: '无效的缓存分类' }
  try {
    const r = ns === undefined ? a.cacheClear() : a.cacheClear(ns)
    return {
      supported: true,
      removed: Number(r?.removed) || 0,
      bytes: Number(r?.bytes) || 0,
      ...(r?.error ? { error: String(r.error) } : {}),
    }
  } catch (e: any) {
    return { supported: true, removed: 0, bytes: 0, error: String(e?.message || e || '清理失败') }
  }
}
