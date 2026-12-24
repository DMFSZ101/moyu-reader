import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Book, ChapterItem } from '../src/shared/types'
import {
  NEW_CHAPTER_BRIEF_CACHE_KEY,
  NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES,
  NEW_CHAPTER_BRIEF_MAX_CHAPTERS,
  NEW_CHAPTER_BRIEF_MAX_OUTPUT_CHARS,
  buildNewChapterBriefMessages,
  clearNewChapterBriefCache,
  cropNewChapterText,
  generateNewChapterBrief,
  getNewChapterBriefCached,
  getNewChapterRange,
  newChapterBriefCacheKey,
  normalizeNewChapterBriefCache,
  parseNewChapterBriefText,
  pickNewChapterIndices,
  readNewChapterBriefCache,
  setNewChapterBriefCached,
  splitNewChapterBriefBullets,
  writeNewChapterBriefCache,
  type NewChapterBriefAi,
} from '../src/main/newChapterBrief'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const dialog = read('../src/main/components/dialogs/NewChapterBriefDialog.vue')
const bookCard = read('../src/main/components/BookCard.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const app = read('../src/main/App.vue')

const store = new Map<string, any>()
let prevWindow: any

beforeEach(() => {
  store.clear()
  prevWindow = (globalThis as any).window
  ;(globalThis as any).window = {
    utools: {
      dbStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: any) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    },
  }
})

afterEach(() => {
  ;(globalThis as any).window = prevWindow
})

function bk(patch: Partial<Book> = {}): Book {
  return {
    id: 'b1',
    type: '在线',
    name: '斗破苍穹',
    path: 'https://x',
    progress: 0,
    chapterCount: 100,
    ...patch,
  }
}

function menusOf(count: number): ChapterItem[] {
  return Array.from({ length: count }, (_, i) => ({ name: `第${i + 1}章 标题${i + 1}`, url: '', index: i }))
}

/* ----------------------------- 新章范围 ----------------------------- */

describe('newChapterBrief: getNewChapterRange / pickNewChapterIndices', () => {
  it('新章范围 = chapterCount 的最后 newChapters 章（0 起）', () => {
    const book = bk({ chapterCount: 100, onlineSync: { newChapters: 3, justUpdatedAt: 1 } })
    expect(getNewChapterRange(book)).toEqual({ from: 97, to: 99, count: 3 })
    expect(getNewChapterRange(bk({ chapterCount: 100, onlineSync: { newChapters: 1 } }))).toEqual({
      from: 99,
      to: 99,
      count: 1,
    })
  })

  it('newChapters 超过 chapterCount 时夹到 0；没有新章 / 没有章数 → null', () => {
    expect(getNewChapterRange(bk({ chapterCount: 5, onlineSync: { newChapters: 20 } }))).toEqual({
      from: 0,
      to: 4,
      count: 5,
    })
    expect(getNewChapterRange(bk({ onlineSync: { newChapters: 0 } }))).toBeNull()
    expect(getNewChapterRange(bk())).toBeNull()
    expect(getNewChapterRange(bk({ chapterCount: 0, onlineSync: { newChapters: 2 } }))).toBeNull()
    expect(getNewChapterRange(bk({ onlineSync: { newChapters: -3 } }))).toBeNull()
  })

  it('total 参数可显式用 menus.length 覆盖 chapterCount', () => {
    const book = bk({ chapterCount: 100, onlineSync: { newChapters: 2 } })
    expect(getNewChapterRange(book, 50)).toEqual({ from: 48, to: 49, count: 2 })
  })

  it('pickNewChapterIndices：新章不超过 3 章全送；多章更新只送最新的 3 章', () => {
    const small = getNewChapterRange(bk({ chapterCount: 100, onlineSync: { newChapters: 2 } }))!
    expect(pickNewChapterIndices(small)).toEqual([98, 99])
    const many = getNewChapterRange(bk({ chapterCount: 100, onlineSync: { newChapters: 10 } }))!
    expect(many).toEqual({ from: 90, to: 99, count: 10 })
    expect(pickNewChapterIndices(many)).toEqual([97, 98, 99])
    expect(pickNewChapterIndices(many, 2)).toEqual([98, 99])
    expect(pickNewChapterIndices(many).length).toBe(NEW_CHAPTER_BRIEF_MAX_CHAPTERS)
  })
})

