// 本地 txt 解析：编码探测（jschardet + iconv-lite，gbk 兜底）+ 空行归一 + 章节切分。
import iconv from 'iconv-lite'
import jschardet from 'jschardet'

// 章节切分在 src/shared/chapterSplit.ts（主窗口渲染层也要用，不能牵进 iconv 等 Node 依赖）。
import { splitChapters } from '../../src/shared/chapterSplit'

export { splitChapters }

/** 二进制内容 → 文本（原版 readBook 的编码探测：置信度 > 0.45 才采信，否则用 gbk 探针兜底） */
export function decodeBuffer(buf: Buffer): string {
  const sample = buf.length > 2500 ? buf.subarray(0, 2500) : buf
  const d = jschardet.detect(sample)
  if (d?.encoding && d.confidence > 0.45) return iconv.decode(buf, d.encoding)
  const probe = iconv.decode(buf.subarray(0, Math.min(buf.length, 1000)), 'gbk')
  return probe.includes('\uFFFD') ? iconv.decode(buf, 'utf-8') : iconv.decode(buf, 'gbk')
}

/** txt buffer → 正文（三个换行 → 一个，两个换行 → 一个，与原版一致） */
export function parseTxtBuffer(buf: Buffer): { text: string } {
  let s = decodeBuffer(buf)
  s = s.replace(/\n\n\n/g, '\n').replace(/\n\n/g, '\n')
  return { text: s }
}
