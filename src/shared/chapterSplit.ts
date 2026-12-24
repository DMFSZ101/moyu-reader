// 纯文本章节切分：无 Node / DOM 依赖，node 端解析与主窗口渲染层共用。
// 默认匹配「第…章/节/卷/篇/回/话」的行首标题。

export interface SplitChapter {
  title: string
  index: number
}

/** 默认章节标题规则：行首「第 <数字/中文数字> 章|节|卷|篇|回|话」+ 最多 30 字标题 */
export const DEFAULT_CHAPTER_REGEX = '^第[零〇一二三四五六七八九十百千0-9]{1,7}[章节卷篇回话].{0,30}$'

/** 从全文中切出章节标题；chapterRegex 为空时用默认规则。index 是标题起始字符下标。 */
export function splitChapters(text: string, chapterRegex = ''): SplitChapter[] {
  const re = new RegExp(chapterRegex || DEFAULT_CHAPTER_REGEX, 'gm')
  const out: SplitChapter[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    // 零宽匹配（如自定义 `^`）会匹配每个行首：跳过，避免产生空标题章节 / 死循环
    if (m[0].length === 0) {
      re.lastIndex++
      continue
    }
    out.push({ title: m[0].trim(), index: m.index })
  }
  return out
}
