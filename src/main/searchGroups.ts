// P1-2 在线搜书：同名结果按书聚合（一个书名卡片 + 来源 chip 列表）。
import type { SearchResultItem } from '../shared/source-types'

export interface SearchResultGroup {
  /** 分组 key（书名小写；没有书名的条目按 url 单列） */
  key: string
  name: string
  /** 去重后的作者（多人用 ' / ' 连接） */
  author: string
  /** 第一条非空简介（只展示一行） */
  remark: string
  newest: string
  cover: string
  items: SearchResultItem[]
}

/** 聚合后默认露出的来源 chip 数（其余收进「+N 个来源」） */
export const SEARCH_GROUP_DEFAULT_SOURCES = 3

function norm(v: unknown): string {
  return String(v ?? '').trim()
}

/**
 * 把同名（同书）的搜索结果聚合到一个 group（按首次出现顺序）。
 * 同名不同作者的条也会聚合（authors 去重拼起来）。
 */
export function groupSearchResults(items: SearchResultItem[]): SearchResultGroup[] {
  const out: SearchResultGroup[] = []
  const byKey = new Map<string, SearchResultGroup>()
  for (const item of items || []) {
    const name = norm(item.name)
    const key = name ? name.toLowerCase() : `\u0000url:${norm(item.url) || norm(item.source)}`
    let g = byKey.get(key)
    if (!g) {
      g = {
        key,
        name: name || '（无书名）',
        author: '',
        remark: '',
        newest: '',
        cover: '',
        items: [],
      }
      byKey.set(key, g)
      out.push(g)
    }
    g.items.push(item)
    if (!g.remark && norm(item.remark)) g.remark = norm(item.remark)
    if (!g.newest && norm(item.newest)) g.newest = norm(item.newest)
    if (!g.cover && item.cover) g.cover = item.cover
  }
  for (const g of out) g.author = groupAuthors(g)
  return out
}

/** 一个 group 里所有作者（去重，按出现顺序）→ 显示用。 */
export function groupAuthors(g: SearchResultGroup): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const it of g.items) {
    const a = norm(it.author)
    if (a && !seen.has(a)) {
      seen.add(a)
      out.push(a)
    }
  }
  return out.join(' / ')
}

/** 默认展示前 N 个来源（展开后全显示）。 */
export function visibleGroupItems(
  g: SearchResultGroup,
  expanded: boolean,
  limit = SEARCH_GROUP_DEFAULT_SOURCES,
): SearchResultItem[] {
  return expanded ? g.items : g.items.slice(0, limit)
}
