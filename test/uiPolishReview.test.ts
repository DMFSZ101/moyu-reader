import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Book } from '../src/shared/types'
import type { SearchResultItem } from '../src/shared/source-types'
import {
  DEFAULT_IGNORE_PATTERNS,
  filterJunkBooks,
  getCustomIgnorePatterns,
  getIgnorePatterns,
  isIgnoredFileName,
  isJunkBook,
  matchIgnorePattern,
  normalizeIgnorePatterns,
  saveCustomIgnorePatterns,
} from '../src/main/junkFilter'
import { cleanupJunkBooks, runJunkCleanupOnce, JUNK_CLEANUP_KEY } from '../src/main/junkCleanup'
import { listBooks } from '../src/main/storage'
import { groupAuthors, groupSearchResults, visibleGroupItems } from '../src/main/searchGroups'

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
        [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, value]) => ({ value })),
      remove: (k: string) => store.delete(k),
    },
  },
}

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const globalSearch = read('../src/main/components/dialogs/GlobalSearchDialog.vue')
const maskDialog = read('../src/main/components/dialogs/MaskDialog.vue')
const onlineDialog = read('../src/main/components/dialogs/OnlineSearchDialog.vue')
const sourceDialog = read('../src/main/components/dialogs/SourceManagerDialog.vue')
const chapterDialog = read('../src/main/components/dialogs/ChapterListDialog.vue')
const bookCard = read('../src/main/components/BookCard.vue')
const app = read('../src/main/App.vue')

function b(id: string, name: string, extra: Partial<Book> = {}): Book {
  return { id, type: 'txt', name, path: `reader/${id}/content0`, progress: 0, ...extra }
}

beforeEach(() => store.clear())

describe('P0-1 junk book filter', () => {
  it('detects _tmp_*, hidden and cache file names', () => {
    expect(isJunkBook(b('1', '_tmp_signatures'))).toBe(true)
    expect(isJunkBook(b('2', '.DS_Store'))).toBe(true)
    expect(isJunkBook(b('3', 'Thumbs.db'))).toBe(true)
    expect(isJunkBook(b('4', 'book.tmp'))).toBe(true)
    expect(isJunkBook(b('5', 'accept-sample'))).toBe(false)
    expect(isJunkBook(b('6', 'normal-book', { localPath: 'C:\\books\\normal-book.txt' }))).toBe(false)
    expect(isJunkBook(b('7', 'anything', { localPath: 'C:\\books\\_tmp_from_path.txt' }))).toBe(true)
    // 在线书不受文件名规则影响
    expect(isJunkBook({ ...b('8', '_tmp_online'), type: '在线' })).toBe(false)
  })

  it('supports * / ? glob and normalizes the custom ignore list', () => {
    expect(matchIgnorePattern('_tmp_signatures.txt', '_tmp_*')).toBe(true)
    expect(matchIgnorePattern('abc.tmp', '*.tmp')).toBe(true)
    expect(matchIgnorePattern('abc.txt', '*.tmp')).toBe(false)
    expect(matchIgnorePattern('a1.txt', 'a?.txt')).toBe(true)
    expect(isIgnoredFileName('C:\\x\\.DS_Store')).toBe(true)
    expect(normalizeIgnorePatterns(' a\n\nb, a ')).toEqual(['a', 'b'])
    expect(normalizeIgnorePatterns(null)).toEqual([])
  })

  it('stores custom ignore patterns separately and merges them with the defaults', () => {
    expect(getCustomIgnorePatterns()).toEqual([])
    saveCustomIgnorePatterns('我的书_*.txt\nxxx')
    expect(getCustomIgnorePatterns()).toEqual(['我的书_*.txt', 'xxx'])
    expect(getIgnorePatterns()).toEqual([...DEFAULT_IGNORE_PATTERNS, '我的书_*.txt', 'xxx'])
    expect(isJunkBook(b('9', '我的书_1.txt'))).toBe(true)
  })

  it('cleanupJunkBooks removes junk records + their attachments but keeps real books', () => {
    store.set('reader/book/1', b('1', '_tmp_signatures'))
    store.set('reader/1/content0', 'junk body')
    store.set('reader/book/2', b('2', 'accept-sample'))
    store.set('reader/2/content0', 'real body')
    const r = cleanupJunkBooks()
    expect(r.removed.map((x) => x.id)).toEqual(['1'])
    expect(store.has('reader/book/1')).toBe(false)
    expect(store.has('reader/1/content0')).toBe(false)
    expect(store.has('reader/book/2')).toBe(true)
    expect(store.has('reader/2/content0')).toBe(true)
  })

  it('runJunkCleanupOnce is a one-time migration (writes a marker)', () => {
    store.set('reader/book/1', b('1', '_tmp_signatures'))
    expect(runJunkCleanupOnce()).toEqual(['_tmp_signatures'])
    expect(store.get(JUNK_CLEANUP_KEY)).toBe(true)
    // 标记后不再跑
    store.set('reader/book/3', b('3', '_tmp_again'))
    expect(runJunkCleanupOnce()).toEqual([])
    expect(store.has('reader/book/3')).toBe(true)
  })

  it('listBooks filters junk books out, listAllBooks still sees them (for cleanup)', () => {
    store.set('reader/book/1', b('1', '_tmp_signatures'))
    store.set('reader/book/2', b('2', 'accept-sample'))
    expect(listBooks().map((x) => x.id)).toEqual(['2'])
    expect(filterJunkBooks([b('1', '_tmp_x'), b('2', 'ok')]).map((x) => x.id)).toEqual(['2'])
  })

  it('wires the startup cleanup in App and the ignore-list setting in Bookshelf', () => {
    expect(app).toContain('runJunkCleanupOnce')
    expect(app).toContain('junk cleanup')
    expect(bookshelf).toContain('忽略文件名单')
    expect(bookshelf).toContain('getCustomIgnorePatterns')
    expect(bookshelf).toContain('saveCustomIgnorePatterns')
  })
})

