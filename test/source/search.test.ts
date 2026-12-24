import { describe, expect, it } from 'vitest'
import { absUrl, buildSearchUrl, encodeGb2312Keyword, parseSearchHtml, stripSearchUrlPrefixes } from '../../node/source/search'
import type { BookSource } from '../../src/shared/source-types'

function makeSource(over: Partial<BookSource> = {}): BookSource {
  return {
    source_name: '测试源',
    source_url: 'https://example.com/',
    search_url: 'https://example.com/s?q=###keyword###',
    search_result: { list: '.item', name: '.name', url: '.name' },
    book_menu: '.menu a',
    chapter_content: '#content',
    ...over,
  }
}

const LIST_HTML = `
<ul class="result">
  <li class="item">
    <a class="name" href="/book/1.html">斗破苍穹</a>
    <span class="author">作者：天蚕土豆</span>
    <span class="newest">2020-01-01 更新</span>
    <span class="remark">简介一</span>
    <img class="cover" src="/img/1.jpg">
  </li>
  <li class="item">
    <a class="name" href="/book/2.html">武动乾坤</a>
    <span class="author">作者：天蚕土豆 2019-05-01</span>
    <span class="newest">2020-02-02</span>
    <span class="remark">简介二</span>
    <img class="cover" src="/img/2.jpg">
  </li>
</ul>`

const FULL_RULE_SOURCE = makeSource({
  search_result: {
    list: '.result .item',
    name: '.name',
    url: '.name',
    author: '.author',
    newest: '.newest',
    remark: '.remark',
    cover: '.cover',
  },
})

describe('buildSearchUrl', () => {
  it('strips {{302}}/{{gb2312}} and percent-encodes the keyword as GB2312', () => {
    const url = buildSearchUrl('斗破苍穹', { search_url: '{{302}}{{gb2312}}http://x/s?q=###keyword###' })
    expect(url).toBe('http://x/s?q=%B6%B7%C6%C6%B2%D4%F1%B7')
    expect(url).not.toContain('{{302}}')
    expect(url).not.toContain('{{gb2312}}')
  })

  it('falls back to encodeURIComponent when no prefix is present', () => {
    const url = buildSearchUrl('斗破苍穹', { search_url: 'https://example.com/s?q=###keyword###' })
    expect(url).toBe('https://example.com/s?q=' + encodeURIComponent('斗破苍穹'))
    expect(url).toBe('https://example.com/s?q=%E6%96%97%E7%A0%B4%E8%8B%8D%E7%A9%B9')
  })

  it('handles the {{escape}} prefix with JS escape()', () => {
    const url = buildSearchUrl('斗破苍穹', { search_url: '{{escape}}http://x/s?q=###keyword###' })
    expect(url).toBe('http://x/s?q=%u6597%u7834%u82CD%u7A79')
    expect(url).not.toContain('{{escape}}')
  })

  it('strips all placeholder prefixes via stripSearchUrlPrefixes (even when several are present)', () => {
    expect(stripSearchUrlPrefixes('{{302}}{{gb2312}}{{escape}}http://x/s?q=###keyword###')).toBe('http://x/s?q=###keyword###')
    expect(buildSearchUrl('斗破苍穹', { search_url: '{{302}}{{gb2312}}{{escape}}http://x/s?q=###keyword###' })).toBe(
      'http://x/s?q=%B6%B7%C6%C6%B2%D4%F1%B7',
    )
  })

  it('replaces every ###keyword### occurrence and strips a bare {{302}}', () => {
    const url = buildSearchUrl('a b', { search_url: '{{302}}https://x/t?q=###keyword###&q2=###keyword###' })
    expect(url).toBe('https://x/t?q=a%20b&q2=a%20b')
  })

  it('ignores characters that GB2312 cannot encode (urlencode-gb2312-ignore semantics)', () => {
    expect(encodeGb2312Keyword('斗破😀苍穹')).toBe('%B6%B7%C6%C6%B2%D4%F1%B7')
    expect(buildSearchUrl('斗破😀苍穹', { search_url: '{{gb2312}}http://x/?q=###keyword###' })).toBe(
      'http://x/?q=%B6%B7%C6%C6%B2%D4%F1%B7',
    )
  })
})

