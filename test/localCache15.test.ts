import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalCache, CACHE_MAX_VALUE_BYTES } from '../node/local-cache'
import {
  aiCacheRef,
  batchEntryRef,
  batchIndexRef,
  menuRef,
  onlineRef,
} from '../src/shared/cache-keys'

const temps: string[] = []
function tempRoot(): string {
  const d = mkdtempSync(join(tmpdir(), 'moyu-cache-'))
  temps.push(d)
  return d
}
afterEach(() => {
  while (temps.length) {
    const d = temps.pop() as string
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

describe('node/local-cache: file-backed cache API', () => {
  it('round-trips JSON strings inside the whitelisted namespace and not dbStorage', () => {
    const root = tempRoot()
    const cache = createLocalCache(root)
    expect(cache.set('batch', 'b1:0', '{"index":0,"content":"正文"}')).toBe(true)
    expect(cache.get('batch', 'b1:0')).toBe('{"index":0,"content":"正文"}')
    const dir = join(root, 'cache', 'v1', 'batch')
    expect(readdirSync(dir)).toHaveLength(1)
    expect(cache.stats()).toMatchObject({ supported: true, files: 1 })
    expect(cache.stats().bytes).toBeGreaterThan(0)
    expect(cache.remove('batch', 'b1:0')).toBe(true)
    expect(cache.get('batch', 'b1:0')).toBeNull()
  })

  it('rejects unknown namespaces, path-like keys are hashed (no path traversal), oversize values', () => {
    const root = tempRoot()
    const cache = createLocalCache(root)
    expect(cache.set('..', 'x', '1')).toBe(false)
    expect(cache.set('batch', '../../outside', '1')).toBe(true)
    expect(existsSync(join(root, 'outside.json'))).toBe(false)
    expect(cache.get('batch', '../../outside')).toBe('1')
    for (const ns of ['batch', 'menu', 'online', 'ai', 'daily', 'brief']) {
      expect(cache.stats().namespaces[ns]).toBeDefined()
    }
    const huge = 'x'.repeat(CACHE_MAX_VALUE_BYTES + 1)
    expect(cache.set('ai', 'main', huge)).toBe(false)
    expect(cache.get('ai', 'main')).toBeNull()
    expect(cache.set('ai', 'main', 123 as any)).toBe(false)
  })

  it('tolerates corrupt/nonexistent files and clears only whitelisted namespaces', () => {
    const root = tempRoot()
    const cache = createLocalCache(root)
    cache.set('menu', 'b1', '[]')
    cache.set('ai', 'main', '{}')
    expect(cache.get('menu', 'nope')).toBeNull()
    const cleared = cache.clear('menu')
    expect(cleared).toMatchObject({ supported: true, removed: 1 })
    expect(cache.get('menu', 'b1')).toBeNull()
    expect(cache.get('ai', 'main')).toBe('{}')
    const invalid = cache.clear('../evil')
    expect(invalid.error).toBeTruthy()
  })

  it('clears all namespaces and reports unsupported without a root', () => {
    const cache = createLocalCache('')
    expect(cache.set('ai', 'main', '{}')).toBe(false)
    expect(cache.get('ai', 'main')).toBeNull()
    expect(cache.stats().supported).toBe(false)
    expect(cache.clear()).toMatchObject({ supported: false, removed: 0 })
    const root = tempRoot()
    const real = createLocalCache(root)
    real.set('batch', 'a:0', '1')
    real.set('brief', 'main', '{}')
    expect(real.clear()).toMatchObject({ supported: true, removed: 2 })
  })
})

describe('renderer localCache wrapper: local API first, dbStorage fallback', () => {
  let store: Map<string, any>
  let local: ReturnType<typeof createLocalCache>
  let cacheGet: ReturnType<typeof vi.fn>
  let cacheSet: ReturnType<typeof vi.fn>
  let cacheRemove: ReturnType<typeof vi.fn>
  let cacheClear: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.resetModules()
    store = new Map()
    local = createLocalCache(tempRoot())
    cacheGet = vi.fn((ns: any, key: string) => local.get(ns, key))
    cacheSet = vi.fn((ns: any, key: string, raw: string) => local.set(ns, key, raw))
    cacheRemove = vi.fn((ns: any, key: string) => local.remove(ns, key))
    cacheClear = vi.fn((ns?: any) => local.clear(ns))
    ;(globalThis as any).window = {
      utools: {
        dbStorage: {
          getItem: (k: string) => store.get(k),
          setItem: (k: string, v: any) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        },
      },
    }
  })

  it('writes/reads via local cache when API exists and leaves dbStorage untouched', async () => {
    const mod = await import('../src/main/localCache')
    ;(globalThis as any).window.api = {
      cacheGet,
      cacheSet,
      cacheRemove,
      cacheClear,
      cacheStats: () => local.stats(),
    }
    const ref = batchIndexRef('b1')
    expect(mod.hasLocalCacheApi()).toBe(true)
    expect(mod.writeCacheText(ref, '[0,1]')).toBe(true)
    expect(mod.readCacheText(ref)).toBe('[0,1]')
    expect(store.has(ref.legacyKey)).toBe(false)
    expect(mod.getLocalCacheStats()).toMatchObject({ supported: true, files: 1 })
    expect(mod.clearLocalCache()).toMatchObject({ supported: true, removed: 1 })
  })

  it('falls back to legacy dbStorage keys (and object shape for AI/daily/brief) without cache API', async () => {
    const mod = await import('../src/main/localCache')
    ;(globalThis as any).window.api = {}
    expect(mod.hasLocalCacheApi()).toBe(false)
    const menu = menuRef('b1')
    expect(mod.writeCacheText(menu, '[]')).toBe(true)
    expect(store.get(menu.legacyKey)).toBe('[]')
    expect(mod.readCacheText(menu)).toBe('[]')
    const ai = aiCacheRef()
    expect(mod.writeCacheText(ai, '{"k":{"text":"x","at":1}}')).toBe(true)
    expect(store.get(ai.legacyKey)).toEqual({ k: { text: 'x', at: 1 } })
    expect(mod.readCacheText(ai)).toBe('{"k":{"text":"x","at":1}}')
    mod.removeCacheText(ai)
    expect(store.has(ai.legacyKey)).toBe(false)
    expect(mod.getLocalCacheStats().supported).toBe(false)
    expect(mod.clearLocalCache()).toEqual({ supported: false, removed: 0, bytes: 0 })
  })

  it('does not fall back to sync db writes if local cache write fails', async () => {
    const mod = await import('../src/main/localCache')
    ;(globalThis as any).window.api = {
      cacheGet,
      cacheSet: vi.fn(() => false),
      cacheRemove,
      cacheClear,
      cacheStats: () => local.stats(),
    }
    const ref = onlineRef('b1')
    expect(mod.writeCacheText(ref, '{}')).toBe(false)
    expect(store.has(ref.legacyKey)).toBe(false)
  })

  it('reads legacy entry when local index exists but entry missing (migration partial fallback)', async () => {
    const mod = await import('../src/main/localCache')
    ;(globalThis as any).window.api = { cacheGet, cacheSet, cacheRemove, cacheClear, cacheStats: () => local.stats() }
    const entry = batchEntryRef('b1', 2)
    store.set(entry.legacyKey, '{"index":2,"title":"旧","content":"旧正文"}')
    expect(mod.readCacheText(entry)).toContain('旧正文')
  })
})

describe('cacheMigration: legacy keys → local cache with verified deletion', () => {
  let store: Map<string, any>
  let local: ReturnType<typeof createLocalCache>
  let api: any
  let docs: string[]

  beforeEach(async () => {
    vi.resetModules()
    store = new Map()
    docs = []
    local = createLocalCache(tempRoot())
    api = {
      cacheGet: vi.fn((ns: any, key: string) => local.get(ns, key)),
      cacheSet: vi.fn((ns: any, key: string, raw: string) => local.set(ns, key, raw)),
      cacheRemove: vi.fn((ns: any, key: string) => local.remove(ns, key)),
      cacheClear: vi.fn((ns?: any) => local.clear(ns)),
    }
    ;(globalThis as any).window = {
      api,
      utools: {
        db: {
          allDocs: (prefix: string) => docs.filter((id) => id.startsWith(prefix)).map((id) => ({ _id: id, value: store.get(id) })),
        },
        dbStorage: {
          getItem: (k: string) => store.get(k),
          setItem: (k: string, v: any) => void store.set(k, v),
          removeItem: (k: string) => {
            docs = docs.filter((id) => id !== k)
            store.delete(k)
          },
        },
      },
    }
  })

  function legacy(key: string, value: any): void {
    store.set(key, value)
    docs.push(key)
  }

  it('migrates batch index/entries, menu, online, AI/daily/brief caches and cleans old keys', async () => {
    const mod = await import('../src/main/cacheMigration')
    legacy('reader/b1/batch-cache', '[0,1]')
    legacy('reader/b1/batch-cache/0', '{"index":0,"title":"一","content":"正文"}')
    legacy('reader/b1/batch-cache/1', '{"index":1,"title":"二","content":"正文2"}')
    legacy('reader/b1/menu-cache', '[{"name":"一","index":0}]')
    legacy('reader/b1/cache', '{"curChapter":0,"curContent":"x"}')
    legacy('ui/ai-cache', { k: { text: '解释', at: 1 } })
    legacy('ui/daily-recommend', { date: '2026-12-31', items: [] })
    legacy('ui/ai-update-cache', { k: { text: '速览', at: 2 } })
    legacy('reader/book/b1', { id: 'b1', name: '书' })
    legacy('settings/legado', { url: 'http://h/' })

    const res = mod.migrateLegacyCaches(1000)
    expect(res.supported).toBe(true)
    expect(res.failed).toBe(0)
    expect(res.migrated).toBe(8)

    expect(local.get('batch', 'b1:index')).toBe('[0,1]')
    expect(local.get('batch', 'b1:1')).toContain('正文2')
    expect(local.get('menu', 'b1')).toBe('[{"name":"一","index":0}]')
    expect(local.get('online', 'b1')).toContain('curContent')
    expect(local.get('ai', 'main')).toContain('解释')
    expect(local.get('daily', 'main')).toContain('2026-12-31')
    expect(local.get('brief', 'main')).toContain('速览')

    // 用户数据保留在同步库；可重建缓存旧键与新缓存文档都清理掉了
    expect(store.has('reader/book/b1')).toBe(true)
    expect(store.has('settings/legado')).toBe(true)
    expect(store.has('reader/b1/menu-cache')).toBe(false)
    expect(store.has('reader/b1/cache')).toBe(false)
    expect(store.has('ui/ai-cache')).toBe(false)
    expect(store.has('ui/cache-migration')).toBe(true)

    // 幂等：再跑一次不再迁移
    const again = mod.migrateLegacyCaches(2000)
    expect(again.migrated).toBe(0)
    expect(again.failed).toBe(0)
  })

  it('keeps ALL old batch keys when one entry fails to write (atomic book unit)', async () => {
    const mod = await import('../src/main/cacheMigration')
    legacy('reader/b2/batch-cache', '[0,1]')
    legacy('reader/b2/batch-cache/0', '{"index":0,"title":"一","content":"a"}')
    legacy('reader/b2/batch-cache/1', '{"index":1,"title":"二","content":"b"}')
    api.cacheSet.mockImplementation((ns: any, key: string, raw: string) => {
      if (ns === 'batch' && key === 'b2:1') return false
      return local.set(ns, key, raw)
    })
    const res = mod.migrateLegacyCaches(1000)
    expect(res.failed).toBeGreaterThan(0)
    expect(store.has('reader/b2/batch-cache')).toBe(true)
    expect(store.has('reader/b2/batch-cache/0')).toBe(true)
    expect(store.has('reader/b2/batch-cache/1')).toBe(true)
    expect(store.has('ui/cache-migration')).toBe(false)
  })

  it('keeps old key when local read-back verification fails', async () => {
    const mod = await import('../src/main/cacheMigration')
    legacy('reader/b3/menu-cache', '[]')
    api.cacheGet.mockReturnValue(null)
    const res = mod.migrateLegacyCaches(1000)
    expect(res.failed).toBe(1)
    expect(store.has('reader/b3/menu-cache')).toBe(true)
  })

  it('reports unsupported and touches nothing without cache API or dbStorage', async () => {
    const mod = await import('../src/main/cacheMigration')
    legacy('reader/b1/menu-cache', '[]')
    ;(globalThis as any).window.api = {}
    const res = mod.migrateLegacyCaches(1000)
    expect(res.supported).toBe(false)
    expect(store.has('reader/b1/menu-cache')).toBe(true)
    ;(globalThis as any).window.api = api
    ;(globalThis as any).window.utools.dbStorage = undefined
    const res2 = mod.migrateLegacyCaches(1000)
    expect(res2.supported).toBe(false)
  })

  it('local existing newer value wins and old key is removed; object cache JSON round-trip verifies', async () => {
    const mod = await import('../src/main/cacheMigration')
    legacy('reader/b4/cache', '{"curChapter":0,"curContent":"old"}')
    local.set('online', 'b4', '{"curChapter":0,"curContent":"new"}')
    legacy('ui/ai-update-cache', { k: { text: '速览', at: 2 } })
    const res = mod.migrateLegacyCaches(1000)
    expect(res.failed).toBe(0)
    expect(local.get('online', 'b4')).toContain('new')
    expect(store.has('reader/b4/cache')).toBe(false)
    expect(local.get('brief', 'main')).toBe(JSON.stringify({ k: { text: '速览', at: 2 } }))
    expect(store.has('ui/ai-update-cache')).toBe(false)
  })
})
