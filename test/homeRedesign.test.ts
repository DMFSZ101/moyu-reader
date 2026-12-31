import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import {
  SHELF_COLUMNS_KEY,
  SHELF_COLUMNS_DEFAULT,
  SHELF_COLUMNS_MAX,
  SHELF_COLUMNS_MIN,
  clampShelfColumns,
  shelfScale,
} from '../src/main/shelfColumns'
import { bookChapterLabel, coverTitleSize, coverTitleTier, relativeReadLabel } from '../src/main/shelf'
import type { Book } from '../src/shared/types'

const header = readFileSync(new URL('../src/main/components/Header.vue', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/main/App.vue', import.meta.url), 'utf8')
const bookshelf = readFileSync(new URL('../src/main/components/Bookshelf.vue', import.meta.url), 'utf8')
const bookCard = readFileSync(new URL('../src/main/components/BookCard.vue', import.meta.url), 'utf8')

describe('home redesign v11: topbar is brand only', () => {
  it('header has no search / more / old top-actions (all moved to tool row)', () => {
    expect(header).toContain('app-header')
    expect(header).toContain('brand-name')
    expect(header).not.toContain('placeholder="搜索书名、作者或分类"')
    expect(header).not.toContain('i-more')
    expect(header).not.toContain('top-actions')
  })

  it('toolbar keeps tool-panel / action row / online search; search and import live in the App topbar', () => {
    expect(bookshelf).toContain('class="tool-panel"')
    expect(bookshelf).toContain('class="toolbar-line"')
    expect(bookshelf).toContain('class="action-row"')
    expect(bookshelf).toContain('在线搜书')
    // 浮玉：搜索框与导入按钮上移 App topbar
    expect(app).toContain('aria-label="搜索书架"')
    expect(app).toContain('placeholder="搜索书名、作者或分类"')
    expect(app).toContain('v-model="shelfQuery"')
    expect(app).toContain('@keydown.enter.prevent="openGlobalSearch(shelfQuery)"')
    expect(app).toContain('ImportButton')
    expect(app).toContain('导入书籍')
    expect(app).toContain('@imported="reload"')
    // Bookshelf 不再保留本地搜索框 / 导入按钮（避免双监听与重复入口）
    expect(bookshelf).not.toContain('aria-label="搜索书架"')
    expect(bookshelf).not.toContain('placeholder="搜索书名、作者或分类"')
    expect(bookshelf).not.toContain('ImportButton')
  })

  it('tool row has the 全部 ▾ 3-col category dropdown + icon sort + view switch', () => {
    expect(bookshelf).toContain('class="menu cat-menu"')
    expect(bookshelf).toContain('grid-template-columns: repeat(3, 1fr)')
    expect(bookshelf).toContain('class="view-switch"')
    expect(bookshelf).toContain('列表视图')
    expect(bookshelf).toContain('网格视图')
    expect(bookshelf).toContain('i-sort')
  })
})

describe('home redesign v11: more menu collects low-frequency entries', () => {
  it('keeps every old entry plus the new v11-v10 entries', () => {
    expect(bookshelf).toContain("emit('sources')")
    expect(bookshelf).toContain("emit('legado')")
    expect(bookshelf).toContain("emit('stats')")
    expect(bookshelf).toContain("emit('settings')")
    expect(bookshelf).toContain("emit('backup')")
    expect(bookshelf).toContain("emit('global-search'")
    expect(bookshelf).toContain("emit('mask')")
    expect(bookshelf).toContain("emit('close-reader')")
    expect(bookshelf).toContain('关闭阅读器')
    expect(bookshelf).toContain('导出书单')
    expect(bookshelf).toContain('清理缓存')
    expect(bookshelf).toContain('帮助与反馈')
    expect(bookshelf).toContain('数据备份与恢复')
  })

  it('App listens to @close-reader and calls closeReader()', () => {
    expect(app).toContain('@close-reader="onCloseReader"')
    expect(app).toContain('closeReader()')
  })
})

describe('home redesign v11: 每行本数 4–8 in more menu', () => {
  it('range slider belongs to the more menu setting block (not the toolbar)', () => {
    expect(bookshelf).toContain('type="range"')
    expect(bookshelf).toMatch(/min="4"[\s\S]*max="8"[\s\S]*step="1"/)
    expect(bookshelf).toContain('@input="onColumnsInput"')
    expect(bookshelf).toContain('menu-setting')
    expect(bookshelf).toContain('ms-scale')
    expect(bookshelf).toContain('每行本数')
    expect(bookshelf).toContain('grid-template-columns: repeat(var(--book-cols')
    expect(SHELF_COLUMNS_KEY).toBe('ui/shelf-columns')
  })

  it('clamps to the 4–8 range and falls back to 5', () => {
    expect(SHELF_COLUMNS_MIN).toBe(4)
    expect(SHELF_COLUMNS_MAX).toBe(8)
    expect(SHELF_COLUMNS_DEFAULT).toBe(5)
    expect(clampShelfColumns(4)).toBe(4)
    expect(clampShelfColumns(8)).toBe(8)
    expect(clampShelfColumns(1)).toBe(4)
    expect(clampShelfColumns(99)).toBe(8)
    expect(clampShelfColumns('7')).toBe(7)
    expect(clampShelfColumns(undefined)).toBe(5)
    // 每行本数 → 书卡整体缩放（不是只压窄列）
    expect(shelfScale(4)).toBe(1.25)
    expect(shelfScale(5)).toBe(1)
    expect(shelfScale(6)).toBe(0.83)
    expect(shelfScale(8)).toBe(0.63)
  })
})

describe('home redesign v11: list view fills the right side', () => {
  it('book card has the 5-column list row fields: progress+chapter / last read / actions', () => {
    expect(bookCard).toContain('list-progress')
    expect(bookCard).toContain('list-last')
    expect(bookCard).toContain('row-actions')
    expect(bookCard).toContain('row-action')
    expect(bookCard).toContain('row-more')
    expect(bookCard).toContain('最近阅读')
    expect(bookCard).toContain('继续阅读')
    expect(bookCard).toContain('bookChapterLabel')
    expect(bookCard).toContain('relativeReadLabel')
  })

  it('list view is toggled via viewMode and is-list class', () => {
    expect(bookshelf).toContain("viewMode")
    expect(bookshelf).toContain("'is-list'")
    expect(bookshelf).toContain(':view="viewMode"')
  })

  it('relativeReadLabel: 刚刚 / 今天 / N 小时前 / N 天前 / 绝对日期 / 未读 (P0-4)', () => {
    const now = new Date(2026, 11, 21, 12).getTime()
    expect(relativeReadLabel(now - 1000, now)).toBe('刚刚')
    expect(relativeReadLabel(now - 30 * 60_000, now)).toBe('今天')
    expect(relativeReadLabel(now - 2 * 3600_000, now)).toBe('2 小时前')
    expect(relativeReadLabel(now - 3 * 86_400_000, now)).toBe('3 天前')
    expect(relativeReadLabel(now - 31 * 86_400_000, now)).toBe('2026-11-20')
    expect(relativeReadLabel(0, now)).toBe('未读')
  })

  it('bookChapterLabel covers online chapter progress and local count/words', () => {
    const base = { id: '1', name: '书', path: 'x', progress: 0, type: '在线' as const }
    expect(bookChapterLabel({ ...base, progress: 3, chapterCount: 100 } as Book)).toBe('第 3 / 100 章')
    expect(bookChapterLabel({ ...base, chapterCount: 100 } as Book)).toBe('共 100 章 · 未开始')
    expect(bookChapterLabel({ ...base, type: 'txt', textLength: 20000, progress: 5000 } as Book)).toBe('2.0 万字')
    expect(bookChapterLabel({ ...base, type: 'txt' } as Book)).toBe('—')
  })
})

describe('home redesign v11: book card covers', () => {
  it('uses 8 --cover-* palettes; horizontal 3-line clamp cover title (no vertical)', () => {
    expect(bookCard).toContain('--cover-bg')
    expect(bookCard).toContain('--cover-accent')
    expect(bookCard).not.toContain('is-vertical')
    expect(bookCard).toContain('-webkit-line-clamp: 3')
    expect(bookCard).not.toContain('未知作者')
    expect((bookCard.match(/'#[0-9A-Fa-f]{6}'/g) || []).length).toBeGreaterThanOrEqual(24)
  })

  it('keeps cover 3:4 with aspect-ratio and height:auto (never squashed by the grid row)', () => {
    expect(bookCard).toMatch(/aspect-ratio:\s*3\s*\/\s*4/)
    expect(bookCard).toContain('height: auto')
  })

  it('cover title typography tiers: ≤5 large, 6–9 medium, ≥10 small', () => {
    expect(coverTitleTier('五个字书名')).toBe('large')
    expect(coverTitleTier('六个字书名啊')).toBe('medium')
    expect(coverTitleTier('十字以上的书名两个字以上')).toBe('small')
    expect(coverTitleSize('五个字书名')).toBeGreaterThan(coverTitleSize('六个字书名啊'))
    expect(coverTitleSize('六个字书名啊')).toBeGreaterThan(coverTitleSize('十字以上的书名两个字以上'))
    expect(bookCard).toContain('coverTitleSize')
    expect(bookCard).toContain('cover-title-box')
  })
})

describe('home redesign v11: bookshelf stats & heading', () => {
  it('uses real stats for 今日 N′ and no more 占位 statline', () => {
    expect(bookshelf).toContain('getStats()')
    expect(bookshelf).toContain('todayMinutes')
    expect(bookshelf).not.toContain('统计为占位')
    expect(bookshelf).not.toContain('class="statline"')
  })

  it('shows 显示 N / 总 本 near 我的书架', () => {
    expect(bookshelf).toContain('我的书架')
    expect(bookshelf).toContain('显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本')
  })
})