describe('P0-2 empty search states', () => {
  it('bookshelf no-result state has icon + title + 清空搜索 + 去在线搜书找找', () => {
    expect(bookshelf).toContain('没有找到匹配的书')
    expect(bookshelf).toContain('清空搜索')
    expect(bookshelf).toContain('去在线搜书找找')
    expect(bookshelf).toContain('class="es-ico"')
    expect(bookshelf).toContain('class="empty-actions"')
  })

  it('online search no-result state has icon + 这个关键词没有结果 + hot word chips', () => {
    expect(onlineDialog).toContain('这个关键词没有结果')
    expect(onlineDialog).toContain('class="es-ico"')
    expect(onlineDialog).toContain('empty-hot')
    expect(onlineDialog).toContain('v-for="h in HOT_KEYWORDS"')
  })
})

describe('P0-3 internal copy cleanup', () => {
  it('global search footer is user language, not reader/<id>/batch-cache', () => {
    expect(globalSearch).toContain('只搜索已缓存章节，最多 200 条')
    expect(globalSearch).not.toContain('batch-cache')
    expect(globalSearch).not.toContain('searchBookText')
  })

  it('mask dialog shows human shortcut names and hides feature ids in an advanced collapse', () => {
    expect(maskDialog).not.toContain('<code>{{ s.code }}</code><span>{{ s.label }}</span>')
    expect(maskDialog).toContain('sc-advanced')
    expect(maskDialog).toContain('高级：feature id')
    expect(maskDialog).toContain('uTools 指令')
    expect(maskDialog).not.toContain('原版 features 保留')
  })

  it('no more internal jargon in the dialog footers', () => {
    expect(onlineDialog).not.toContain('preload 直连')
    expect(sourceDialog).not.toContain('reader/source')
    expect(sourceDialog).not.toContain('v5.4.3')
  })
})

