import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bookInfoLegado,
  chapterContentLegado,
  chapterListLegado,
  createLegadoSandbox,
  exploreLegado,
  fetchLegadoChapter,
  fetchLegadoMenus,
  formatLegadoContent,
  isLegadoJsSource,
  legadoScriptToSource,
  loadLegadoSources,
  normalizeLegadoBookItem,
  parseLegadoMeta,
  searchLegado,
} from '../../node/source/legadojs'
import { searchOnline } from '../../node/source/search'
import { fetchOnlineMenus } from '../../node/source/menus'
import { fetchOnlineChapter } from '../../node/source/content'
import { normalizeSources, isValidBookSource } from '../../src/main/sourceStore'
import type { HttpGetOptions, HttpResponse } from '../../node/source/http'
import type { BookSource } from '../../src/shared/source-types'

function makeLegadoSource(script: string, over: Partial<BookSource> = {}): BookSource {
  return {
    type: 'legado-js',
    source_name: 'Legado测试源',
    source_url: 'https://m.example/',
    legado_js: script,
    ...over,
  }
}

function ok(text: string, url = ''): HttpResponse {
  return { ok: true, status: 200, text, finalUrl: url }
}

describe('Legado JS 书源元数据', () => {
  const SCRIPT = [
    '// @name        测试 Legado 源',
    '// @version     1.2.3',
    '// @author      作者甲',
    '// @url         https://m.example/',
    '// @url         https://m2.example/',
    '// @group       小说',
    '// @tags        免费, 热门',
    '// @description 第一行简介',
    '// @description 第二行简介',
    '',
    'async function search(keyword, page) { return [] }',
  ].join('\n')

  it('parses the // @key metadata block (name/version/author/urls/tags/description)', () => {
    const meta = parseLegadoMeta(SCRIPT)
    expect(meta.name).toBe('测试 Legado 源')
    expect(meta.version).toBe('1.2.3')
    expect(meta.author).toBe('作者甲')
    expect(meta.urls).toEqual(['https://m.example/', 'https://m2.example/'])
    expect(meta.group).toBe('小说')
    expect(meta.tags).toEqual(['免费', '热门'])
    expect(meta.description).toBe('第一行简介\n第二行简介')
  })

  it('legadoScriptToSource builds a type:"legado-js" BookSource from script text', () => {
    const src = legadoScriptToSource(SCRIPT)
    expect(src).toMatchObject({
      type: 'legado-js',
      source_name: '测试 Legado 源',
      source_url: 'https://m.example/',
      legado_js: SCRIPT,
      source_remark: '第一行简介\n第二行简介',
    })
    expect(isLegadoJsSource(src)).toBe(true)
    expect(isLegadoJsSource({ source_name: 'x', source_url: 'u' })).toBe(false)
    expect(src?.legado_meta).toMatchObject({ name: '测试 Legado 源', version: '1.2.3' })
  })

  it('uses the fallback name when @name is missing, and returns null without any name', () => {
    const bare = 'async function search(k, p) { return [] }'
    expect(legadoScriptToSource(bare)).toBeNull()
    expect(legadoScriptToSource(bare, { fallbackName: 'from-file' })?.source_name).toBe('from-file')
  })

  it('normalizeSources accepts legado-js sources (no JSON rule fields required)', () => {
    const src = legadoScriptToSource(SCRIPT)!
    expect(isValidBookSource(src)).toBe(true)
    expect(normalizeSources([src])).toHaveLength(1)
    // JSON 书源校验没被放宽：缺字段的仍然丢
    expect(normalizeSources([{ source_name: '缺字段', source_url: 'https://a.test/' }])).toEqual([])
  })
})

