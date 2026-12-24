import { describe, it, expect, beforeEach } from 'vitest'
import {
  STATS_KEY,
  addDays,
  aggregateStats,
  applyReading,
  computeStreak,
  dateKey,
  emptyReadingStats,
  getStats,
  normalizeReadingStats,
  recordReading,
  type ReadingStatsRecord,
} from '../src/main/stats'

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

const day = (ms: number, chars = 0) => ({ ms, chars })
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12)

describe('stats: date helpers', () => {
  it('dateKey uses local date (not UTC)', () => {
    expect(dateKey(new Date(2026, 11, 16, 23, 59))).toBe('2026-12-16')
    expect(dateKey(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05')
  })

  it('addDays crosses month/year and leap-day boundaries', () => {
    expect(addDays('2026-12-16', 1)).toBe('2026-12-17')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
  })
})

describe('stats: computeStreak', () => {
  it('counts consecutive days ending today', () => {
    const days = { '2026-12-14': day(1), '2026-12-15': day(1), '2026-12-16': day(1) }
    expect(computeStreak(days, '2026-12-16')).toBe(3)
  })

  it('still counts a streak from yesterday when today has no reading yet', () => {
    const days = { '2026-12-14': day(1), '2026-12-15': day(1) }
    expect(computeStreak(days, '2026-12-16')).toBe(2)
  })

  it('stops at the first gap and returns 0 when there is no activity', () => {
    const days = { '2026-12-16': day(1), '2026-12-14': day(1) }
    expect(computeStreak(days, '2026-12-16')).toBe(1)
    expect(computeStreak({}, '2026-12-16')).toBe(0)
    expect(computeStreak({ '2026-12-14': day(1) }, '2026-12-16')).toBe(0)
  })

  it('chars-only days also count as reading', () => {
    expect(computeStreak({ '2026-12-16': day(0, 20) }, '2026-12-16')).toBe(1)
  })
})

describe('stats: applyReading', () => {
  it('adds ms/chars to today and records the book name + streak', () => {
    const next = applyReading(
      emptyReadingStats(),
      { bookId: 'b1', bookName: '雪中悍刀行', chars: 1200, ms: 60000 },
      at(2026, 12, 16),
    )
    expect(next.days['2026-12-16']).toEqual({ ms: 60000, chars: 1200, books: { b1: 60000 } })
    expect(next.bookNames?.['b1']).toBe('雪中悍刀行')
    expect(next.streak).toBe(1)
  })

  it('accumulates multiple readings on the same day (does not mutate the input)', () => {
    const first = applyReading(
      emptyReadingStats(),
      { bookId: 'b1', bookName: '甲', chars: 1000, ms: 60000 },
      at(2026, 12, 16),
    )
    const second = applyReading(first, { bookId: 'b1', chars: 500, ms: 30000 }, at(2026, 12, 16))
    expect(second.days['2026-12-16']).toEqual({ ms: 90000, chars: 1500, books: { b1: 90000 } })
    expect(first.days['2026-12-16'].ms).toBe(60000)
  })

  it('recomputes streak across days', () => {
    let rec = emptyReadingStats()
    rec = applyReading(rec, { bookId: 'b1', bookName: '甲', chars: 10, ms: 60000 }, at(2026, 12, 15))
    rec = applyReading(rec, { bookId: 'b1', chars: 10, ms: 60000 }, at(2026, 12, 16))
    expect(rec.streak).toBe(2)
  })

  it('returns the same record when there is nothing to add', () => {
    const rec = emptyReadingStats()
    expect(applyReading(rec, { bookId: 'b1' }, at(2026, 12, 16))).toBe(rec)
    expect(applyReading(rec, { ms: -5, chars: -1 }, at(2026, 12, 16))).toBe(rec)
  })
})

describe('stats: aggregateStats', () => {
  const rec: ReadingStatsRecord = {
    days: {
      '2026-12-09': day(1000 * 60000, 5000),
      '2026-12-10': { ms: 30 * 60000, chars: 100, books: { b1: 30 * 60000 } },
      '2026-12-15': { ms: 60 * 60000, chars: 1000, books: { b2: 60 * 60000 } },
      '2026-12-16': { ms: 90 * 60000, chars: 2000, books: { b1: 90 * 60000 } },
    },
    streak: 0,
    bookNames: { b1: '甲', b2: '乙' },
  }

  it('aggregates today/week/streak/chars over the 7-day window', () => {
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.todayMinutes).toBe(90)
    expect(s.weekHours).toBe(3)
    expect(s.streakDays).toBe(2)
    expect(s.totalChars).toBe(3100)
    expect(s.totalMs).toBe(180 * 60000)
    expect(s.days).toBe(7)
  })

  it('builds a 7-entry series oldest -> today with isToday on the last item', () => {
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.series.map((x) => x.date)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ])
    expect(s.series[0].minutes).toBe(30)
    expect(s.series[5].minutes).toBe(60)
    expect(s.series[6]).toMatchObject({ date: '2026-12-16', minutes: 90, isToday: true })
    expect(s.series.filter((x) => x.isToday)).toHaveLength(1)
    expect(s.series[6].weekday).toBe(['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(2026, 11, 16, 12).getDay()])
  })

  it('ranks top 3 books by reading time with percent of the window total', () => {
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.topBooks).toEqual([
      { id: 'b1', name: '甲', minutes: 120, percent: 67 },
      { id: 'b2', name: '乙', minutes: 60, percent: 33 },
    ])
  })

  it('the window drives totals: 30 days includes older days', () => {
    const s = aggregateStats(rec, 30, at(2026, 12, 16))
    expect(s.days).toBe(30)
    expect(s.series).toHaveLength(30)
    expect(s.totalChars).toBe(8100)
    expect(s.weekHours).toBe(19.7)
  })

  it('returns a zeroed summary for an empty record', () => {
    const s = aggregateStats(emptyReadingStats(), 7, at(2026, 12, 16))
    expect(s.todayMinutes).toBe(0)
    expect(s.weekHours).toBe(0)
    expect(s.streakDays).toBe(0)
    expect(s.totalChars).toBe(0)
    expect(s.topBooks).toEqual([])
    expect(s.series).toHaveLength(7)
  })

  it('caps topBooks at 3', () => {
    const r: ReadingStatsRecord = { days: {}, streak: 0, bookNames: {} }
    for (let i = 0; i < 5; i++) {
      r.days['2026-12-16'] = r.days['2026-12-16'] || { ms: 0, chars: 0, books: {} }
      r.days['2026-12-16'].books![`b${i}`] = (i + 1) * 60000
    }
    r.days['2026-12-16'].ms = 15 * 60000
    const s = aggregateStats(r, 7, at(2026, 12, 16))
    expect(s.topBooks.map((b) => b.id)).toEqual(['b4', 'b3', 'b2'])
  })
})

