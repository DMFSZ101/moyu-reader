import { describe, it, expect } from 'vitest'
import {
  clampPercent,
  isMousePageControlTarget,
  mousePageDirection,
  wheelPageDirection,
  bytesToDataUrl,
} from '../src/reader/interactions'

describe('mousePageDirection', () => {
  it('mouseType 1: left=prev, right=next', () => {
    expect(mousePageDirection(1, 0)).toBe('prev')
    expect(mousePageDirection(1, 2)).toBe('next')
    expect(mousePageDirection(1, 1)).toBeNull()
  })

  it('mouseType 2: left=next, right=prev', () => {
    expect(mousePageDirection(2, 0)).toBe('next')
    expect(mousePageDirection(2, 2)).toBe('prev')
  })

  it('mouseType 0 (off) never pages', () => {
    expect(mousePageDirection(0, 0)).toBeNull()
    expect(mousePageDirection(0, 2)).toBeNull()
  })
})

describe('isMousePageControlTarget', () => {
  it('is true only when the event target is inside one of the exempt controls', () => {
    const inside = { name: 'inside' }
    const outside = { name: 'outside' }
    const control = { contains: (node: unknown) => node === inside }
    expect(isMousePageControlTarget(inside, [null, control])).toBe(true)
    expect(isMousePageControlTarget(outside, [null, control])).toBe(false)
    expect(isMousePageControlTarget(null, [control])).toBe(false)
    expect(isMousePageControlTarget(inside, [null, undefined])).toBe(false)
  })
})

describe('wheelPageDirection', () => {
  it('wheelType 1: deltaY>0 = next, deltaY<0 = prev', () => {
    expect(wheelPageDirection(1, 120)).toBe('next')
    expect(wheelPageDirection(1, -120)).toBe('prev')
  })

  it('wheelType 2 inverts', () => {
    expect(wheelPageDirection(2, 120)).toBe('prev')
    expect(wheelPageDirection(2, -120)).toBe('next')
  })

  it('wheelType 0 (off) or zero delta does nothing', () => {
    expect(wheelPageDirection(0, 120)).toBeNull()
    expect(wheelPageDirection(1, 0)).toBeNull()
  })
})

describe('clampPercent', () => {
  it('clamps to 0-100', () => {
    expect(clampPercent('50')).toBe(50)
    expect(clampPercent('150')).toBe(100)
    expect(clampPercent('-3')).toBe(0)
    expect(clampPercent(' 12.5 ')).toBe(12.5)
    expect(clampPercent(42)).toBe(42)
  })

  it('returns null for empty or non-numeric input', () => {
    expect(clampPercent('')).toBeNull()
    expect(clampPercent('   ')).toBeNull()
    expect(clampPercent('abc')).toBeNull()
  })
})

describe('bytesToDataUrl', () => {
  it('turns a Uint8Array into an image data URL', () => {
    const url = bytesToDataUrl(Uint8Array.from([137, 80, 78, 71]))
    expect(url).toBe('data:image/png;base64,iVBORw==')
  })

  it('accepts ArrayBuffer / number[] and rejects empty input', () => {
    expect(bytesToDataUrl(new Uint8Array([1, 2, 3]).buffer)).toContain('data:image/png;base64,')
    expect(bytesToDataUrl([1, 2, 3])).toContain('data:image/png;base64,')
    expect(bytesToDataUrl(new Uint8Array(0))).toBeNull()
    expect(bytesToDataUrl(null)).toBeNull()
  })
})
