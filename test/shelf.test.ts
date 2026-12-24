import { beforeEach, describe, expect, it } from 'vitest'
import type { Book } from '../src/shared/types'
import {
  BOOK_SORT_OPTIONS,
  batchRemoveBooks,
  batchSetKind,
  bookLastReadAt,
  bookWordCount,
  sortBooks,
} from '../src/main/shelf'

const store = new Map<string, any>()

;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => ({ value: v })),
      remove: (k: string) => store.delete(k),
    },
  },
}

function book(id: string, extra: Partial<Book> = {}): Book {
  return { id, type: 'txt', name: '书' + id, path: 'reader/' + id + '/content0', progress: 0, ...extra }
}

beforeEach(() => store.clear())

describe('shelf: sorting', () => {
  it('sorts by reading history (lastReadAt, with updateTime fallback only when reading has started)', () => {
    const list = [
      book('a', { lastReadAt: 100 }),
      book('b', { lastReadAt: 300 }),
      book('c', { updateTime: 200, progress: 5 }),
      book('d', {}),
    ]
    expect(sortBooks(list, 'recent').map((b) => b.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(bookLastReadAt(list[0])).toBe(100)
    expect(bookLastReadAt(list[2])).toBe(200)
    // 从未读过的书不拿 updateTime 冒充「最近阅读」→ 0 → 列表显示「未读」
    expect(bookLastReadAt(list[3])).toBe(0)
  })

  it('sorts by word count (textLength) descending', () => {
    const list = [book('a', { textLength: 10 }), book('b', { textLength: 500 }), book('c', {})]
    expect(sortBooks(list, 'chars').map((b) => b.id)).toEqual(['b', 'a', 'c'])
    expect(bookWordCount(list[1])).toBe(500)
  })

  it('sorts by progress / title and default keeps original order', () => {
    const list = [book('a', { progress: 10, textLength: 100 }), book('b', { progress: 50, textLength: 100 })]
    expect(sortBooks(list, 'progress').map((b) => b.id)).toEqual(['b', 'a'])
    expect(sortBooks([book('b', { name: '乙' }), book('a', { name: '甲' })], 'title').map((b) => b.name)).toEqual([
      '甲',
      '乙',
    ])
    expect(sortBooks(list, 'default').map((b) => b.id)).toEqual(['a', 'b'])
    expect(sortBooks(list)).not.toBe(list)
  })

  it('exposes the sort option list including 阅读历史 and 字数', () => {
    const labels = BOOK_SORT_OPTIONS.map((o) => o.label)
    expect(labels).toContain('阅读历史')
    expect(labels).toContain('字数')
    expect(BOOK_SORT_OPTIONS.map((o) => o.value)).toContain('recent')
    expect(BOOK_SORT_OPTIONS.map((o) => o.value)).toContain('chars')
  })
})

describe('shelf: batch operations', () => {
  it('batchSetKind sets kind for every selected book and counts them', () => {
    store.set('reader/book/1', book('1'))
    store.set('reader/book/2', book('2'))
    expect(batchSetKind(['1', '2', 'missing'], '武侠')).toBe(2)
    expect(store.get('reader/book/1').kind).toBe('武侠')
    expect(store.get('reader/book/2').kind).toBe('武侠')
  })

  it('batchRemoveBooks removes selected books and ignores missing ids', () => {
    store.set('reader/book/1', book('1'))
    store.set('reader/book/2', book('2'))
    store.set('reader/1/content0', 'text')
    expect(batchRemoveBooks(['1', 'missing'])).toBe(1)
    expect(store.has('reader/book/1')).toBe(false)
    expect(store.has('reader/1/content0')).toBe(false)
    expect(store.has('reader/book/2')).toBe(true)
  })
})
