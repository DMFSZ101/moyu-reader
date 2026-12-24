import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { aggregateStats, emptyReadingStats, isTransientBookId } from '../src/main/stats'
import {
  BG_COLOR_PRESETS,
  colorDisplayName,
  recordShortcutFromEvent,
  shortcutKeycaps,
  shortcutToString,
} from '../src/main/readerSettings'
import { hostOfUrl } from '../src/main/sourceStore'
import { parseShortcut } from '../src/reader/shortcuts'

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12)
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

const statsDialog = read('../src/main/components/dialogs/StatsDialog.vue')
const onlineDialog = read('../src/main/components/dialogs/OnlineSearchDialog.vue')
const sourceDialog = read('../src/main/components/dialogs/SourceManagerDialog.vue')
const settingsDialog = read('../src/main/components/dialogs/ReaderSettingsDialog.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')

describe('design review round 2: stats data trust', () => {
  it('filters _tmp_* books out of the ranking and flags empty summaries', () => {
    expect(isTransientBookId('_tmp_signatures')).toBe(true)
    expect(isTransientBookId('b1')).toBe(false)

    const rec = {
      days: {
        '2026-12-16': { ms: 60000, chars: 0, books: { _tmp_signatures: 60000, b1: 60000 } },
      },
      streak: 1,
      bookNames: { _tmp_signatures: '_tmp_signatures', b1: '甲' },
    }
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.topBooks.map((b) => b.id)).toEqual(['b1'])
    expect(s.topBooks[0].name).toBe('甲')
    expect(s.hasData).toBe(true)
    expect(aggregateStats(emptyReadingStats(), 7, at(2026, 12, 16)).hasData).toBe(false)
  })

  it('uses null percent when the denominator is 0 (UI shows —, not 100%)', () => {
    const rec = {
      days: { '2026-12-16': { ms: 0, chars: 0, books: { b1: 60000 } } },
      streak: 0,
      bookNames: { b1: '甲' },
    }
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.topBooks[0].percent).toBeNull()
  })

  it('filters transient book NAME too (numeric id + bookNames=_tmp_* from old stats)', () => {
    const rec = {
      days: { '2026-12-16': { ms: 12000, chars: 100, books: { '1723521272073': 6000, b1: 6000 } } },
      streak: 1,
      bookNames: { '1723521272073': '_tmp_signatures', b1: '甲' },
    }
    const s = aggregateStats(rec, 7, at(2026, 12, 16))
    expect(s.topBooks.map((b) => b.name)).toEqual(['甲'])
  })

  it('home 今日 N′ and the stats dialog both derive from getStats', () => {
    expect(bookshelf).toContain('getStats()')
    expect(statsDialog).toContain('getStats(range.value)')
    expect(statsDialog).toContain('percentText(b.percent)')
  })
})

describe('design review round 2: stats dialog empty states', () => {
  it('has a whole-dialog empty state and a chart empty state', () => {
    expect(statsDialog).toContain('summary.hasData')
    expect(statsDialog).toContain('去读一本书，这里就有数据了')
    expect(statsDialog).toContain('class="empty-state"')
    expect(statsDialog).toContain('class="chart-empty"')
    expect(statsDialog).toContain('chartHasData()')
  })

  it('drops the duplicate helper lines on the four stat cards', () => {
    expect(statsDialog).not.toContain('今日已读 {{ todayChars() }} 字')
    expect(statsDialog).not.toContain('每天读一点，连续不断')
    expect(statsDialog).not.toContain('近 {{ range }} 天合计')
  })
})

describe('design review round 2: online search dialog', () => {
  it('result card is two lines (name+author / one-line remark)', () => {
    expect(onlineDialog).toContain('class="rt-top"')
    expect(onlineDialog).toContain('class="rt-author"')
    expect(onlineDialog).toContain('class="rt-remark"')
    expect(onlineDialog).not.toContain('作者：{{ item.author')
  })

  it('uses a lightweight plus icon add button (one primary per view)', () => {
    expect(onlineDialog).toContain('class="add-btn"')
    expect(onlineDialog).toContain('add-label')
    expect(onlineDialog).not.toContain('class="btn primary sm"')
    expect(onlineDialog.match(/btn primary/g)?.length).toBe(1)
  })

  it('keeps hot keywords to 4 + 更多', () => {
    expect(onlineDialog).toContain('HOT_KEYWORDS_MORE')
    expect(onlineDialog).toContain('hot-more')
    expect(onlineDialog).toContain('visibleHotKeywords')
  })
})

