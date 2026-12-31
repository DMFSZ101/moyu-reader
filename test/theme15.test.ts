import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  THEME_KEY,
  detectSystemTheme,
  listenSystemTheme,
  nextThemeMode,
  normalizeThemeMode,
  readEffectiveTheme,
  readThemeMode,
  resolveTheme,
  saveThemeMode,
  themeButtonLabel,
  themeModeLabel,
} from '../src/main/theme'

const store = new Map<string, any>()
let utools: any

function setWindow(patch: { media?: any; isDark?: boolean } = {}): void {
  utools = {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    ...(patch.isDark === undefined ? {} : { isDarkColors: () => patch.isDark }),
  }
  ;(globalThis as any).window = {
    utools,
    matchMedia: patch.media
      ? () => patch.media
      : undefined,
  }
}

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const app = read('../src/main/App.vue')
const mainTs = read('../src/main/main.ts')

beforeEach(() => {
  store.clear()
  setWindow()
})

describe('theme pure logic', () => {
  it('normalizes only system/light/dark; invalid/missing defaults to system', () => {
    expect(normalizeThemeMode('system')).toBe('system')
    expect(normalizeThemeMode('light')).toBe('light')
    expect(normalizeThemeMode('dark')).toBe('dark')
    expect(normalizeThemeMode('blue')).toBe('system')
    expect(normalizeThemeMode(null)).toBe('system')
  })

  it('cycles system → light → dark → system', () => {
    expect(nextThemeMode('system')).toBe('light')
    expect(nextThemeMode('light')).toBe('dark')
    expect(nextThemeMode('dark')).toBe('system')
  })

  it('resolves manual override or follows system when mode=system', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark')
    expect(resolveTheme('system', 'light')).toBe('light')
    expect(resolveTheme('light', 'dark')).toBe('light')
    expect(resolveTheme('dark', 'light')).toBe('dark')
  })

  it('detectSystemTheme prefers matchMedia over utools.isDarkColors and falls back light', () => {
    setWindow({ media: { matches: true }, isDark: false })
    expect(detectSystemTheme()).toBe('dark')
    setWindow({ isDark: true })
    expect(detectSystemTheme()).toBe('dark')
    setWindow({ isDark: false })
    expect(detectSystemTheme()).toBe('light')
    setWindow()
    expect(detectSystemTheme()).toBe('light')
  })

  it('listens to matchMedia change and unsubscribes cleanly', () => {
    const listeners: Array<(e: any) => void> = []
    const mq: any = {
      matches: false,
      addEventListener: (_: string, cb: any) => listeners.push(cb),
      removeEventListener: vi.fn((_: string, cb: any) => {
        const i = listeners.indexOf(cb)
        if (i >= 0) listeners.splice(i, 1)
      }),
    }
    const cb = vi.fn()
    const stop = listenSystemTheme(cb, { matchMedia: () => mq })
    listeners[0]({ matches: true })
    expect(cb).toHaveBeenLastCalledWith('dark')
    listeners[0]({ matches: false })
    expect(cb).toHaveBeenLastCalledWith('light')
    stop()
    expect(listeners).toHaveLength(0)
    expect(listenSystemTheme(cb, {})).toBeTypeOf('function')
  })
})

describe('theme storage / effective', () => {
  it('defaults to system when ui/theme is missing and persists manual values', () => {
    expect(readThemeMode()).toBe('system')
    expect(store.has(THEME_KEY)).toBe(false)
    saveThemeMode('dark')
    expect(store.get(THEME_KEY)).toBe('dark')
    expect(readThemeMode()).toBe('dark')
    saveThemeMode('system')
    expect(store.get(THEME_KEY)).toBe('system')
  })

  it('legacy light/dark values are preserved as manual overrides', () => {
    store.set(THEME_KEY, 'dark')
    setWindow({ media: { matches: false } })
    expect(readThemeMode()).toBe('dark')
    expect(readEffectiveTheme()).toBe('dark')
    store.set(THEME_KEY, 'light')
    setWindow({ media: { matches: true } })
    expect(readThemeMode()).toBe('light')
    expect(readEffectiveTheme()).toBe('light')
  })

  it('system mode follows media at read time', () => {
    setWindow({ media: { matches: true } })
    expect(readEffectiveTheme()).toBe('dark')
    setWindow({ media: { matches: false } })
    expect(readEffectiveTheme()).toBe('light')
  })

  it('labels describe mode/effective theme and next action', () => {
    expect(themeModeLabel('system', 'dark')).toContain('跟随系统')
    expect(themeModeLabel('system', 'dark')).toContain('深色')
    expect(themeModeLabel('light', 'dark')).toBe('浅色')
    const label = themeButtonLabel('system', 'light')
    expect(label).toContain('深浅外观')
    expect(label).toContain('切换到浅色')
  })
})

describe('theme UI wiring contracts', () => {
  it('App persists three-state theme, watches effective theme, and rail button uses dynamic label', () => {
    expect(app).toContain('ui/theme')
    expect(app).toMatch(/dataset\.theme\s*=/)
    expect(app).toMatch(/\btheme\s*=\s*ref\b/)
    expect(app).toContain('effectiveTheme')
    expect(app).toContain('themeLabel')
    expect(app).toContain('aria-pressed')
    expect(app).toContain('listenSystemTheme')
    expect(app).toContain('nextThemeMode')
    expect(app).toContain('moyu:plugin-enter')
  })

  it('main.ts applies effective theme before mounting (dark first frame without flash)', () => {
    expect(mainTs).toContain('ui/theme')
    expect(mainTs).toContain('dataset.theme')
    expect(mainTs).toContain('readEffectiveTheme')
    expect(mainTs.indexOf('dataset.theme')).toBeGreaterThan(-1)
    expect(mainTs.indexOf('dataset.theme')).toBeLessThan(mainTs.indexOf('createApp(App).mount'))
  })
})
