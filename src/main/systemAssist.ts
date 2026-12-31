// 系统辅助（能力探测 + 中文错误）：当前浏览器 URL、摘录粘贴到前台、字节格式化。
function utoolsAny(): any {
  try {
    return (globalThis as any).window?.utools ?? null
  } catch {
    return null
  }
}

export interface BrowserUrlResult {
  ok: boolean
  url?: string
  error?: string
}

/** 读取当前活动浏览器窗口的 URL；失败/不支持/非浏览器给出可读错误。 */
export async function readBrowserUrl(): Promise<BrowserUrlResult> {
  const u = utoolsAny()
  if (!u || typeof u.readCurrentBrowserUrl !== 'function') {
    return { ok: false, error: '当前 uTools 不支持读取浏览器当前页，请手动粘贴书源地址' }
  }
  try {
    const url = String((await u.readCurrentBrowserUrl()) || '').trim()
    if (!url) return { ok: false, error: '未读取到浏览器地址：请确认当前活动窗口是浏览器（Linux 不支持该能力）' }
    if (url.length > 4096) return { ok: false, error: '浏览器地址过长，已忽略' }
    return { ok: true, url }
  } catch (e: any) {
    return { ok: false, error: '读取浏览器当前页失败：请确认当前活动窗口是受支持的浏览器' }
  }
}

export interface PasteExcerptResult {
  ok: boolean
  error?: string
}

/**
 * 把摘录文本粘贴到调用前正在使用的外部窗口（hideMainWindowPasteText）。
 * 只接受短摘录（≤2000 字），不传文件/路径；返回 true 仅表示已执行复制+粘贴，不保证目标应用接收。
 */
export function pasteExcerpt(text: unknown): PasteExcerptResult {
  const s = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!s) return { ok: false, error: '没有可摘录的内容' }
  if (s.length > 2000) return { ok: false, error: '摘录过长（最多 2000 字）' }
  const u = utoolsAny()
  if (!u || typeof u.hideMainWindowPasteText !== 'function') {
    return { ok: false, error: '当前 uTools 不支持粘贴到前台，请手动复制' }
  }
  try {
    const ok = u.hideMainWindowPasteText(s)
    if (ok === false) return { ok: false, error: '无法粘贴到前台：当前窗口仍拥有焦点（独立窗口模式下可能失败），请手动复制' }
    return { ok: true }
  } catch {
    return { ok: false, error: '粘贴到前台失败，请手动复制' }
  }
}

/** 摘录文本：章名 + 局部片段（最多 2000 字）。 */
export function excerptText(input: { chapter?: string; snippet?: string; bookName?: string }): string {
  const lines: string[] = []
  if (input.bookName) lines.push(`《${String(input.bookName).trim()}》`)
  if (input.chapter) lines.push(String(input.chapter).trim())
  if (input.snippet) lines.push(String(input.snippet).trim())
  return lines.filter(Boolean).join('\n').slice(0, 2000)
}

export function formatBytes(n: unknown): string {
  const v = Math.max(0, Number(n) || 0)
  if (v < 1024) return `${Math.round(v)} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / (1024 * 1024)).toFixed(1)} MB`
}
