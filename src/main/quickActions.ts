// 搜索框推送选择后的会话内待办（preload onSelect 写入 window.__moyuQuickAction，30 秒内有效，消费即清）。
import { isFreshQuickAction, type QuickAction } from '../shared/main-push'

function targetWindow(win?: any): any {
  if (win) return win
  try {
    return (globalThis as any).window ?? null
  } catch {
    return null
  }
}

export function consumeQuickAction(win?: any, now: number = Date.now()): QuickAction | null {
  const w = targetWindow(win)
  if (!w) return null
  const raw = w.__moyuQuickAction
  if (!raw) return null
  try {
    w.__moyuQuickAction = null
  } catch {
    /* ignore */
  }
  if (!isFreshQuickAction(raw, now)) return null
  if (raw.kind === 'continue') return { kind: 'continue', bookName: String(raw.bookName || '') }
  if (raw.kind === 'updates') return { kind: 'updates' }
  return { kind: 'open' }
}
