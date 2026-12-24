import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const src = readFileSync(new URL('../src/reader/ReaderApp.vue', import.meta.url), 'utf8')

function fnBody(name: string): string {
  const start = src.indexOf(`function ${name}(`)
  if (start < 0) return ''
  const end = src.indexOf('\n}', start)
  return src.slice(start, end)
}

describe('ReaderApp: TTS controls are exempt from mouse page turn', () => {
  it('onMouseDown / onMouseUp early-return for targets inside percentEl, ttsBtnEl and ttsMenuEl', () => {
    expect(src).toContain('isMousePageControlTarget(target, [percentEl, ttsBtnEl, ttsMenuEl, ttsMenuItemEl])')
    expect(src).not.toContain('closeBtnEl')
    expect(fnBody('onMouseDown')).toContain('if (isMousePageExempt(e.target)) return')
    expect(fnBody('onMouseUp')).toContain('if (isMousePageExempt(e.target)) return')
  })
})
