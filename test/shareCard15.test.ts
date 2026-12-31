import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUOTE,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  buildShareCardSvg,
  escapeXml,
  normalizeShareCardInput,
  wrapText,
} from '../node/share-card'

describe('share-card: input validation', () => {
  it('normalizes light/dark, progress clamp, defaults quote/author', () => {
    const m = normalizeShareCardInput({ title: ' 书 ', progress: 180, quote: '  ' })
    expect(m).toEqual({ title: '书', author: '', progress: 100, quote: DEFAULT_QUOTE, theme: 'light' })
    expect(normalizeShareCardInput({ title: '书', progress: -3, theme: 'dark' }).progress).toBe(0)
    expect(normalizeShareCardInput({ title: '书', progress: 'x', theme: 'other' })).toMatchObject({ theme: 'light', progress: 0 })
  })

  it('rejects invalid inputs and overlong fields', () => {
    expect(() => normalizeShareCardInput(null)).toThrow()
    expect(() => normalizeShareCardInput({ title: '' })).toThrow(/书名/)
    expect(() => normalizeShareCardInput({ title: '字'.repeat(61) })).toThrow(/书名/)
    expect(() => normalizeShareCardInput({ title: 'x', author: '字'.repeat(41) })).toThrow(/作者/)
    expect(() => normalizeShareCardInput({ title: 'x', quote: '字'.repeat(161) })).toThrow(/金句/)
  })
})

describe('share-card: XML escape / wrapping', () => {
  it('escapes XML special characters', () => {
    expect(escapeXml(`<b>&"'`)).toBe('&lt;b&gt;&amp;&quot;&apos;')
  })

  it('wraps by visual width, respects explicit newlines and max lines with ellipsis', () => {
    expect(wrapText('abcdefgh', 4, 2)).toEqual(['abcd', 'efgh'])
    expect(wrapText('一二三四五', 4, 2)).toEqual(['一二', '三…'])
    expect(wrapText('甲\n乙\n丙', 10, 2)).toEqual(['甲', '乙'])
    expect(wrapText('😀😀😀', 2, 2)).toEqual(['😀', '😀…'])
    expect(wrapText('', 10, 2)).toEqual([''])
  })
})

describe('share-card: SVG', () => {
  it('renders 1080×1440 PNG-oriented SVG with title/author/quote/progress', () => {
    const svg = buildShareCardSvg({ title: '墨玉<书>', author: '作者&甲', progress: 42, quote: '"金句"<script>', theme: 'dark' })
    expect(svg).toContain(`width="${SHARE_CARD_WIDTH}"`)
    expect(svg).toContain(`height="${SHARE_CARD_HEIGHT}"`)
    expect(svg).toContain('墨玉&lt;书&gt;')
    expect(svg).toContain('作者&amp;甲')
    expect(svg).toContain('&quot;金句&quot;&lt;script&gt;')
    expect(svg).toContain('42%')
    expect(svg).toContain('#0d1f1b')
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('href=')
    expect(svg).not.toContain('url(http')
    expect(svg).not.toContain('<image')
    expect(svg).not.toContain('<image')
  })

  it('light theme uses light palette and defaults quote when empty', () => {
    const svg = buildShareCardSvg({ title: '书', quote: '', theme: 'light' })
    expect(svg).toContain('#f7f2e7')
    expect(svg).toContain(DEFAULT_QUOTE)
    expect(svg).not.toContain('#0d1f1b')
  })
})