describe('searchOnline + Legado JS search', () => {
  it('calls the JS search(keyword, page) via searchOnline and normalizes {name,author,url,cover}', async () => {
    const script = `
      async function search(keyword, page) {
        return [
          { name: 'A', author: '作者甲', url: 'https://m.example/book/1', cover: 'https://m.example/1.jpg' },
          { name: 'B', author: '作者乙', url: 'https://m.example/book/2' }
        ]
      }`
    const src = makeLegadoSource(script)
    const items = await searchOnline('斗破', [src], { get: async () => ok('') })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'Legado测试源',
      name: 'A',
      author: '作者甲',
      url: 'https://m.example/book/1',
      cover: 'https://m.example/1.jpg',
    })
    expect(items[1]).toMatchObject({ name: 'B', author: '作者乙', url: 'https://m.example/book/2' })
    expect(items[0].sourceSnapshot).toBe(src)
  })

  it('passes the keyword and page 1 to search(keyword, page)', async () => {
    const script = `async function search(k, p) { return [{ name: k + ':' + p, url: 'https://m.example/x' }] }`
    const items = await searchOnline(' 斗破 ', [makeLegadoSource(script)], { get: async () => ok('') })
    expect(items[0].name).toBe('斗破:1')
  })

  it('searchOnline forwards its injected get into the legado sandbox (legado.http.get)', async () => {
    const script = `async function search(k, p) { var text = await legado.http.get('https://m.example/s?q=' + k); return [{ name: text, url: 'https://m.example/x' }] }`
    const items = await searchOnline('书', [makeLegadoSource(script)], { get: async () => ok('命中') })
    expect(items[0].name).toBe('命中')
  })

  it('accepts the official Legado BookItem field names (bookUrl / coverUrl / latestChapter / intro)', async () => {
    const script = `
      async function search(keyword, page) {
        return [{
          name: '书名', bookUrl: '/book/9', author: '乙', coverUrl: { url: 'https://img.example/c.jpg' },
          intro: '简介', latestChapter: '第一章', kind: '玄幻'
        }]
      }`
    const src = makeLegadoSource(script)
    const items = await searchLegado('书', src)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      name: '书名',
      url: 'https://m.example/book/9',
      author: '乙',
      cover: 'https://img.example/c.jpg',
      newest: '第一章',
      remark: '简介',
    })
  })

  it('searchLegado returns [] when the script throws or has no search function', async () => {
    expect(await searchLegado('书', makeLegadoSource(`async function search(){ throw new Error('boom') }`))).toEqual([])
    expect(await searchLegado('书', makeLegadoSource(`async function other(){}`))).toEqual([])
    expect(await searchLegado('书', makeLegadoSource(`this is not javascript(((`))).toEqual([])
  })

  it('explore(page, category) is callable through the same sandbox', async () => {
    const script = `async function explore(page, category) { return [{ name: category + '-' + page, url: 'https://m.example/e' }] }`
    const items = await exploreLegado(2, '玄幻', makeLegadoSource(script))
    expect(items[0].name).toBe('玄幻-2')
  })
})

