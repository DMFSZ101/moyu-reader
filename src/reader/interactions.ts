// 阅读器交互里的纯判定函数（鼠标翻页方向、滚轮方向、百分比夹取、附件转 dataURL）。
// 不依赖 DOM / Vue，可直接单测。

export type PageDirection = 'next' | 'prev'

/**
 * mouseType: 0 关闭；1 左键=上一页、右键=下一页；2 反过来。
 * 返回 null 表示这个鼠标键不翻页。
 */
export function mousePageDirection(mouseType: number, button: number): PageDirection | null {
  if (mouseType === 1) {
    if (button === 0) return 'prev'
    if (button === 2) return 'next'
    return null
  }
  if (mouseType === 2) {
    if (button === 0) return 'next'
    if (button === 2) return 'prev'
    return null
  }
  return null
}

/** 能回答「事件目标是不是我的后代」的元素（HTMLElement.contains 的最小结构）。 */
export interface ContainsTargetLike {
  contains(node: unknown): boolean
}

/**
 * 事件目标是否落在某个控件元素（或其子节点）里：百分比输入、TTS 按钮、TTS 菜单等。
 * 这些控件上的 mousedown/mouseup 不应触发鼠标翻页（否则点 TTS 按钮会先翻页 → handleContent → stopTts，
 * 朗读刚开口就被停掉，页面也被翻走）。
 */
export function isMousePageControlTarget(
  target: unknown,
  controls: ReadonlyArray<ContainsTargetLike | null | undefined>,
): boolean {
  if (target == null) return false
  return controls.some((el) => !!el && el.contains(target))
}

/**
 * wheelType: 0 关闭；1 自然（deltaY>0 下一页）；2 反向（deltaY<0 下一页）。
 */
export function wheelPageDirection(wheelType: number, deltaY: number): PageDirection | null {
  if (wheelType !== 1 && wheelType !== 2) return null
  if (!deltaY) return null
  if (wheelType === 1) return deltaY > 0 ? 'next' : 'prev'
  return deltaY < 0 ? 'next' : 'prev'
}

/** 百分比输入：合法数字夹到 0-100；空/非数字返回 null。 */
export function clampPercent(value: string | number): number | null {
  const text = typeof value === 'number' ? String(value) : value.trim()
  if (!text) return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  return Math.min(100, Math.max(0, n))
}

/** 把 utools.db.getAttachment 的返回值（Uint8Array / ArrayBuffer / number[]）转成 dataURL。 */
export function bytesToDataUrl(data: unknown, mime = 'image/png'): string | null {
  if (data == null) return null
  let bytes: Uint8Array | null = null
  if (data instanceof Uint8Array) bytes = data
  else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data)
  else if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView
    bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  } else if (Array.isArray(data)) bytes = Uint8Array.from(data as number[])
  if (!bytes || bytes.byteLength === 0) return null

  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
  return `data:${mime};base64,${btoa(binary)}`
}
