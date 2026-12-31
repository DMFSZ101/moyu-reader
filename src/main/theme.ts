// 深浅外观三态：system / light / dark（ui/theme）。手动值优先；system 跟随系统（matchMedia 优先，isDarkColors 兜底）。
export const THEME_KEY = 'ui/theme'

export type ThemeMode = 'system' | 'light' | 'dark'
export type EffectiveTheme = 'light' | 'dark'

export function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system'
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  if (mode === 'system') return 'light'
  if (mode === 'light') return 'dark'
  return 'system'
}

export function resolveTheme(mode: ThemeMode, systemTheme: EffectiveTheme): EffectiveTheme {
  return mode === 'system' ? systemTheme : mode
}

/** 系统是否深色：matchMedia(prefers-color-scheme) → utools.isDarkColors() → 浅色。 */
export function detectSystemTheme(win: any = typeof window !== 'undefined' ? window : undefined): EffectiveTheme {
  try {
    if (win && typeof win.matchMedia === 'function') {
      const mq = win.matchMedia('(prefers-color-scheme: dark)')
      if (mq && typeof mq.matches === 'boolean') return mq.matches ? 'dark' : 'light'
    }
  } catch {
    /* fall through */
  }
  try {
    const u = win?.utools ?? (globalThis as any).utools
    if (u && typeof u.isDarkColors === 'function') return u.isDarkColors() ? 'dark' : 'light'
  } catch {
    /* fall through */
  }
  return 'light'
}

function storage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

export function readThemeMode(): ThemeMode {
  try {
    return normalizeThemeMode(storage()?.getItem?.(THEME_KEY))
  } catch {
    return 'system'
  }
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    storage()?.setItem?.(THEME_KEY, normalizeThemeMode(mode))
  } catch {
    /* 非 uTools 环境不持久化 */
  }
}

export function readEffectiveTheme(): EffectiveTheme {
  return resolveTheme(readThemeMode(), detectSystemTheme())
}

export function themeModeLabel(mode: ThemeMode, effective: EffectiveTheme): string {
  if (mode === 'system') return `跟随系统（当前${effective === 'dark' ? '深色' : '浅色'}）`
  return mode === 'dark' ? '深色' : '浅色'
}

export function themeButtonLabel(mode: ThemeMode, effective: EffectiveTheme): string {
  const cur = themeModeLabel(mode, effective)
  const next = nextThemeMode(mode)
  const nextLabel = next === 'system' ? '跟随系统' : next === 'dark' ? '深色' : '浅色'
  return `深浅外观：${cur}，点击切换到${nextLabel}`
}

/**
 * 订阅系统主题变化（仅 matchMedia 有 change 事件；isDarkColors 无事件，由 App 在进入插件时重算）。
 * 返回取消函数；无 matchMedia 时返回 no-op。
 */
export function listenSystemTheme(cb: (theme: EffectiveTheme) => void, win: any = typeof window !== 'undefined' ? window : undefined): () => void {
  try {
    if (!win || typeof win.matchMedia !== 'function') return () => {}
    const mq = win.matchMedia('(prefers-color-scheme: dark)')
    if (!mq) return () => {}
    const handler = (ev: any): void => {
      const dark = typeof ev?.matches === 'boolean' ? ev.matches : !!mq.matches
      cb(dark ? 'dark' : 'light')
    }
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handler)
      return () => {
        try {
          mq.removeEventListener('change', handler)
        } catch {
          /* ignore */
        }
      }
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(handler)
      return () => {
        try {
          mq.removeListener(handler)
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  return () => {}
}
