// 书源可执行脚本的识别与「用户确认」状态（审核整改：书源脚本必须经用户看过原文并明确同意后才允许执行）
//
// 书源里能执行代码的字段（原版书源格式）：
// - search_result.book_id_parse —— new Function('book_id', …)
// - book_menu_next_url —— new Function('$','menuUrl', …)
// - has_next / next_url —— API 正文多页的 new Function('result','curPage', …)
// - 任意字符串里的 <js>…<js> 表达式（getUrlDealJs）
// - legado_js —— Legado JS 书源整段脚本（vm.Script）
// 这些字段统一由 collectSourceScripts 抽出来给 UI 展示原文。

export interface SourceScriptPiece {
  /** 字段路径（如 search_result.book_id_parse / legado_js） */
  field: string
  /** 脚本原文 */
  code: string
}

const EXPR_FIELD_NAMES = new Set(['book_id_parse', 'book_menu_next_url', 'has_next', 'next_url'])

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** 收集书源里全部可执行脚本片段（原文按字段返回；同一 field+code 去重） */
export function collectSourceScripts(source: unknown): SourceScriptPiece[] {
  const out: SourceScriptPiece[] = []
  const seen = new Set<string>()
  const push = (field: string, code: string) => {
    if (!code || !code.trim()) return
    const k = field + '\u0000' + code
    if (seen.has(k)) return
    seen.add(k)
    out.push({ field, code })
  }
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      // <js>…<js> 表达式（原版 getUrlDealJs 用的就是这种内嵌）
      if (v.includes('<js>')) push(path, v)
      return
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`))
      return
    }
    if (!isObj(v)) return
    for (const [k, val] of Object.entries(v)) {
      const next = path ? `${path}.${k}` : k
      if (typeof val === 'string' && EXPR_FIELD_NAMES.has(k)) {
        push(next, val)
        continue
      }
      if (k === 'legado_js' && typeof val === 'string') {
        push(next, val)
        continue
      }
      walk(val, next)
    }
  }
  walk(source, '')
  return out
}

export function sourceNeedsScriptConsent(source: unknown): boolean {
  return collectSourceScripts(source).length > 0
}

/** 简单 FNV-1a 32bit；指纹 = URL + 字段 + 原文（URL 或脚本改了 → 指纹变 → 旧确认作废） */
export function sourceScriptFingerprint(source: unknown): string {
  const pieces = collectSourceScripts(source)
  let url = ''
  try {
    const o = source as { source_url?: unknown; legado_js_path?: unknown } | null
    url = String(o?.source_url ?? '') + '|' + String(o?.legado_js_path ?? '')
  } catch {
    /* ignore */
  }
  const s = JSON.stringify({ url, pieces })
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/* ----------------------- 用户确认的持久化（dbStorage） ----------------------- */

export const SOURCE_SCRIPT_CONSENT_KEY = 'reader/source-script-consent'

interface DbStorageLike {
  getItem: (key: string) => unknown
  setItem: (key: string, value: unknown) => void
}

function consentStorage(): DbStorageLike | null {
  try {
    const g = globalThis as unknown as { window?: { utools?: { dbStorage?: DbStorageLike } } }
    const st = g.window?.utools?.dbStorage
    return st && typeof st.getItem === 'function' ? st : null
  } catch {
    return null
  }
}

export function getSourceScriptConsentList(): string[] {
  const st = consentStorage()
  if (!st) return []
  try {
    const raw = st.getItem(SOURCE_SCRIPT_CONSENT_KEY)
    return Array.isArray(raw) ? raw.map(String) : []
  } catch {
    return []
  }
}

/** 该源是否已经用户确认过脚本（无脚本的源无需确认，返回 true） */
export function isSourceScriptConfirmed(source: unknown): boolean {
  if (!sourceNeedsScriptConsent(source)) return true
  return getSourceScriptConsentList().includes(sourceScriptFingerprint(source))
}

/** 用户点了「我已阅读并同意」后：把这些源的脚本指纹加入确认名单 */
export function approveSourceScripts(sources: unknown[]): void {
  const st = consentStorage()
  if (!st) return
  const list = getSourceScriptConsentList()
  const add: string[] = []
  for (const s of sources) {
    if (sourceNeedsScriptConsent(s)) add.push(sourceScriptFingerprint(s))
  }
  const next = Array.from(new Set([...list, ...add]))
  try {
    st.setItem(SOURCE_SCRIPT_CONSENT_KEY, next)
  } catch {
    /* ignore */
  }
}

/**
 * 该源此刻能不能执行脚本：
 * - 无脚本 → true；
 * - 有脚本 → 必须已确认；
 * - 没有 dbStorage 的环境（单测/非 uTools）→ 按可执行（测试环境没有威胁）。
 */
export function isSourceScriptAllowed(source: unknown): boolean {
  if (!sourceNeedsScriptConsent(source)) return true
  if (!consentStorage()) return true
  return isSourceScriptConfirmed(source)
}
