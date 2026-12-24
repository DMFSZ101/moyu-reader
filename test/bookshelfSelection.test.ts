import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from '@vue/compiler-sfc'

const bookshelfSrc = readFileSync(new URL('../src/main/components/Bookshelf.vue', import.meta.url), 'utf8')
const bookCardSrc = readFileSync(new URL('../src/main/components/BookCard.vue', import.meta.url), 'utf8')

describe('Bookshelf: individual multi-select wiring', () => {
  it('BookCard emits the whole Book object for toggle-select', () => {
    expect(bookCardSrc).toMatch(/\(e:\s*'toggle-select',\s*book:\s*Book\)/)
    expect(bookCardSrc).toContain("emit('toggle-select', props.book)")
  })

  it('Bookshelf maps the emitted Book to its id before calling toggleSelect', () => {
    const { descriptor } = parse(bookshelfSrc, { filename: 'Bookshelf.vue' })
    const template = descriptor.template?.content ?? ''
    // The handler receives a Book object, so pass $event.id (not the object) to the Set<string> toggle.
    expect(template).toMatch(/<BookCard[\s\S]*?@toggle-select="toggleSelect\(\$event\.id\)"/)
    expect(template).not.toMatch(/@toggle-select="toggleSelect"/)
  })
})
