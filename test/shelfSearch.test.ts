import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Book } from '../src/shared/types'
import { filterBooksByQuery } from '../src/main/shelf'

const header = readFileSync(new URL('../src/main/components/Header.vue', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/main/App.vue', import.meta.url), 'utf8')
const bookshelf = readFileSync(new URL('../src/main/components/Bookshelf.vue', import.meta.url), 'utf8')

function book(extra: Partial<Book> = {}): Book {
  return { id: '1', type: 'txt', name: '书名', path: 'reader/1/content0', progress: 0, ...extra }
}

describe('shelf search filter: filterBooksByQuery', () => {
  it('matches name / author / kind case-insensitively and trims the query', () => {
    const list = [
      book({ id: 'a', name: 'The Great Gatsby' }),
      book({ id: 'b', name: '无关', author: 'Fitzgerald' }),
      book({ id: 'c', name: '无关', kind: '武侠' }),
      book({ id: 'd', name: '完全无关' }),
    ]
    expect(filterBooksByQuery(list, 'gatsby').map((b) => b.id)).toEqual(['a'])
    expect(filterBooksByQuery(list, 'FITZ').map((b) => b.id)).toEqual(['b'])
    expect(filterBooksByQuery(list, '武').map((b) => b.id)).toEqual(['c'])
    expect(filterBooksByQuery(list, '  gatsby  ').map((b) => b.id)).toEqual(['a'])
  })

  it('returns the full list for an empty/blank query and [] when nothing matches', () => {
    const list = [book({ id: 'a' }), book({ id: 'b' })]
    expect(filterBooksByQuery(list, '')).toEqual(list)
    expect(filterBooksByQuery(list, '   ')).toEqual(list)
    expect(filterBooksByQuery(list, '不存在')).toEqual([])
  })
})

describe('shelf search filter: wiring', () => {
  it('App topbar search binds shelfQuery and Enter → global-search; Bookshelf keeps clear emit and no local input', () => {
    expect(bookshelf).toContain("(e: 'update:query', value: string): void")
    // 浮玉：搜索输入在 App topbar（v-model shelfQuery，Enter 打开跨书全文搜索）
    expect(app).toContain('aria-label="搜索书架"')
    expect(app).toContain('placeholder="搜索书名、作者或分类"')
    expect(app).toContain('v-model="shelfQuery"')
    expect(app).toContain('@keydown.enter.prevent="openGlobalSearch(shelfQuery)"')
    // Bookshelf 仍通过 update:query 通知父级清空搜索（空态「清空搜索」按钮）
    expect(bookshelf).toMatch(/function clearQuery\(\)[\s\S]{0,120}emit\('update:query', ''\)/)
    // Bookshelf 不再保留本地搜索输入框
    expect(bookshelf).not.toContain('aria-label="搜索书架"')
    expect(bookshelf).not.toContain('placeholder="搜索书名、作者或分类"')
    // Header 仍只含品牌：搜索框在 App topbar，不回到 Header，也不在 Bookshelf
    expect(header).not.toContain('placeholder="搜索书名、作者或分类"')
  })

  it('App keeps shelfQuery and passes it to Bookshelf (v-model:query)', () => {
    expect(app).toContain('shelfQuery')
    expect(app).toContain('v-model:query="shelfQuery"')
  })

  it('Bookshelf filters visibleBooks through filterBooksByQuery(query) and keeps the filtered count', () => {
    expect(bookshelf).toContain('defineProps<{ books: Book[]; query?: string }>')
    expect(bookshelf).toMatch(/filterBooksByQuery\([^\n]*props\.query/)
    expect(bookshelf).toContain('显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本')
    expect(bookshelf).toContain('没有找到匹配的书')
  })
})
