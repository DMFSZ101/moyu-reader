// v11「更多 → 清理缓存」：清在线书缓存（目录 / 正文）、章节目录缓存、批量缓存 + 内存目录缓存。
// 只清缓存，不动书、进度或设置；返回清掉的条目数（供 toast 文案用）。
import type { Book } from '../shared/types'
import { clearBatchCache } from './batchCache'
import { menuCacheKey } from './chapters'
import { onlineCacheKey } from './readerOnline'

function dbStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

export function clearShelfCaches(books: Book[]): number {
  let n = 0
  for (const b of books) {
    try {
      n += clearBatchCache(b.id)
    } catch {
      /* ignore */
    }
    try {
      const ds = dbStorage()
      if (ds) {
        const cacheKey = onlineCacheKey(b.id)
        const menuKey = menuCacheKey(b.id)
        if (ds.getItem(cacheKey) != null) {
          ds.removeItem(cacheKey)
          n++
        }
        if (ds.getItem(menuKey) != null) {
          ds.removeItem(menuKey)
          n++
        }
      }
    } catch {
      /* ignore */
    }
  }
  try {
    const api = (globalThis as any).window?.api
    if (typeof api?.clearMenuCache === 'function') api.clearMenuCache()
  } catch {
    /* ignore */
  }
  return n
}