describe('design review round 2: source manager dialog', () => {
  it('hostOfUrl strips the path for table display', () => {
    expect(hostOfUrl('https://www.tadu.com/book/123.html?x=1')).toBe('www.tadu.com')
    expect(hostOfUrl('https://example.com:8080/a')).toBe('example.com:8080')
    expect(hostOfUrl('')).toBe('')
  })

  it('shows only the host, with the full URL in title', () => {
    expect(sourceDialog).toContain('hostOfUrl')
    expect(sourceDialog).toContain('urlLabel(s)')
    expect(sourceDialog).toContain(':title="urlTitle(s)"')
    expect(sourceDialog).not.toContain('{{ s.source_url || s.legado_js_path')
  })

  it('folds the Node safety warning into a closed 安全说明 and adds an untested guide', () => {
    expect(sourceDialog).toContain('<details class="safety-note">')
    expect(sourceDialog).toContain('安全说明')
    expect(sourceDialog).not.toContain('⚠')
    expect(sourceDialog).toContain('v-if="allUntested"')
    expect(sourceDialog).toContain('书源还没测过')
  })

  it('replaces the API badge raw text with a tooltip and line icon for 测速', () => {
    expect(sourceDialog).toContain('title="API 书源：通过接口直接返回结构化数据"')
    expect(sourceDialog).toContain('<Icon name="i-zap" :size="12" aria-hidden="true" />测速')
    expect(sourceDialog).toContain('.st-ok')
    expect(sourceDialog).toContain('var(--success-50)')
  })
})

describe('design review round 2: reader settings helper logic', () => {
  it('colorDisplayName resolves semantic names from rgba values', () => {
    expect(colorDisplayName('rgba(30, 41, 59, 1)', BG_COLOR_PRESETS)).toBe('深色')
    expect(colorDisplayName('#1e293b', BG_COLOR_PRESETS)).toBe('深色')
    expect(colorDisplayName('rgba(1, 2, 3, 1)', BG_COLOR_PRESETS)).toBe('自定义')
  })

  it('shortcutKeycaps turns config strings into keycap tokens', () => {
    expect(shortcutKeycaps('Control+[')).toEqual(['Ctrl', '['])
    expect(shortcutKeycaps('ArrowLeft')).toEqual(['←'])
    expect(shortcutKeycaps('Control+Shift+ArrowRight')).toEqual(['Ctrl', 'Shift', '→'])
    expect(shortcutKeycaps('')).toEqual([])
  })

  it('recordShortcutFromEvent serializes keyboard events back to config strings', () => {
    expect(recordShortcutFromEvent({ key: 'ArrowLeft' })).toBe('ArrowLeft')
    expect(recordShortcutFromEvent({ key: '[', ctrlKey: true })).toBe('Control+[')
    expect(recordShortcutFromEvent({ key: 'Control', ctrlKey: true })).toBeNull()
    const parsed = parseShortcut('Control+Shift+ArrowRight')!
    expect(shortcutToString(parsed)).toBe('Control+Shift+ArrowRight')
  })
})

describe('design review round 2: reader settings dialog screens', () => {
  it('replaces raw rgba with semantic names + picker and tucks raw values in collapsed 高级', () => {
    expect(settingsDialog).toContain('colorDisplayName')
    expect(settingsDialog).toContain('bgColorName')
    expect(settingsDialog).toContain('<details class="adv-box">')
    expect(settingsDialog).toContain('背景色值')
    expect(settingsDialog).toContain('{{ bgColorName }}')
    expect(settingsDialog).not.toContain(':title="`${preset.name} ${preset.value}`"')
  })

  it('turns the 8 shortcut inputs into recordable keycaps', () => {
    expect(settingsDialog).toContain('shortcutKeycaps')
    expect(settingsDialog).toContain('recordingShortcut')
    expect(settingsDialog).toContain('recordShortcutFromEvent')
    expect(settingsDialog).not.toContain('快捷键写法如 Control+[')
    expect(settingsDialog).toContain('点一下键帽')
  })

  it('fixes the clipped footer by padding the scroll body', () => {
    expect(settingsDialog).toContain('padding: 18px 24px 68px')
    expect(settingsDialog).toContain('scroll-padding-bottom')
    expect(settingsDialog).toContain('鼠标与滚轮')
  })

  it('shows a small icon thumbnail + 更换 instead of the raw file name input', () => {
    expect(settingsDialog).toContain('class="icon-thumb"')
    expect(settingsDialog).toContain('smallIconSrc')
    expect(settingsDialog).toContain('type="file"')
    expect(settingsDialog).toContain('更换')
    expect(settingsDialog).toContain('useDefaultSmallIcon')
  })

  it('groups the window checkboxes by meaning and tucks 章节正则 into collapsed 高级', () => {
    expect(settingsDialog).toContain('class="check-group"')
    expect(settingsDialog).toContain('窗口行为')
    expect(settingsDialog).toContain('class="reopen-tag"')
    const advBoxCount = settingsDialog.match(/<details class="adv-box"/g)?.length ?? 0
    expect(advBoxCount).toBe(2)
  })
})
