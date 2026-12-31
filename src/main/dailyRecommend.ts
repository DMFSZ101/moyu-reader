// 每日推荐（AI roadmap Step 2）：本地书架口味 → 搜索词 → 在线搜书候选 → 去重 → uTools AI 排序 + 一句理由 → 每日缓存。
//
// 设计要点：
// - 候选池只来自现有在线搜书（searchOnline，用户导入的书源），AI 只能在候选里挑，不许编造书名；
// - utools.ai 缺失 / 抛错 / 返回非 JSON → 确定性兜底（按书源收录数排序），功能照常可用；
// - 同一天再次打开直接复用 ui/daily-recommend 的缓存，不重复花额度；「换一批」force 重生成；
// - 不自动调用 AI：只有用户点开「每日推荐」弹窗才会走到 generateDailyRecommend。
import type { Book } from '../shared/types'
import type { BookSource, SearchResultItem } from '../shared/source-types'
import { dailyCacheRef } from '../shared/cache-keys'
import { readCacheText, removeCacheText, writeCacheText } from './localCache'
import { buildAiCallOptions, readAiSettings } from './readerAi'
import { dateKey } from './stats'

export const DAILY_RECOMMEND_KEY = 'ui/daily-recommend'
export const DAILY_RECOMMEND_COUNT = 3
export const MAX_RECOMMEND_QUERIES = 4
export const MIN_RECOMMEND_QUERIES = 2
/** 最多送多少条候选给 AI（太多 prompt 长，太少 AI 没得挑） */
export const MAX_AI_CANDIDATES = 20
/** 冷启动 / 书架没数据时的兜底搜索词（热门分类） */
export const HOT_RECOMMEND_QUERIES = ['玄幻小说', '都市小说', '历史小说', '科幻小说']

export interface RecommendStatsLike {
  topBooks?: Array<{ id?: string; name?: string }>
}

/** 去重聚合后的候选书（同一个书名多个书源合并成一条） */
export interface RecommendCandidate {
  name: string
  author: string
  intro: string
  source: string
  sourceUrl: string
  sourceCount: number
  sources: string[]
  cover: string
  newest: string
  bookId: string
  /** 加入书架用的一条 SearchResultItem（含 sourceSnapshot 快照） */
  pick: SearchResultItem
  items: SearchResultItem[]
}

/** AI 返回的一条排序结果 */
export interface AiRankPick {
  name: string
  score: number
  reason: string
}

/** 每日推荐里展示的一条（缓存 items 的形状） */
export interface DailyRecommendItem {
  name: string
  author: string
  intro: string
  source: string
  sourceUrl: string
  sourceCount: number
  sources: string[]
  cover: string
  newest: string
  bookId: string
  reason: string
  score: number
  pick: SearchResultItem
}

