import { describe, it, expect } from 'vitest'
import type { HttpGetOptions, HttpResponse } from '../node/source/http'
import {
  appendLegadoAccessToken,
  buildLegadoBookshelfUrl,
  buildLegadoChapterListUrl,
  buildLegadoContentUrl,
  buildLegadoDeleteBookUrl,
  buildLegadoSaveProgressUrl,
  buildLegadoSaveProgressBody,
  convertLegadoBooks,
  convertLegadoChapters,
  legadoDeleteBook,
  legadoGetBookContent,
  legadoGetBookshelf,
  legadoGetBookshelfResult,
  legadoGetChapterList,
  legadoSaveBookProgress,
  normalizeLegadoBaseUrl,
} from '../node/legado'

type Get = (url: string, options?: HttpGetOptions) => Promise<HttpResponse>

function okJson(body: unknown): HttpResponse {
  return { ok: true, status: 200, text: JSON.stringify(body), finalUrl: '' }
}

const CFG1 = { type: 1 as const, accessToken: '', url: 'http://127.0.0.1:9999' }
const CFG2 = { type: 2 as const, accessToken: 'tok', url: 'http://127.0.0.1:9999/' }

describe('Legado URL building (report-online.md §3.2)', () => {
  it('normalizeLegadoBaseUrl appends the trailing slash exactly once', () => {
    expect(normalizeLegadoBaseUrl('http://a:1')).toBe('http://a:1/')
    expect(normalizeLegadoBaseUrl('http://a:1/')).toBe('http://a:1/')
    expect(normalizeLegadoBaseUrl('  http://a:1  ')).toBe('http://a:1/')
    expect(normalizeLegadoBaseUrl('')).toBe('')
  })

  it('getBookshelf: type 1 no token, type 2 appends raw ?accessToken=', () => {
    expect(buildLegadoBookshelfUrl(CFG1)).toBe('http://127.0.0.1:9999/getBookshelf')
    expect(buildLegadoBookshelfUrl(CFG2)).toBe('http://127.0.0.1:9999/getBookshelf?accessToken=tok')
  })

  it('getChapterList?url=<encoded bookUrl> and &accessToken= for type 2', () => {
    const bookUrl = 'https://example.com/book/1?a=1&b=2'
    expect(buildLegadoChapterListUrl(CFG1, bookUrl)).toBe(
      'http://127.0.0.1:9999/getChapterList?url=' + encodeURIComponent(bookUrl),
    )
    expect(buildLegadoChapterListUrl(CFG2, bookUrl)).toBe(
      'http://127.0.0.1:9999/getChapterList?url=' + encodeURIComponent(bookUrl) + '&accessToken=tok',
    )
  })

  it('getBookContent?url=&index= + type 2 token', () => {
    const bookUrl = 'https://example.com/book/1'
    expect(buildLegadoContentUrl(CFG1, bookUrl, 3)).toBe(
      'http://127.0.0.1:9999/getBookContent?url=' + encodeURIComponent(bookUrl) + '&index=3',
    )
    expect(buildLegadoContentUrl(CFG2, bookUrl, 3)).toBe(
      'http://127.0.0.1:9999/getBookContent?url=' + encodeURIComponent(bookUrl) + '&index=3&accessToken=tok',
    )
  })

  it('saveBookProgress / deleteBook URLs only get the token for type 2', () => {
    expect(buildLegadoSaveProgressUrl(CFG1)).toBe('http://127.0.0.1:9999/saveBookProgress')
    expect(buildLegadoSaveProgressUrl(CFG2)).toBe('http://127.0.0.1:9999/saveBookProgress?accessToken=tok')
    expect(buildLegadoDeleteBookUrl(CFG1)).toBe('http://127.0.0.1:9999/deleteBook')
    expect(buildLegadoDeleteBookUrl(CFG2)).toBe('http://127.0.0.1:9999/deleteBook?accessToken=tok')
  })

  it('accessToken is appended raw (not URL-encoded) and uses & when a query already exists', () => {
    expect(appendLegadoAccessToken('http://a/getChapterList?url=x', CFG2)).toBe(
      'http://a/getChapterList?url=x&accessToken=tok',
    )
    expect(appendLegadoAccessToken('http://a/getBookshelf', CFG2)).toBe('http://a/getBookshelf?accessToken=tok')
    expect(appendLegadoAccessToken('http://a/getBookshelf', CFG1)).toBe('http://a/getBookshelf')

    const weird = { type: 2 as const, accessToken: 'a b+c', url: 'http://a' }
    expect(appendLegadoAccessToken('http://a/getBookshelf', weird)).toBe('http://a/getBookshelf?accessToken=a b+c')
  })
})