/* ----------------------------- 缓存键 ----------------------------- */

describe('newChapterBrief: cache key (bookId + chapterCount + justUpdatedAt)', () => {
  it('同一次更新 → 同键；chapterCount 或 justUpdatedAt 变了 → 新键', () => {
    const a = bk({ id: 'b1', chapterCount: 100, onlineSync: { newChapters: 2, justUpdatedAt: 1700 } })
    const b = bk({ id: 'b1', chapterCount: 100, onlineSync: { newChapters: 2, justUpdatedAt: 1700 } })
    const anotherAt = bk({ id: 'b1', chapterCount: 100, onlineSync: { newChapters: 2, justUpdatedAt: 1800 } })
    const anotherCount = bk({ id: 'b1', chapterCount: 101, onlineSync: { newChapters: 3, justUpdatedAt: 1700 } })
    expect(newChapterBriefCacheKey(a)).toBe('b1:100:1700')
    expect(newChapterBriefCacheKey(a)).toBe(newChapterBriefCacheKey(b))
    expect(newChapterBriefCacheKey(a)).not.toBe(newChapterBriefCacheKey(anotherAt))
    expect(newChapterBriefCacheKey(a)).not.toBe(newChapterBriefCacheKey(anotherCount))
  })

  it('缺 justUpdatedAt 时按 0 兜底，键仍稳定', () => {
    expect(newChapterBriefCacheKey(bk({ id: 'x', chapterCount: 7 }))).toBe('x:7:0')
  })
})

/* ----------------------------- prompt ----------------------------- */

describe('newChapterBrief: buildNewChapterBriefMessages prompt', () => {
  it('system: 只总结以下新章节内容 + 3 条分点 + 200 字 + 不剧透', () => {
    const msgs = buildNewChapterBriefMessages({
      bookName: '斗破苍穹',
      chapters: [{ index: 99, title: '第100章 突破', content: '萧炎突破斗宗。' }],
    })
    expect(msgs).toHaveLength(2)
    expect(msgs[0].role).toBe('system')
    expect(msgs[0].content).toContain('新章速览')
    expect(msgs[0].content).toContain('只总结以下新章节内容')
    expect(msgs[0].content).toContain('3 条')
    expect(msgs[0].content).toContain('200 字')
    expect(msgs[0].content).toContain('不要剧透')
    expect(msgs[0].content).toContain('「· 」')
    expect(msgs[1].role).toBe('user')
    expect(msgs[1].content).toContain('《斗破苍穹》')
    expect(msgs[1].content).toContain('第100章 突破')
    expect(msgs[1].content).toContain('萧炎突破斗宗。')
  })

  it('不带书名时不出现【书名】；多章更新写「共更新 N 章」；空内容可容忍', () => {
    const msgs = buildNewChapterBriefMessages({
      chapters: [
        { index: 97, title: '第98章 A', content: '甲'.repeat(10) },
        { index: 98, title: '第99章 B', content: '乙'.repeat(10) },
        { index: 99, title: '第100章 C', content: '丙'.repeat(10) },
      ],
      totalNewChapters: 10,
    })
    expect(msgs[1].content).not.toContain('【书名】')
    expect(msgs[1].content).toContain('共更新 10 章')
    expect(msgs[1].content).toContain('最新的 3 章')
    expect(msgs[1].content).toContain('【章节 1】第98章 A')
    expect(msgs[1].content).toContain('【章节 3】第100章 C')
    expect(msgs).toHaveLength(2)
  })

  it('cropNewChapterText: 短文本原样，超长取头尾并保留总长上限', () => {
    expect(cropNewChapterText('短正文')).toBe('短正文')
    const out = cropNewChapterText('甲'.repeat(5000), 1500)
    expect(out.length).toBeLessThanOrEqual(1500)
    expect(out).toContain('……')
    expect(out.startsWith('甲甲')).toBe(true)
    const msgs = buildNewChapterBriefMessages({
      chapters: [{ index: 0, title: 't', content: '甲'.repeat(5000) }],
    })
    expect(msgs[1].content.length).toBeLessThan(3000)
  })
})