export interface DailyRecommendCache {
  /** 本地日期 YYYY-MM-DD（同天复用） */
  date: string
  generatedAt: number
  keywords: string[]
  items: DailyRecommendItem[]
  /** ai = AI 排序成功；fallback = 没调 AI / AI 失败，按书源收录数确定性挑选 */
  mode: 'ai' | 'fallback'
  /** 当天第几轮（「换一批」+1） */
  round: number
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface DailyRecommendAiOptions {
  messages: AiChatMessage[]
  model?: string
  reasoning_effort?: 'none'
}

export type DailyRecommendAi = (options: DailyRecommendAiOptions) => unknown
export type DailyRecommendSearch = (keyword: string, sources: BookSource[]) => Promise<SearchResultItem[]>

/* ----------------------------- 文本 / 名称工具 ----------------------------- */

/**
 * 书名归一化（去重 / 已在书架过滤用）：去掉空白和常见标点书名号，统一小写。
 * 例：「《斗破苍穹》」===「斗破 苍穹」===「斗破苍穹」。
 */
export function normalizeBookName(name: unknown): string {
  return String(name ?? '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[《》「」『』【】\[\]()（）<>〈〉]/g, '')
    .replace(/[·•・.,，。!！?？:：;；'"“”‘’\-—_~～、]/g, '')
    .toLowerCase()
}

function firstNonEmpty(values: Array<string | undefined | null>): string {
  for (const v of values) {
    const s = String(v ?? '').trim()
    if (s) return s
  }
  return ''
}

const UNKNOWN_AUTHORS = new Set(['未知', '未知作者', '佚名', 'anonymous', 'none', 'null'])

/** 取第一作者（「甲 / 乙」这种多作者只取第一个），过滤未知作者占位。 */
function cleanAuthor(author: unknown): string {
  const raw = String(author ?? '').trim()
  if (!raw) return ''
  const first = raw.split(/\s*[\/、,，;；|]\s*/)[0].trim()
  if (!first || UNKNOWN_AUTHORS.has(first.toLowerCase())) return ''
  return first
}

/* ----------------------------- 书架口味 ----------------------------- */

export interface RecommendTasteProfile {
  recentNames: string[]
  readingNames: string[]
  authors: string[]
  kinds: string[]
  topNames: string[]
}

/** 从书架 + getStats().topBooks 提炼口味（给 AI prompt 用，也用于生成搜索词）。 */
export function buildTasteProfile(books: Book[], stats?: RecommendStatsLike | null): RecommendTasteProfile {
  const shelf = (Array.isArray(books) ? books : []).filter((b) => b && String(b.name ?? '').trim())
  const byName = (b: Book) => String(b.name ?? '').trim()

  const recentNames = shelf
    .filter((b) => Number(b.lastReadAt) > 0)
    .sort((a, b) => Number(b.lastReadAt) - Number(a.lastReadAt))
    .map(byName)
    .slice(0, 3)

  const readingNames = shelf
    .filter((b) => Number(b.progress) > 0 && !recentNames.includes(byName(b)))
    .sort((a, b) => Number(b.progress) - Number(a.progress))
    .map(byName)
    .slice(0, 3)

  const bump = (map: Map<string, number>, raw: string) => {
    const v = raw.trim()
    if (!v) return
    map.set(v, (map.get(v) || 0) + 1)
  }
  const authorCount = new Map<string, number>()
  const kindCount = new Map<string, number>()
  for (const b of shelf) {
    bump(authorCount, cleanAuthor(b.author))
    bump(kindCount, String(b.kind ?? ''))
  }
  const topKeys = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, n)

  const topNames = (stats?.topBooks || []).map((t) => String(t?.name ?? '').trim()).filter(Boolean).slice(0, 3)

  return {
    recentNames,
    readingNames,
    authors: topKeys(authorCount, 5),
    kinds: topKeys(kindCount, 5),
    topNames,
  }
}

/**
 * 由本地书架生成 2–4 个在线搜索关键词（规则，不调 AI）：
 * 1) 最近读的 / 阅读统计 top / 在读（progress>0）的书当种子；
 * 2) 种子书的作者（同作者）、分类 kind（同 kind）优先；
 * 3) 不够 2 个就从头上的 kind 或热门分类兜底；最多 4 个，去重。
 */
export function buildRecommendQueries(books: Book[], stats?: RecommendStatsLike | null): string[] {
  const shelf = (Array.isArray(books) ? books : []).filter((b) => b && String(b.name ?? '').trim())
  if (!shelf.length) return HOT_RECOMMEND_QUERIES.slice(0, MAX_RECOMMEND_QUERIES)

  const top = stats?.topBooks || []
  const topIds = new Set(top.map((t) => String(t?.id ?? '')).filter(Boolean))
  const topNames = new Set(top.map((t) => normalizeBookName(t?.name)).filter(Boolean))

  const recent = shelf
    .filter((b) => Number(b.lastReadAt) > 0)
    .sort((a, b) => Number(b.lastReadAt) - Number(a.lastReadAt))
  const hottest = shelf.filter(
    (b) => topIds.has(String(b.id ?? '')) || topNames.has(normalizeBookName(b.name)),
  )
  const reading = shelf
    .filter((b) => Number(b.progress) > 0)
    .sort((a, b) => Number(b.progress) - Number(a.progress))

  const seeds: Book[] = []
  const seenIds = new Set<string>()
  for (const b of [...recent, ...hottest, ...reading, ...shelf]) {
    const id = String(b.id ?? '') || String(b.name ?? '')
    if (seenIds.has(id)) continue
    seenIds.add(id)
    seeds.push(b)
    if (seeds.length >= 4) break
  }

  const out: string[] = []
  const seenKeyword = new Set<string>()
  const add = (raw: unknown) => {
    const s = String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!s) return
    const key = normalizeBookName(s)
    if (!key || seenKeyword.has(key)) return
    seenKeyword.add(key)
    out.push(s)
  }

  // 同作者（最近/最常读的 2 本）→ 同 kind
  for (const b of seeds.slice(0, 2)) add(cleanAuthor(b.author))
  for (const b of seeds) add(String(b.kind ?? '').trim())
  if (out.length < MIN_RECOMMEND_QUERIES) {
    for (const b of shelf) {
      if (out.length >= MIN_RECOMMEND_QUERIES) break
      add(String(b.kind ?? '').trim())
    }
  }
  for (const q of HOT_RECOMMEND_QUERIES) {
    if (out.length >= MIN_RECOMMEND_QUERIES) break
    add(q)
  }

  return out.slice(0, MAX_RECOMMEND_QUERIES)
}

/* ----------------------------- 候选聚合 / 去重 ----------------------------- */

export interface DedupeCandidateOptions {
  /** 额外要排除的书名（归一化后比较）；「换一批」时传上一轮的书名 */
  exclude?: string[]
  /** 最多返回多少条（默认不限） */
  limit?: number
}

/**
 * 候选聚合：同名（normalizeBookName）合并为一条 → 去重 → 过滤已在书架的书。
 * 排序：书源收录数（sourceCount）从多到少，其次出现次数，再按首次出现顺序。
 * 不修改入参。
 */
export function dedupeCandidates(
  candidates: SearchResultItem[],
  books: Book[],
  opts: DedupeCandidateOptions = {},
): RecommendCandidate[] {
  const blocked = new Set<string>()
  for (const b of books || []) {
    const k = normalizeBookName(b?.name)
    if (k) blocked.add(k)
  }
  for (const n of opts.exclude || []) {
    const k = normalizeBookName(n)
    if (k) blocked.add(k)
  }

  const groups = new Map<string, { items: SearchResultItem[]; sources: Set<string> }>()
  for (const it of candidates || []) {
    if (!it) continue
    const key = normalizeBookName(it.name)
    if (!key || blocked.has(key)) continue
    let g = groups.get(key)
    if (!g) {
      g = { items: [], sources: new Set() }
      groups.set(key, g)
    }
    g.items.push(it)
    const s = String(it.source ?? '').trim()
    if (s) g.sources.add(s)
  }

  const out: RecommendCandidate[] = []
  for (const g of groups.values()) {
    const items = g.items
    const first = items[0]
    const pick = items.find((i) => !!i.sourceSnapshot) || first
    out.push({
      name: String(first.name ?? '').trim(),
      author: firstNonEmpty(items.map((i) => i.author)),
      intro: firstNonEmpty(items.map((i) => i.remark)),
      source: String(pick.source ?? first.source ?? '').trim(),
      sourceUrl: String(pick.url ?? first.url ?? ''),
      sourceCount: g.sources.size,
      sources: [...g.sources],
      cover: firstNonEmpty(items.map((i) => i.cover)),
      newest: firstNonEmpty(items.map((i) => i.newest)),
      bookId: firstNonEmpty(items.map((i) => i.book_id)),
      pick,
      items,
    })
  }

  out.sort((a, b) => b.sourceCount - a.sourceCount || b.items.length - a.items.length)
  if (typeof opts.limit === 'number' && opts.limit >= 0) return out.slice(0, opts.limit)
  return out
}

/* ----------------------------- AI prompt / JSON 解析 ----------------------------- */

const AI_SYSTEM_PROMPT = [
  '你是「墨玉阅读」的每日推荐选书助手。',
  '只能从用户给出的候选书单里挑选，绝对不能推荐候选之外的书，不要编造书名。',
  '请结合读者的书架口味（常看作者、偏好分类、最近在读、阅读最多），从候选里选出最值得推荐的 3 本。',
  '每本给 0-100 的匹配分和一句不超过 30 字的推荐理由，按 score 从高到低排列。',
  '只输出一个 JSON 对象，不要 markdown 代码块，也不要输出其他文字：',
  '{"picks":[{"name":"候选书名","score":95,"reason":"为什么推荐（30 字内）"}]}',
  'name 必须与候选书单里的书名完全一致。',
].join('\n')

/** 构造 utools.ai 的 messages（system + user）。候选只取前 MAX_AI_CANDIDATES 条。 */
export function buildAiMessages(
  books: Book[],
  stats: RecommendStatsLike | null | undefined,
  candidates: RecommendCandidate[],
): AiChatMessage[] {
  const taste = buildTasteProfile(books, stats)
  const lines: string[] = []
  if (taste.recentNames.length) lines.push(`最近在读：${taste.recentNames.map((n) => `《${n}》`).join('、')}`)
  if (taste.readingNames.length) lines.push(`在读：${taste.readingNames.map((n) => `《${n}》`).join('、')}`)
  if (taste.authors.length) lines.push(`常看作者：${taste.authors.join('、')}`)
  if (taste.kinds.length) lines.push(`偏好分类：${taste.kinds.join('、')}`)
  if (taste.topNames.length) lines.push(`阅读最多：${taste.topNames.map((n) => `《${n}》`).join('、')}`)
  if (!lines.length) lines.push('（书架暂无数据，请从候选里挑最值得读的）')

  const top = (candidates || []).slice(0, MAX_AI_CANDIDATES)
  const list = top
    .map((c, i) => {
      const intro = String(c.intro || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
      return `${i + 1}. 《${c.name}》｜作者：${c.author || '未知'}｜来源：${c.source || '未知'}（${c.sourceCount} 个来源）｜简介：${intro || '无'}`
    })
    .join('\n')

  const user = [
    '【读者书架口味】',
    lines.join('\n'),
    '',
    `【候选书单（共 ${top.length} 本）】`,
    list,
    '',
    '请从上面候选里选出最值得推荐的 3 本，只输出 JSON。',
  ].join('\n')

  return [
    { role: 'system', content: AI_SYSTEM_PROMPT },
    { role: 'user', content: user },
  ]
}

function safeJsonParse(s: string): unknown | null {
  try {
    return JSON.parse(s) as unknown
  } catch {
    return null
  }
}

/** 从 start 的 { 或 [ 起，做括号配对（跳过字符串内的括号）截出完整 JSON 文本。 */
function sliceBalancedJson(text: string, start: number): string | null {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/**
 * 从 AI 文本里抽取第一个可解析的 JSON（容忍 ```json 围栏、前后废话、BOM）。
 * 解析不出返回 null。
 */
export function extractJsonFromAiText(text: unknown): unknown | null {
  if (typeof text !== 'string') return null
  const src = text.replace(/^\uFEFF/, '').trim()
  if (!src) return null

  const direct = safeJsonParse(src)
  if (direct !== null) return direct

  // ```json ... ``` / ``` ... ``` 围栏
  const fence = /```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g
  let m: RegExpExecArray | null
  while ((m = fence.exec(src))) {
    const got = safeJsonParse(m[1].trim())
    if (got !== null) return got
  }

  // 前后有废话：从每个 { / [ 起做括号配对尝试解析
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch !== '{' && ch !== '[') continue
    const block = sliceBalancedJson(src, i)
    if (!block) continue
    const got = safeJsonParse(block)
    if (got !== null) return got
  }
  return null
}

function clampScore(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function asPickList(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  for (const key of ['picks', 'recommendations', 'items', 'books', 'ranking', 'result']) {
    const v = obj[key]
    if (Array.isArray(v)) return v
  }
  const data = obj.data
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const inner = data as Record<string, unknown>
    for (const key of ['picks', 'recommendations', 'items', 'books']) {
      if (Array.isArray(inner[key])) return inner[key] as unknown[]
    }
  }
  // 单条对象（{name, score, reason}）
  if (obj.name || obj.title || obj.bookName) return [obj]
  return null
}

/**
 * 解析 AI 的排序结果：容忍 ```json 围栏 / 前后废话 / 字段别名；
 * 校验每个 name 必须在候选里（normalizeBookName 比较）—— 编造（hallucinated）的条目直接丢弃。
 * 返回按 score 从高到低的有效 pick 数组；完全解析不了 → null；解析成功但没有有效条目 → []。
 */
export function parseAiRanking(text: string, candidates: Array<{ name?: string }>): AiRankPick[] | null {
  const parsed = extractJsonFromAiText(text)
  if (parsed === null) return null
  const list = asPickList(parsed)
  if (!list) return null

  const canonical = new Map<string, string>()
  for (const c of candidates || []) {
    const n = String(c?.name ?? '').trim()
    const key = normalizeBookName(n)
    if (key) canonical.set(key, n)
  }

  const seen = new Set<string>()
  const out: AiRankPick[] = []
  for (const raw of list) {
    let rawName = ''
    let rawScore: unknown = 0
    let rawReason = ''
    if (typeof raw === 'string') {
      rawName = raw
    } else if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>
      rawName = String(r.name ?? r.title ?? r.bookName ?? r.book_name ?? r.book ?? '').trim()
      if (!rawName) {
        const idx = Number(r.index ?? r.rank ?? r.id)
        if (Number.isInteger(idx) && idx >= 1 && idx <= (candidates || []).length) {
          rawName = String(candidates[idx - 1]?.name ?? '').trim()
        }
      }
      rawScore = r.score ?? r.similarity ?? r.rating ?? r.rank_score ?? 0
      rawReason = String(r.reason ?? r.why ?? r.why_recommend ?? r.comment ?? '').trim()
    }
    const key = normalizeBookName(rawName)
    if (!key || !canonical.has(key) || seen.has(key)) continue
    seen.add(key)
    out.push({ name: canonical.get(key) as string, score: clampScore(rawScore), reason: rawReason.slice(0, 80) })
  }
  out.sort((a, b) => b.score - a.score)
  return out
}

/* ----------------------------- 组合成展示条目 ----------------------------- */

function fallbackScore(c: RecommendCandidate): number {
  return Math.min(100, 60 + Math.max(0, c.sourceCount) * 10)
}

function fallbackReason(c: RecommendCandidate): string {
  return c.sourceCount >= 2 ? `${c.sourceCount} 个书源都能搜到` : '书架口味关键词搜到的候选'
}

function makeItem(c: RecommendCandidate, score: number, reason: string): DailyRecommendItem {
  return {
    name: c.name,
    author: c.author,
    intro: c.intro,
    source: c.source,
    sourceUrl: c.sourceUrl,
    sourceCount: c.sourceCount,
    sources: c.sources,
    cover: c.cover,
    newest: c.newest,
    bookId: c.bookId,
    reason,
    score,
    pick: c.pick,
  }
}

/**
 * 把 AI picks 落成 3 条展示条目：
 * - 只认候选里的书名（未命中 = 幻觉，丢弃）；
 * - AI 给的不足 3 条时，用候选中 sourceCount 最高的补齐（确定性兜底）。
 */
export function composeDailyRecommendItems(
  candidates: RecommendCandidate[],
  picks: Array<{ name?: string; score?: number; reason?: string }> | null | undefined,
  count: number = DAILY_RECOMMEND_COUNT,
): DailyRecommendItem[] {
  const byName = new Map<string, RecommendCandidate>()
  for (const c of candidates || []) {
    const k = normalizeBookName(c.name)
    if (k && !byName.has(k)) byName.set(k, c)
  }
  const out: DailyRecommendItem[] = []
  const used = new Set<string>()
  for (const p of picks || []) {
    const key = normalizeBookName(p?.name)
    const c = byName.get(key)
    if (!c || used.has(key)) continue
    used.add(key)
    const reason = String(p?.reason ?? '').trim() || fallbackReason(c)
    out.push(makeItem(c, clampScore(p?.score), reason))
    if (out.length >= count) break
  }
  for (const c of candidates || []) {
    if (out.length >= count) break
    const key = normalizeBookName(c.name)
    if (!key || used.has(key)) continue
    used.add(key)
    out.push(makeItem(c, fallbackScore(c), fallbackReason(c)))
  }
  return out.slice(0, count)
}

/** 不调 AI 的确定性兜底：按书源收录数（dedupeCandidates 已排好）取前 N 条。 */
export function fallbackRecommendItems(candidates: RecommendCandidate[], count = DAILY_RECOMMEND_COUNT): DailyRecommendItem[] {
  return composeDailyRecommendItems(candidates, null, count)
}

/* ----------------------------- 日期 / 缓存 ----------------------------- */

function toDateKey(v: unknown): string {
  if (v instanceof Date) return dateKey(v)
  if (typeof v === 'number' && Number.isFinite(v)) return dateKey(new Date(v))
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{4}-\d{2}-\d{2})/)
    if (m) return m[1]
    const t = Date.parse(v)
    if (!Number.isNaN(t)) return dateKey(new Date(t))
  }
  return ''
}

/** 两个日期是不是同一天（支持 'YYYY-MM-DD'、Date、毫秒时间戳）。 */
export function isSameDay(a: unknown, b: unknown): boolean {
  const ka = toDateKey(a)
  const kb = toDateKey(b)
  return !!ka && ka === kb
}

function dailyStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

/** 把存储里读到的原始值规整成 DailyRecommendCache；坏数据 → null。 */
export function normalizeDailyRecommendCache(raw: unknown): DailyRecommendCache | null {
  let v: unknown = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return null
    }
  }
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const date = String(r.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (!Array.isArray(r.items)) return null

  const items: DailyRecommendItem[] = []
  for (const x of r.items) {
    if (!x || typeof x !== 'object') continue
    const it = x as Record<string, unknown>
    if (typeof it.name !== 'string' || !it.name.trim()) continue
    items.push({
      name: it.name,
      author: typeof it.author === 'string' ? it.author : '',
      intro: typeof it.intro === 'string' ? it.intro : '',
      source: typeof it.source === 'string' ? it.source : '',
      sourceUrl: typeof it.sourceUrl === 'string' ? it.sourceUrl : '',
      sourceCount: Number(it.sourceCount) || 0,
      sources: Array.isArray(it.sources) ? it.sources.map((s) => String(s)) : [],
      cover: typeof it.cover === 'string' ? it.cover : '',
      newest: typeof it.newest === 'string' ? it.newest : '',
      bookId: typeof it.bookId === 'string' ? it.bookId : '',
      reason: typeof it.reason === 'string' ? it.reason : '',
      score: Number(it.score) || 0,
      pick: (it.pick && typeof it.pick === 'object' ? it.pick : null) as SearchResultItem,
    })
  }

  return {
    date,
    generatedAt: Number(r.generatedAt) || 0,
    keywords: Array.isArray(r.keywords) ? r.keywords.map((k) => String(k)) : [],
    items,
    mode: r.mode === 'ai' ? 'ai' : 'fallback',
    round: Number(r.round) > 0 ? Math.floor(Number(r.round)) : 1,
  }
}

