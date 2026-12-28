// 主窗口渲染层的 window.api 类型化封装
// 真正实现在 node/preload.ts：window.api.searchOnline 桥到 node/source/search.searchOnline。
import type { BookSource, SearchResultItem } from '../../shared/source-types'
import { isSourceScriptAllowed } from '../../shared/sourceScripts'

/** 在线搜书用到的 window.api 子集（完整契约见 src/shared/types.ts → PreloadApi） */
export interface OnlineSearchApi {
  searchOnline(keyword: string, sources: BookSource[]): Promise<SearchResultItem[]>
}

/** 取 window.api 的在线搜书能力；非 uTools / 非 preload 环境（file:// smoke）返回 null。 */
export function getOnlineSearchApi(): OnlineSearchApi | null {
  try {
    const api = (window as unknown as { api?: Partial<OnlineSearchApi> }).api
    if (api && typeof api.searchOnline === 'function') return api as OnlineSearchApi
  } catch {
    // window 不存在等极端情况：当作没有该能力
  }
  return null
}

/**
 * 调 window.api.searchOnline(keyword, sources)；没有该能力时抛带说明的 Error。
 * 返回值兜底成数组，避免 preload 返回 undefined 时列表渲染崩溃。
 */
export async function searchOnline(keyword: string, sources: BookSource[]): Promise<SearchResultItem[]> {
  const api = getOnlineSearchApi()
  if (!api) throw new Error('当前环境没有在线搜书能力（window.api.searchOnline 不可用）')
  // 审核整改：书源带可执行脚本且用户未确认 → 不参与搜索（不执行其脚本）
  const usable = (Array.isArray(sources) ? sources : []).filter((s) => isSourceScriptAllowed(s))
  const items = await api.searchOnline(keyword, usable)
  return Array.isArray(items) ? items : []
}