describe('P1-2 grouped online search results', () => {
  const item = (source: string, name = '斗破苍穹', author = '天蚕土豆', extra: Partial<SearchResultItem> = {}): SearchResultItem => ({
    source,
    name,
    author,
    url: `https://${source}.example/book`,
    remark: `${source} 的简介`,
    ...extra,
  })

  it('aggregates same-title results into one group with source chips', () => {
    const groups = groupSearchResults([item('A'), item('B'), item('C'), item('D'), item('E'), item('F')])
    expect(groups).toHaveLength(1)
    expect(groups[0].items.map((x) => x.source)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(groups[0].author).toBe('天蚕土豆')
    expect(groups[0].remark).toBe('A 的简介')
    expect(groupAuthors(groups[0])).toBe('天蚕土豆')
  })

  it('defaults to 3 visible source chips and expands to all', () => {
    const [g] = groupSearchResults([item('A'), item('B'), item('C'), item('D'), item('E'), item('F')])
    expect(visibleGroupItems(g, false)).toHaveLength(3)
    expect(visibleGroupItems(g, true)).toHaveLength(6)
    const [g2] = groupSearchResults([item('A'), item('B')])
    expect(visibleGroupItems(g2, false)).toHaveLength(2)
  })

  it('keeps different titles as separate groups and preserves first-seen order', () => {
    const groups = groupSearchResults([item('A', '书一'), item('B', '书二'), item('C', '书一')])
    expect(groups.map((g) => g.name)).toEqual(['书一', '书二'])
    expect(groups[0].items).toHaveLength(2)
  })

  it('dialog renders groups with src-chips, source count, one-line remark and latency', () => {
    expect(onlineDialog).toContain('groupSearchResults')
    expect(onlineDialog).toContain('class="src-chips"')
    expect(onlineDialog).toContain('class="src-chip"')
    expect(onlineDialog).toContain('个来源')
    expect(onlineDialog).toContain('latencyMs')
    expect(onlineDialog).toContain('visibleGroups')
  })
})

describe('P1-3 source manager search', () => {
  it('has a 搜索书源名称 / 域名 box and filters the table', () => {
    expect(sourceDialog).toContain('搜索书源名称 / 域名')
    expect(sourceDialog).toContain('filteredSources')
    expect(sourceDialog).toContain('v-for="s in filteredSources"')
  })

  it('has the 全部测速 button once and an untested hint without a duplicate link', () => {
    expect(sourceDialog).toContain('测速后才能判断可用性')
    // 按钮文案出现一次（顶栏主按钮）；提示条里不再是 button
    expect(sourceDialog.match(/全部测速/g)?.length).toBe(1)
    expect(sourceDialog).not.toContain('<button class="btn sm" type="button" :disabled="testingAll" @click="testAll">全部测速</button>')
  })
})

describe('P1-4 help dialog sections + shortcut table', () => {
  it('groups help into 搜索与筛选 / 显示与布局 / 数据同步 with icons', () => {
    expect(bookshelf).toContain('搜索与筛选')
    expect(bookshelf).toContain('显示与布局')
    expect(bookshelf).toContain('数据同步')
    expect(bookshelf).toContain('help-sec')
    expect(bookshelf).toContain('hs-ico')
  })

  it('has a two-column 操作—按键 shortcut table with Ctrl+K visible', () => {
    expect(bookshelf).toContain('key-table')
    expect(bookshelf).toContain('操作')
    expect(bookshelf).toContain('按键')
    expect(bookshelf).toContain('Ctrl+K')
  })

  it('has a clickable feedback entry', () => {
    expect(bookshelf).toContain('feedback-link')
    expect(bookshelf).toContain('copyFeedbackTemplate')
  })
})

describe('P1-5 chapter list adaptive height + always-on content search', () => {
  it('does not force a fixed 720px dialog height; uses max-height + grid two columns', () => {
    expect(chapterDialog).not.toContain('height: min(84vh, 720px)')
    expect(chapterDialog).toContain('max-height: min(88vh, 760px)')
    expect(chapterDialog).toContain('grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr)')
    expect(chapterDialog).toContain('pane-search')
  })

  it('keeps 100/page paging and adds the chapter jump input', () => {
    expect(chapterDialog).toContain('pageCount > 1')
    expect(chapterDialog).toContain('跳章输入')
    expect(chapterDialog).toContain('goToChapter')
    expect(chapterDialog).toContain('jumpChapter')
  })

  it('keeps content search always rendered (not behind a tab v-if)', () => {
    expect(chapterDialog).toContain('pane-search')
    expect(chapterDialog).toContain('<h3 class="pane-title">内容搜索</h3>')
    expect(chapterDialog).not.toContain("v-if=\"tab === 'chapters'\"")
    expect(chapterDialog).not.toContain("v-else class=\"panel\"")
  })
})
