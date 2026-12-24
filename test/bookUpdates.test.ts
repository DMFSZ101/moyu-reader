import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Book } from '../src/shared/types'
import {
  countUpdatedBooks,
  filterUpdatedBooks,
  getNewChapterCount,
  hasBookUpdate,
  isBookUpdateFollowed,
  isJustUpdated,
  markOnlineBookSeen,
  updateBadgeText,
  withUpdateFollowed,
} from '../src/main/bookUpdates'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const bookCard = read('../src/main/components/BookCard.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const app = read('../src/main/App.vue')

function bk(patch: Partial<Book> = {}): Book {
  return { id: 'b1', type: '在线', name: '书', path: 'https://x', progress: 0, chapterCount: 100, ...patch }
}

describe('bookUpdates: 关注更新 · 规则版 纯函数', () => {
  it('getNewChapterCount: newChapters > 0 才算，非法值当 0', () => {
    expect(getNewChapterCount(bk())).toBe(0)
    expect(getNewChapterCount(bk({ onlineSync: { newChapters: 0 } }))).toBe(0)
    expect(getNewChapterCount(bk({ onlineSync: { newChapters: -3 } }))).toBe(0)
    expect(getNewChapterCount(bk({ onlineSync: { newChapters: 3 } }))).toBe(3)
    expect(getNewChapterCount(bk({ onlineSync: { newChapters: 2.9 } }))).toBe(2)
    expect(getNewChapterCount(bk({ onlineSync: { newChapters: Number.NaN } }))).toBe(0)
  })

  it('hasBookUpdate: newChapters > 0 且关注中才为 true；followed === false 不算', () => {
    expect(hasBookUpdate(bk({ onlineSync: { newChapters: 3 } }))).toBe(true)
    expect(hasBookUpdate(bk({ onlineSync: { newChapters: 0 } }))).toBe(false)
    expect(hasBookUpdate(bk())).toBe(false)
    expect(hasBookUpdate(bk({ onlineSync: { newChapters: 3, followed: false } }))).toBe(false)
  })

  it('isBookUpdateFollowed 默认 true；withUpdateFollowed 可取消 / 恢复关注', () => {
    expect(isBookUpdateFollowed(bk())).toBe(true)
    expect(isBookUpdateFollowed(bk({ onlineSync: { followed: true } }))).toBe(true)
    const off = withUpdateFollowed(bk({ onlineSync: { newChapters: 3 } }), false)
    expect(off.onlineSync).toEqual({ newChapters: 3, followed: false })
    expect(isBookUpdateFollowed(off)).toBe(false)
    expect(withUpdateFollowed(off, true).onlineSync).toMatchObject({ followed: true, newChapters: 3 })
  })

  it('filterUpdatedBooks: 只留关注中且有 newChapters > 0 的书，顺序不变', () => {
    const books = [
      bk({ id: 'a', onlineSync: { newChapters: 2 } }),
      bk({ id: 'b', onlineSync: { newChapters: 0 } }),
      bk({ id: 'c', onlineSync: { newChapters: 5, followed: false } }),
      bk({ id: 'd', onlineSync: { newChapters: 1 } }),
      bk({ id: 'e', type: 'txt' }),
    ]
    expect(filterUpdatedBooks(books).map(b => b.id)).toEqual(['a', 'd'])
    expect(countUpdatedBooks(books)).toBe(2)
    expect(filterUpdatedBooks([])).toEqual([])
  })

  it('updateBadgeText: 「更新 +N 章」；isJustUpdated 看 justUpdatedAt', () => {
    expect(updateBadgeText(bk({ onlineSync: { newChapters: 3 } }))).toBe('更新 +3 章')
    expect(updateBadgeText(bk())).toBe('')
    const now = 1_700_000_000_000
    expect(isJustUpdated(bk({ onlineSync: { justUpdatedAt: now - 1000 } }), now)).toBe(true)
    expect(isJustUpdated(bk({ onlineSync: { justUpdatedAt: now - 25 * 3600_000 } }), now)).toBe(false)
    expect(isJustUpdated(bk(), now)).toBe(false)
  })

  it('markOnlineBookSeen: newChapters 清 0、lastReadChapterCount = 章序号 + 1，其他字段保留；非在线书原样', () => {
    const book = bk({ chapterCount: 100, onlineSync: { newChapters: 4, lastCheckAt: 7, justUpdatedAt: 8, followed: true } })
    const seen = markOnlineBookSeen(book, 4)
    expect(seen).not.toBe(book)
    expect(seen.onlineSync).toEqual({
      newChapters: 0,
      lastCheckAt: 7,
      justUpdatedAt: 8,
      followed: true,
      lastReadChapterCount: 5,
    })
    const txt = bk({ type: 'txt' })
    expect(markOnlineBookSeen(txt, 4)).toBe(txt)
  })
})

describe('bookUpdates: UI 接线（Step 1）', () => {
  it('BookCard 有「更新 +N 章」徽标（网格封面 + 列表小 chip）与关注菜单', () => {
    expect(bookCard).toContain('update-badge')
    expect(bookCard).toContain('update-chip')
    expect(bookCard).toContain('updateText')
    expect(bookCard).toContain('toggle-follow')
    expect(bookCard).toContain('关注更新')
  })

  it('Bookshelf 有「有更新 (N)」筛选、启动行内提示和 filterUpdatedBooks', () => {
    expect(bookshelf).toContain('upd-filter')
    expect(bookshelf).toContain('有更新 ({{ updatedCount }})')
    expect(bookshelf).toContain('update-notice')
    expect(bookshelf).toContain('本书有更新')
    expect(bookshelf).toContain('filterUpdatedBooks')
    expect(bookshelf).toContain('updateOnly')
    expect(bookshelf).toContain('@toggle-follow="onToggleFollow"')
  })

  it('App 订阅 onBooksUpdated → reload 书架', () => {
    expect(app).toContain('onBooksUpdated')
    expect(app).toContain('offBooksUpdated = onBooksUpdated(reload)')
  })
})
