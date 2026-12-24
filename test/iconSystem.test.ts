import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ICON_SPRITE } from '../src/shared/icon-sprite'

function vues(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...vues(p))
    else if (e.name.endsWith('.vue')) out.push(p)
  }
  return out
}

const componentsDir = fileURLToPath(new URL('../src/main/components', import.meta.url))

describe('icon system v4: sprite + Icon component', () => {
  it('ICON_SPRITE has all 49 unique symbol ids (including logo-fish)', () => {
    const ids = [...ICON_SPRITE.matchAll(/<symbol\s+id="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toHaveLength(49)
    expect(new Set(ids).size).toBe(49)
    expect(ids).toContain('logo-fish')
    expect(ids).toContain('i-search')
    expect(ids).toContain('i-target')
    expect(ids).toContain('i-sort')
    expect(ids).toContain('i-exit')
  })

  it('Icon.vue derives viewBox from the icon id and renders a <use>', () => {
    const src = readFileSync(new URL('../src/main/components/Icon.vue', import.meta.url), 'utf8')
    expect(src).toContain("'0 0 48 48'")
    expect(src).toContain("'0 0 24 24'")
    expect(src).toContain('logo-fish')
    expect(src).toContain('<use :href="`#${iconId}`" />')
    expect(src).toContain('ariaLabel')
    expect(src).toContain('size?: number | string')
  })

  it('main.ts injects ICON_SPRITE at startup and components no longer import lucide-vue-next', () => {
    const mainSrc = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8')
    expect(mainSrc).toContain("from '../shared/icon-sprite'")
    expect(mainSrc).toContain("document.body.insertAdjacentHTML('afterbegin', ICON_SPRITE)")

    const vueFiles = vues(componentsDir)
    expect(vueFiles.length).toBeGreaterThan(10)
    for (const f of vueFiles) {
      expect(readFileSync(f, 'utf8')).not.toContain('lucide-vue-next')
    }
  })
})
