// 本地缓存目录读写（preload / 工具 / 单测共用）。
// 安全边界：调用方只能给白名单 namespace + 逻辑 key；根目录固定为插件本地数据目录；
// 路径里的目录名/文件名都不是调用方输入（key 经 sha256 变成十六进制文件名），因此没有路径穿越面。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CACHE_NAMESPACES, isCacheNamespace, type CacheNamespace } from '../src/shared/cache-keys'

export const CACHE_MAX_KEY_CHARS = 512
export const CACHE_MAX_VALUE_BYTES = 64 * 1024 * 1024

export interface CacheNamespaceStats {
  files: number
  bytes: number
}

export interface LocalCacheStats {
  supported: boolean
  files: number
  bytes: number
  namespaces: Record<string, CacheNamespaceStats>
}

export interface LocalCacheClearResult {
  supported: boolean
  removed: number
  bytes: number
  error?: string
}

export interface LocalCache {
  get(ns: unknown, key: unknown): string | null
  set(ns: unknown, key: unknown, raw: unknown): boolean
  remove(ns: unknown, key: unknown): boolean
  stats(): LocalCacheStats
  clear(ns?: unknown): LocalCacheClearResult
}

function keyHash(key: unknown): string | null {
  if (typeof key !== 'string') return null
  if (!key || key.length > CACHE_MAX_KEY_CHARS) return null
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

/** 固定根目录下的缓存工厂（根只来自调用方传入的可信目录或 uTools 本地数据目录）。 */
export function createLocalCache(rootInput: string): LocalCache {
  const root = String(rootInput || '')
  const base = root ? join(root, 'cache', 'v1') : ''

  function fileOf(ns: unknown, key: unknown): string | null {
    if (!base || !isCacheNamespace(ns)) return null
    const hash = keyHash(key)
    if (!hash) return null
    return join(base, ns, hash + '.json')
  }

  function dirOf(ns: CacheNamespace): string {
    return join(base, ns)
  }

  function get(ns: unknown, key: unknown): string | null {
    const file = fileOf(ns, key)
    if (!file) return null
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  }

  function set(ns: unknown, key: unknown, raw: unknown): boolean {
    const file = fileOf(ns, key)
    if (!file || typeof raw !== 'string') return false
    if (Buffer.byteLength(raw, 'utf8') > CACHE_MAX_VALUE_BYTES) return false
    const dir = dirOf(ns as CacheNamespace)
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(tmp, raw, 'utf8')
      renameSync(tmp, file)
      return true
    } catch {
      try {
        if (existsSync(tmp)) rmSync(tmp, { force: true })
      } catch {
        /* ignore */
      }
      return false
    }
  }

  function remove(ns: unknown, key: unknown): boolean {
    const file = fileOf(ns, key)
    if (!file) return false
    try {
      rmSync(file, { force: true })
      return true
    } catch {
      return false
    }
  }

  function listFiles(ns: CacheNamespace): Array<{ path: string; size: number }> {
    const dir = dirOf(ns)
    const out: Array<{ path: string; size: number }> = []
    try {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.json')) continue
        const p = join(dir, ent.name)
        try {
          out.push({ path: p, size: statSync(p).size })
        } catch {
          /* 并发删除/损坏文件忽略 */
        }
      }
    } catch {
      /* 目录不存在视为空 */
    }
    return out
  }

  function stats(): LocalCacheStats {
    const namespaces: Record<string, CacheNamespaceStats> = {}
    let files = 0
    let bytes = 0
    for (const ns of CACHE_NAMESPACES) {
      const list = listFiles(ns)
      const nsBytes = list.reduce((s, f) => s + f.size, 0)
      namespaces[ns] = { files: list.length, bytes: nsBytes }
      files += list.length
      bytes += nsBytes
    }
    return { supported: !!base, files, bytes, namespaces }
  }

  function clear(ns?: unknown): LocalCacheClearResult {
    if (!base) return { supported: false, removed: 0, bytes: 0 }
    let targets: CacheNamespace[]
    if (ns === undefined) targets = [...CACHE_NAMESPACES]
    else if (isCacheNamespace(ns)) targets = [ns]
    else return { supported: true, removed: 0, bytes: 0, error: '无效的缓存分类' }
    let removed = 0
    let bytes = 0
    let error = ''
    for (const name of targets) {
      for (const f of listFiles(name)) {
        try {
          rmSync(f.path, { force: true })
          removed++
          bytes += f.size
        } catch (e: any) {
          if (!error) error = String(e?.message || e || '清理失败')
        }
      }
    }
    return error ? { supported: true, removed, bytes, error } : { supported: true, removed, bytes }
  }

  return { get, set, remove, stats, clear }
}

/** 动态根目录（每次取，测试可切换 utools mock 不影响其它用例）。 */
export function localCacheFromRoot(getRoot: () => string | undefined): LocalCache {
  let lastRoot = ''
  let cached: LocalCache | null = null
  const active = (): LocalCache | null => {
    let root = ''
    try {
      root = String(getRoot() || '')
    } catch {
      root = ''
    }
    if (!root) return null
    if (!cached || lastRoot !== root) {
      lastRoot = root
      cached = createLocalCache(root)
    }
    return cached
  }
  return {
    get: (ns, key) => active()?.get(ns, key) ?? null,
    set: (ns, key, raw) => active()?.set(ns, key, raw) ?? false,
    remove: (ns, key) => active()?.remove(ns, key) ?? false,
    stats: () => active()?.stats() ?? { supported: false, files: 0, bytes: 0, namespaces: {} },
    clear: (ns) => active()?.clear(ns) ?? { supported: false, removed: 0, bytes: 0 },
  }
}
