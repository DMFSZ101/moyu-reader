// 本地 epub 解析：adm-zip 读 META-INF/container.xml → OPF → manifest/spine → 逐章正文 + 章节 startIndex + 封面。
import AdmZip from 'adm-zip'
import * as cheerio from 'cheerio'
import type { LocalParseResult } from '../../src/shared/types'

type EpubOk = Extract<LocalParseResult, { ok: true; format: 'epub' }>
type EpubChapter = EpubOk['chapters'][number]
type ZipEntry = { entryName: string; getData(): Buffer }

interface ManifestItem {
  id: string
  href: string
  mediaType: string
  properties: string
}

function normalizeZipPath(p: string): string {
  const parts: string[] = []
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** href 相对 OPF（或 toc）所在目录解析成 zip 内路径（去掉 # 锚点、做 URL 解码） */
function resolveRelative(fromFile: string, href: string): string {
  const clean = String(href || '').split('#')[0]
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/') + 1) : ''
  return normalizeZipPath(dir + safeDecode(clean))
}

function getZipEntry(zip: AdmZip, name: string): ZipEntry | null {
  if (!name) return null
  try {
    const entry = zip.getEntry(name)
    if (entry) return entry
  } catch {}
  const lower = name.toLowerCase()
  try {
    for (const entry of zip.getEntries()) {
      if (String(entry.entryName).toLowerCase() === lower) return entry
    }
  } catch {}
  return null
}

function readEntryText(entry: ZipEntry): string {
  try {
    return entry.getData().toString('utf8').replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}

/** 用 cheerio 取 xhtml 的正文（块级元素换行、空白折叠），并顺手拿一个标题候选 */
function extractChapter(html: string): { text: string; heading: string } {
  try {
    const $ = cheerio.load(html)
    const heading = ($('h1').first().text() || $('h2').first().text() || $('h3').first().text() || '')
      .replace(/\s+/g, ' ')
      .trim()
    $('script, style, head').remove()
    $('br').replaceWith('\n')
    $('p, div, li, h1, h2, h3, h4, h5, h6, section, article, blockquote, tr').each((_i, el) => {
      $(el).append('\n')
    })
    const text = $.root()
      .text()
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
      .filter((line) => line.length > 0)
      .join('\n')
      .trim()
    return { text, heading }
  } catch {
    return { text: '', heading: '' }
  }
}

function parseManifest(opfText: string): { manifest: Map<string, ManifestItem>; spineIds: string[]; coverMetaId: string } {
  const $ = cheerio.load(opfText, { xmlMode: true })
  const manifest = new Map<string, ManifestItem>()
  $('item').each((_i, el) => {
    const $el = $(el)
    const id = String($el.attr('id') || '').trim()
    if (!id) return
    manifest.set(id, {
      id,
      href: String($el.attr('href') || '').trim(),
      mediaType: String($el.attr('media-type') || '').trim(),
      properties: String($el.attr('properties') || '').trim(),
    })
  })

  const spineIds: string[] = []
  $('itemref').each((_i, el) => {
    const idref = String($(el).attr('idref') || '').trim()
    if (idref) spineIds.push(idref)
  })

  let coverMetaId = ''
  $('meta').each((_i, el) => {
    if (coverMetaId) return
    if (String($(el).attr('name') || '').toLowerCase() === 'cover') {
      coverMetaId = String($(el).attr('content') || '').trim()
    }
  })

  return { manifest, spineIds, coverMetaId }
}

/** EPUB3 nav / EPUB2 ncx 的目录标题（key 为小写 zip 路径） */
function collectToc(zip: AdmZip, rootPath: string, manifest: Map<string, ManifestItem>): Map<string, string> {
  const toc = new Map<string, string>()
  for (const item of manifest.values()) {
    const props = item.properties.toLowerCase().split(/\s+/)
    const isNav = props.includes('nav')
    const isNcx = item.mediaType.toLowerCase().includes('ncx') || /\.ncx$/i.test(item.href)
    if (!isNav && !isNcx) continue
    const tocPath = resolveRelative(rootPath, item.href)
    const entry = getZipEntry(zip, tocPath)
    if (!entry) continue
    const tocText = readEntryText(entry)
    if (!tocText) continue
    try {
      if (isNcx) {
        const $n = cheerio.load(tocText, { xmlMode: true })
        $n('navPoint').each((_i, el) => {
          const label = $n(el).find('navLabel').first().text().trim()
          const src = $n(el).find('content').first().attr('src') || ''
          if (src && label) toc.set(resolveRelative(tocPath, src).toLowerCase(), label)
        })
      } else {
        const $n = cheerio.load(tocText)
        $n('a[href]').each((_i, el) => {
          const href = String($n(el).attr('href') || '')
          const label = String($n(el).text() || '').trim()
          if (href && label) toc.set(resolveRelative(tocPath, href).toLowerCase(), label)
        })
      }
    } catch {}
  }
  return toc
}

export async function parseEpub(filePath: string): Promise<LocalParseResult> {
  let zip: AdmZip
  try {
    zip = new AdmZip(filePath)
  } catch (e: any) {
    return { ok: false, error: 'epub 打开失败: ' + (e?.message || e) }
  }

  try {
    const containerEntry = getZipEntry(zip, 'META-INF/container.xml')
    if (!containerEntry) return { ok: false, error: 'epub 缺少 META-INF/container.xml' }
    const containerXml = readEntryText(containerEntry)
    const $c = cheerio.load(containerXml, { xmlMode: true })
    let rootPath = String($c('rootfile').first().attr('full-path') || '').trim()
    if (!rootPath) {
      const m = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i)
      if (m) rootPath = m[1].trim()
    }
    if (!rootPath) return { ok: false, error: 'epub container.xml 中无 rootfile' }

    const opfEntry = getZipEntry(zip, rootPath) || getZipEntry(zip, safeDecode(rootPath))
    if (!opfEntry) return { ok: false, error: 'epub 找不到 OPF: ' + rootPath }
    const opfText = readEntryText(opfEntry)
    const { manifest, spineIds, coverMetaId } = parseManifest(opfText)
    const tocMap = collectToc(zip, rootPath, manifest)

    let text = ''
    const chapters: EpubChapter[] = []

    for (const idref of spineIds) {
      const item = manifest.get(idref)
      if (!item) continue
      const zipPath = resolveRelative(rootPath, item.href)
      const entry = getZipEntry(zip, zipPath)
      if (!entry) continue
      const html = readEntryText(entry)
      if (!html) continue
      const { text: cont, heading } = extractChapter(html)
      if (!cont) continue
      const title = (tocMap.get(zipPath.toLowerCase()) || heading || '').trim()
      const lowerTitle = title.toLowerCase()
      if (lowerTitle === '封面' || lowerTitle === '目录' || lowerTitle === 'cover' || lowerTitle === 'menu') continue
      const startIndex = text.length
      text += cont + '\n'
      chapters.push({ title, index: startIndex })
    }

    if (!text.trim()) return { ok: false, error: 'epub 未解析出正文' }

    // 封面：<meta name="cover" content="id"> 或 manifest properties 含 cover-image / id 含 cover 的图片
    let cover: number[] | undefined
    try {
      let coverId = coverMetaId
      if (!coverId) {
        for (const item of manifest.values()) {
          if (item.properties.toLowerCase().includes('cover-image')) {
            coverId = item.id
            break
          }
          if (/cover/i.test(item.id) && item.mediaType.toLowerCase().startsWith('image/')) coverId = item.id
        }
      }
      const coverItem = coverId ? manifest.get(coverId) : undefined
      if (coverItem) {
        const coverEntry = getZipEntry(zip, resolveRelative(rootPath, coverItem.href))
        if (coverEntry) cover = Array.from(coverEntry.getData())
      }
    } catch {}

    const result: EpubOk = { ok: true, format: 'epub', text, chapters }
    if (cover) result.cover = cover
    return result
  } catch (e: any) {
    return { ok: false, error: 'epub 解析失败: ' + (e?.message || e) }
  }
}
