// 阅读器分页核心：纯函数，不依赖 DOM。
// binarySearchFit 用于自适应分页（在真实 #bookContent 上量「最多能放多少个字」）；
// fixedPage 用于 pageType 2 的固定字数分页。

/**
 * 在单调谓词上二分查找：返回最大的 i ∈ [0, total-1] 使 fits(i) 为真。
 * 约定 fits 的形状是「小 i 为真、大 i 为假」；一个都没有时返回 0。
 *
 * 注意上界是 total - 1（不是 total）：想允许「整段 text.length 个字都放得下」，
 * 调用方必须传 total = text.length + 1（见 adaptivePageCount）。
 * 返回值 0 有歧义：fits(0) 为真（0 个字）和全都不满足都会返回 0；
 * 自适应分页的调用方用 Math.max(1, n) 兜底，保证至少前进 1 个字符。
 */
export function binarySearchFit(total: number, fits: (n: number) => boolean): number {
  let lo = 0
  let hi = total - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (fits(mid)) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/**
 * 自适应分页（pageType 1）的本页字数：在 [0, textLength] 上找「能放下的最长前缀 / 后缀」。
 * fits(n) 需单调（小 true、大 false）。binarySearchFit 只搜到 total-1，所以这里传
 * textLength + 1——整段文本放得下时必须能返回 textLength，否则会漏掉最后 1 个字
 * （书末多出一页 1 个字的空页）。
 * 返回至少 1（全不满足也强制前进 1 个字）；textLength 为 0 时返回 0。
 */
export function adaptivePageCount(textLength: number, fits: (n: number) => boolean): number {
  if (textLength <= 0) return 0
  return Math.max(1, binarySearchFit(textLength + 1, fits))
}

/**
 * pageType 2 的固定字数分页：返回本页在 text 中的字符区间 [start, end)。
 * fromEnd=false 从开头取 pageSize 个字符；fromEnd=true 从结尾取 pageSize 个字符。
 */
export function fixedPage(text: string, pageSize: number, fromEnd: boolean): { start: number; end: number } {
  const len = text.length
  const size = Number.isFinite(pageSize) ? Math.max(0, Math.floor(pageSize)) : 0
  if (size === 0 || len === 0) return { start: 0, end: 0 }
  if (fromEnd) return { start: Math.max(0, len - size), end: len }
  return { start: 0, end: Math.min(len, size) }
}
