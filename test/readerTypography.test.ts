import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const app = readFileSync(new URL('../src/reader/ReaderApp.vue', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/reader/reader.css', import.meta.url), 'utf8')
const readerMain = readFileSync(new URL('../src/reader/main.ts', import.meta.url), 'utf8')
const bookshelf = readFileSync(new URL('../src/main/components/Bookshelf.vue', import.meta.url), 'utf8')

describe('ReaderApp typography', () => {
  it('clamps line-height to at least 1.5× fontSize (comfortable CJK reading, not 1.25)', () => {
    expect(app).toContain('Math.ceil(Math.max(cfg.spacingY, 1.5) * cfg.fontSize)')
    expect(css).toContain('line-height: 1.6;')
  })

  it('gives a quiet default letter-spacing when the user has not set one (0 → .01em)', () => {
    expect(app).toContain("s.letterSpacing = cfg.spacing ? `${cfg.spacing}px` : '.01em'")
  })

  it('applies the configured font family (FONT_FAMILY_STACKS) — tokens are bundled for the reader', () => {
    expect(app).toContain('s.fontFamily = fontFamilyStack(cfg.fontFamily')
    expect(readerMain).toContain("import '../main/tokens.css'")
  })

  it('has a top chapter header element fed by content messages', () => {
    expect(app).toContain('<div id="chapterHead"')
    expect(app).toContain('renderChapterHead(msg)')
    expect(app).toContain("titleEl.className = 'ch-title'")
    expect(app).toContain("metaEl.className = 'ch-meta'")
    expect(app).toContain('${idx + 1} / ${count}')
    expect(app).not.toContain('显示：${title}')
    expect(css).toContain('#chapterHead')
    expect(css).toContain('#chapterHead .ch-meta')
  })

  it('wraps the in-body chapter heading line with the .chapter-title hierarchy (P0-5)', () => {
    expect(app).toContain('function setBookText')
    expect(app).toContain("span.className = 'chapter-title'")
    expect(app).toContain('setBookText(text.slice(0, count))')
    expect(css).toContain('#bookContent .chapter-title')
    expect(css).toContain('font-weight: 600')
    expect(css).toContain('font-size: 1.3em')
  })

  it('#bookContent has breathing room and justification instead of a 2px/5px clip', () => {
    expect(css).not.toContain('padding: 2px 5px;')
    expect(css).toContain('padding: 44px 28px 30px;')
    expect(css).toContain('text-align: justify;')
  })
})

describe('Bookshelf: only the book list scrolls', () => {
  it('wraps the grid in a .list-scroll container and keeps .shelf overflow hidden', () => {
    expect(bookshelf).toContain('class="list-scroll"')
    expect(bookshelf).toContain('.list-scroll {')
    expect(bookshelf).toContain('overflow-y: auto;')
    const shelf = bookshelf.slice(bookshelf.indexOf('.shelf {'), bookshelf.indexOf('.tagrow {'))
    expect(shelf).toContain('overflow: hidden;')
  })
})
