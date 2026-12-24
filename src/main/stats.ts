// 阅读统计：按天累计阅读时长与字数（utools.dbStorage 'ui/reading-stats'），并聚合成「阅读统计」弹窗所需数据。
//
// 存储形状：{ days: { 'YYYY-MM-DD': { ms, chars, books? } }, streak, bookNames? }
// 只计前台阅读：由调用方（readerController）把关——阅读器被隐藏/最小化时不调用 recordReading。

export const STATS_KEY = 'ui/reading-stats'

export interface StatsDay {
  ms: number
  chars: number
  /** 当天各书的阅读时长（ms）：bookId → ms，用于 Top3 排行（旧数据没有这个字段也能聚合） */
  books?: Record<string, number>
}

export interface ReadingStatsRecord {
  days: Record<string, StatsDay>
  streak: number
  /** bookId → 书名，Top3 排行显示用 */
  bookNames?: Record<string, string>
}

export interface ReadingInput {
  bookId?: string
  bookName?: string
  chars?: number
  ms?: number
}

export interface StatsSeriesItem {
  date: string
  weekday: string
  minutes: number
  chars: number
  isToday: boolean
}

export interface StatsTopBook {
  id: string
  name: string
  minutes: number
  /** 占窗口内总时长的比例（%）；分母为 0 时是 null（界面显示「—」而不是 100%） */
  percent: number | null
}

export interface StatsSummary {
  /** 今日阅读（分钟） */
  todayMinutes: number
  /** 窗口内合计（小时，1 位小数） */
  weekHours: number
  /** 当前连续阅读天数 */
  streakDays: number
  /** 窗口内已读字数 */
  totalChars: number
  /** 窗口内每日序列（旧→新，最后一项是今天） */
  series: StatsSeriesItem[]
  /** 按阅读时长排的 Top3 书 */
  topBooks: StatsTopBook[]
  /** 窗口内总毫秒（弹窗副标题用） */
  totalMs: number
  /** 窗口天数 */
  days: number
  /** 窗口内有没有任何阅读数据（全空时弹窗显示空状态引导） */
  hasData: boolean
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/* ----------------------------- 日期工具 ----------------------------- */

/** 本地时区的 YYYY-MM-DD（不要用 toISOString：那是 UTC，跨时区会差一天）。 */
export function dateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 在 YYYY-MM-DD 上加减天数（用本地正午构造，避开夏令时边界）。 */
export function addDays(key: string, delta: number): string {
  const [y, m, d] = key.split('-').map(Number)
  if (!y || !m || !d) return key
  return dateKey(new Date(y, m - 1, d + delta, 12))
}

function weekdayOf(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  if (!y || !m || !d) return ''
  return WEEKDAYS[new Date(y, m - 1, d, 12).getDay()]
}

/* ----------------------------- 纯函数 ----------------------------- */

function toCount(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function hasReading(day: StatsDay | undefined): boolean {
  return !!day && (toCount(day.ms) > 0 || toCount(day.chars) > 0)
}

/**
 * 内部临时书（如 `_tmp_signatures`）的 id 不参与排行榜聚合。
 * 这类 id 是临时诊断/签名用的假书，曾在排行榜里占 100% 却 0 分钟。
 */
export function isTransientBookId(id: string): boolean {
  return /^_tmp_/i.test(String(id ?? '').trim())
}

/** 连续天数：从今天往前数；今天还没读就从昨天开始数（昨天读过时连续不断）。 */
export function computeStreak(days: Record<string, StatsDay>, todayKey: string): number {
  let cursor = todayKey
  if (!hasReading(days[cursor])) cursor = addDays(todayKey, -1)
  let n = 0
  while (hasReading(days[cursor])) {
    n++
    cursor = addDays(cursor, -1)
  }
  return n
}

export function emptyReadingStats(): ReadingStatsRecord {
  return { days: {}, streak: 0, bookNames: {} }
}

/** 把 storage 里可能损坏/缺字段的原始数据规整成 ReadingStatsRecord。 */
export function normalizeReadingStats(raw: unknown): ReadingStatsRecord {
  const out = emptyReadingStats()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>

  if (r.days && typeof r.days === 'object') {
    for (const [key, v] of Object.entries(r.days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !v || typeof v !== 'object') continue
      const d = v as Record<string, unknown>
      const day: StatsDay = { ms: toCount(d.ms), chars: toCount(d.chars) }
      if (d.books && typeof d.books === 'object') {
        const books: Record<string, number> = {}
        for (const [id, ms] of Object.entries(d.books as Record<string, unknown>)) {
          const x = toCount(ms)
          if (x > 0) books[id] = x
        }
        if (Object.keys(books).length) day.books = books
      }
      out.days[key] = day
    }
  }

  out.streak = Math.floor(toCount(r.streak))
  if (r.bookNames && typeof r.bookNames === 'object') {
    const names: Record<string, string> = {}
    for (const [id, name] of Object.entries(r.bookNames as Record<string, unknown>)) {
      if (typeof name === 'string' && name) names[id] = name
    }
    out.bookNames = names
  }
  return out
}

/**
 * 记一次阅读（纯函数，返回新 record）：往 now 当天加 ms / chars，并重算 streak。
 * 没有可加的数值时原样返回。
 */
export function applyReading(
  record: ReadingStatsRecord,
  input: ReadingInput,
  now: Date = new Date(),
): ReadingStatsRecord {
  const addMs = Math.max(0, Math.round(Number(input.ms) || 0))
  const addChars = Math.max(0, Math.round(Number(input.chars) || 0))
  if (addMs === 0 && addChars === 0) return record

  const base = normalizeReadingStats(record)
  const key = dateKey(now)
  const prev = base.days[key] || { ms: 0, chars: 0 }
  const day: StatsDay = {
    ms: (Number(prev.ms) || 0) + addMs,
    chars: (Number(prev.chars) || 0) + addChars,
  }
  const books = { ...(prev.books || {}) }
  if (input.bookId && addMs > 0) books[input.bookId] = (Number(books[input.bookId]) || 0) + addMs
  if (Object.keys(books).length) day.books = books

  const days = { ...base.days, [key]: day }
  const bookNames = { ...(base.bookNames || {}) }
  if (input.bookId && input.bookName) bookNames[input.bookId] = input.bookName

  return { ...base, days, streak: computeStreak(days, key), bookNames }
}

/** 聚合最近 days 天（含今天）的统计，给 StatsDialog 用。 */
export function aggregateStats(
  record: ReadingStatsRecord,
  days = 7,
  now: Date = new Date(),
): StatsSummary {
  const base = normalizeReadingStats(record)
  const span = Math.max(1, Math.floor(Number(days) || 7))
  const today = dateKey(now)

  const series: StatsSeriesItem[] = []
  let totalMs = 0
  let totalChars = 0
  const bookMs = new Map<string, number>()

  for (let i = span - 1; i >= 0; i--) {
    const key = addDays(today, -i)
    const day = base.days[key]
    const ms = toCount(day?.ms)
    const chars = toCount(day?.chars)
    totalMs += ms
    totalChars += chars
    if (day?.books) {
      for (const [id, v] of Object.entries(day.books)) {
        // 旧统计里临时书可能是数字 id + name=_tmp_xxx（不是 id 带前缀）→ 名字也要过滤
        if (isTransientBookId(id) || isTransientBookId(base.bookNames?.[id] || '')) continue
        bookMs.set(id, (bookMs.get(id) || 0) + toCount(v))
      }
    }
    series.push({
      date: key,
      weekday: weekdayOf(key),
      minutes: Math.round(ms / 60000),
      chars,
      isToday: i === 0,
    })
  }

  const topBooks: StatsTopBook[] = [...bookMs.entries()]
    .filter(([, ms]) => ms > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, ms]) => ({
      id,
      name: base.bookNames?.[id] || '未知书籍',
      minutes: Math.round(ms / 60000),
      percent: totalMs > 0 ? Math.round((ms / totalMs) * 100) : null,
    }))

