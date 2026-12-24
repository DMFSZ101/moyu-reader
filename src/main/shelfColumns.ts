// 书架每行显示数量：utools.dbStorage 'ui/shelf-columns'（预设 4–8，默认 5）。
// v11：滑杆收进「更多」菜单首屏的「每行本数」设置区；重启后保留，也随 ui/* 一起进备份。

export const SHELF_COLUMNS_KEY = 'ui/shelf-columns'
export const SHELF_COLUMNS_MIN = 4
export const SHELF_COLUMNS_MAX = 8
export const SHELF_COLUMNS_DEFAULT = 5

/** 把任意输入夹到 4–8 的整数（缺失/NaN → 默认 5）。 */
export function clampShelfColumns(v: unknown): number {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return SHELF_COLUMNS_DEFAULT
  return Math.min(SHELF_COLUMNS_MAX, Math.max(SHELF_COLUMNS_MIN, n))
}

/** 每行本数 → 书卡整体缩放：严格按列数反比（5/列数）——4 列 1.25、5 列 1、6 列 0.83、7 列 0.71、8 列 0.63。 */
export function shelfScale(columns: number): number {
  return Math.round((SHELF_COLUMNS_DEFAULT / clampShelfColumns(columns)) * 100) / 100
}

function dbStorage(): any {
  try {
    return (globalThis as any).window?.utools?.dbStorage ?? null
  } catch {
    return null
  }
}

export function getShelfColumns(): number {
  try {
    const raw = dbStorage()?.getItem(SHELF_COLUMNS_KEY)
    return raw == null ? SHELF_COLUMNS_DEFAULT : clampShelfColumns(raw)
  } catch {
    return SHELF_COLUMNS_DEFAULT
  }
}

export function saveShelfColumns(value: number): void {
  try {
    dbStorage()?.setItem(SHELF_COLUMNS_KEY, clampShelfColumns(value))
  } catch {
    /* 存不上就算了，用本次内存值 */
  }
}
