// 阅读设置对话框的纯数据 / 校验（不依赖 Vue / DOM，可直接单测）。
import { DEFAULT_READER_CONFIG, type ReaderConfig } from '../shared/types'
import { TTS_RATE_MAX, TTS_RATE_MIN, clampTtsRate } from './tts'
import { eventToShortcut, parseShortcut, type KeyEventLike, type ParsedShortcut } from '../reader/shortcuts'

export type SettingsTab = 'appearance' | 'paging' | 'window' | 'other' | 'ai'

export const SETTINGS_TABS: { key: SettingsTab; label: string }[] = [
  { key: 'appearance', label: '外观' },
  { key: 'paging', label: '翻页' },
  { key: 'window', label: '窗口与隐藏' },
  { key: 'other', label: '其他' },
  { key: 'ai', label: 'AI 功能' },
]

/** 每个 tab 覆盖的 ReaderConfig 字段（与 Task 10 的字段清单一一对应，测试据此校验）。 */
export const SETTINGS_TAB_FIELDS: Record<SettingsTab, (keyof ReaderConfig)[]> = {
  appearance: [
    'bgColor',
    'fontColor',
    'opacity',
    'fontSize',
    'fontFamily',
    'spacing',
    'spacingY',
    'pageType',
    'numOfPage',
    'keepFormat',
  ],
  paging: [
    'prev',
    'prev1',
    'prev2',
    'next',
    'next1',
    'next2',
    'prevChapter',
    'nextChapter',
    'mouseType',
    'wheelType',
    'wheelDelay',
    'autoPage',
    'holdKeepPage',
  ],
  window: ['winWidth', 'winHeight', 'isMove', 'hideType', 'intoDelay', 'showPercent', 'customDrag', 'smallIcon', 'chapterRegex'],
  other: ['ttsRate'],
  // AI 设置不在 ReaderConfig 里：单独存 ui/ai-settings（见 src/main/readerAi.ts），这里是空占位
  ai: [],
}

export interface SelectOption<T extends number | string = string> {
  value: T
  label: string
}

/** 字体下拉：值沿用 v3 原型的 system/song/kai/georgia，default 是 ReaderConfig 的默认值。 */
export const FONT_FAMILY_OPTIONS: SelectOption[] = [
  { value: 'default', label: '系统默认（无衬线）' },
  { value: 'song', label: '宋体（衬线）' },
  { value: 'kai', label: '楷体' },
  { value: 'georgia', label: 'Georgia' },
]

/** 预览用的 CSS font-family 栈；未知值回退系统默认。 */
export const FONT_FAMILY_STACKS: Record<string, string> = {
  default: 'var(--font-sans)',
  song: 'var(--font-serif)',
  kai: '"KaiTi", "STKaiti", "楷体", serif',
  georgia: 'Georgia, "Times New Roman", serif',
}

export function fontFamilyStack(value: string): string {
  return FONT_FAMILY_STACKS[value] || FONT_FAMILY_STACKS.default
}

/** 颜色的语义名：匹配某个预设色显示预设名（如「深色」），否则「自定义」。 */
export function colorDisplayName(value: string, presets: ColorPreset[]): string {
  const hex = colorToHex(value)
  const hit = (presets ?? []).find((p) => colorToHex(p.value) === hex)
  return hit ? hit.name : '自定义'
}

/** hideType 0-5 的语义（与 ReaderApp 的快速隐藏逻辑对应）。 */
export const HIDE_TYPE_OPTIONS: SelectOption<number>[] = [
  { value: 0, label: '不隐藏' },
  { value: 1, label: '鼠标移出后隐藏' },
  { value: 2, label: '鼠标移出后隐藏（保留百分比）' },
  { value: 3, label: '缩成 30×30 小图标' },
  { value: 4, label: '鼠标移出后隐藏（双击恢复）' },
  { value: 5, label: '缩成小图标（双击恢复）' },
]

