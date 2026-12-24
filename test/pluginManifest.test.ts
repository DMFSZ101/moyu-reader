import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')) as {
  features: Array<{ code: string; cmds: unknown[] }>
}

describe('plugin.json feature cmds (uTools review: 每个功能指令 ≤5)', () => {
  it('every feature has at most 5 cmds', () => {
    for (const f of manifest.features) {
      expect(f.cmds.length, `${f.code} cmds`).toBeLessThanOrEqual(5)
    }
  })

  it('main secret-reader keeps the 5 essential commands', () => {
    const main = manifest.features.find((f) => f.code === 'secret-reader')!
    expect(main.cmds).toHaveLength(5)
    expect(main.cmds).toContain('阅读')
    expect(main.cmds).toContain('墨玉')
    expect(main.cmds).toContain('read')
    expect(main.cmds).toContain('moyuread')
    expect(main.cmds.some((c) => typeof c === 'object' && (c as any).type === 'files')).toBe(true)
  })
})