describe('convertLegadoBooks / convertLegadoChapters', () => {
  const raw = [
    {
      name: '书一',
      bookUrl: 'https://x/book1',
      coverUrl: '/covers/1.jpg',
      author: '作者甲',
      durChapterIndex: 2,
      durChapterPos: 33,
      totalChapterNum: 100,
      durChapterTime: 1700000000000,
    },
  ]

  it('maps getBookshelf data to the app shelf shape (checked:false)', () => {
    expect(convertLegadoBooks(raw, 1, 'http://h/')).toEqual([
      {
        name: '书一',
        url: 'https://x/book1',
        cover: '/covers/1.jpg',
        author: '作者甲',
        progress: 2,
        chapterProgress: 33,
        chapterCount: 100,
        updateTime: 1700000000000,
        checked: false,
      },
    ])
  })

  it('type 2 resolves relative coverUrl against the base url', () => {
    const out = convertLegadoBooks(raw, 2, 'http://h/')
    expect(out?.[0].cover).toBe('http://h/covers/1.jpg')
  })

  it('returns null for missing/invalid data', () => {
    expect(convertLegadoBooks(null, 1, '')).toBeNull()
    expect(convertLegadoBooks({} as any, 1, '')).toBeNull()
    expect(convertLegadoChapters(null)).toBeNull()
  })

  it('maps getChapterList data: name=title, url=String(index), index=order', () => {
    const data = [
      { title: '第一章', index: 0 },
      { title: '第二章', index: 1 },
      { title: '第三章', index: 7 },
    ]
    expect(convertLegadoChapters(data)).toEqual([
      { name: '第一章', url: '0', index: 0 },
      { name: '第二章', url: '1', index: 1 },
      { name: '第三章', url: '7', index: 2 },
    ])
  })
})

describe('legadoGetBookshelf', () => {
  it('requests getBookshelf and returns converted books', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({
        isSuccess: true,
        data: [
          {
            name: '书一',
            bookUrl: 'https://x/book1',
            coverUrl: '',
            author: '甲',
            durChapterIndex: 1,
            durChapterPos: 2,
            totalChapterNum: 9,
            durChapterTime: 1,
          },
        ],
      })
    }
    const out = await legadoGetBookshelf(CFG2, { get })
    expect(calls[0].url).toBe('http://127.0.0.1:9999/getBookshelf?accessToken=tok')
    expect(calls[0].options?.method).toBe('GET')
    expect(calls[0].options?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(out?.[0]).toMatchObject({ name: '书一', url: 'https://x/book1', progress: 1, chapterCount: 9 })
  })

  it('returns null on isSuccess:false / HTTP failure / bad JSON, and exposes error in result', async () => {
    const failGet: Get = async () => okJson({ isSuccess: false, errorMsg: '请先登录' })
    expect(await legadoGetBookshelf(CFG1, { get: failGet })).toBeNull()
    expect(await legadoGetBookshelfResult(CFG1, { get: failGet })).toEqual({ ok: false, error: '请先登录' })

    const httpFail: Get = async () => ({ ok: false, status: 500, text: '', finalUrl: '' })
    expect(await legadoGetBookshelf(CFG1, { get: httpFail })).toBeNull()

    const badJson: Get = async () => ({ ok: true, status: 200, text: 'not json', finalUrl: '' })
    expect(await legadoGetBookshelf(CFG1, { get: badJson })).toBeNull()
  })

  it('returns null without a url (no request)', async () => {
    let called = false
    await legadoGetBookshelf({ type: 1, accessToken: '', url: '' }, { get: async () => { called = true; return okJson({}) } })
    expect(called).toBe(false)
  })
})

describe('legadoGetChapterList', () => {
  it('requests getChapterList?url= and converts titles/indexes', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({ isSuccess: true, data: [{ title: '第一章', index: 0 }, { title: '第二章', index: 1 }] })
    }
    const out = await legadoGetChapterList(CFG2, 'https://x/book1', { get })
    expect(calls[0].url).toBe(
      'http://127.0.0.1:9999/getChapterList?url=' + encodeURIComponent('https://x/book1') + '&accessToken=tok',
    )
    expect(out).toEqual([
      { name: '第一章', url: '0', index: 0 },
      { name: '第二章', url: '1', index: 1 },
    ])
  })

  it('returns null on failure', async () => {
    const get: Get = async () => okJson({ isSuccess: false })
    expect(await legadoGetChapterList(CFG1, 'u', { get })).toBeNull()
  })
})