export const MOUSE_TYPE_OPTIONS: SelectOption<number>[] = [
  { value: 0, label: '关闭' },
  { value: 1, label: '左键上一页 / 右键下一页' },
  { value: 2, label: '左键下一页 / 右键上一页' },
]

export const WHEEL_TYPE_OPTIONS: SelectOption<number>[] = [
  { value: 0, label: '关闭' },
  { value: 1, label: '自然滚动' },
  { value: 2, label: '反向滚动' },
]

/** 行间距（spacingY）的候选值，与默认值 1.4 同列。 */
export const SPACING_Y_OPTIONS = [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.5]

/** 颜色面板的预设色（name 用于 aria-label/title；value 是写进配置的 #hex）。 */
export interface ColorPreset {
  name: string
  value: string
}

export type BgColorPreset = ColorPreset

export const BG_COLOR_PRESETS: BgColorPreset[] = [
  { name: '纸白', value: '#FFFFFF' },
  { name: '米黄', value: '#FDF6E3' },
  { name: '浅灰', value: '#F1F5F9' },
  { name: '浅绿', value: '#E7F7F2' },
  { name: '浅蓝', value: '#E8F1FB' },
  { name: '淡粉', value: '#FBEAEA' },
  { name: '深色', value: '#1E293B' },
]

/** 文字颜色的预设色（与背景色同一套色板设计：色块 + 取色器 + 色值）。 */
export const FONT_COLOR_PRESETS: ColorPreset[] = [
  { name: '墨黑', value: '#1C1A15' },
  { name: '暖墨', value: '#2B2A26' },
  { name: '深灰', value: '#374151' },
  { name: '纯白', value: '#FFFFFF' },
  { name: '米白', value: '#F4EFE3' },
  { name: '浅灰', value: '#9CA3AF' },
]

function clampChannel(n: number): number {
  return Math.min(255, Math.max(0, Math.round(n)))
}

function toHexByte(n: number): string {
  return clampChannel(n).toString(16).padStart(2, '0')
}

/**
 * 把 ReaderConfig 里的 CSS 颜色（#rgb / #rrggbb / #rrggbbaa / rgb() / rgba()）
 * 转成 <input type="color"> 需要的 #rrggbb；解析不了给 #ffffff（不改写配置）。
 */
export function colorToHex(value: string): string {
  const raw = String(value ?? '').trim()
  const hex = raw.replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) return '#' + hex.split('').map((c) => c + c).join('').toLowerCase()
  if (/^[0-9a-f]{6}$/i.test(hex)) return '#' + hex.toLowerCase()
  if (/^[0-9a-f]{8}$/i.test(hex)) return '#' + hex.slice(0, 6).toLowerCase()
  const m = raw.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i)
  if (m) return '#' + toHexByte(Number(m[1])) + toHexByte(Number(m[2])) + toHexByte(Number(m[3]))
  return '#ffffff'
}