/* ----------------------------- 输出解析 ----------------------------- */

describe('newChapterBrief: parseNewChapterBriefText / splitNewChapterBriefBullets', () => {
  it('清掉代码围栏/BOM 并限到 200 字', () => {
    const out = parseNewChapterBriefText('```text\n· 第一条要点\n· 第二条要点\n```')
    expect(out).toBe('· 第一条要点\n· 第二条要点')
    const long = parseNewChapterBriefText('这是一条很长的速览。'.repeat(40))
    expect(Array.from(long).length).toBeLessThanOrEqual(NEW_CHAPTER_BRIEF_MAX_OUTPUT_CHARS)
    expect(parseNewChapterBriefText('')).toBe('')
    expect(parseNewChapterBriefText(null)).toBe('')
  })

  it('splitNewChapterBriefBullets 去掉 · / 序号前缀并逐条返回', () => {
    expect(splitNewChapterBriefBullets('· 第一条\n· 第二条\n· 第三条')).toEqual(['第一条', '第二条', '第三条'])
    expect(splitNewChapterBriefBullets('1. 甲\n2、乙\n- 丙\n• 丁')).toEqual(['甲', '乙', '丙', '丁'])
    expect(splitNewChapterBriefBullets('')).toEqual([])
    expect(splitNewChapterBriefBullets('\n\n')).toEqual([])
  })
})

/* ----------------------------- 缓存 ----------------------------- */

describe('newChapterBrief: ui/ai-update-cache', () => {
  it('set → get 往返，带 chapterTitles；存在 dbStorage 的 ui/ai-update-cache 键下', () => {
    expect(readNewChapterBriefCache()).toEqual({})
    setNewChapterBriefCached('b1:100:1700', '· 要点', ['第100章 突破'])
    expect(getNewChapterBriefCached('b1:100:1700')?.text).toBe('· 要点')
    expect(getNewChapterBriefCached('b1:100:1700')?.chapterTitles).toEqual(['第100章 突破'])
    expect(store.has(NEW_CHAPTER_BRIEF_CACHE_KEY)).toBe(true)
    expect(getNewChapterBriefCached('b1:100:9999')).toBeNull()
  })

  it('normalizeNewChapterBriefCache 容忍 JSON 字符串、裸字符串、垃圾', () => {
    expect(normalizeNewChapterBriefCache('{"a":{"text":"x","at":1}}')).toMatchObject({ a: { text: 'x', at: 1 } })
    expect(normalizeNewChapterBriefCache({ a: '直接文本' })).toMatchObject({ a: { text: '直接文本', at: 0 } })
    expect(normalizeNewChapterBriefCache(null)).toEqual({})
    expect(normalizeNewChapterBriefCache('not json')).toEqual({})
    expect(normalizeNewChapterBriefCache({ a: { text: '   ' } })).toEqual({})
  })

  it('超过 NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES 时按 at 新→旧 截断', () => {
    const rec: any = {}
    for (let i = 0; i < NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES; i++) rec[`k${i}`] = { text: 't', at: i + 1 }
    writeNewChapterBriefCache(rec)
    setNewChapterBriefCached('new', '新')
    const after = readNewChapterBriefCache()
    expect(Object.keys(after).length).toBe(NEW_CHAPTER_BRIEF_CACHE_MAX_ENTRIES)
    expect(after.new).toBeTruthy()
    expect(after.k0).toBeUndefined()
  })

  it('clearNewChapterBriefCache 删掉整个键', () => {
    setNewChapterBriefCached('k', 't')
    clearNewChapterBriefCache()
    expect(store.has(NEW_CHAPTER_BRIEF_CACHE_KEY)).toBe(false)
    expect(getNewChapterBriefCached('k')).toBeNull()
  })
})

