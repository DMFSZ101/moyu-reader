// 可重建缓存的统一逻辑键映射（渲染层 / preload / 迁移 / AI 工具共用纯函数）。
// 本地缓存文件路径由 preload 用 sha256(key) 计算，本文件不涉及文件系统。
export type CacheNamespace = 'batch' | 'menu' | 'online' | 'ai' | 'daily' | 'brief'

export const CACHE_NAMESPACES: readonly CacheNamespace[] = ['batch', 'menu', 'online', 'ai', 'daily', 'brief']

export function isCacheNamespace(v: unknown): v is CacheNamespace {
  return typeof v === 'string' && (CACHE_NAMESPACES as readonly string[]).includes(v)
}

export interface CacheRef {
  ns: CacheNamespace
  key: string
  /** 1.4.0 及以前使用的同步库键；用于迁移与 API 缺失回退 */
  legacyKey: string
}

export function batchIndexRef(bookId: string): CacheRef {
  const id = String(bookId ?? '')
  return { ns: 'batch', key: `${id}:index`, legacyKey: `reader/${id}/batch-cache` }
}

export function batchEntryRef(bookId: string, index: number): CacheRef {
  const id = String(bookId ?? '')
  return { ns: 'batch', key: `${id}:${Math.floor(Number(index) || 0)}`, legacyKey: `reader/${id}/batch-cache/${Math.floor(Number(index) || 0)}` }
}

export function menuRef(bookId: string): CacheRef {
  const id = String(bookId ?? '')
  return { ns: 'menu', key: id, legacyKey: `reader/${id}/menu-cache` }
}

export function onlineRef(bookId: string): CacheRef {
  const id = String(bookId ?? '')
  return { ns: 'online', key: id, legacyKey: `reader/${id}/cache` }
}

export function aiCacheRef(): CacheRef {
  return { ns: 'ai', key: 'main', legacyKey: 'ui/ai-cache' }
}

export function dailyCacheRef(): CacheRef {
  return { ns: 'daily', key: 'main', legacyKey: 'ui/daily-recommend' }
}

export function briefCacheRef(): CacheRef {
  return { ns: 'brief', key: 'main', legacyKey: 'ui/ai-update-cache' }
}

/** 逻辑缓存引用 → 1.4.0 旧同步键（AI 工具/preload 读回退用）。 */
export function legacyKeyFor(ns: CacheNamespace, key: string): string | null {
  const k = String(key ?? '')
  if (ns === 'ai') return 'ui/ai-cache'
  if (ns === 'daily') return 'ui/daily-recommend'
  if (ns === 'brief') return 'ui/ai-update-cache'
  if (ns === 'menu') return k ? `reader/${k}/menu-cache` : null
  if (ns === 'online') return k ? `reader/${k}/cache` : null
  if (ns === 'batch') {
    const m = k.match(/^(.*):(index|\d+)$/)
    if (!m) return null
    return m[2] === 'index' ? `reader/${m[1]}/batch-cache` : `reader/${m[1]}/batch-cache/${m[2]}`
  }
  return null
}

/** 旧同步键 → 逻辑缓存引用；不是可迁移缓存返回 null。 */
export function parseLegacyCacheKey(legacyKey: string): CacheRef | null {
  const k = String(legacyKey ?? '')
  if (!k) return null
  if (k === 'ui/ai-cache') return aiCacheRef()
  if (k === 'ui/daily-recommend') return dailyCacheRef()
  if (k === 'ui/ai-update-cache') return briefCacheRef()
  let m = k.match(/^reader\/(.+)\/batch-cache\/(\d+)$/)
  if (m) return batchEntryRef(m[1], Number(m[2]))
  m = k.match(/^reader\/(.+)\/batch-cache$/)
  if (m) return batchIndexRef(m[1])
  m = k.match(/^reader\/(.+)\/menu-cache$/)
  if (m) return menuRef(m[1])
  m = k.match(/^reader\/(.+)\/cache$/)
  if (m) return onlineRef(m[1])
  return null
}

/** 是否是「可重建缓存」旧键（备份排除 & 迁移枚举共用）。 */
export function isLegacyRebuildableCacheKey(legacyKey: string): boolean {
  return parseLegacyCacheKey(legacyKey) !== null
}