describe('legadoGetBookContent', () => {
  it('returns parseChapterContent-formatted text for type 1', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({ isSuccess: true, data: '第一段\n\n第二段' })
    }
    const out = await legadoGetBookContent(CFG1, 'https://x/book1', 2, { get })
    expect(calls[0].url).toBe(
      'http://127.0.0.1:9999/getBookContent?url=' + encodeURIComponent('https://x/book1') + '&index=2',
    )
    expect(out).toBe('   第一段\n   第二段\n\n')
  })

  it('type 2 .epub: data is an HTML url, fetch it with accessToken and take <body> text', async () => {
    const calls: string[] = []
    const get: Get = async (url) => {
      calls.push(url)
      if (url.includes('getBookContent')) {
        return okJson({ isSuccess: true, data: '/html/1.html' })
      }
      return { ok: true, status: 200, text: '<html><body><p>第一段</p><p>第二段</p></body></html>', finalUrl: url }
    }
    const out = await legadoGetBookContent(CFG2, 'https://x/book.epub', 0, { get })
    expect(calls[1]).toBe('http://127.0.0.1:9999/html/1.html?accessToken=tok')
    expect(out).toContain('第一段')
    expect(out).toContain('第二段')
  })

  it('returns null when the API fails', async () => {
    const get: Get = async () => okJson({ isSuccess: false })
    expect(await legadoGetBookContent(CFG1, 'u', 0, { get })).toBeNull()
  })
})

describe('legadoSaveBookProgress', () => {
  it('type 1 POSTs the original 6-field body (durChapterTime = now)', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({ isSuccess: true })
    }
    const book = { name: '书一', author: '甲', path: 'https://x/book1', progress: 2, chapterProgress: 33 }
    expect(await legadoSaveBookProgress(CFG1, book, '第二章', { get })).toBe(true)

    expect(calls[0].url).toBe('http://127.0.0.1:9999/saveBookProgress')
    expect(calls[0].options?.method).toBe('POST')
    expect(calls[0].options?.headers).toEqual({ 'Content-Type': 'application/json' })
    const body = JSON.parse(String(calls[0].options?.body))
    expect(body).toMatchObject({
      name: '书一',
      author: '甲',
      durChapterIndex: 2,
      durChapterPos: 33,
      durChapterTitle: '第二章',
    })
    expect(typeof body.durChapterTime).toBe('number')
  })

  it('type 2 POSTs {url, index} and appends ?accessToken=', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({ isSuccess: true })
    }
    const book = { name: '书一', author: '甲', path: 'https://x/book1', progress: 4, chapterProgress: 5 }
    expect(await legadoSaveBookProgress(CFG2, book, 'x', { get })).toBe(true)
    expect(calls[0].url).toBe('http://127.0.0.1:9999/saveBookProgress?accessToken=tok')
    expect(JSON.parse(String(calls[0].options?.body))).toEqual({ url: 'https://x/book1', index: 4 })
  })

  it('returns false on isSuccess:false', async () => {
    const get: Get = async () => okJson({ isSuccess: false })
    expect(await legadoSaveBookProgress(CFG1, { path: 'u', progress: 0 }, undefined, { get })).toBe(false)
  })

  it('buildLegadoSaveProgressBody defaults missing fields without crashing', () => {
    expect(buildLegadoSaveProgressBody(CFG1, {}, undefined)).toMatchObject({
      name: '',
      author: '',
      durChapterIndex: 0,
      durChapterPos: 0,
      durChapterTitle: '',
    })
  })
})

describe('legadoDeleteBook', () => {
  it('POSTs {bookUrl} to deleteBook and returns isSuccess', async () => {
    const calls: Array<{ url: string; options?: HttpGetOptions }> = []
    const get: Get = async (url, options) => {
      calls.push({ url, options })
      return okJson({ isSuccess: true })
    }
    expect(await legadoDeleteBook(CFG2, 'https://x/book1', { get })).toBe(true)
    expect(calls[0].url).toBe('http://127.0.0.1:9999/deleteBook?accessToken=tok')
    expect(calls[0].options?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].options?.body))).toEqual({ bookUrl: 'https://x/book1' })
  })

  it('returns false on failure', async () => {
    const get: Get = async () => ({ ok: false, status: 404, text: '', finalUrl: '' })
    expect(await legadoDeleteBook(CFG1, 'u', { get })).toBe(false)
  })
})