/* ----------------------------- 编排 ----------------------------- */

describe('newChapterBrief: generateNewChapterBrief（点击才调 · 缓存不重复调 AI）', () => {
  const book = bk({ id: 'b1', chapterCount: 100, onlineSync: { newChapters: 2, justUpdatedAt: 1700 } })

  it('首次：只取最新新章的正文 → utools.ai(reasoning_effort:none) → 写缓存；再次同更新命中缓存不再取/不再调', async () => {
    const calls: number[] = []
    let aiCalls = 0
    const ai: NewChapterBriefAi = (opts) => {
      aiCalls++
      expect(opts.reasoning_effort).toBe('none')
      expect(opts.messages[0].content).toContain('只总结以下新章节内容')
      return Promise.resolve({ content: '· 第一条\n· 第二条\n· 第三条' })
    }
    const fetchChapter = async (_b: Book, index: number) => {
      calls.push(index)
      return { title: `第${index + 1}章 标题${index + 1}`, content: `第${index + 1}章正文` }
    }
    const out = await generateNewChapterBrief({ book, menus: menusOf(100), fetchChapter, ai })
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.cached).toBe(false)
      expect(out.text).toContain('第一条')
      expect(out.chapterTitles).toEqual(['第99章 标题99', '第100章 标题100'])
    }
    expect(calls).toEqual([98, 99])
    expect(aiCalls).toBe(1)
    expect(getNewChapterBriefCached(newChapterBriefCacheKey(book))?.text).toContain('第一条')

    // 同一次更新 → 缓存命中：不再 fetch、不再调 ai
    let aiAgain = 0
    let fetchAgain = 0
    const out2 = await generateNewChapterBrief({
      book,
      menus: menusOf(100),
      fetchChapter: async () => {
        fetchAgain++
        return null
      },
      ai: () => {
        aiAgain++
        return ''
      },
    })
    expect(out2.ok).toBe(true)
    if (out2.ok) {
      expect(out2.cached).toBe(true)
      expect(out2.text).toContain('第一条')
      expect(out2.chapterTitles).toEqual(['第99章 标题99', '第100章 标题100'])
    }
    expect(aiAgain).toBe(0)
    expect(fetchAgain).toBe(0)
  })

  it('多章更新只取最新 3 章；totalNewChapters 告诉 prompt 一共更新了几章', async () => {
    const many = bk({ id: 'b2', chapterCount: 100, onlineSync: { newChapters: 10, justUpdatedAt: 1700 } })
    const calls: number[] = []
    let prompt = ''
    const out = await generateNewChapterBrief({
      book: many,
      menus: menusOf(100),
      fetchChapter: async (_b, i) => {
        calls.push(i)
        return { content: `内容${i}` }
      },
      ai: (o) => {
        prompt = o.messages[1].content
        return { content: '· 概要' }
      },
    })
    expect(out.ok).toBe(true)
    expect(calls).toEqual([97, 98, 99])
    expect(prompt).toContain('共更新 10 章')
    expect(prompt).toContain('最新的 3 章')
  })

  it('AI 关闭 → 明确文案；utools.ai 缺失 → 当前 uTools 不支持 AI', async () => {
    const off = await generateNewChapterBrief({ book, menus: menusOf(100), enabled: false })
    expect(off).toMatchObject({ ok: false, code: 'disabled' })
    if (!off.ok) expect(off.message).toContain('AI 功能未开启：阅读设置 → AI 功能')

    const noAi = await generateNewChapterBrief({ book, menus: menusOf(100), fetchChapter: async () => ({ content: 'x' }), ai: null })
    expect(noAi).toMatchObject({ ok: false, code: 'unsupported' })
    if (!noAi.ok) expect(noAi.message).toBe('当前 uTools 不支持 AI')
  })

  it('没有新章 / 没有目录 / 取不到正文 / AI 抛错 / 空返回 → 都是优雅的失败结果，不抛异常', async () => {
    const noUpdate = await generateNewChapterBrief({ book: bk({ onlineSync: { newChapters: 0 } }), menus: menusOf(100) })
    expect(noUpdate).toMatchObject({ ok: false, code: 'no-update' })

    const noMenus = await generateNewChapterBrief({ book, menus: [], fetchChapter: async () => null })
    expect(noMenus).toMatchObject({ ok: false, code: 'no-menus' })

    const noContent = await generateNewChapterBrief({ book, menus: menusOf(100), fetchChapter: async () => null })
    expect(noContent).toMatchObject({ ok: false, code: 'no-content' })

    const errored = await generateNewChapterBrief({
      book,
      menus: menusOf(100),
      fetchChapter: async () => ({ content: '正文' }),
      ai: () => Promise.reject(new Error('boom')),
    })
    expect(errored).toMatchObject({ ok: false, code: 'error' })
    if (!errored.ok) expect(errored.message).toContain('AI 调用失败：')

    const empty = await generateNewChapterBrief({
      book,
      menus: menusOf(100),
      fetchChapter: async () => ({ content: '正文' }),
      ai: () => ({ content: '   ' }),
    })
    expect(empty).toMatchObject({ ok: false, code: 'empty' })
  })

  it('单章 fetch 失败时其余章仍可概括；chapterTitles 来自 fetch 返回的 title 或目录名', async () => {
    const out = await generateNewChapterBrief({
      book: bk({ id: 'b3', chapterCount: 100, onlineSync: { newChapters: 2, justUpdatedAt: 1 } }),
      menus: menusOf(100),
      fetchChapter: async (_b, i) => (i === 98 ? null : { content: '只有这一章有内容' }),
      ai: () => '· 只有一条',
    })
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.chapterTitles).toEqual(['第100章 标题100'])
  })
})