/** 取 CSS 颜色里的 alpha（0-1）；没写 alpha 视为 1。 */
export function colorAlpha(value: string): number {
  const raw = String(value ?? '').trim()
  const m = raw.match(/^rgba?\(\s*[\d.]+%?\s*[,\s]\s*[\d.]+%?\s*[,\s]\s*[\d.]+%?\s*[,\s]\s*([\d.]+%?)\s*\)$/i)
  if (m) {
    const a = m[1].endsWith('%') ? Number(m[1].slice(0, -1)) / 100 : Number(m[1])
    if (Number.isFinite(a)) return Math.min(1, Math.max(0, a))
  }
  const hex = raw.replace(/^#/, '')
  if (/^[0-9a-f]{8}$/i.test(hex)) return Math.round((parseInt(hex.slice(6), 16) / 255) * 100) / 100
  return 1
}

/** 颜色面板选了一个 #rrggbb → 生成写回 bgColor 的 rgba()，并保留原 bgColor 的 alpha。 */
export function bgColorFromHex(hex: string, previous: string = ''): string {
  const normalized = colorToHex(hex)
  const r = parseInt(normalized.slice(1, 3), 16)
  const g = parseInt(normalized.slice(3, 5), 16)
  const b = parseInt(normalized.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${colorAlpha(previous)})`
}

/** 文字颜色面板选了一个 #rrggbb → 生成写回 fontColor 的 rgba()，并保留原 fontColor 的 alpha。 */
export function fontColorFromHex(hex: string, previous: string = ''): string {
  return bgColorFromHex(hex, previous)
}

export interface ShortcutFieldDef {
  key: 'prev' | 'prev1' | 'prev2' | 'next' | 'next1' | 'next2' | 'prevChapter' | 'nextChapter'
  label: string
  placeholder: string
}

export const SHORTCUT_FIELDS: ShortcutFieldDef[] = [
  { key: 'prev', label: '上一页（主）', placeholder: '如 Control+[' },
  { key: 'next', label: '下一页（主）', placeholder: '如 Control+]' },
  { key: 'prev1', label: '上一页（副）', placeholder: '可留空' },
  { key: 'next1', label: '下一页（副）', placeholder: '可留空' },
  { key: 'prev2', label: '上一页（副 2）', placeholder: '可留空' },
  { key: 'next2', label: '下一页（副 2）', placeholder: '可留空' },
  { key: 'prevChapter', label: '上一章', placeholder: '可留空' },
  { key: 'nextChapter', label: '下一章', placeholder: '可留空' },
]

/** 键帽上的显示文字：把配置里的键名换成更好认的写法（ArrowLeft → ←，Control → Ctrl）。 */
const KEYCAP_LABELS: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
  Delete: 'Del',
  Insert: 'Ins',
  Backspace: '⌫',
  Space: '空格',
}

export function keycapLabel(key: string): string {
  return KEYCAP_LABELS[key] || key
}

/** 配置字符串 → 键帽文字数组（如 'Control+[' → ['Ctrl', '[']）。空 / 非法 → []。 */
export function shortcutKeycaps(value: string | null | undefined): string[] {
  const parsed = parseShortcut(value)
  if (!parsed) return []
  const out: string[] = []
  if (parsed.ctrl) out.push('Ctrl')
  if (parsed.shift) out.push('Shift')
  if (parsed.alt) out.push('Alt')
  if (parsed.meta) out.push('Win')
  out.push(keycapLabel(parsed.key))
  return out
}

/** ParsedShortcut → 写进 ReaderConfig 的字符串（'Control+[' 形式，与 parseShortcut 可逆）。 */
export function shortcutToString(p: ParsedShortcut): string {
  const out: string[] = []
  if (p.ctrl) out.push('Control')
  if (p.shift) out.push('Shift')
  if (p.alt) out.push('Alt')
  if (p.meta) out.push('Meta')
  out.push(p.key)
  return out.join('+')
}

/**
 * 快捷键录制：一次键盘事件 → 配置字符串。
 * 纯修饰键（只按了 Ctrl / Shift 等）返回 null，表示继续等主键。
 */
export function recordShortcutFromEvent(evt: KeyEventLike): string | null {
  const p = eventToShortcut(evt)
  if (!p) return null
  return shortcutToString(p)
}

/**
 * 校验 chapterRegex：留空 = 用默认 `第…章` 规则，返回 null；
 * 非空但 `new RegExp(pattern, 'gm')` 抛错时返回错误文案。
 * 校验前先去首尾空白（与 normalizeReaderSettings 的存取一致）。
 */
export function validateChapterRegex(pattern: string): string | null {
  const trimmed = (pattern ?? '').trim()
  if (!trimmed) return null
  try {
    new RegExp(trimmed, 'gm')
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/** 保存设置时 chapterRegex 是否真的变了（trim 后比较；空白串与 '' 视为同值）。 */
export function chapterRegexChanged(before: string, after: string): boolean {
  return String(before ?? '').trim() !== String(after ?? '').trim()
}

/** 数值设置的合法区间（save 前由 normalizeReaderSettings 夹回；UI 的 min/max 只是提示）。 */
export const READER_NUMERIC_LIMITS = {
  opacity: { min: 0, max: 1 },
  fontSize: { min: 8, max: 64 },
  spacing: { min: -2, max: 15 },
  spacingY: { min: 0.8, max: 2.5 },
  numOfPage: { min: 1, max: 15000 },
  wheelDelay: { min: 0, max: 5000 },
  autoPage: { min: 0, max: 300 },
  winWidth: { min: 200, max: 2000 },
  winHeight: { min: 30, max: 1200 },
  intoDelay: { min: 0, max: 10 },
  mouseType: { min: 0, max: 2 },
  wheelType: { min: 0, max: 2 },
  hideType: { min: 0, max: 5 },
  ttsRate: { min: TTS_RATE_MIN, max: TTS_RATE_MAX },
} as const

/** 行间距滑块的范围 / 步长（取自 READER_NUMERIC_LIMITS.spacingY 的 clamp 区间）。 */
export const SPACING_Y_RANGE = {
  min: READER_NUMERIC_LIMITS.spacingY.min,
  max: READER_NUMERIC_LIMITS.spacingY.max,
  step: 0.05,
}

/** TTS 语速滑块的范围 / 步长（0.8–2.0，默认 1.0）。 */
export const TTS_RATE_RANGE = {
  min: READER_NUMERIC_LIMITS.ttsRate.min,
  max: READER_NUMERIC_LIMITS.ttsRate.max,
  step: 0.05,
}

type NumericLimitKey = keyof typeof READER_NUMERIC_LIMITS

/** 把单个数值输入变成 finite 且在区间内的 number；空串 / NaN / undefined → 默认值。 */
function normalizedNumber(value: unknown, key: NumericLimitKey): number {
  const { min, max } = READER_NUMERIC_LIMITS[key]
  const fallback = DEFAULT_READER_CONFIG[key] as number
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * 保存前归一化阅读设置：
 * - 数值字段保证 finite 并夹到合法区间（清空的 number 输入 → 默认值）；
 * - chapterRegex 去首尾空白，空白串存 ''（= 用默认章节规则）。
 * 返回新对象，不修改入参。
 */
export function normalizeReaderSettings(cfg: ReaderConfig): ReaderConfig {
  return {
    ...cfg,
    opacity: normalizedNumber(cfg.opacity, 'opacity'),
    fontSize: normalizedNumber(cfg.fontSize, 'fontSize'),
    spacing: normalizedNumber(cfg.spacing, 'spacing'),
    spacingY: normalizedNumber(cfg.spacingY, 'spacingY'),
    numOfPage: Math.round(normalizedNumber(cfg.numOfPage, 'numOfPage')),
    wheelDelay: Math.round(normalizedNumber(cfg.wheelDelay, 'wheelDelay')),
    autoPage: Math.round(normalizedNumber(cfg.autoPage, 'autoPage')),
    winWidth: Math.round(normalizedNumber(cfg.winWidth, 'winWidth')),
    winHeight: Math.round(normalizedNumber(cfg.winHeight, 'winHeight')),
    intoDelay: normalizedNumber(cfg.intoDelay, 'intoDelay'),
    pageType: cfg.pageType === 2 ? 2 : 1,
    mouseType: Math.trunc(normalizedNumber(cfg.mouseType, 'mouseType')),
    wheelType: Math.trunc(normalizedNumber(cfg.wheelType, 'wheelType')),
    hideType: Math.trunc(normalizedNumber(cfg.hideType, 'hideType')),
    chapterRegex: typeof cfg.chapterRegex === 'string' ? cfg.chapterRegex.trim() : '',
    ttsRate: clampTtsRate(cfg.ttsRate),
  }
}

/** 表单是否有未保存的更改（用于底部提示）。 */
export function isReaderSettingsDirty(draft: ReaderConfig, saved: ReaderConfig): boolean {
  return JSON.stringify(draft) !== JSON.stringify(saved)
}
