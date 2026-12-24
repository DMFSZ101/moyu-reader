// 垃圾书一次性迁移清理（2026-12-21 UI 评审 P0-1）：
// 已有库里可能已经存了 `_tmp_*` 之类的记录，不能只在导入层拦——启动时清一次。
import type { Book } from '../shared/types'
import { getIgnorePatterns, isJunkBook } from './junkFilter'
import { listAllBooks, removeBook } from './storage'

/** 一次性清理标记（dbStorage）：设置过就不再重复跑。 */
export const JUNK_CLEANUP_KEY = 'ui/junk-cleanup-v1'

export interface JunkCleanupResult {
  /** 被清掉的垃圾书（调用前） */
  removed: Book[]
}

/**
 * 遍历全部 reader/book/* 记录（含被 listBooks 过滤掉的），把 isJunkBook 的删掉。
 * removeBook 会一并清掉它的正文附件 / 封面 / 缓存。
 */
export function cleanupJunkBooks(patterns: string[] = getIgnorePatterns()): JunkCleanupResult {
  const junk = listAllBooks().filter((b) => isJunkBook(b, patterns))
  for (const b of junk) removeBook(String(b.id))
  return { removed: junk }
}

/**
 * 启动时调用的一次性迁移：只在没做过（无标记）时清一次，然后写标记。
 * 返回被清掉的书名（方便 App reload / 测试断言）；从没做过也算「本轮无垃圾」→ []。
 */
export function runJunkCleanupOnce(): string[] {
  try {
    const s = (globalThis as any).window?.utools?.dbStorage
    if (!s || typeof s.getItem !== 'function') return []
    if (s.getItem(JUNK_CLEANUP_KEY)) return []
    const { removed } = cleanupJunkBooks()
    s.setItem(JUNK_CLEANUP_KEY, true)
    return removed.map((b) => String(b.name || b.id))
  } catch (e) {
    console.error('垃圾书清理失败:', e)
    return []
  }
}
