import { describe, it, expect } from 'vitest'
import { getBookProgress } from '../src/main/bookProgress'
import type { Book } from '../src/shared/types'

const book = (patch: Partial<Book>): Book => ({
  id: '1',
  type: 'txt',
  name: 'A',
  path: 'reader/1/content0',
  progress: 0,
  ...patch,
})

describe('getBookProgress', () => {
  it('local book uses textLength for percent and label', () => {
    const p = getBookProgress(book({ type: 'txt', progress: 250, textLength: 1000 }))
    expect(p).toEqual({ total: 1000, pos: 250, percent: 25, label: 'TXT · 25%' })
  })

  it('local book without textLength is 0% and 未开始 (no NaN)', () => {
    const p = getBookProgress(book({ type: 'epub', progress: 300 }))
    expect(p.percent).toBe(0)
    expect(p.label).toBe('EPUB · 未开始')
  })

  it('clamps percent to 0..100', () => {
    expect(getBookProgress(book({ progress: 2000, textLength: 1000 })).percent).toBe(100)
  })

  it('online book uses chapterCount', () => {
    const p = getBookProgress(book({ type: '在线', progress: 5, chapterCount: 20 }))
    expect(p).toEqual({ total: 20, pos: 5, percent: 25, label: '5 / 20 章 · 25%' })
    expect(getBookProgress(book({ type: '在线', progress: 0, chapterCount: 20 })).label).toBe('未开始 · 共 20 章')
  })
})