/* ----------------------------- UI 接线（静态源码断言） ----------------------------- */

describe('newChapterBrief: UI 接线（Step 4）', () => {
  it('NewChapterBriefDialog: 《书名》新章速览 + 章名 + bullets + loading/error/close + Escape', () => {
    expect(dialog).toContain('新章速览')
    expect(dialog).toContain('《{{ book.name }}》新章速览')
    expect(dialog).toContain('chapterTitles')
    expect(dialog).toContain('chapter-chip')
    expect(dialog).toContain('brief-list')
    expect(dialog).toContain('loading')
    expect(dialog).toContain('error')
    expect(dialog).toContain('generateNewChapterBrief')
    expect(dialog).toContain('splitNewChapterBriefBullets')
    expect(dialog).toContain('role="dialog"')
    expect(dialog).toContain('aria-modal="true"')
    expect(dialog).toContain('Escape')
    expect(dialog).toContain('关闭')
  })

  it('BookCard: 有更新书有「新章速览」入口（徽标可点 + 卡片菜单项），并 emit new-chapter-brief', () => {
    expect(bookCard).toContain('new-chapter-brief')
    expect(bookCard).toContain('新章速览')
    expect(bookCard).toContain("pick('new-chapter-brief')")
    expect(bookCard).toContain('@click.stop="emit(\'new-chapter-brief\', book)"')
  })

  it('Bookshelf: 更新提示条有新章速览入口，BookCard 事件转发；App 接住并挂上 NewChapterBriefDialog（仅点击才打开）', () => {
    expect(bookshelf).toContain('new-chapter-brief')
    expect(bookshelf).toContain('topUpdatedBook')
    expect(bookshelf).toContain('@new-chapter-brief="emit(\'new-chapter-brief\', $event)"')
    expect(app).toContain('NewChapterBriefDialog')
    expect(app).toContain('newChapterBriefBook')
    expect(app).toContain('@new-chapter-brief="openNewChapterBrief"')
    expect(app).toContain('v-if="newChapterBriefBook"')
  })

  it('不在启动 / mounted 时自动调用 AI：只有弹窗（点击后 mount）里才调用 generateNewChapterBrief', () => {
    expect(app).not.toContain('generateNewChapterBrief')
    expect(bookshelf).not.toContain('generateNewChapterBrief')
    expect(dialog).toContain('onMounted')
    expect(dialog).toContain('void load()')
  })
})