export function readDailyRecommendCache(): DailyRecommendCache | null {
  try {
    const raw = readCacheText(dailyCacheRef())
    if (raw == null) return null
    return normalizeDailyRecommendCache(raw)
  } catch {
    return null
  }
}

export function saveDailyRecommendCache(cache: DailyRecommendCache): void {
  try {
    writeCacheText(dailyCacheRef(), JSON.stringify(cache))
  } catch {
    /* 缓存写失败不应影响推荐展示 */
  }
}

export function clearDailyRecommendCache(): void {
  try {
    removeCacheText(dailyCacheRef())
  } catch {
    /* ignore */
  }
}

/** 取 window.utools.ai（官方 API：utools.ai({messages, reasoning_effort:'none'}) → Promise<Message>）。 */
export function getUtoolsAi(): DailyRecommendAi | null {
  try {
    const u = (globalThis as any).window?.utools
    if (u && typeof u.ai === 'function') return (options: DailyRecommendAiOptions) => u.ai(options)
  } catch {
    /* ignore */
  }
  return null
}

/* ----------------------------- 生成（编排） ----------------------------- */

export interface GenerateDailyRecommendOptions {
  books: Book[]
  stats?: RecommendStatsLike | null
  sources?: BookSource[]
  now?: Date
  /** true = 「换一批」：无视当天缓存重新生成 */
  force?: boolean
  /** 「换一批」时把上一轮书名排掉（归一化比较） */
  excludeNames?: string[]
  search?: DailyRecommendSearch
  /** 不传 = 用 window.utools.ai；传 null = 明确不用 AI */
  ai?: DailyRecommendAi | null
  onProgress?: (text: string) => void
}

