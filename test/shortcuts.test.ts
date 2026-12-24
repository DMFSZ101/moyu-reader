import { describe, it, expect } from 'vitest'
import {
  parseShortcut,
  eventToShortcut,
  shortcutEquals,
  matchesShortcut,
  matchShortcut,
  findShortcutAction,
} from '../src/reader/shortcuts'

describe('parseShortcut', () => {
  it('parses Control+[ into {ctrl,shift,alt,meta,key}', () => {
    expect(parseShortcut('Control+[')).toEqual({
      ctrl: true,
      shift: false,
      alt: false,
      meta: false,
      key: '[',
    })
  })

  it('parses ArrowLeft (no modifier)', () => {
    expect(parseShortcut('ArrowLeft')).toEqual({
      ctrl: false,
      shift: false,
      alt: false,
      meta: false,
      key: 'ArrowLeft',
    })
  })

  it('parses Control+Shift+ArrowRight (two modifiers)', () => {
    expect(parseShortcut('Control+Shift+ArrowRight')).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      meta: false,
      key: 'ArrowRight',
    })
  })

  it('accepts modifier aliases and is case-insensitive', () => {
    expect(parseShortcut('Command+ArrowLeft')).toEqual({
      ctrl: false,
      shift: false,
      alt: false,
      meta: true,
      key: 'ArrowLeft',
    })
    expect(parseShortcut('Option+X')?.alt).toBe(true)
    expect(parseShortcut('Win+ArrowRight')?.meta).toBe(true)
    expect(parseShortcut('control+shift+arrowright')).toEqual(parseShortcut('Control+Shift+ArrowRight'))
  })

  it('normalizes key tokens (letters lowercased, Key/Digit codes, symbols)', () => {
    expect(parseShortcut('KeyA')?.key).toBe('a')
    expect(parseShortcut('Digit5')?.key).toBe('5')
    expect(parseShortcut('BracketLeft')?.key).toBe('[')
    expect(parseShortcut('Space')?.key).toBe('Space')
    expect(parseShortcut('A')?.key).toBe('a')
  })

  it('returns null for empty or modifier-only input', () => {
    expect(parseShortcut('')).toBeNull()
    expect(parseShortcut('   ')).toBeNull()
    expect(parseShortcut('Control')).toBeNull()
    expect(parseShortcut('Control+Shift+')).toBeNull()
    expect(parseShortcut(null)).toBeNull()
    expect(parseShortcut(undefined)).toBeNull()
  })
})

describe('matchesShortcut (parse + KeyboardEvent comparison)', () => {
  it('matches Control+[ with ctrlKey + key [', () => {
    expect(matchesShortcut({ key: '[', ctrlKey: true }, 'Control+[')).toBe(true)
    expect(matchesShortcut({ key: '[', ctrlKey: false }, 'Control+[')).toBe(false)
    expect(matchesShortcut({ key: ']', ctrlKey: true }, 'Control+[')).toBe(false)
  })

  it('matches ArrowLeft with a bare key event', () => {
    expect(matchesShortcut({ key: 'ArrowLeft' }, 'ArrowLeft')).toBe(true)
    expect(matchesShortcut({ key: 'ArrowLeft', shiftKey: true }, 'ArrowLeft')).toBe(false)
    expect(matchesShortcut({ key: 'ArrowRight' }, 'ArrowLeft')).toBe(false)
  })

  it('matches Control+Shift+ArrowRight only with both modifiers', () => {
    expect(matchesShortcut({ key: 'ArrowRight', ctrlKey: true, shiftKey: true }, 'Control+Shift+ArrowRight')).toBe(true)
    expect(matchesShortcut({ key: 'ArrowRight', ctrlKey: true }, 'Control+Shift+ArrowRight')).toBe(false)
    expect(matchesShortcut({ key: 'ArrowRight', shiftKey: true }, 'Control+Shift+ArrowRight')).toBe(false)
  })

  it('uses evt.code as a fallback for dead/IME keys', () => {
    expect(eventToShortcut({ key: 'Dead', code: 'BracketLeft', ctrlKey: true })).toEqual({
      ctrl: true,
      shift: false,
      alt: false,
      meta: false,
      key: '[',
    })
    expect(matchesShortcut({ key: 'Dead', code: 'BracketLeft', ctrlKey: true }, 'Control+[')).toBe(true)
  })

  it('ignores pure modifier key events', () => {
    expect(eventToShortcut({ key: 'Control', ctrlKey: true })).toBeNull()
    expect(eventToShortcut({ key: 'Shift', shiftKey: true })).toBeNull()
    expect(matchesShortcut({ key: 'Control', ctrlKey: true }, 'Control')).toBe(false)
  })

  it('matchShortcut is an alias of matchesShortcut', () => {
    expect(matchShortcut).toBe(matchesShortcut)
  })

  it('shortcutEquals compares all modifier flags and the key', () => {
    const a = parseShortcut('Control+ArrowLeft')
    expect(shortcutEquals(a, parseShortcut('Control+ArrowLeft'))).toBe(true)
    expect(shortcutEquals(a, parseShortcut('Control+Shift+ArrowLeft'))).toBe(false)
    expect(shortcutEquals(a, null)).toBe(false)
  })
})

describe('findShortcutAction', () => {
  const cfg = {
    prev: 'Control+[',
    prev1: '',
    prev2: '',
    next: 'Control+]',
    next1: '',
    next2: '',
    prevChapter: 'Control+Shift+ArrowLeft',
    nextChapter: 'Control+Shift+ArrowRight',
  }

  it('maps the configured shortcut strings to actions', () => {
    expect(findShortcutAction({ key: '[', ctrlKey: true }, cfg)).toBe('prev')
    expect(findShortcutAction({ key: ']', ctrlKey: true }, cfg)).toBe('next')
    expect(findShortcutAction({ key: 'ArrowLeft', ctrlKey: true, shiftKey: true }, cfg)).toBe('prevChapter')
    expect(findShortcutAction({ key: 'ArrowRight', ctrlKey: true, shiftKey: true }, cfg)).toBe('nextChapter')
  })

  it('returns null when nothing matches or config is empty', () => {
    expect(findShortcutAction({ key: 'x' }, cfg)).toBeNull()
    expect(findShortcutAction({ key: '[', ctrlKey: true }, {})).toBeNull()
    expect(findShortcutAction({ key: 'Control', ctrlKey: true }, cfg)).toBeNull()
  })

  it('supports all three key slots (next / next1 / next2)', () => {
    const c = { next: 'ArrowRight', next1: 'Space', next2: 'PageDown' }
    expect(findShortcutAction({ key: 'ArrowRight' }, c)).toBe('next')
    expect(findShortcutAction({ key: ' ' }, c)).toBe('next')
    expect(findShortcutAction({ key: 'PageDown' }, c)).toBe('next')
  })
})