describe('parseSearchHtml', () => {
  it('cuts items with the search_result list/name/url/author/newest/remark/cover rules', () => {
    const items = parseSearchHtml(LIST_HTML, FULL_RULE_SOURCE)

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: '测试源',
      name: '斗破苍穹',
      author: '天蚕土豆',
      newest: '2020-01-01 更新',
      remark: '简介一',
      url: 'https://example.com/book/1.html',
      cover: 'https://example.com/img/1.jpg',
      isAdd: false,
    })
    expect(items[0].sourceSnapshot).toBe(FULL_RULE_SOURCE)
    expect(items[1]).toMatchObject({
      name: '武动乾坤',
      author: '天蚕土豆',
      newest: '2020-02-02',
      remark: '简介二',
      url: 'https://example.com/book/2.html',
      cover: 'https://example.com/img/2.jpg',
    })
  })

  it('defaults limit to 10', () => {
    const rows = Array.from({ length: 12 }, (_, i) => `<li class="item"><a class="name" href="/b/${i}">书${i}</a></li>`).join('')
    const src = makeSource({ search_result: { list: '.item', name: '.name', url: '.name' } })

    const items = parseSearchHtml(`<ul>${rows}</ul>`, src)

    expect(items).toHaveLength(10)
    expect(items.map((i) => i.name)).toEqual(['书0', '书1', '书2', '书3', '书4', '书5', '书6', '书7', '书8', '书9'])
  })

  it('honours an explicit limit and a negative limit (reversed order)', () => {
    const rows = Array.from({ length: 6 }, (_, i) => `<li class="item"><a class="name" href="/b/${i}">书${i}</a></li>`).join('')

    const limited = parseSearchHtml(`<ul>${rows}</ul>`, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', limit: 2 },
    }))
    expect(limited.map((i) => i.name)).toEqual(['书0', '书1'])

    const reversed = parseSearchHtml(`<ul>${rows}</ul>`, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', limit: '-3' },
    }))
    expect(reversed.map((i) => i.name)).toEqual(['书5', '书4', '书3'])
  })

  it('uses url_attr when given, and defaults to href otherwise', () => {
    const html = `<ul><li class="item"><a class="name" data-url="/go/1" href="/fallback">书</a></li></ul>`
    const withAttr = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', url_attr: 'data-url' },
    }))
    expect(withAttr[0].url).toBe('https://example.com/go/1')

    const withoutAttr = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name' },
    }))
    expect(withoutAttr[0].url).toBe('https://example.com/fallback')
  })

  it('returns empty strings for missing optional fields and no cover when no cover selector', () => {
    const html = `<ul><li class="item"><a class="name" href="/b/1">书</a></li></ul>`
    const items = parseSearchHtml(html, makeSource())
    expect(items).toHaveLength(1)
    expect(items[0].author).toBe('')
    expect(items[0].newest).toBe('')
    expect(items[0].remark).toBe('')
    expect(items[0].cover).toBeUndefined()
  })

  it('skips an item without a url and returns [] when the list selector matches nothing', () => {
    const html = `<ul><li class="item"><span class="name">没链接</span></li><li class="item"><a class="name" href="/b/1">有链接</a></li></ul>`
    expect(parseSearchHtml(html, makeSource()).map((i) => i.name)).toEqual(['有链接'])
    expect(parseSearchHtml('<div>nothing</div>', makeSource())).toEqual([])
    expect(parseSearchHtml('', makeSource())).toEqual([])
  })

  it('supports cover_attr list and cover_domain, and cover_attr defaults to src', () => {
    const html = `<ul><li class="item"><a class="name" href="/b/1">书</a><img class="cover" data-src="/c.jpg"></li></ul>`
    const src = makeSource({
      search_url: 'https://example.com/s?q=###keyword###',
      search_result: {
        list: '.item', name: '.name', url: '.name', cover: '.cover',
        cover_attr: 'data-src,src', cover_domain: 'https://img.example.com/',
      },
    })
    expect(parseSearchHtml(html, src)[0].cover).toBe('https://img.example.com/c.jpg')

    const srcDefaultAttr = makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', cover: '.cover' },
    })
    const html2 = `<ul><li class="item"><a class="name" href="/b/1">书</a><img class="cover" src="/c.jpg"></li></ul>`
    expect(parseSearchHtml(html2, srcDefaultAttr)[0].cover).toBe('https://example.com/c.jpg')
  })

  it('applies url_type 2 (url_replace_rules) and url_type 3 (url_suffix)', () => {
    const html = `<ul><li class="item"><a class="name" href="/book-1.html">书</a></li></ul>`

    const replaced = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', url_type: '2', url_replace_rules: 'book%%list' },
    }))
    expect(replaced[0].url).toBe('https://example.com/list-1.html')

    const suffixed = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', url_type: '3', url_suffix: '?more=1' },
    }))
    expect(suffixed[0].url).toBe('https://example.com/book-1.html?more=1')
  })

  it('falls back to the raw url for url_type 4 (getRedirectUrl is future work)', () => {
    const html = `<ul><li class="item"><a class="name" href="/book-1.html">书</a></li></ul>`
    const items = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: '.name', url: '.name', url_type: '4', url_redirect: '.redirect' },
    }))
    expect(items).toHaveLength(1)
    expect(items[0].url).toBe('https://example.com/book-1.html')
  })

  it('skips per-item selector errors instead of throwing', () => {
    const html = `<ul><li class="item"><a class="name" href="/b/1">书1</a></li></ul>`
    const items = parseSearchHtml(html, makeSource({
      search_result: { list: '.item', name: 'div[', url: '.name' },
    }))
    expect(items).toEqual([])
    const badList = parseSearchHtml(html, makeSource({
      search_result: { list: 'div[', name: '.name', url: '.name' },
    }))
    expect(badList).toEqual([])
  })

  it('resolves protocol-relative and absolute urls with absUrl', () => {
    expect(absUrl('//cdn.example.com/a.jpg', 'https://example.com/s?q=1')).toBe('https://cdn.example.com/a.jpg')
    expect(absUrl('http://other.test/a', 'https://example.com/')).toBe('http://other.test/a')
    expect(absUrl('/a/b', 'https://example.com/s?q=1')).toBe('https://example.com/a/b')
    expect(absUrl(null, 'https://example.com/')).toBeNull()
  })
})
