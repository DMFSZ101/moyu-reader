import { describe, it, expect } from 'vitest'
import { DEFAULT_READER_CONFIG } from '../src/shared/types'
import {
  BG_COLOR_PRESETS,
  FONT_COLOR_PRESETS,
  FONT_FAMILY_OPTIONS,
  HIDE_TYPE_OPTIONS,
  MOUSE_TYPE_OPTIONS,
  SETTINGS_TABS,
  SETTINGS_TAB_FIELDS,
  SHORTCUT_FIELDS,
  SPACING_Y_OPTIONS,
  SPACING_Y_RANGE,
  WHEEL_TYPE_OPTIONS,
  bgColorFromHex,
  chapterRegexChanged,
  colorAlpha,
  colorToHex,
  fontColorFromHex,
  fontFamilyStack,
  isReaderSettingsDirty,
  normalizeReaderSettings,
  validateChapterRegex,
} from '../src/main/readerSettings'

describe('readerSettings', () => {
  it('exposes the three Task 10 tabs plus the Task 13 其他 tab and the AI 功能 tab', () => {
    expect(SETTINGS_TABS.map(t => t.key)).toEqual(['appearance', 'paging', 'window', 'other', 'ai'])
    expect(SETTINGS_TABS.map(t => t.label)).toEqual(['外观', '翻页', '窗口与隐藏', '其他', 'AI 功能'])
  })

  it('covers every ReaderConfig field named by the plan across tabs', () => {
    expect(SETTINGS_TAB_FIELDS.appearance).toEqual([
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
    ])
    expect(SETTINGS_TAB_FIELDS.paging).toEqual([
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
    ])
    expect(SETTINGS_TAB_FIELDS.window).toEqual([
      'winWidth',
      'winHeight',
      'isMove',
      'hideType',
      'intoDelay',
      'showPercent',
      'customDrag',
      'smallIcon',
      'chapterRegex',
    ])
    expect(SETTINGS_TAB_FIELDS.other).toEqual(['ttsRate'])
    // AI 设置不在 ReaderConfig 里（单独存 ui/ai-settings），字段列表是空占位
    expect(SETTINGS_TAB_FIELDS.ai).toEqual([])
  })

  it('all tab field names are real ReaderConfig keys and each appears on exactly one tab', () => {
    const all = Object.values(SETTINGS_TAB_FIELDS).flat()
    expect(new Set(all).size).toBe(all.length)
    for (const k of all) expect(k in DEFAULT_READER_CONFIG).toBe(true)
  })

  it('hideType options cover 0-5 with labels', () => {
    expect(HIDE_TYPE_OPTIONS.map(o => o.value)).toEqual([0, 1, 2, 3, 4, 5])
    expect(HIDE_TYPE_OPTIONS.every(o => o.label.length > 0)).toBe(true)
    expect(HIDE_TYPE_OPTIONS.some(o => o.value === DEFAULT_READER_CONFIG.hideType)).toBe(true)
  })

  it('mouse / wheel options match the ReaderApp semantics and defaults', () => {
    expect(MOUSE_TYPE_OPTIONS.map(o => o.value)).toEqual([0, 1, 2])
    expect(WHEEL_TYPE_OPTIONS.map(o => o.value)).toEqual([0, 1, 2])
    expect(MOUSE_TYPE_OPTIONS.some(o => o.value === DEFAULT_READER_CONFIG.mouseType)).toBe(true)
    expect(WHEEL_TYPE_OPTIONS.some(o => o.value === DEFAULT_READER_CONFIG.wheelType)).toBe(true)
  })

  it('fontFamily options include the default value and a stack fallback for unknown values', () => {
    expect(FONT_FAMILY_OPTIONS.length).toBe(4)
    expect(FONT_FAMILY_OPTIONS.some(o => o.value === DEFAULT_READER_CONFIG.fontFamily)).toBe(true)
    expect(fontFamilyStack('song')).toBe('var(--font-serif)')
    expect(fontFamilyStack('unknown-family')).toBe(fontFamilyStack('default'))
  })

  it('spacingY options include the default 1.4', () => {
    expect(SPACING_Y_OPTIONS).toContain(DEFAULT_READER_CONFIG.spacingY)
  })

  it('SPACING_Y_RANGE covers the default and stays inside the numeric clamp', () => {
    expect(SPACING_Y_RANGE.min).toBeLessThanOrEqual(DEFAULT_READER_CONFIG.spacingY)
    expect(SPACING_Y_RANGE.max).toBeGreaterThanOrEqual(DEFAULT_READER_CONFIG.spacingY)
    expect(SPACING_Y_RANGE.min).toBeGreaterThanOrEqual(0)
    expect(SPACING_Y_RANGE.step).toBeGreaterThan(0)
  })

  it('BG_COLOR_PRESETS are distinct #rrggbb swatches with labels', () => {
    expect(BG_COLOR_PRESETS.length).toBeGreaterThan(3)
    expect(new Set(BG_COLOR_PRESETS.map((p) => p.value)).size).toBe(BG_COLOR_PRESETS.length)
    for (const p of BG_COLOR_PRESETS) {
      expect(p.value).toMatch(/^#[0-9a-f]{6}$/i)
      expect(p.name.length).toBeGreaterThan(0)
    }
  })

  it('FONT_COLOR_PRESETS are distinct #rrggbb swatches with labels too (same panel design as bgColor)', () => {
    expect(FONT_COLOR_PRESETS.length).toBeGreaterThan(3)
    expect(new Set(FONT_COLOR_PRESETS.map((p) => p.value)).size).toBe(FONT_COLOR_PRESETS.length)
    for (const p of FONT_COLOR_PRESETS) {
      expect(p.value).toMatch(/^#[0-9a-f]{6}$/i)
      expect(p.name.length).toBeGreaterThan(0)
    }
  })

  it('fontColorFromHex builds rgba and preserves the previous fontColor alpha', () => {
    expect(fontColorFromHex('#ffffff', 'rgb(11,11,11,0.8)')).toBe('rgba(255, 255, 255, 0.8)')
    expect(fontColorFromHex('#1c1a15', '#000')).toBe('rgba(28, 26, 21, 1)')
  })

  it('colorToHex parses the bgColor forms used by ReaderConfig', () => {
    expect(colorToHex('rgb(244,245,247, 0.3)')).toBe('#f4f5f7')
    expect(colorToHex('rgba(11,11,11,0.8)')).toBe('#0b0b0b')
    expect(colorToHex('#abc')).toBe('#aabbcc')
    expect(colorToHex('#1E293B')).toBe('#1e293b')
    expect(colorToHex('not-a-color')).toBe('#ffffff')
  })

  it('colorAlpha reads alpha from rgb()/rgba()/8-digit hex and defaults to 1', () => {
    expect(colorAlpha('rgb(244,245,247, 0.3)')).toBe(0.3)
    expect(colorAlpha('rgba(11,11,11,0.8)')).toBe(0.8)
    expect(colorAlpha('#11223344')).toBeCloseTo(0.27, 2)
    expect(colorAlpha('#fff')).toBe(1)
  })

  it('bgColorFromHex builds rgba from a swatch and preserves the previous alpha', () => {
    expect(bgColorFromHex('#ffffff', 'rgb(244,245,247, 0.3)')).toBe('rgba(255, 255, 255, 0.3)')
    expect(bgColorFromHex('#1e293b', '#fff')).toBe('rgba(30, 41, 59, 1)')
    expect(bgColorFromHex('#abc', 'rgba(0,0,0,0.5)')).toBe('rgba(170, 187, 204, 0.5)')
  })

  it('shortcut fields cover the 8 shortcut keys on the paging tab', () => {
    expect(SHORTCUT_FIELDS.map(s => s.key)).toEqual([
      'prev',
      'next',
      'prev1',
      'next1',
      'prev2',
      'next2',
      'prevChapter',
      'nextChapter',
    ])
  })

  it('validateChapterRegex accepts blank and valid patterns, reports invalid ones', () => {
    expect(validateChapterRegex('')).toBeNull()
    expect(validateChapterRegex('   ')).toBeNull()
    expect(validateChapterRegex('^第[0-9]+章')).toBeNull()
    expect(validateChapterRegex('  ^第[0-9]+章  ')).toBeNull()
    const err = validateChapterRegex('(')
    expect(typeof err).toBe('string')
    expect((err as string).length).toBeGreaterThan(0)
  })

  it('chapterRegexChanged compares trimmed values (blank == empty)', () => {
    expect(chapterRegexChanged('', '')).toBe(false)
    expect(chapterRegexChanged('   ', '')).toBe(false)
    expect(chapterRegexChanged('  ^第.+章$  ', '^第.+章$')).toBe(false)
    expect(chapterRegexChanged('', '^第.+章$')).toBe(true)
    expect(chapterRegexChanged('^A$', '^B$')).toBe(true)
  })

  it('normalizeReaderSettings trims chapterRegex and stores "" for whitespace-only', () => {
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, chapterRegex: '   ' }).chapterRegex).toBe('')
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, chapterRegex: '  ^第.+章$  ' }).chapterRegex).toBe('^第.+章$')
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, chapterRegex: '' }).chapterRegex).toBe('')
  })

  it('normalizeReaderSettings clamps out-of-range numeric fields', () => {
    const cfg = normalizeReaderSettings({
      ...DEFAULT_READER_CONFIG,
      opacity: 9,
      fontSize: 999,
      spacing: 999,
      spacingY: 99,
      numOfPage: 0,
      wheelDelay: -50,
      autoPage: 99999,
      winWidth: 1,
      winHeight: 1,
      intoDelay: 99,
      ttsRate: 9,
    })
    expect(cfg.opacity).toBe(1)
    expect(cfg.fontSize).toBe(64)
    expect(cfg.spacing).toBe(15)
    expect(cfg.spacingY).toBe(2.5)
    expect(cfg.numOfPage).toBe(1)
    expect(cfg.wheelDelay).toBe(0)
    expect(cfg.autoPage).toBe(300)
    expect(cfg.winWidth).toBe(200)
    expect(cfg.winHeight).toBe(30)
    expect(cfg.intoDelay).toBe(10)
    expect(cfg.ttsRate).toBe(2)
  })

  it('ttsRate defaults to 1.0 and is clamped to 0.8–2.0', () => {
    expect(DEFAULT_READER_CONFIG.ttsRate).toBe(1.0)
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, ttsRate: 0.1 }).ttsRate).toBe(0.8)
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, ttsRate: 5 }).ttsRate).toBe(2)
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, ttsRate: NaN }).ttsRate).toBe(1.0)
    expect(normalizeReaderSettings({ ...DEFAULT_READER_CONFIG, ttsRate: 1.234 }).ttsRate).toBe(1.23)
  })

  it('normalizeReaderSettings replaces emptied/non-finite numeric inputs with defaults', () => {
    const cfg = normalizeReaderSettings({
      ...DEFAULT_READER_CONFIG,
      fontSize: '' as unknown as number,
      opacity: NaN,
      winWidth: undefined as unknown as number,
      winHeight: Infinity,
    })
    expect(cfg.fontSize).toBe(DEFAULT_READER_CONFIG.fontSize)
    expect(cfg.opacity).toBe(DEFAULT_READER_CONFIG.opacity)
    expect(cfg.winWidth).toBe(DEFAULT_READER_CONFIG.winWidth)
    expect(cfg.winHeight).toBe(DEFAULT_READER_CONFIG.winHeight)
  })

  it('normalizeReaderSettings is idempotent, does not mutate input and keeps defaults intact', () => {
    const input = { ...DEFAULT_READER_CONFIG }
    const out = normalizeReaderSettings(input)
    expect(out).toEqual(DEFAULT_READER_CONFIG)
    expect(input).toEqual(DEFAULT_READER_CONFIG)
    expect(normalizeReaderSettings(out)).toEqual(out)
  })

  it('isReaderSettingsDirty compares drafts field by field', () => {
    const saved = { ...DEFAULT_READER_CONFIG }
    expect(isReaderSettingsDirty({ ...saved }, saved)).toBe(false)
    expect(isReaderSettingsDirty({ ...saved, fontSize: 20 }, saved)).toBe(true)
    expect(isReaderSettingsDirty({ ...saved, keepFormat: true }, saved)).toBe(true)
  })
})