describe('Legado JS Worker 隔离', () => {
  it('provides legado.http.get and legado.dom.selectText/selectAll to the script', async () => {
    const script = `
      async function search(keyword, page) {
        var html = await legado.http.get('https://m.example/search?q=' + encodeURIComponent(keyword))
        var doc = legado.dom.parse(html)
        var items = legado.dom.selectAll(doc, '.book')
        var out = []
        for (var i = 0; i < items.length; i++) {
          out.push({
            name: legado.dom.selectText(items[i], '.name'),
            author: legado.dom.selectText(items[i], '.author'),
            bookUrl: legado.dom.selectAttr(items[i], 'a', 'href'),
            coverUrl: legado.dom.selectAttr(items[i], 'img', 'src')
          })
        }
        legado.dom.free(doc)
        return out
      }`
    const html =
      '<div class="book"><a href="/book/1"><span class="name">甲书</span></a><span class="author">甲</span><img src="https://img.example/1.jpg"></div>' +
      '<div class="book"><a href="/book/2"><span class="name">乙书</span></a><span class="author">乙</span><img src="https://img.example/2.jpg"></div>'
    let calledUrl = ''
    const get = async (url: string, _options?: HttpGetOptions): Promise<HttpResponse> => {
      calledUrl = url
      return ok(html, url)
    }
    const items = await searchLegado('书', makeLegadoSource(script), { get })
    expect(calledUrl).toBe('https://m.example/search?q=' + encodeURIComponent('书'))
    expect(items.map((i) => i.name)).toEqual(['甲书', '乙书'])
    expect(items[0]).toMatchObject({ author: '甲', url: 'https://m.example/book/1', cover: 'https://img.example/1.jpg' })
  })

  it('does not expose process / require / Buffer and disables eval (codeGeneration strings:false)', async () => {
    const script = `
      async function search(keyword, page) {
        var flags = [typeof process, typeof require, typeof Buffer, typeof fetch, typeof Headers].join('|')
        var evaled = 'allowed'
        try { eval('1+1') } catch (e) { evaled = 'blocked' }
        return [{ name: flags + '|' + evaled, url: 'https://m.example/x' }]
      }`
    const items = await searchLegado('书', makeLegadoSource(script))
    expect(items[0].name).toBe('undefined|undefined|undefined|function|function|blocked')
  })

  it('stops a script that loops forever at the timeout', async () => {
    const script = `async function search(k, p) { while (true) {} }`
    const t0 = Date.now()
    const items = await searchLegado('书', makeLegadoSource(script), { timeout: 60 })
    expect(items).toEqual([])
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('stops an async loop after an await at the timeout (worker terminate, not just the sync slice)', async () => {
    const script = `async function search(k, p) { await Promise.resolve(); while (true) {} }`
    const t0 = Date.now()
    const items = await searchLegado('书', makeLegadoSource(script), { timeout: 120 })
    expect(items).toEqual([])
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('uses source.time_out as the legado call timeout budget', async () => {
    const script = `async function search(k, p) { await Promise.resolve(); while (true) {} }`
    const t0 = Date.now()
    const items = await searchLegado('书', makeLegadoSource(script, { time_out: 120 }))
    expect(items).toEqual([])
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('does not let a host-realm function constructor escape to process in the worker', async () => {
    const script = `
      async function search(keyword, page) {
        var out = 'blocked'
        try { out = typeof legado.log.constructor('return process')() } catch (e) { out = 'blocked' }
        return [{ name: out, url: 'https://m.example/x' }]
      }`
    const items = await searchLegado('书', makeLegadoSource(script))
    expect(items[0].name).not.toBe('object')
  })

  it('surfaces the sandbox functions through createLegadoSandbox.has()', async () => {
    const sb = await createLegadoSandbox(makeLegadoSource(`async function search(){ return [] }`))
    expect(sb.has('search')).toBe(true)
    expect(sb.has('chapterList')).toBe(false)
    sb.dispose()
  })
})

describe('chapterListLegado / chapterContentLegado', () => {
  const CHAPTER_SCRIPT = `
    async function chapterList(tocUrl) {
      return [
        { name: '第一章', url: 'https://m.example/c/1' },
        { name: '第二章', url: 'https://m.example/c/2' }
      ]
    }
    async function chapterContent(chapterUrl) {
      return '第一段\\n第二段'
    }`

  it('chapterList(tocUrl) → ChapterItem[] with 0-based index and isCur for progress', async () => {
    const menus = await chapterListLegado('https://m.example/toc', makeLegadoSource(CHAPTER_SCRIPT), { progress: 1 })
    expect(menus).toEqual([
      { name: '第一章', url: 'https://m.example/c/1', index: 0, isCur: false },
      { name: '第二章', url: 'https://m.example/c/2', index: 1, isCur: true },
    ])
  })

  it('resolves relative chapter URLs against source_url', async () => {
    const script = `async function chapterList(tocUrl) { return [{ name: '第1章', url: '/c/1' }] }`
    const menus = await chapterListLegado('https://m.example/toc', makeLegadoSource(script))
    expect(menus?.[0].url).toBe('https://m.example/c/1')
  })

  it('chapterContent(chapterUrl) → raw text string; missing function → null', async () => {
    expect(await chapterContentLegado('https://m.example/c/1', makeLegadoSource(CHAPTER_SCRIPT))).toBe(
      '第一段\n第二段',
    )
    expect(await chapterContentLegado('https://m.example/c/1', makeLegadoSource('async function search(){}'))).toBeNull()
  })

  it('bookInfo(bookUrl) returns the raw BookItem object', async () => {
    const script = `async function bookInfo(bookUrl) { return { name: '书', bookUrl: bookUrl, tocUrl: bookUrl + '/toc' } }`
    const info = await bookInfoLegado('https://m.example/book/1', makeLegadoSource(script))
    expect(info).toMatchObject({ name: '书', tocUrl: 'https://m.example/book/1/toc' })
  })

  it('fetchLegadoMenus uses bookInfo(bookUrl).tocUrl then chapterList(tocUrl)', async () => {
    const script = `
      async function bookInfo(bookUrl) { return { name: '书', tocUrl: bookUrl + '/toc' } }
      async function chapterList(tocUrl) {
        if (tocUrl !== 'https://m.example/book/1/toc') return []
        return [{ name: '第1章', url: 'https://m.example/c/1' }]
      }`
    const book = { path: 'https://m.example/book/1', source: makeLegadoSource(script) }
    const menus = await fetchLegadoMenus(book)
    expect(menus).toEqual([{ name: '第1章', url: 'https://m.example/c/1', index: 0 }])
  })

  it('fetchLegadoMenus falls back to book.path when bookInfo is absent', async () => {
    const script = `async function chapterList(tocUrl) { return [{ name: '第1章', url: tocUrl + '/c/1' }] }`
    const menus = await fetchLegadoMenus({ path: 'https://m.example/book/1', source: makeLegadoSource(script) })
    expect(menus?.[0].url).toBe('https://m.example/book/1/c/1')
  })

  it('fetchLegadoChapter returns formatted {title, content} via chapterContent(chapterUrl)', async () => {
    const book = { path: 'https://m.example/book/1', source: makeLegadoSource(CHAPTER_SCRIPT) }
    const menus = await fetchLegadoMenus(book)
    const chapter = await fetchLegadoChapter(book, 1, { menus: menus! })
    expect(chapter?.title).toBe('第二章')
    expect(chapter?.content).toBe('   第一段\n   第二段\n\n')
    expect(formatLegadoContent('a\n\n b ')).toBe('   a\n   b\n\n')
  })
})

describe('Legado JS 在线阅读集成（fetchOnlineMenus / fetchOnlineChapter 分派）', () => {
  it('fetchOnlineMenus dispatches a type:"legado-js" source to chapterList', async () => {
    const script = `async function chapterList(tocUrl) { return [{ name: '第1章', url: 'https://m.example/c/1' }] }`
    const book = { path: 'https://m.example/book/1', source: makeLegadoSource(script) }
    const menus = await fetchOnlineMenus(book)
    expect(menus).toEqual([{ name: '第1章', url: 'https://m.example/c/1', index: 0 }])
  })

  it('fetchOnlineChapter dispatches a type:"legado-js" source to chapterContent', async () => {
    const script = `
      async function chapterList(tocUrl) { return [{ name: '第1章', url: 'https://m.example/c/1' }] }
      async function chapterContent(chapterUrl) { return '正文内容' }`
    const book = { path: 'https://m.example/book/1', source: makeLegadoSource(script) }
    const chapter = await fetchOnlineChapter(book, 0)
    expect(chapter?.title).toBe('第1章')
    expect(chapter?.content).toContain('正文内容')
  })
})

describe('loadLegadoSources', () => {
  const SCRIPT = `// @name 目录里的源\n// @url https://m.example/\nasync function search(k, p) { return [] }`

  it('reads .js files from a directory into type:"legado-js" sources', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'moyu-legado-'))
    try {
      writeFileSync(path.join(dir, 'mock-source.js'), SCRIPT, 'utf8')
      writeFileSync(path.join(dir, 'notes.txt'), 'not a source', 'utf8')
      const list = await loadLegadoSources({ dir })
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({
        type: 'legado-js',
        source_name: '目录里的源',
        source_url: 'https://m.example/',
        legado_js: SCRIPT,
      })
      expect(String(list[0].legado_js_path)).toContain('mock-source.js')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ignores urls/getText options: only local .js files are loaded (no remote script loading)', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'moyu-legado-'))
    try {
      const list = await loadLegadoSources({
        dir,
        urls: ['https://m.example/sources/mock.js'],
        getText: async () => SCRIPT,
      } as any)
      expect(list).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns [] for a missing dir without throwing', async () => {
    expect(await loadLegadoSources({ dir: path.join(os.tmpdir(), 'moyu-legado-definitely-missing') })).toEqual([])
  })
})

describe('normalizeLegadoBookItem', () => {
  it('returns null for entries without name or url', () => {
    const src = makeLegadoSource('')
    expect(normalizeLegadoBookItem({ name: 'A' }, src)).toBeNull()
    expect(normalizeLegadoBookItem({ url: 'u' }, src)).toBeNull()
    expect(normalizeLegadoBookItem(null, src)).toBeNull()
  })
})
