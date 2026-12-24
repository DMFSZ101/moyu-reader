// 摸鱼增强：把窗口标题伪装成普通办公名，可自定义品牌名 / 隐藏图标。
//
// 存储：utools.dbStorage 'ui/mask' = MaskSettings。
// document.title 是 Electron / 浏览器窗口标题的来源（uTools 主窗口同此）；
// 原版 features 的快捷键 code（my-close / my-toggle / my-auto / my-page / my-chapter / my-move）
// 在 plugin.json 与 pluginEvents 里保留，见 MASK_SHORTCUTS。

export const MASK_KEY = 'ui/mask'

/** 默认伪装窗口标题（普通办公风格）。 */
export const DEFAULT_MASK_TITLE = '工作台 · 待办与周报'
/** 默认伪装品牌名（主窗口左上角）。 */
export const DEFAULT_MASK_BRAND = '工作台'
/** 没开摸鱼模式时的标题。 */
export const NORMAL_TITLE = '墨玉'

export interface MaskSettings {
  enabled: boolean
  /** 打开摸鱼模式后窗口标题显示这个（document.title） */
  title: string
  /** 打开摸鱼模式后左上角品牌名显示这个 */
  brandName: string
  /** 隐藏左上角图标（墨 mark） */
  hideIcon: boolean
  /** 「隐藏图标」的自定义图片（data URL，留空用默认） */
  icon: string
}

export const DEFAULT_MASK_SETTINGS: MaskSettings = {
  enabled: false,
  title: DEFAULT_MASK_TITLE,
  brandName: DEFAULT_MASK_BRAND,
  hideIcon: false,
  icon: '',
}

/** 把任意存下来的值整理成完整的 MaskSettings（缺省补默认值，去空白）。 */
export function normalizeMaskSettings(raw: unknown): MaskSettings {
  let v: any = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      v = null
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_MASK_SETTINGS }
  const s = v as Record<string, unknown>
  const title = typeof s.title === 'string' ? s.title.trim() : ''
  const brandName = typeof s.brandName === 'string' ? s.brandName.trim() : ''
  return {
    enabled: s.enabled === true,
    title: title || DEFAULT_MASK_TITLE,
    brandName: brandName || DEFAULT_MASK_BRAND,
    hideIcon: s.hideIcon === true,
    icon: typeof s.icon === 'string' ? s.icon : '',
  }
}

function dbStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

export function getMaskSettings(): MaskSettings {
  try {
    return normalizeMaskSettings(dbStorage()?.getItem(MASK_KEY))
  } catch {
    return { ...DEFAULT_MASK_SETTINGS }
  }
}

export function saveMaskSettings(settings: MaskSettings): MaskSettings {
  const next = normalizeMaskSettings(settings)
  try {
    dbStorage()?.setItem(MASK_KEY, next)
  } catch (e) {
    console.error('保存摸鱼设置失败:', e)
  }
  return next
}

/** 当前应显示的 document.title：开摸鱼模式用伪装名，否则「墨玉」。 */
export function maskWindowTitle(settings: MaskSettings): string {
  return settings.enabled ? settings.title || DEFAULT_MASK_TITLE : NORMAL_TITLE
}

type ClassListLike = { toggle?: (name: string, force?: boolean) => unknown; add?: (n: string) => void; remove?: (n: string) => void }

/**
 * 把摸鱼设置应用到 document：改 document.title，并在 body 上挂 mask-mode / mask-hide-icon 类
 * （Header 的 CSS 据此隐藏品牌图标、把品牌名换掉）。
 * 传 doc 便于单测（node 环境没有 document）。
 */
export function applyMask(
  settings: MaskSettings,
  doc: { title: string; body?: { classList?: ClassListLike } | null } | null =
    typeof document !== 'undefined' ? (document as any) : null,
): void {
  if (!doc) return
  doc.title = maskWindowTitle(settings)
  const cl = doc.body?.classList
  if (cl) {
    if (typeof cl.toggle === 'function') {
      cl.toggle('mask-mode', settings.enabled)
      cl.toggle('mask-hide-icon', settings.enabled && settings.hideIcon)
    }
  }
}

/** 启动时 / 设置保存后读 storage 并应用。返回所用设置。 */
export function applyMaskFromSettings(): MaskSettings {
  const s = getMaskSettings()
  applyMask(s)
  return s
}

/** 原版 features 的快捷键 code（plugin.json 保留 my-* 一手）。 */
export const MASK_SHORTCUTS: { code: string; label: string; cmds: string[] }[] = [
  { code: 'my-close', label: '关闭阅读器', cmds: ['myread-close'] },
  { code: 'my-toggle', label: '隐藏·显示阅读器', cmds: ['myread-toggle'] },
  { code: 'my-auto', label: '自动翻页', cmds: ['myread-auto'] },
  { code: 'my-page', label: '上一页 / 下一页', cmds: ['myread-prev-page', 'myread-next-page'] },
  { code: 'my-chapter', label: '上一章 / 下一章', cmds: ['myread-prev-chapter', 'myread-next-chapter'] },
  { code: 'my-move', label: '切换窗口移动模式', cmds: ['myread-toggle-move'] },
]
