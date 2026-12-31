// v11「更多 → 清理缓存」：清在线书缓存（目录 / 正文）、章节目录缓存、批量缓存、AI/推荐缓存 + 内存目录缓存。
// 只清缓存，不动书、进度或设置；返回清掉的条目数（供 toast 文案用）。
import type { Book } from '../shared/types'
import { menuRef, onlineRef } from '../shared/cache-keys'
import { clearBatchCache } from './batchCache'
import { clearDailyRecommendCache } from './dailyRecommend'
import { clearAiCache } from './readerAi'
import { clearNewChapterBriefCache } from './newChapterBrief'
import { clearLocalCache, readCacheText, removeCacheText } from './localCache'

export function clearShelfCaches(books: Book[]): number {
  let n = 0
  for (const b of books) {
    try {
      n += clearBatchCache(b.id)
    } catch {
      /* ignore */
    }
    try {
      if (readCacheText(onlineRef(b.id)) != null) {
        removeCacheText(onlineRef(b.id))
        n++
      }
      if (readCacheText(menuRef(b.id)) != null) {
        removeCacheText(menuRef(b.id))
        n++
      }
    } catch {
      /* ignore */
    }
  }
  // AI 结果 / 每日推荐 / 新章速览也是可重建缓存
  for (const clear of [clearAiCache, clearDailyRecommendCache, clearNewChapterBriefCache]) {
    try {
      clear()
    } catch {
      /* ignore */
    }
  }
  // 本地目录里可能还有已删书的孤立缓存：清空白名单命名空间剩余文件
  try {
    const local = clearLocalCache()
    if (local.supported) n += local.removed
  } catch {
    /* ignore */
  }
  try {
    const api = (globalThis as any).window?.api
    if (typeof api?.clearMenuCache === 'function') api.clearMenuCache()
  } catch {
    /* ignore */
  }
  return n
}
