import { describe, it, expect, beforeEach } from 'vitest'
import type { BookSource } from '../../src/shared/source-types'
import { clearMenuCache, clampOnlineInfoPosition, fetchOnlineInfo } from '../../node/source/index'

const BOOK_URL = 'https://example.com/book/1'

function makeSource(): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com',
    book_menu: '.menu a',
    chapter_title: '#title',
    chapter_content: '#content',
  } as BookSource
}

const MENU_HTML = `<div class="menu">
  <a href="${BOOK_URL}/c/1">第一章</a>
  <a href="${BOOK_URL}/c/2">第二章</a>
  <a href="${BOOK_URL}/c/3">第三章</a>
</div>`

const PAGES: Record<string, string> = {
  [BOOK_URL]: MENU_HTML,
  [`${BOOK_URL}/c/1`]: '<h1 id="title">第一章 开端</h1><div id="content">正文一</div>',
  [`${BOOK_URL}/c/2`]: '<h1 id="title">第二章 继续</h1><div id="content">正文二</div>',
  [`${BOOK_URL}/c/3`]: '<h1 id="title">第三章 结尾</h1><div id="content">正文三</div>',
}

function makeGet() {
  const calls: string[] = []
  const get = async (url: string) => {
    calls.push(url)
    const text = PAGES[url]
    return text === undefined
      ? { ok: false, status: 404, text: '', finalUrl: url }
      : { ok: true, status: 200, text, finalUrl: url }
  }
  return { get, calls }
}

beforeEach(() => {
  clearMenuCache()
})

describe('fetchOnlineInfo (node/source/index)', () => {
  it('returns menus + cur/prev/next content for book.progress', async () => {
    const book = { path: BOOK_URL, source: makeSource(), progress: 1 }
    const { get } = makeGet()
    const info = await fetchOnlineInfo(book as any, true, { get })
    expect(info).not.toBeNull()
    expect(info!.menus!.length).toBe(3)
    expect(info!.menus![1].name).toBe('第二章')
    expect(info!.curContent).toContain('正文二')
    expect(info!.prevContent).toContain('正文一')
    expect(info!.nextContent).toContain('正文三')
  })

  it('neighbors:false skips prev/next chapter requests (only the current chapter is fetched)', async () => {
    const { get, calls } = makeGet()
    const info = await fetchOnlineInfo({ path: BOOK_URL, source: makeSource(), progress: 1 } as any, true, {
      get,
      neighbors: false,
    })
    expect(info!.curContent).toContain('正文二')
    expect(info!.prevContent).toBeNull()
    expect(info!.nextContent).toBeNull()
    expect(calls.filter((u) => u !== BOOK_URL)).toEqual([`${BOOK_URL}/c/2`])
  })

  it('omits prev for the first chapter and next for the last', async () => {
    const { get } = makeGet()
    const first = await fetchOnlineInfo({ path: BOOK_URL, source: makeSource(), progress: 0 } as any, true, { get })
    expect(first!.prevContent).toBeNull()
    expect(first!.nextContent).toContain('正文二')

    const last = await fetchOnlineInfo({ path: BOOK_URL, source: makeSource(), progress: 2 } as any, true, { get })
    expect(last!.nextContent).toBeNull()
    expect(last!.prevContent).toContain('正文二')
  })

  it('clamps progress >= menus.length to the last chapter (chapterProgress -> 0)', async () => {
    const { get } = makeGet()
    const info = await fetchOnlineInfo(
      { path: BOOK_URL, source: makeSource(), progress: 99, chapterProgress: 5 } as any,
      true,
      { get },
    )
    expect(info!.curContent).toContain('正文三')
    expect(info!.nextContent).toBeNull()
  })

  it('needMenu=false reuses the in-memory menu cache and does not return menus', async () => {
    const { get, calls } = makeGet()
    const book = { path: BOOK_URL, source: makeSource(), progress: 0 }
    await fetchOnlineInfo(book as any, true, { get })
    const menuCalls = calls.filter((u) => u === BOOK_URL).length
    expect(menuCalls).toBe(1)

    const before = calls.length
    const info = await fetchOnlineInfo(book as any, false, { get })
    expect(info!.menus).toBeUndefined()
    expect(info!.curContent).toContain('正文一')
    // 目录来自内存缓存：不再请求书页 URL
    expect(calls.slice(before).includes(BOOK_URL)).toBe(false)

    clearMenuCache()
    await fetchOnlineInfo(book as any, false, { get })
    expect(calls.filter((u) => u === BOOK_URL).length).toBe(2)
  })

  it('returns null when source/path is missing or the menu is empty', async () => {
    const { get } = makeGet()
    expect(await fetchOnlineInfo({ path: BOOK_URL } as any, true, { get })).toBeNull()
    expect(await fetchOnlineInfo({ path: '', source: makeSource(), progress: 0 } as any, true, { get })).toBeNull()
    expect(await fetchOnlineInfo({ path: 'https://example.com/none', source: makeSource(), progress: 0 } as any, true, { get })).toBeNull()
  })

  it('clampOnlineInfoPosition helper matches the boundary logic', () => {
    expect(clampOnlineInfoPosition(3, 7, 3)).toEqual({ chapterIndex: 2, chapterProgress: 0 })
    expect(clampOnlineInfoPosition(1, 7, 3)).toEqual({ chapterIndex: 1, chapterProgress: 7 })
    expect(clampOnlineInfoPosition(-1, 2, 3)).toEqual({ chapterIndex: 0, chapterProgress: 2 })
  })
})
