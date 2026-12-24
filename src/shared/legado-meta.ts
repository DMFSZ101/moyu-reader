// 墨玉 · Legado JS 书源：元数据注释解析（Legado Tauri「书源文件结构」规范）。
// Legado JS 书源是一个 .js 文件：前 60 行的 `// @name xxx` 注释是元数据，
// 其余是 search/bookInfo/chapterList/chapterContent/explore 等函数。
// 这里只做纯文本解析（不依赖 node:fs / node:vm），主窗口的导入流程也能复用。
import type { BookSource } from './source-types'

/** BookSource.type 的 Legado JS 书源标记（与原版 JSON 书源区分；原版无 type 字段）。 */
export const LEGADO_JS_SOURCE_TYPE = 'legado-js'

export interface LegadoScriptMeta {
  name: string
  version: string
  author: string
  urls: string[]
  updateUrl: string
  requires: string[]
  group: string
  logo: string
  type: string
  enabled: boolean
  minDelay: number
  tags: string[]
  description: string
}

const META_LINE = /^\s*\/\/\s*@([A-Za-z][\w-]*)\s*(.*?)\s*$/

/** 解析 Legado JS 书源头部的 `// @key value` 元数据注释（只扫前 60 行，同官方规范）。 */
export function parseLegadoMeta(script: string): LegadoScriptMeta {
  const meta: LegadoScriptMeta = {
    name: '',
    version: '',
    author: '',
    urls: [],
    updateUrl: '',
    requires: [],
    group: '',
    logo: '',
    type: '',
    enabled: true,
    minDelay: 0,
    tags: [],
    description: '',
  }
  const descriptions: string[] = []
  const lines = String(script ?? '').split(/\r?\n/).slice(0, 60)
  for (const line of lines) {
    const m = META_LINE.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (!value) continue
    switch (key) {
      case 'name':
        if (!meta.name) meta.name = value
        break
      case 'version':
        meta.version = value
        break
      case 'author':
        meta.author = value
        break
      case 'url':
        meta.urls.push(value)
        break
      case 'updateurl':
        meta.updateUrl = value
        break
      case 'require':
        meta.requires.push(value)
        break
      case 'group':
        meta.group = value
        break
      case 'logo':
        meta.logo = value
        break
      case 'type':
        meta.type = value
        break
      case 'enabled':
        meta.enabled = value.toLowerCase() !== 'false' && value !== '0'
        break
      case 'mindelay':
        meta.minDelay = Number(value) || 0
        break
      case 'tags':
        meta.tags = value
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
        break
      case 'description':
        descriptions.push(value)
        break
      default:
        break
    }
  }
  meta.description = descriptions.join('\n')
  return meta
}

/** 是否 Legado JS 书源：canonical 是 `type: 'legado-js'`；也容忍 source_type 或只带 legado_js 的旧数据。 */
export function isLegadoJsSource(source: unknown): boolean {
  if (!source || typeof source !== 'object') return false
  const s = source as Record<string, unknown>
  if (s.type === LEGADO_JS_SOURCE_TYPE || s.source_type === LEGADO_JS_SOURCE_TYPE) return true
  return typeof s.legado_js === 'string' && s.legado_js.trim().length > 0
}

export interface LegadoScriptToSourceOptions {
  /** 本地 .js 文件路径（loadLegadoSources 读目录时记录） */
  path?: string
  /** 文件没有 @name 时的兜底名（一般是文件名去掉 .js） */
  fallbackName?: string
}

/**
 * .js 脚本文本 → BookSource（type:'legado-js'）。
 * 需要 @name（或 fallbackName）才能得到 source_name；没有名字返回 null。
 * 元数据里的 @url 存到 source_url，@description 存到 source_remark。
 */
export function legadoScriptToSource(
  script: string,
  opts: LegadoScriptToSourceOptions = {},
): BookSource | null {
  const text = String(script ?? '')
  if (!text.trim()) return null
  const meta = parseLegadoMeta(text)
  const name = String(meta.name || opts.fallbackName || '').trim()
  if (!name) return null

  const source: BookSource = {
    type: LEGADO_JS_SOURCE_TYPE,
    source_name: name,
    source_url: meta.urls[0] || '',
    legado_js: text,
    legado_meta: meta,
  }
  if (opts.path) source.legado_js_path = opts.path
  if (meta.description) source.source_remark = meta.description
  if (meta.author) source.legado_author = meta.author
  if (meta.version) source.legado_version = meta.version
  if (meta.group) source.legado_group = meta.group
  if (meta.logo) source.legado_logo = meta.logo
  return source
}