  const todayMs = toCount(base.days[today]?.ms)
  return {
    todayMinutes: Math.round(todayMs / 60000),
    weekHours: Math.round((totalMs / 3600000) * 10) / 10,
    streakDays: computeStreak(base.days, today),
    totalChars,
    series,
    topBooks,
    totalMs,
    days: span,
    hasData: totalMs > 0 || totalChars > 0,
  }
}

/* ----------------------------- storage ----------------------------- */

function dbStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

export function getReadingStats(): ReadingStatsRecord {
  try {
    return normalizeReadingStats(dbStorage()?.getItem(STATS_KEY))
  } catch {
    return emptyReadingStats()
  }
}

export function saveReadingStats(record: ReadingStatsRecord): void {
  try {
    dbStorage()?.setItem(STATS_KEY, record)
  } catch {
    /* 统计写失败不应影响阅读 */
  }
}

/** 往 'ui/reading-stats' 记一笔阅读；返回更新后的 record。 */
export function recordReading(input: ReadingInput, now: Date = new Date()): ReadingStatsRecord {
  const current = getReadingStats()
  const next = applyReading(current, input, now)
  if (next !== current) saveReadingStats(next)
  return next
}

/** 读 'ui/reading-stats' 并聚合最近 days 天（默认 7 天）。 */
export function getStats(days = 7, now: Date = new Date()): StatsSummary {
  return aggregateStats(getReadingStats(), days, now)
}
