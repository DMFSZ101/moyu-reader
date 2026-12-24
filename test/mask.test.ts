import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_MASK_SETTINGS,
  DEFAULT_MASK_TITLE,
  MASK_KEY,
  MASK_SHORTCUTS,
  NORMAL_TITLE,
  applyMask,
  applyMaskFromSettings,
  getMaskSettings,
  maskWindowTitle,
  normalizeMaskSettings,
  saveMaskSettings,
} from '../src/main/mask'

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

function fakeDoc() {
  const classes = new Set<string>()
  return {
    title: '墨玉',
    classes,
    body: {
      classList: {
        toggle: (name: string, force?: boolean) => {
          if (force === undefined) classes.has(name) ? classes.delete(name) : classes.add(name)
          else if (force) classes.add(name)
          else classes.delete(name)
        },
      },
    },
  }
}

beforeEach(() => store.clear())

describe('mask: normalizeMaskSettings', () => {
  it('returns defaults for null / garbage', () => {
    expect(normalizeMaskSettings(null)).toEqual(DEFAULT_MASK_SETTINGS)
    expect(normalizeMaskSettings('nope')).toEqual(DEFAULT_MASK_SETTINGS)
    expect(normalizeMaskSettings([])).toEqual(DEFAULT_MASK_SETTINGS)
  })

  it('merges partial values and trims strings', () => {
    expect(normalizeMaskSettings({ enabled: true, title: '  周报  ', hideIcon: true })).toEqual({
      enabled: true,
      title: '周报',
      brandName: DEFAULT_MASK_SETTINGS.brandName,
      hideIcon: true,
      icon: '',
    })
  })

  it('parses JSON strings and falls back on empty title', () => {
    expect(normalizeMaskSettings(JSON.stringify({ enabled: 1, title: '  ' })).title).toBe(DEFAULT_MASK_TITLE)
    expect(normalizeMaskSettings('{"enabled":true}').enabled).toBe(true)
  })
})

describe('mask: maskWindowTitle', () => {
  it('uses the fake title when enabled, 墨玉 when not', () => {
    expect(maskWindowTitle({ ...DEFAULT_MASK_SETTINGS, enabled: true, title: '工作台' })).toBe('工作台')
    expect(maskWindowTitle({ ...DEFAULT_MASK_SETTINGS, enabled: false })).toBe(NORMAL_TITLE)
    expect(NORMAL_TITLE).toBe('墨玉')
    expect(maskWindowTitle({ ...DEFAULT_MASK_SETTINGS, enabled: true, title: '' })).toBe(DEFAULT_MASK_TITLE)
  })
})

describe('mask: storage roundtrip', () => {
  it('saveMaskSettings writes ui/mask and getMaskSettings reads it back', () => {
    saveMaskSettings({ ...DEFAULT_MASK_SETTINGS, enabled: true, title: '周报', hideIcon: true, icon: 'data:x' })
    expect(store.get(MASK_KEY)).toMatchObject({ enabled: true, title: '周报', hideIcon: true })
    expect(getMaskSettings()).toMatchObject({ enabled: true, title: '周报', hideIcon: true, icon: 'data:x' })
  })

  it('getMaskSettings returns defaults before anything is stored', () => {
    expect(getMaskSettings()).toEqual(DEFAULT_MASK_SETTINGS)
  })
})

describe('mask: applyMask', () => {
  it('sets document.title and toggles body classes when enabled + hideIcon', () => {
    const doc = fakeDoc()
    applyMask({ ...DEFAULT_MASK_SETTINGS, enabled: true, title: '工作台 · 待办与周报', hideIcon: true }, doc as any)
    expect(doc.title).toBe('工作台 · 待办与周报')
    expect(doc.classes.has('mask-mode')).toBe(true)
    expect(doc.classes.has('mask-hide-icon')).toBe(true)
  })

  it('restores the title and clears classes when disabled', () => {
    const doc = fakeDoc()
    applyMask({ ...DEFAULT_MASK_SETTINGS, enabled: true, hideIcon: true }, doc as any)
    applyMask({ ...DEFAULT_MASK_SETTINGS, enabled: false }, doc as any)
    expect(doc.title).toBe('墨玉')
    expect(doc.classes.has('mask-mode')).toBe(false)
    expect(doc.classes.has('mask-hide-icon')).toBe(false)
  })

  it('applyMaskFromSettings applies the stored settings', () => {
    saveMaskSettings({ ...DEFAULT_MASK_SETTINGS, enabled: true, title: '周报' })
    const doc = fakeDoc()
    ;(globalThis as any).document = doc
    try {
      const s = applyMaskFromSettings()
      expect(s.enabled).toBe(true)
      expect(doc.title).toBe('周报')
    } finally {
      delete (globalThis as any).document
    }
  })
})

describe('mask: MASK_SHORTCUTS', () => {
  it('keeps the six original my-* feature codes', () => {
    expect(MASK_SHORTCUTS.map((s) => s.code)).toEqual([
      'my-close',
      'my-toggle',
      'my-auto',
      'my-page',
      'my-chapter',
      'my-move',
    ])
    expect(MASK_SHORTCUTS.find((s) => s.code === 'my-page')?.cmds).toEqual([
      'myread-prev-page',
      'myread-next-page',
    ])
  })
})
