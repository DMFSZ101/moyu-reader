// 墨玉 · 在线书进度夹取（主窗口 readerOnline 与 node/source/index 共用的唯一实现）。
// book.progress = 章节索引（0 起）；book.chapterProgress = 该章正文内的字符偏移。

/**
 * 把 book.progress / chapterProgress 夹到合法范围。
 * - progress < 0 → 0；progress >= menuCount → 最后一章且 chapterProgress = 0（原版 getOnlineInfo 边界逻辑）。
 */
export function clampOnlinePosition(
  progress: unknown,
  chapterProgress: unknown,
  menuCount: number,
): { chapterIndex: number; chapterProgress: number } {
  if (!menuCount || menuCount <= 0) return { chapterIndex: 0, chapterProgress: 0 }
  let index = Math.floor(Number(progress) || 0)
  let chapter = Math.max(0, Math.floor(Number(chapterProgress) || 0))
  if (index < 0) index = 0
  if (index >= menuCount) {
    index = menuCount - 1
    chapter = 0
  }
  return { chapterIndex: index, chapterProgress: chapter }
}
