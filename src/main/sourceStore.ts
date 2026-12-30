// 书源存储 / 导入 / 合并（原版 v5.4.3 的 reader/source 语义，见 report-online.md §1.2）
// 存储键沿用原版：utools.dbStorage 'reader/source' = BookSource[]。
import type { BookSource } from '../shared/source-types'
import { isLegadoJsSource, legadoScriptToSource } from '../shared/legado-meta'
import { approveSourceScripts, isSourceScriptAllowed, sourceNeedsScriptConsent } from '../shared/sourceScripts'
import { plain } from './storage'

/** 与原版一致：书源数组存在 dbStorage 的这个 key 下 */
export const SOURCE_STORAGE_KEY = 'reader/source'

/**
 * 书源地址的展示用主机名：表格只显域名（完整 URL 放 title 悬停看）。
 * 解析不了就退回去协议后的第一段；空串 → ''。
 */
export function hostOfUrl(url: string): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    if (u.host) return u.host
  } catch {
    /* 不是能 new URL 的绝对地址：走下面的正则兜底 */
  }
  const m = raw.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i)
  if (m) return m[1]
  return raw.split(/[/?#]/)[0] || raw
}

/** 原版 lS 校验的必填字段（truthy 才算有） */
const REQUIRED_FIELDS = ['source_name', 'source_url', 'book_name', 'book_menu', 'chapter_content', 'search_url'] as const
const REQUIRED_SEARCH_RESULT_FIELDS = ['list', 'name', 'url'] as const

function truthy(v: unknown): boolean {
  return typeof v === 'string' ? v.trim().length > 0 : Boolean(v)
}

/** 读 reader/source；缺失 / 非数组 / 非 uTools 环境都按 [] 处理（不抛） */
export function getSources(): BookSource[] {
  try {
    const raw = window.utools?.dbStorage?.getItem(SOURCE_STORAGE_KEY)
    return Array.isArray(raw) ? (raw as BookSource[]) : []
  } catch {
    return []
  }
}

/** 可用于搜索/换源/更新/推荐的源：带可执行脚本的源必须已由用户确认过原文。 */
export function getUsableSources(): BookSource[] {
  return getSources().filter((s) => isSourceScriptAllowed(s))
}

/** 书源含可执行脚本但用户还没确认（导入时要先展示脚本原文并确认） */
export class SourceScriptConsentRequiredError extends Error {
  code = 'SOURCE_SCRIPT_CONFIRM_REQUIRED' as const
  sources: BookSource[]
  constructor(sources: BookSource[]) {
    super('该批书源包含可执行脚本，必须先阅读脚本原文并确认后才可启用')
    this.name = 'SourceScriptConsentRequiredError'
    this.sources = sources
  }
}

/** 写回 reader/source（原版存的就是普通数组）；plain() 去掉 Vue reactive Proxy，否则 setItem 过不了 structured clone */
export function saveSources(sources: BookSource[]): void {
  window.utools.dbStorage.setItem(SOURCE_STORAGE_KEY, plain(sources))
}

/**
 * 原版 lS 的合法性校验：
 * 必填 source_name / source_url / book_name / book_menu / chapter_content / search_url /
 * search_result.{list,name,url}；API 源（source_type === '2'）还必须有
 * search_result.book_id / item_id / item_url。缺字段的对象会被静默丢弃。
 */
export function isValidBookSource(value: unknown): value is BookSource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const s = value as Record<string, unknown>
  // Legado JS 书源（type:'legado-js'）是 .js 脚本：只要 source_name + legado_js，不走原版 JSON 规则的必填字段。
  if (isLegadoJsSource(s)) return truthy(s.source_name) && truthy(s.legado_js)
  for (const key of REQUIRED_FIELDS) if (!truthy(s[key])) return false

  const sr = s.search_result
  if (!sr || typeof sr !== 'object' || Array.isArray(sr)) return false
  const rule = sr as Record<string, unknown>
  for (const key of REQUIRED_SEARCH_RESULT_FIELDS) if (!truthy(rule[key])) return false

  if (String(s.source_type ?? '') === '2') {
    if (!truthy(rule.book_id) || !truthy(s.item_id) || !truthy(s.item_url)) return false
  }
  return true
}

