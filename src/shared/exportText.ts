// 导出 TXT 的纯文本拼接（主窗口 batchCache 与 local-book worker 共用）。
export interface ExportChapterPart {
  title?: string
  content?: string
}

/** 把章节拼成整本 txt：每章「标题\n正文」，章与章之间空一行。 */
export function buildExportText(parts: ExportChapterPart[]): string {
  const blocks: string[] = []
  for (const part of parts || []) {
    const title = String(part?.title ?? '').trim()
    const content = String(part?.content ?? '')
    const hasContent = content.trim().length > 0
    if (!title && !hasContent) continue
    blocks.push(title && hasContent ? `${title}\n${content}` : title || content)
  }
  return blocks.join('\n\n')
}