describe('stats: normalizeReadingStats', () => {
  it('tolerates missing/garbage data', () => {
    expect(normalizeReadingStats(null)).toEqual(emptyReadingStats())
    expect(normalizeReadingStats('nope').days).toEqual({})
    const r = normalizeReadingStats({
      days: { bad: { ms: 1 }, '2026-12-16': { ms: '60', chars: '5' } },
      streak: '2',
    })
    expect(r.days).toEqual({ '2026-12-16': { ms: 60, chars: 5 } })
    expect(r.streak).toBe(2)
  })
})

describe('stats: storage roundtrip (ui/reading-stats)', () => {
  beforeEach(() => store.clear())

  it('recordReading writes the documented shape and getStats aggregates it', () => {
    recordReading(
      { bookId: 'b1', bookName: '甲', chars: 1200, ms: 60000 },
      at(2026, 12, 16),
    )
    expect(store.get(STATS_KEY)).toMatchObject({
      days: { '2026-12-16': { ms: 60000, chars: 1200, books: { b1: 60000 } } },
      streak: 1,
      bookNames: { b1: '甲' },
    })
    const s = getStats(7, at(2026, 12, 16))
    expect(s.todayMinutes).toBe(1)
    expect(s.totalChars).toBe(1200)
    expect(s.streakDays).toBe(1)
  })

  it('getStats reads nothing when the key is empty or corrupt', () => {
    expect(getStats(7, at(2026, 12, 16)).todayMinutes).toBe(0)
    store.set(STATS_KEY, 'garbage')
    expect(getStats(7, at(2026, 12, 16)).totalChars).toBe(0)
  })
})
