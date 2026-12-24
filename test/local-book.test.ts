import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import AdmZip from 'adm-zip'
import iconv from 'iconv-lite'
import { decodeBuffer, parseTxtBuffer, splitChapters } from '../node/local-book/txt'
import { parseEpub } from '../node/local-book/epub'
import { parseMobi } from '../node/local-book/mobi'
import { parseLocalBook } from '../node/local-book'

let tmpDir = ''

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-local-book-'))
})

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

function makeEpub(fileName: string, opts: { cover?: number[] } = {}): string {
  const coverItem = opts.cover
    ? '<item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>'
    : ''
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>迷你书</dc:title>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    ${coverItem}
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`
  const ch1 = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 起点</title></head>
  <body><h1>第一章 起点</h1><p>正文开始了。</p><p>第二段。</p></body>
</html>`

  const zip = new AdmZip()
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'))
  zip.addFile('META-INF/container.xml', Buffer.from(CONTAINER_XML, 'utf8'))
  zip.addFile('OEBPS/content.opf', Buffer.from(opf, 'utf8'))
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(ch1, 'utf8'))
  if (opts.cover) zip.addFile('OEBPS/cover.png', Buffer.from(opts.cover))

  const file = path.join(tmpDir, fileName)
  zip.writeZip(file)
  return file
}

describe('local-book txt', () => {
  it('parseTxtBuffer decodes utf8 text including the chapter title', () => {
    const res = parseTxtBuffer(Buffer.from('第一章 起点\n正文...', 'utf8'))
    expect(res.text).toContain('第一章 起点')
    expect(res.text).toContain('正文...')
  })

  it('parseTxtBuffer decodes a GBK buffer', () => {
    const src = '第一章 起点\n这是一段中文正文，用来检测编码。\n第二章 转折\n更多内容。'
    const res = parseTxtBuffer(iconv.encode(src, 'gbk'))
    expect(res.text).toContain('第一章 起点')
    expect(res.text).toContain('这是一段中文正文')
  })

  it('decodeBuffer decodes utf8 and gbk', () => {
    expect(decodeBuffer(Buffer.from('hello 世界', 'utf8'))).toBe('hello 世界')
    expect(decodeBuffer(iconv.encode('中文编码检测文本', 'gbk'))).toContain('中文编码')
  })

  it('parseTxtBuffer collapses blank lines', () => {
    const res = parseTxtBuffer(Buffer.from('一\n\n\n二\n\n三', 'utf8'))
    expect(res.text).toBe('一\n二\n三')
  })

  it('splitChapters finds default Chinese chapter headings', () => {
    const text = '第一章 起点\n正文...\n第二章 转折\n正文...'
    const chapters = splitChapters(text)
    expect(chapters.length).toBeGreaterThanOrEqual(1)
    expect(chapters.map((c) => c.title)).toEqual(['第一章 起点', '第二章 转折'])
    expect(chapters[0].index).toBe(0)
    expect(chapters[1].index).toBe(text.indexOf('第二章 转折'))
  })

  it('splitChapters accepts a custom chapterRegex', () => {
    const text = 'Chapter 1 Start\nbody\nChapter 2 Next\nbody'
    const chapters = splitChapters(text, '^Chapter \\d+.*$')
    expect(chapters.length).toBe(2)
    expect(chapters[0].title).toBe('Chapter 1 Start')
  })

  it('splitChapters skips zero-length matches instead of emitting blank-title chapters', () => {
    const chapters = splitChapters('甲\n乙', '^')
    expect(chapters).toEqual([])
  })
})

describe('local-book epub', () => {
  it('parseEpub parses a mini epub into text + chapters', async () => {
    const file = makeEpub('mini.epub')
    const res = await parseEpub(file)
    expect(res.ok).toBe(true)
    if (!res.ok || res.format !== 'epub') return
    expect(res.text).toContain('第一章 起点')
    expect(res.text).toContain('正文开始了。')
    expect(res.text).toContain('第二段。')
    expect(res.chapters.length).toBe(1)
    expect(res.chapters[0].title).toBe('第一章 起点')
    expect(res.chapters[0].index).toBe(0)
  })

  it('parseEpub extracts the cover image from a cover-image manifest item', async () => {
    const cover = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]
    const file = makeEpub('mini-cover.epub', { cover })
    const res = await parseEpub(file)
    expect(res.ok).toBe(true)
    if (!res.ok || res.format !== 'epub') return
    expect(res.cover).toEqual(cover)
  })

  it('parseEpub returns an error result for a non-epub file', async () => {
    const file = path.join(tmpDir, 'bad.epub')
    fs.writeFileSync(file, 'this is not a zip file')
    const res = await parseEpub(file)
    expect(res.ok).toBe(false)
  })
})

describe('local-book mobi', () => {
  it('parseMobi returns an error result instead of throwing for invalid data', async () => {
    const file = path.join(tmpDir, 'bad.mobi')
    fs.writeFileSync(file, Buffer.from('this is not a mobi file'))
    const res = await parseMobi(file)
    expect(res.ok).toBe(false)
  })
})

describe('local-book parseLocalBook dispatch', () => {
  it('dispatches .txt to the txt parser', async () => {
    const file = path.join(tmpDir, 'book.txt')
    fs.writeFileSync(file, '第一章 起点\n正文...', 'utf8')
    const res = await parseLocalBook(file)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.format).toBe('txt')
    expect(res.text).toContain('第一章 起点')
  })

  it('dispatches .epub to the epub parser', async () => {
    const file = makeEpub('dispatch.epub')
    const res = await parseLocalBook(file)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.format).toBe('epub')
  })

  it('rejects unsupported extensions', async () => {
    const file = path.join(tmpDir, 'book.pdf')
    fs.writeFileSync(file, 'x')
    const res = await parseLocalBook(file)
    expect(res.ok).toBe(false)
  })

  it('rejects missing files', async () => {
    const res = await parseLocalBook(path.join(tmpDir, 'does-not-exist.txt'))
    expect(res.ok).toBe(false)
  })
})