/**
 * 每日推荐主流程（用户点开弹窗时才调）：
 * 读当天缓存 → 生成关键词 → searchOnline 拿候选 → dedupe/filter → utools.ai 打分+理由 → 写缓存。
 * 任一步失败都会降级到确定性 no-AI picks，不抛异常（没有候选时返回 items:[]）。
 */
export async function generateDailyRecommend(opts: GenerateDailyRecommendOptions): Promise<DailyRecommendCache> {
  const now = opts.now instanceof Date ? opts.now : new Date()
  const today = dateKey(now)
  const previous = readDailyRecommendCache()
  const sameDayPrevious = previous && isSameDay(previous.date, today) ? previous : null

  if (!opts.force && sameDayPrevious && sameDayPrevious.items.length) return sameDayPrevious

  const report = (text: string) => {
    try {
      opts.onProgress?.(text)
    } catch {
      /* ignore */
    }
  }
  const books = Array.isArray(opts.books) ? opts.books : []
  const sources = Array.isArray(opts.sources) ? opts.sources : []
  const search = typeof opts.search === 'function' ? opts.search : null
  const exclude = (opts.excludeNames || []).map(normalizeBookName).filter(Boolean)

  report('正在根据书架口味生成搜索词…')
  const queries = buildRecommendQueries(books, opts.stats)
  const usedKeywords: string[] = []
  let pool: SearchResultItem[] = []

  const runQueries = async (list: string[]) => {
    if (!search) return
    for (const q of list) {
      if (usedKeywords.includes(q)) continue
      usedKeywords.push(q)
      report(`正在搜索书源：${q} …`)
      try {
        const got = await search(q, sources)
        if (Array.isArray(got)) pool = pool.concat(got)
      } catch {
        /* 单个关键词搜索失败不影响其它关键词 */
      }
      if (dedupeCandidates(pool, books, { exclude, limit: 100 }).length >= MAX_AI_CANDIDATES) break
    }
  }

  await runQueries(queries)

  let candidates = dedupeCandidates(pool, books, { exclude, limit: 100 })
  if (!candidates.length && exclude.length) candidates = dedupeCandidates(pool, books, { limit: 100 })
  if (!candidates.length) {
    await runQueries(HOT_RECOMMEND_QUERIES.slice(0, 2))
    candidates = dedupeCandidates(pool, books, { limit: 100 })
  }

  const round = opts.force && sameDayPrevious ? (Number(sameDayPrevious.round) || 1) + 1 : 1
  if (!candidates.length) {
    return { date: today, generatedAt: now.getTime(), keywords: usedKeywords.slice(), items: [], mode: 'fallback', round }
  }

  const topCandidates = candidates.slice(0, MAX_AI_CANDIDATES)
  let picks: AiRankPick[] | null = null
  const ai = opts.ai === undefined ? getUtoolsAi() : opts.ai
  if (typeof ai === 'function') {
    report('AI 正在从候选里挑选并写推荐理由…')
    try {
      const res: any = await ai(
        buildAiCallOptions(readAiSettings(), buildAiMessages(books, opts.stats, topCandidates)),
      )
      const text = typeof res === 'string' ? res : res && typeof res.content === 'string' ? res.content : ''
      picks = parseAiRanking(text, topCandidates)
    } catch {
      picks = null
    }
  }

  let mode: 'ai' | 'fallback' = 'fallback'
  let items: DailyRecommendItem[] = []
  if (picks && picks.length) {
    items = composeDailyRecommendItems(topCandidates, picks, DAILY_RECOMMEND_COUNT)
    if (items.length) mode = 'ai'
  }
  if (!items.length) items = composeDailyRecommendItems(topCandidates, null, DAILY_RECOMMEND_COUNT)

  const cache: DailyRecommendCache = {
    date: today,
    generatedAt: now.getTime(),
    keywords: usedKeywords.slice(),
    items,
    mode,
    round,
  }
  if (items.length) saveDailyRecommendCache(cache)
  return cache
}
