// 本地 mobi 解析：照原版 getMobiInfo —— js-mobi 的 Mobi.read(uint8).getTextContent()，
// 按 <mbp:pagebreak/> 切段，清 HTML，拼回正文。
import * as fs from 'node:fs'
import type { LocalParseResult } from '../../src/shared/types'
import { mobiModule } from '../source-deps'

/** 与原版 cleanHtmlContent 逐行等价 */
function cleanHtmlContent(content: string): string {
  if (!content) return ''
  return String(content)
    .trim()
    .replace(/\r/g, '\n')
    .replace(/<\/?br?\/?>/g, '\n')
    .replace(/>\s+</g, '><')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<span(.*?)>/g, '')
    .replace(/<\/\s{0,3}span(.*?)>/g, '')
    .replace(/<(?!\/).+?\/?>/g, '    ')
    .replace(/<\/.+?\/?>/g, '\n')
    .replace(/&nbsp;/g, ' ')
}

/** mobi buffer → 正文（原版 getMobiInfo 的切段/过滤逻辑） */
export function parseMobiBuffer(buf: Buffer): LocalParseResult {
  try {
    if (!buf || buf.length === 0) return { ok: false, error: 'mobi 解析失败: 文件为空' }
    const mod: any = (mobiModule as any)?.default ?? mobiModule
    const book: any = mod.read(Uint8Array.from(buf))

    const list: string[] = String(book.getTextContent() || '').split(/<mbp:pagebreak\/?>/g)
    // 去头去尾去章节列表
    if (list.length > 1) list.splice(0, 1)

    const regHasChapter =
      /(?<!\S)第([零〇一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾两百千万a-zA-Z0-9]{1,7})[章节卷篇回话]/g
    const regTitle =
      /(?<!\S)第([零〇一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾两百千万a-zA-Z0-9]{1,7})[章节卷篇回话][:：\s]*(?![\s{4}])[^\s\t]{0,30}/g

    const parts: string[] = []
    list.forEach((ele, idx) => {
      const hasChapter = ele.match(regHasChapter)
      if (!hasChapter || hasChapter.length < 10) {
        let str = ''
        const title = ele.match(regTitle)
        if (title && title.length > 0) {
          ele = ele.replace(regTitle, '')
          str = str + title[0] + '\n'
        }
        ele = cleanHtmlContent(ele)
        str = str + ele + '\n'
        if (idx === list.length - 1 && str.length < 100) {
          // 最后一个长度不符合章节标准则移除
        } else {
          parts.push(str)
        }
      }
    })

    const allStr = parts.join('')
    if (allStr && allStr.length > 100) return { ok: true, format: 'mobi', text: allStr }
    return { ok: false, error: 'mobi 解析失败' }
  } catch (e: any) {
    return { ok: false, error: 'mobi 解析失败: ' + (e?.message || e) }
  }
}

export async function parseMobi(filePath: string): Promise<LocalParseResult> {
  try {
    const buf = await fs.promises.readFile(filePath)
    return parseMobiBuffer(buf)
  } catch (e: any) {
    return { ok: false, error: 'mobi 解析失败: ' + (e?.message || e) }
  }
}
