import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from '../src/shared/types'
import type { BookSource, SearchResultItem } from '../src/shared/source-types'
import {
  DAILY_RECOMMEND_COUNT,
  DAILY_RECOMMEND_KEY,
  HOT_RECOMMEND_QUERIES,
  MAX_AI_CANDIDATES,
  buildAiMessages,
  buildRecommendQueries,
  buildTasteProfile,
  clearDailyRecommendCache,
  composeDailyRecommendItems,
  dedupeCandidates,
  extractJsonFromAiText,
  fallbackRecommendItems,
  generateDailyRecommend,
  getUtoolsAi,
  isSameDay,
  normalizeBookName,
  normalizeDailyRecommendCache,
  parseAiRanking,
  readDailyRecommendCache,
  saveDailyRecommendCache,
} from '../src/main/dailyRecommend'

const store = new Map<string, any>()
;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  },
}

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const dialog = read('../src/main/components/dialogs/DailyRecommendDialog.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const app = read('../src/main/App.vue')

beforeEach(() => store.clear())

function bk(patch: Partial<Book> = {}): Book {
  return { id: 'b1', type: 'txt', name: '书', path: 'reader/b1/content0', progress: 0, ...patch }
}

function cand(name: string, patch: Partial<SearchResultItem> = {}): SearchResultItem {
  return { name, source: '源A', url: `https://example.test/${encodeURIComponent(name)}`, author: '作者', remark: '简介', ...patch }
}

const src = (name = '源A') => ({ source_name: name }) as BookSource

/* ----------------------------- normalizeBookName ----------------------------- */

describe('dailyRecommend: normalizeBookName', () => {
  it('strips book marks / punctuation / whitespace and lowercases', () => {
    expect(normalizeBookName('《斗破苍穹》')).toBe('斗破苍穹')
    expect(normalizeBookName(' 斗破 苍穹 ')).toBe('斗破苍穹')
    expect(normalizeBookName('Abc-Def')).toBe('abcdef')
    expect(normalizeBookName('「诡秘之主」：第一部')).toBe('诡秘之主第一部')
    expect(normalizeBookName(null)).toBe('')
    expect(normalizeBookName(undefined)).toBe('')
  })
})

/* ----------------------------- 书架口味 → 搜索词 ----------------------------- */

describe('dailyRecommend: buildRecommendQueries', () => {
  it('uses recent books (author / kind) and keeps 2–4 unique keywords', () => {
    const books = [
      bk({ id: 'a', name: '雪中悍刀行', author: '烽火戏诸侯', kind: '武侠', lastReadAt: 500, progress: 0.3 }),
      bk({ id: 'b', name: '诡秘之主', author: '爱潜水的乌贼', kind: '玄幻', lastReadAt: 100, progress: 0.8 }),
    ]
    const q = buildRecommendQueries(books, { topBooks: [{ id: 'b', name: '诡秘之主' }] })
    expect(q.length).toBeGreaterThanOrEqual(2)
    expect(q.length).toBeLessThanOrEqual(4)
    expect(q).toContain('烽火戏诸侯')
    expect(q).toContain('武侠')
    expect(new Set(q.map(normalizeBookName)).size).toBe(q.length)
  })

  it('uses stats.topBooks as seeds when no reading history exists', () => {
    const books = [bk({ id: 'x', name: '凡人修仙传', author: '忘语', kind: '仙侠' })]
    const q = buildRecommendQueries(books, { topBooks: [{ id: 'x', name: '凡人修仙传' }] })
    expect(q).toContain('忘语')
    expect(q).toContain('仙侠')
  })

  it('uses progress > 0 books as seeds too', () => {
    const books = [bk({ id: 'p', name: '在读之书', author: '', kind: '历史', progress: 42 })]
    expect(buildRecommendQueries(books)).toContain('历史')
  })

  it('falls back to hot categories when the shelf has no useful metadata', () => {
    expect(buildRecommendQueries([])).toEqual(HOT_RECOMMEND_QUERIES.slice(0, 4))
    const q = buildRecommendQueries([bk({ id: 'z', name: '无作者无分类' })])
    expect(q.length).toBeGreaterThanOrEqual(2)
    expect(q.length).toBeLessThanOrEqual(4)
    for (const k of q) expect(HOT_RECOMMEND_QUERIES).toContain(k)
  })

  it('never exceeds 4 keywords and never duplicates', () => {
    const books = [
      bk({ id: '1', name: '一', author: '甲', kind: '玄幻', lastReadAt: 9 }),
      bk({ id: '2', name: '二', author: '甲', kind: '玄幻', lastReadAt: 8 }),
      bk({ id: '3', name: '三', author: '乙', kind: '都市', lastReadAt: 7 }),
      bk({ id: '4', name: '四', author: '丙', kind: '历史', lastReadAt: 6 }),
    ]
    const q = buildRecommendQueries(books)
    expect(q.length).toBeLessThanOrEqual(4)
    expect(new Set(q).size).toBe(q.length)
  })
})

describe('dailyRecommend: buildTasteProfile', () => {
  it('collects recent names, authors, kinds and topBooks names', () => {
    const books = [
      bk({ id: 'a', name: '雪中悍刀行', author: '烽火戏诸侯', kind: '武侠', lastReadAt: 200, progress: 3 }),
      bk({ id: 'b', name: '剑来', author: '烽火戏诸侯', kind: '武侠', progress: 2 }),
    ]
    const p = buildTasteProfile(books, { topBooks: [{ id: 'a', name: '雪中悍刀行' }] })
    expect(p.recentNames).toEqual(['雪中悍刀行'])
    expect(p.authors[0]).toBe('烽火戏诸侯')
    expect(p.kinds[0]).toBe('武侠')
    expect(p.topNames).toEqual(['雪中悍刀行'])
  })
})

/* ----------------------------- 候选去重 / 过滤书架 ----------------------------- */

describe('dailyRecommend: dedupeCandidates', () => {
  it('merges same-name candidates across sources, counts distinct sources, sorts by sourceCount desc', () => {
    const books = [bk({ id: 's', name: '《斗破苍穹》' })]
    const list = [
      cand('斗破苍穹', { source: '源A' }), // 已在书架（书名归一化后同名）→ 过滤
      cand('完美世界', { source: '源A' }),
      cand('完美世界', { source: '源B' }),
      cand('完美世界', { source: '源B' }), // 同源重复只算 1 个来源
      cand('遮天', { source: '源A' }),
      cand('   '),
    ]
    const out = dedupeCandidates(list, books)
    expect(out.map((c) => c.name)).toEqual(['完美世界', '遮天'])
    expect(out[0].sourceCount).toBe(2)
    expect(out[0].sources).toEqual(['源A', '源B'])
    expect(out[0].items.length).toBe(3)
    expect(out[0].author).toBe('作者')
    expect(out[0].intro).toBe('简介')
    expect(out[0].pick.name).toBe('完美世界')
    expect(list.length).toBe(6) // 不修改入参
  })

  it('supports exclude + limit options', () => {
    const list = [cand('甲'), cand('乙'), cand('丙')]
    expect(dedupeCandidates(list, [], { exclude: ['乙'] }).map((c) => c.name)).toEqual(['甲', '丙'])
    expect(dedupeCandidates(list, [], { limit: 1 }).length).toBe(1)
  })

  it('prefers the pick with a sourceSnapshot for add-to-shelf', () => {
    const withSnap = cand('书一', { source: '源B', sourceSnapshot: src('源B') })
    const out = dedupeCandidates([cand('书一', { source: '源A' }), withSnap], [])
    expect(out[0].pick.sourceSnapshot).toBe(withSnap.sourceSnapshot)
  })
})

/* ----------------------------- AI 排序解析 ----------------------------- */

describe('dailyRecommend: parseAiRanking', () => {
  const candidates = [{ name: '完美世界' }, { name: '遮天' }, { name: '大奉打更人' }]

  it('parses plain JSON picks and sorts by score desc', () => {
    const text = JSON.stringify({
      picks: [
        { name: '遮天', score: 88, reason: '文风相近' },
        { name: '完美世界', score: 95, reason: '同作者' },
      ],
    })
    const picks = parseAiRanking(text, candidates)
    expect(picks?.map((p) => p.name)).toEqual(['完美世界', '遮天'])
    expect(picks?.[0].score).toBe(95)
    expect(picks?.[0].reason).toBe('同作者')
  })

  it('tolerates ```json fences and surrounding prose', () => {
    const text = '好的，以下是推荐：\n```json\n{"picks":[{"name":"大奉打更人","score":90,"reason":"轻松"}]}\n```\n希望你喜欢'
    const picks = parseAiRanking(text, candidates)
    expect(picks?.[0].name).toBe('大奉打更人')
  })

  it('accepts aliases: recommendations / title / why', () => {
    const text = '{"recommendations":[{"title":"遮天","score":"80","why":"气势宏大"}]}'
    const picks = parseAiRanking(text, candidates)
    expect(picks).toEqual([{ name: '遮天', score: 80, reason: '气势宏大' }])
  })

  it('discards hallucinated names not in candidates; all invalid → []', () => {
    const text = JSON.stringify({ picks: [{ name: '斗破苍穹', score: 99, reason: '瞎编' }] })
    expect(parseAiRanking(text, candidates)).toEqual([])
    const mixed = JSON.stringify({
      picks: [
        { name: '斗破苍穹', score: 99, reason: '瞎编' },
        { name: '遮天', score: 70, reason: '可以' },
      ],
    })
    expect(parseAiRanking(mixed, candidates)?.map((p) => p.name)).toEqual(['遮天'])
  })

  it('returns null on non-JSON / nonsensical text', () => {
    expect(parseAiRanking('我不知道推荐什么', candidates)).toBeNull()
    expect(parseAiRanking('', candidates)).toBeNull()
    expect(parseAiRanking(JSON.stringify({ picks: 'nope' }), candidates)).toBeNull()
  })

  it('clamps scores to 0-100 and de-dupes repeats', () => {
    const text = JSON.stringify({
      picks: [
        { name: '遮天', score: 999, reason: 'a' },
        { name: '遮天', score: 10, reason: 'b' },
        { name: '完美世界', score: -5, reason: 'c' },
      ],
    })
    const picks = parseAiRanking(text, candidates)
    expect(picks).toHaveLength(2)
    expect(picks?.[0].score).toBe(100)
    expect(picks?.[1].score).toBe(0)
  })
})

describe('dailyRecommend: extractJsonFromAiText', () => {
  it('extracts JSON from prose with brace strings inside', () => {
    const got = extractJsonFromAiText('前缀 {"picks":[{"name":"x {y}","reason":"a"}]} 后缀') as any
    expect(got.picks[0].name).toBe('x {y}')
  })
})

describe('dailyRecommend: buildAiMessages', () => {
  it('includes shelf taste and candidate lines; system asks for strict JSON and no fabrication', () => {
    const books = [bk({ id: 'a', name: '雪中悍刀行', author: '烽火戏诸侯', kind: '武侠', lastReadAt: 1 })]
    const candidates = dedupeCandidates([cand('剑来'), cand('江湖')], [])
    const messages = buildAiMessages(books, { topBooks: [{ id: 'a', name: '雪中悍刀行' }] }, candidates)
    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('JSON')
    expect(messages[0].content).toContain('不能')
    expect(messages[1].content).toContain('雪中悍刀行')
    expect(messages[1].content).toContain('剑来')
    expect(messages[1].content).toContain('烽火戏诸侯')
    expect(messages[1].content).toContain('武侠')
  })

  it('caps candidates at MAX_AI_CANDIDATES', () => {
    const many = Array.from({ length: 30 }, (_, i) => cand(`书${i}`))
    const candidates = dedupeCandidates(many, [])
    const messages = buildAiMessages([], null, candidates)
    expect(messages[1].content).toContain('共 20 本')
    expect(messages[1].content).not.toContain(`书${MAX_AI_CANDIDATES}`)
  })
})

/* ----------------------------- 组合 / 兜底 ----------------------------- */

describe('dailyRecommend: composeDailyRecommendItems', () => {
  const candidates = dedupeCandidates(
    [
      cand('甲', { source: 'A' }),
      cand('甲', { source: 'B' }),
      cand('甲', { source: 'C' }),
      cand('乙', { source: 'A' }),
      cand('丙', { source: 'A' }),
      cand('丁', { source: 'A' }),
    ],
    [],
  )

  it('maps valid AI picks to items, keeps AI reason/score, and fills missing slots deterministically', () => {
    const items = composeDailyRecommendItems(candidates, [{ name: '乙', score: 91, reason: '因为好看' }])
    expect(items).toHaveLength(DAILY_RECOMMEND_COUNT)
    expect(items[0].name).toBe('乙')
    expect(items[0].reason).toBe('因为好看')
    expect(items[0].score).toBe(91)
    expect(items.slice(1).map((i) => i.name)).toEqual(['甲', '丙']) // 剩余按 sourceCount 排
    expect(items[1].reason.length).toBeGreaterThan(0)
  })

  it('ignores hallucinated picks and falls back to top candidates by source count', () => {
    const items = composeDailyRecommendItems(candidates, [{ name: '不存在的书', score: 100, reason: 'x' }])
    expect(items.map((i) => i.name)).toEqual(['甲', '乙', '丙'].slice(0, 3))
    expect(items[0].name).toBe('甲') // sourceCount 3
  })

  it('fallbackRecommendItems returns sourceCount-ranked picks without AI', () => {
    const items = fallbackRecommendItems(candidates)
    expect(items.map((i) => i.name)).toEqual(['甲', '乙', '丙'])
    expect(items[0].sourceCount).toBe(3)
    expect(items[0].reason).toContain('3 个书源')
  })

  it('carries add-to-shelf payload (pick) on every item', () => {
    const items = composeDailyRecommendItems(candidates, null)
    for (const it of items) {
      expect(it.pick).toBeTruthy()
      expect(it.pick.name).toBe(it.name)
      expect(it.pick.url).toBeTruthy()
    }
  })
})

/* ----------------------------- 日期 / 缓存 ----------------------------- */

describe('dailyRecommend: isSameDay / cache', () => {
  it('isSameDay accepts date keys, Date and ms timestamps', () => {
    const d = new Date(2026, 11, 21, 23, 30)
    expect(isSameDay('2026-12-21', d)).toBe(true)
    expect(isSameDay('2026-12-20', d)).toBe(false)
    expect(isSameDay(d.getTime(), '2026-12-21')).toBe(true)
    expect(isSameDay('', d)).toBe(false)
    expect(isSameDay('not-a-date', d)).toBe(false)
  })

  it('round-trips a cache through utools.dbStorage at ui/daily-recommend', () => {
    const cache = {
      date: '2026-12-21',
      generatedAt: 123,
      keywords: ['武侠'],
      mode: 'ai' as const,
      round: 1,
      items: [
        {
          name: '剑来',
          author: '烽火戏诸侯',
          intro: '简介',
          source: '源A',
          sourceUrl: 'https://x',
          sourceCount: 2,
          sources: ['源A', '源B'],
          cover: '',
          newest: '',
          bookId: '',
          reason: '同作者',
          score: 90,
          pick: cand('剑来'),
        },
      ],
    }
    saveDailyRecommendCache(cache)
    expect(store.has(DAILY_RECOMMEND_KEY)).toBe(true)
    const readBack = readDailyRecommendCache()
    expect(readBack?.date).toBe('2026-12-21')
    expect(readBack?.items[0].name).toBe('剑来')
    expect(readBack?.mode).toBe('ai')
    expect(readBack?.keywords).toEqual(['武侠'])
    clearDailyRecommendCache()
    expect(readDailyRecommendCache()).toBeNull()
  })

  it('rejects corrupt cache shapes', () => {
    expect(normalizeDailyRecommendCache('not json')).toBeNull()
    expect(normalizeDailyRecommendCache({ date: 'bad', items: [] })).toBeNull()
    expect(normalizeDailyRecommendCache({ date: '2026-12-21' })).toBeNull()
    store.set(DAILY_RECOMMEND_KEY, { nope: true })
    expect(readDailyRecommendCache()).toBeNull()
  })
})

/* ----------------------------- 编排（含 AI 降级） ----------------------------- */

function searchList(): SearchResultItem[] {
  return [
    cand('剑来', { source: '源A', sourceSnapshot: src('源A') }),
    cand('剑来', { source: '源B', sourceSnapshot: src('源B') }),
    cand('剑来', { source: '源C', sourceSnapshot: src('源C') }),
    cand('刀剑如梦', { source: '源A', sourceSnapshot: src('源A') }),
    cand('刀剑如梦', { source: '源B', sourceSnapshot: src('源B') }),
    cand('江湖夜雨', { source: '源A', sourceSnapshot: src('源A') }),
    cand('雪中悍刀行', { source: '源A', sourceSnapshot: src('源A') }), // 已在书架 → 应被过滤
  ]
}

const books = [
  bk({ id: 's1', name: '雪中悍刀行', author: '烽火戏诸侯', kind: '武侠', lastReadAt: 1000, progress: 40 }),
]

async function run(over: Record<string, any> = {}): Promise<ReturnType<typeof generateDailyRecommend>> {
  return generateDailyRecommend({
    books,
    stats: { topBooks: [{ id: 's1', name: '雪中悍刀行' }] },
    sources: [src('源A'), src('源B'), src('源C')],
    now: new Date(2026, 11, 21, 10, 0),
    search: async () => searchList(),
    ai: null,
    ...over,
  })
}

describe('dailyRecommend: generateDailyRecommend', () => {
  it('AI ranking success → mode ai, uses AI reason/score, filters shelf book', async () => {
    const ai = vi.fn(async () => ({
      content: JSON.stringify({
        picks: [
          { name: '剑来', score: 95, reason: '同作者新作' },
          { name: '刀剑如梦', score: 88, reason: '同分类' },
          { name: '江湖夜雨', score: 80, reason: '同分类' },
        ],
      }),
    }))
    const c = await run({ ai })
    expect(c.mode).toBe('ai')
    expect(c.items.map((i) => i.name)).toEqual(['剑来', '刀剑如梦', '江湖夜雨'])
    expect(c.items[0].reason).toBe('同作者新作')
    expect(c.items[0].score).toBe(95)
    expect(c.items.some((i) => i.name === '雪中悍刀行')).toBe(false)
    expect(ai).toHaveBeenCalledTimes(1)
    expect(store.has(DAILY_RECOMMEND_KEY)).toBe(true)
    expect(c.date).toBe('2026-12-21')
  })

  it('same-day cache is reused without re-calling search or AI; force regenerates', async () => {
    const search = vi.fn(async () => searchList())
    const ai = vi.fn(async () => ({ content: '{bad json' })) // → fallback
    const first = await run({ search, ai })
    expect(search.mock.calls.length).toBeGreaterThan(0)
    expect(ai).toHaveBeenCalledTimes(1)
    expect(first.mode).toBe('fallback')

    const searchAfter = search.mock.calls.length
    const second = await run({ search, ai })
    expect(second.items.map((i) => i.name)).toEqual(first.items.map((i) => i.name))
    expect(search.mock.calls.length).toBe(searchAfter) // 没用缓存，不重复搜索
    expect(ai).toHaveBeenCalledTimes(1)

    const third = await run({ search, ai, force: true })
    expect(search.mock.calls.length).toBeGreaterThan(searchAfter)
    expect(ai).toHaveBeenCalledTimes(2)
    expect(third.round).toBe(2)
  })

  it('utools.ai missing → deterministic fallback by sourceCount', async () => {
    const c = await run({ ai: null })
    expect(c.mode).toBe('fallback')
    expect(c.items).toHaveLength(3)
    expect(c.items[0].name).toBe('剑来') // 3 个来源
    expect(c.items[0].sourceCount).toBe(3)
    expect(c.items[0].reason.length).toBeGreaterThan(0)
  })

  it('utools.ai is not defined at all (default ai) → fallback without throwing', async () => {
    const c = await generateDailyRecommend({
      books,
      stats: { topBooks: [{ id: 's1', name: '雪中悍刀行' }] },
      sources: [src('源A'), src('源B'), src('源C')],
      now: new Date(2026, 11, 21, 10, 0),
      search: async () => searchList(),
    })
    expect(c.mode).toBe('fallback')
    expect(c.items).toHaveLength(3)
  })

  it('getUtoolsAi reads window.utools.ai when present', async () => {
    const fn = vi.fn(async () => ({ content: '{}' }))
    ;(globalThis as any).window.utools.ai = fn
    try {
      expect(getUtoolsAi()).toBeTypeOf('function')
      await getUtoolsAi()!({ messages: [], reasoning_effort: 'none' })
      expect(fn).toHaveBeenCalledTimes(1)
    } finally {
      delete (globalThis as any).window.utools.ai
    }
  })

  it('AI rejects / throws → fallback (feature still works)', async () => {
    const c = await run({ ai: async () => { throw new Error('utools.ai 挂了') } })
    expect(c.mode).toBe('fallback')
    expect(c.items).toHaveLength(3)
  })

  it('AI returns non-JSON → fallback', async () => {
    const c = await run({ ai: async () => ({ content: '抱歉，我不能推荐。' }) })
    expect(c.mode).toBe('fallback')
    expect(c.items).toHaveLength(3)
  })

  it('AI hallucinates names not in candidates → those are discarded → fallback', async () => {
    const c = await run({
      ai: async () => ({ content: JSON.stringify({ picks: [{ name: '不存在的书', score: 999, reason: 'x' }] }) }),
    })
    expect(c.mode).toBe('fallback')
    expect(c.items.some((i) => i.name === '不存在的书')).toBe(false)
    expect(c.items.map((i) => i.name)).toEqual(['剑来', '刀剑如梦', '江湖夜雨'])
  })

  it('AI partial picks: valid AI pick kept, rest filled by sourceCount', async () => {
    const c = await run({
      ai: async () => ({ content: JSON.stringify({ picks: [{ name: '江湖夜雨', score: 77, reason: '冷门但好' }] }) }),
    })
    expect(c.mode).toBe('ai')
    expect(c.items[0].name).toBe('江湖夜雨')
    expect(c.items[0].reason).toBe('冷门但好')
    expect(c.items).toHaveLength(3)
  })

  it('search failures / no candidates → items [] without throwing', async () => {
    const c = await run({ search: async () => { throw new Error('network down') } })
    expect(c.items).toEqual([])
    expect(c.mode).toBe('fallback')
    expect(store.has(DAILY_RECOMMEND_KEY)).toBe(false) // 空结果不写缓存
  })

  it('excludeNames (换一批) drops previous names from candidates', async () => {
    const c = await run({ excludeNames: ['剑来'], ai: null })
    expect(c.items.some((i) => i.name === '剑来')).toBe(false)
    expect(c.items[0].name).toBe('刀剑如梦')
  })
})

/* ----------------------------- UI 接线（静态源码断言） ----------------------------- */

describe('dailyRecommend: UI wiring', () => {
  it('DailyRecommendDialog has title/subtitle/loading/cards/reason/source chip/加入书架/换一批', () => {
    expect(dialog).toContain('每日推荐')
    expect(dialog).toContain('根据你的书架口味')
    expect(dialog).toContain('生成中')
    expect(dialog).toContain('换一批')
    expect(dialog).toContain('加入书架')
    expect(dialog).toContain('已加入')
    expect(dialog).toContain('rc-reason')
    expect(dialog).toContain('src-chip')
    expect(dialog).toContain('role="dialog"')
    expect(dialog).toContain('aria-modal="true"')
    expect(dialog).toContain('generateDailyRecommend')
    expect(dialog).toContain('readDailyRecommendCache')
    expect(dialog).toContain('makeOnlineBook')
    expect(dialog).toContain('saveBook')
    expect(dialog).toContain('Escape')
  })

  it('Bookshelf has one small 「每日推荐」 entry near 我的书架 (not the hero) and emits daily-recommend', () => {
    expect(bookshelf).toContain('daily-recommend')
    expect(bookshelf).toContain('head-daily')
    expect(bookshelf).toContain('每日推荐')
    expect(bookshelf).toContain('i-sparkle')
  })

  it('App wires the dialog to a user-triggered open state (no auto call on startup)', () => {
    expect(app).toContain('DailyRecommendDialog')
    expect(app).toContain('dailyRecommendOpen')
    expect(app).toContain('@daily-recommend="dailyRecommendOpen = true"')
    expect(app).toContain('v-if="dailyRecommendOpen"')
  })
})
