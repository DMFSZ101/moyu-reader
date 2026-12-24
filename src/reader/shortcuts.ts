// 阅读器翻页快捷键：把配置里的快捷键字符串（如 `Control+[`、`ArrowLeft`、
// `Control+Shift+ArrowRight`）解析成 {ctrl,shift,alt,meta,key}，再与 KeyboardEvent 比较。
// 纯函数，不依赖 DOM，方便单测。

export interface ParsedShortcut {
  ctrl: boolean
  shift: boolean
  alt: boolean
  meta: boolean
  key: string
}

/** KeyboardEvent 里用到的字段（结构化类型，测试里直接传字面量即可）。 */
export interface KeyEventLike {
  key: string
  code?: string
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

export type ShortcutAction = 'next' | 'prev' | 'nextChapter' | 'prevChapter'

export interface ShortcutConfig {
  prev?: string
  prev1?: string
  prev2?: string
  next?: string
  next1?: string
  next2?: string
  prevChapter?: string
  nextChapter?: string
}

// KeyboardEvent.code 形式的标点键名 -> 与 evt.key 相同的主键 token。
const SYMBOL_KEYS: Record<string, string> = {
  Semicolon: ';',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  IntlBackslash: '\\',
  Plus: '+',
}

const SYMBOL_KEYS_LOWER: Record<string, string> = Object.fromEntries(
  Object.entries(SYMBOL_KEYS).map(([name, symbol]) => [name.toLowerCase(), symbol]),
)

// 具名主键（大小写不敏感地还原成 KeyboardEvent.key 的标准写法）。
const NAMED_KEYS = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Escape',
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'CapsLock',
  'ContextMenu',
  'PrintScreen',
  'ScrollLock',
  'Pause',
  'NumLock',
]
const NAMED_KEYS_LOWER: Record<string, string> = Object.fromEntries(
  NAMED_KEYS.map((name) => [name.toLowerCase(), name]),
)

const MODIFIER_KEY_NAMES = new Set([
  'Meta',
  'MetaLeft',
  'MetaRight',
  'Control',
  'ControlLeft',
  'ControlRight',
  'Alt',
  'AltLeft',
  'AltRight',
  'Shift',
  'ShiftLeft',
  'ShiftRight',
])

/** 把单个主键 token 规范化成与 evt.key 可比较的形式。 */
export function normalizeKeyToken(raw: string): string {
  if (raw === ' ' || raw.trim().toLowerCase() === 'space') return 'Space'
  const token = raw.trim()
  if (!token) return ''
  const named = NAMED_KEYS_LOWER[token.toLowerCase()]
  if (named) return named
  if (SYMBOL_KEYS[token]) return SYMBOL_KEYS[token]
  const symbol = SYMBOL_KEYS_LOWER[token.toLowerCase()]
  if (symbol) return symbol
  if (token.startsWith('Key') && token.length === 4) return token.slice(3).toLowerCase()
  if (token.startsWith('Digit') && token.length === 6) return token.slice(5)
  if (/^[a-zA-Z]$/.test(token)) return token.toLowerCase()
  return token
}

/**
 * 解析快捷键字符串。支持：
 * - 修饰键：Control / Ctrl / Shift / Alt / Option / Meta / Command / Win（大小写不敏感）
 * - 主键：ArrowLeft、ArrowRight、PageUp、Space、字母、数字、标点（[ ] 等）
 * 非法（空串、只有修饰键）返回 null。
 */
export function parseShortcut(shortcut: string | null | undefined): ParsedShortcut | null {
  if (!shortcut) return null
  const text = shortcut.trim()
  if (!text) return null
  const parts = text
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) return null

  const parsed: ParsedShortcut = { ctrl: false, shift: false, alt: false, meta: false, key: '' }
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'control' || lower === 'ctrl') parsed.ctrl = true
    else if (lower === 'shift') parsed.shift = true
    else if (lower === 'alt' || lower === 'option') parsed.alt = true
    else if (lower === 'meta' || lower === 'command' || lower === 'win') parsed.meta = true
    else parsed.key = normalizeKeyToken(part)
  }

  if (!parsed.key) return null
  if (MODIFIER_KEY_NAMES.has(parsed.key)) return null
  return parsed
}

/** 从 KeyboardEvent 取主键：优先 evt.key；输入法 dead key / Alt 组合时回退到 evt.code。 */
function eventKeyToken(evt: KeyEventLike): string {
  let keyValue = evt.key || ''
  const code = evt.code || ''
  const shouldUseCode = keyValue === 'Process' || keyValue === 'Dead' || (!!evt.altKey && !!code)
  if (shouldUseCode && code) {
    if (code.startsWith('Key')) keyValue = code.slice(3).toLowerCase()
    else if (code.startsWith('Digit')) keyValue = code.slice(5)
    else if (code === 'Space') keyValue = 'Space'
    else keyValue = code
  }
  return normalizeKeyToken(keyValue)
}

/** 把 KeyboardEvent 归一成 {ctrl,shift,alt,meta,key}；纯修饰键事件返回 null。 */
export function eventToShortcut(evt: KeyEventLike): ParsedShortcut | null {
  const rawKey = evt.key || ''
  if (!rawKey || MODIFIER_KEY_NAMES.has(rawKey)) return null
  const key = eventKeyToken(evt)
  if (!key) return null
  return {
    ctrl: !!evt.ctrlKey,
    shift: !!evt.shiftKey,
    alt: !!evt.altKey,
    meta: !!evt.metaKey,
    key,
  }
}

export function shortcutEquals(a: ParsedShortcut | null, b: ParsedShortcut | null): boolean {
  if (!a || !b) return false
  return (
    a.ctrl === b.ctrl &&
    a.shift === b.shift &&
    a.alt === b.alt &&
    a.meta === b.meta &&
    a.key === b.key
  )
}

/** 判断一次键盘事件是否匹配某个快捷键字符串。 */
export function matchesShortcut(evt: KeyEventLike, shortcut: string | null | undefined): boolean {
  const def = parseShortcut(shortcut)
  if (!def) return false
  return shortcutEquals(def, eventToShortcut(evt))
}

// 同时导出短一点的别名，方便调用方按喜好选择。
export const matchShortcut = matchesShortcut

/** 按配置里的四组快捷键（next* / prev* / nextChapter / prevChapter）找匹配的动作。 */
export function findShortcutAction(evt: KeyEventLike, cfg: ShortcutConfig | null | undefined): ShortcutAction | null {
  if (!cfg) return null
  const current = eventToShortcut(evt)
  if (!current) return null

  const groups: Array<[ShortcutAction, Array<string | undefined>]> = [
    ['next', [cfg.next, cfg.next1, cfg.next2]],
    ['prev', [cfg.prev, cfg.prev1, cfg.prev2]],
    ['nextChapter', [cfg.nextChapter]],
    ['prevChapter', [cfg.prevChapter]],
  ]
  for (const [action, keys] of groups) {
    for (const key of keys) {
      if (shortcutEquals(parseShortcut(key), current)) return action
    }
  }
  return null
}