/** 过滤 + 归一化：只留下通过原版 lS 校验的书源（也接受 JSON 字符串） */
export function normalizeSources(input: unknown): BookSource[] {
  let list: unknown = input
  if (typeof input === 'string') {
    try {
      list = JSON.parse(input)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  return list.filter(isValidBookSource)
}

/** 原版 sS 的深比较：key 数量相同 + 每个 key 的值递归相等 */
function sameSource(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false
    if (!sameSource((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false
  }
  return true
}

export interface MergeResult {
  /** 合并后的完整书源列表（新源按出现顺序在最前；更新源原地替换） */
  sources: BookSource[]
  /** 新增数量 */
  added: number
  /** 更新数量（内容有变化才计；完全相同的忽略） */
  updated: number
}

/**
 * 按 source_name 合并新导入的书源（原版 lS 的语义）：
 * - 已存在且内容相同 → 忽略；
 * - 已存在且内容有变 → 旧的 cookie 复制到新对象、content_filter 取并集，原位替换（计 updated）；
 * - 不存在 → 新源按出现顺序 unshift 到最前（计 added）。
 * 不修改传入的旧数组；新对象会被补上 cookie / content_filter（与原版一样）。
 */
export function mergeSources(oldSources: BookSource[], incomingSources: BookSource[]): MergeResult {
  const sources = [...(oldSources || [])]
  const addedList: BookSource[] = []
  let updated = 0

  for (const incoming of incomingSources || []) {
    if (!incoming || typeof incoming !== 'object') continue
    const idx = sources.findIndex(s => s && s.source_name === incoming.source_name)
    if (idx === -1) {
      addedList.push(incoming)
      continue
    }

    const old = sources[idx]
    // 原版：旧对象有 cookie 就复制到新对象（覆盖新对象自带的 cookie）
    if (Object.prototype.hasOwnProperty.call(old, 'cookie')) incoming.cookie = old.cookie
    if (sameSource(old, incoming)) continue

    // 原版：旧 content_filter 在前，新 content_filter 在后，去重取并集
    const oldFilter = Array.isArray(old.content_filter) ? old.content_filter : []
    const newFilter = Array.isArray(incoming.content_filter) ? incoming.content_filter : []
    incoming.content_filter = Array.from(new Set([...oldFilter, ...newFilter]))
    sources[idx] = incoming
    updated++
  }

  return { sources: [...addedList, ...sources], added: addedList.length, updated }
}

export interface ImportSourceResult {
  added: number
  updated: number
}

/**
 * 从文本框导入书源（原版 addSource 的流程）：
 * - 以 http 开头 → `window.api.importSourceFromUrl(url)`（preload 只接受公网 http(s) 且响应必须是
 *   JSON 数组，专用于书源导入，不是通用抓取）；否则把文本当作 JSON；
 * - 必须是以 [ 开头的 JSON 数组 → normalizeSources → mergeSources → saveSources；
 * - 返回 { added, updated }（原版 toast: 「检索到 N 个书源，X 个已添加，Y 个已更新」）。
 * 失败抛 Error（message 给 UI 显示）。
 */
export async function importSourceFromTextOrUrl(
  text: string,
  opts: { allowScripts?: boolean } = {},
): Promise<ImportSourceResult> {
  let raw = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
  if (!raw) throw new Error('请输入书源地址或书源 JSON')

  let fromUrl = false
  let parsedFromUrl: unknown[] | null = null
  if (raw.startsWith('http')) {
    fromUrl = true
    const api = (window as unknown as {
      api?: { importSourceFromUrl?: (url: string) => Promise<{ ok: boolean; sources?: unknown[]; error?: string }> }
    }).api
    if (typeof api?.importSourceFromUrl !== 'function') {
      throw new Error('当前环境没有书源地址导入能力（window.api.importSourceFromUrl 不可用），无法从地址导入书源')
    }
    const res = await api.importSourceFromUrl(raw)
    if (!res || !res.ok) throw new Error(res?.error || '从地址导入书源失败')
    if (!Array.isArray(res.sources)) throw new Error('书源格式不正确：必须是 JSON 数组')
    parsedFromUrl = res.sources
  }

  if (!fromUrl && !raw.startsWith('[')) {
    // 从 URL 拿到的内容已在上面的 importSourceFromUrl 里限定为 JSON 数组（不接受远程 Legado JS 脚本）
    // 也接受 Legado JS 书源脚本文本（头部 // @name ... 元数据）→ type:'legado-js' 书源
    const legado = legadoScriptToSource(raw)
    if (legado) {
      if (!opts.allowScripts) throw new SourceScriptConsentRequiredError([legado])
      approveSourceScripts([legado])
      const merged = mergeSources(getSources(), [legado])
      saveSources(merged.sources)
      return { added: merged.added, updated: merged.updated }
    }
    throw new Error('书源格式不正确：必须是 JSON 数组（以 [ 开头）')
  }

  let parsed: unknown
  if (fromUrl) {
    parsed = parsedFromUrl
  } else {
    try {
      parsed = JSON.parse(raw)
    } catch (e: any) {
      throw new Error('书源 JSON 解析失败：' + (e?.message || e))
    }
  }

  const incoming = normalizeSources(parsed)
  if (incoming.length === 0) throw new Error('书源格式不正确：没有可用的书源（缺少必需字段）')

  // 审核整改：书源可执行脚本（book_id_parse / book_menu_next_url / has_next / next_url / <js> / legado_js）
  // 必须先展示原文、用户明确同意后才允许启用；未确认前抛错中止导入。
  if (incoming.some((s) => sourceNeedsScriptConsent(s)) && !opts.allowScripts) {
    throw new SourceScriptConsentRequiredError(incoming)
  }
  if (opts.allowScripts) approveSourceScripts(incoming)

  const merged = mergeSources(getSources(), incoming)
  saveSources(merged.sources)
  return { added: merged.added, updated: merged.updated }
}
