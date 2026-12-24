import { describe, it, expect } from 'vitest'
import { adaptivePageCount, binarySearchFit, fixedPage } from '../src/reader/pagination'

describe('binarySearchFit', () => {
  it('returns the largest index where the monotone predicate still holds', () => {
    // fits(i) = i <= 4：小 i 为真、大 i 为假
    expect(binarySearchFit(10, (n) => n <= 4)).toBe(4)
    expect(binarySearchFit(10, (n) => n <= 8)).toBe(8)
    expect(binarySearchFit(10, (n) => n < 1)).toBe(0)
  })

  it('returns total - 1 when everything fits', () => {
    expect(binarySearchFit(10, () => true)).toBe(9)
    expect(binarySearchFit(1, () => true)).toBe(0)
    expect(binarySearchFit(2, () => true)).toBe(1)
  })

  it('returns 0 when nothing fits', () => {
    expect(binarySearchFit(10, () => false)).toBe(0)
    expect(binarySearchFit(1, () => false)).toBe(0)
  })

  it('handles a single-element range and an empty range without throwing', () => {
    expect(binarySearchFit(1, (n) => n === 0)).toBe(0)
    expect(binarySearchFit(0, () => true)).toBe(0)
  })

  it('finds the boundary at the last index', () => {
    // 只有最后一个下标为真（fits 仍是「小真大假」的单调形状）
    expect(binarySearchFit(10, (n) => n < 10)).toBe(9)
    expect(binarySearchFit(10, (n) => n < 9)).toBe(8)
  })
})

describe('adaptivePageCount', () => {
  const text = '0123456789'
  const fitsAt = (capacity: number) => (n: number) => n <= capacity

  it('returns text.length when the whole text fits (no 1-char trailing page)', () => {
    expect(adaptivePageCount(text.length, fitsAt(text.length))).toBe(text.length)
    expect(adaptivePageCount(1, () => true)).toBe(1)
  })

  it('returns the largest prefix length that fits', () => {
    const count = adaptivePageCount(text.length, fitsAt(4))
    expect(count).toBe(4)
    expect(text.slice(0, count)).toBe('0123')
  })

  it('returns the largest suffix length that fits', () => {
    const count = adaptivePageCount(text.length, fitsAt(4))
    expect(count).toBe(4)
    expect(text.slice(text.length - count)).toBe('6789')
  })

  it('returns at least 1 when nothing fits, and 0 for empty text', () => {
    expect(adaptivePageCount(10, () => false)).toBe(1)
    expect(adaptivePageCount(0, () => true)).toBe(0)
  })
})

describe('fixedPage', () => {
  it('takes pageSize characters from the start when fromEnd is false', () => {
    expect(fixedPage('0123456789', 4, false)).toEqual({ start: 0, end: 4 })
  })

  it('takes pageSize characters from the end when fromEnd is true', () => {
    expect(fixedPage('0123456789', 4, true)).toEqual({ start: 6, end: 10 })
  })

  it('clamps to the text bounds when pageSize is larger than the text', () => {
    expect(fixedPage('0123456789', 99, false)).toEqual({ start: 0, end: 10 })
    expect(fixedPage('0123456789', 99, true)).toEqual({ start: 0, end: 10 })
  })

  it('handles empty text and non-positive page size', () => {
    expect(fixedPage('', 10, false)).toEqual({ start: 0, end: 0 })
    expect(fixedPage('abc', 0, false)).toEqual({ start: 0, end: 0 })
    expect(fixedPage('abc', -1, true)).toEqual({ start: 0, end: 0 })
  })
})
