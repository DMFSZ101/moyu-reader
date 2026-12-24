// 内置书源快照：原版 v5.4.3 的 book_source.txt（78 条 BookSource）。
// 数据取自 moyu-reader-re/analysis/book_source.latest.txt。
import rawBuiltinSources from './data/builtin-sources.json'
import type { BookSource } from '../shared/source-types'

/** 随包内置书源快照的条数（原版 book_source.txt 的 78 条） */
export const BUILTIN_SOURCE_COUNT = 78

/**
 * 内置书源快照的独立副本。
 * mergeSources 会原地改 incoming 的 cookie / content_filter，不能共用同一批对象。
 */
export function cloneBuiltinSources(): BookSource[] {
  return JSON.parse(JSON.stringify(rawBuiltinSources)) as BookSource[]
}
