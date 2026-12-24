import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const app = readFileSync(new URL('../src/reader/ReaderApp.vue', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/reader/reader.css', import.meta.url), 'utf8')
const controller = readFileSync(new URL('../src/main/readerController.ts', import.meta.url), 'utf8')
const protocol = readFileSync(new URL('../src/shared/protocol.ts', import.meta.url), 'utf8')

describe('reader: no scrolling at all', () => {
  it('#bookContent uses overflow:hidden and no scrollbar-hiding rules remain', () => {
    expect(css).toContain('overflow: hidden;')
    expect(css).not.toContain('overflow-y: auto;')
    expect(css).not.toContain('scrollbar-width: none;')
    expect(css).not.toContain('-ms-overflow-style: none;')
  })

  it('ReaderApp has no scroll-height based page logic', () => {
    expect(app).not.toContain('isShowScroll')
    expect(app).not.toContain('scrollTop')
  })
})

describe('reader: no close button inside the reader (moved to the main window menu)', () => {
  it('does not render #closeBtn or reference closeBtnEl', () => {
    expect(app).not.toContain('id="closeBtn"')
    expect(app).not.toContain('closeBtnEl')
  })

  it('does not define / handle a close message', () => {
    expect(protocol).not.toContain("kind: 'close'")
    expect(controller).not.toContain("case 'close':")
  })
})
