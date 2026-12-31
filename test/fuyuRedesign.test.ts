import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 墨玉阅读 1.4.0「浮玉」UI 改版回归（计划 v2 §8 / 审查报告 S11）。
 *
 * 本仓库没有 jsdom / @vue/test-utils，UI 回归沿用「读源码静态断言」风格；
 * 真正的视图切换状态保留（书架不卸载）由 scripts/capture-fuyu.mjs 的 CDP 行为断言覆盖。
 * 这里只锁契约级类名 / 文案 / tokens / 事件绑定，不锁具体像素与色值。
 */

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

const app = read('../src/main/App.vue')
const header = read('../src/main/components/Header.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const bookCard = read('../src/main/components/BookCard.vue')
const statsDialog = read('../src/main/components/dialogs/StatsDialog.vue')
const sourceDialog = read('../src/main/components/dialogs/SourceManagerDialog.vue')
const settingsDialog = read('../src/main/components/dialogs/ReaderSettingsDialog.vue')
const tokens = read('../src/main/tokens.css')
const mainTs = read('../src/main/main.ts')

const stripCssComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取 CSS 选择器对应的规则体（平衡花括号；先去掉注释，避免注释里的同名选择器干扰） */
function ruleBody(css: string, selector: string): string {
  const clean = stripCssComments(css)
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(escaped + '\\s*\\{').exec(clean)
  if (!m) return ''
  const open = clean.indexOf('{', m.index)
  let depth = 0
  for (let i = open; i < clean.length; i++) {
    if (clean[i] === '{') depth++
    else if (clean[i] === '}') {
      depth--
      if (depth === 0) return clean.slice(open + 1, i)
    }
  }
  return ''
}

/** class 属性里是否包含完整 token（避免 hero-cover 命中 hero） */
function hasClassToken(src: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`class="(?:[^"]*\\s)?${escaped}(?:\\s[^"]*)?"`).test(src)
}

/** 取 class 里含完整 token 的起始标签（用于检查该元素上的 v-if 等绑定） */
function tagWithClassToken(src: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`<[a-zA-Z][\\w-]*\\b[^>]*class="(?:[^"]*\\s)?${escaped}(?:\\s[^"]*)?"[^>]*>`)
  return re.exec(src)?.[0] ?? ''
}

describe('浮玉 1.4.0: App 外壳 — rail 三视图与常驻挂载', () => {
  it('rail 有 书架/统计/书源 三个 data-view 按钮，带可访问名称与 active 态', () => {
    const labels: Record<string, string> = { shelf: '书架', stats: '统计', sources: '书源' }
    for (const [view, label] of Object.entries(labels)) {
      const tag = (app.match(new RegExp(`<(?:button|a)\\b[^>]*data-view="${view}"[^>]*>`)) ?? [''])[0]
      expect(tag, `data-view="${view}" button`).not.toBe('')
      // 可访问名称：aria-label / title，或按钮内有对应可见文案
      const hasName =
        new RegExp(`(?:aria-label|title)="${label}"`).test(tag) ||
        new RegExp(`>\\s*${label}\\s*<`).test(app)
      expect(hasName, `accessible name for ${view} = ${label}`).toBe(true)
    }
    expect(app).toMatch(/class="[^"]*\brail\b[^"]*"/)
    // 激活态：按钮上按当前 view 给 active / aria-current / aria-pressed 语义
    expect(app).toMatch(/data-view="shelf"[\s\S]{0,240}?view\s*===\s*'shelf'|view\s*===\s*'shelf'[\s\S]{0,200}?data-view="shelf"/)
  })

  it('三视图用 v-show 常驻：书架不因切视图卸载，严禁 Bookshelf v-if="view === \'shelf\'"', () => {
    expect(app).toMatch(/v-show="view\s*===\s*'shelf'"/)
    expect(app).toMatch(/v-show="view\s*===\s*'stats'"/)
    expect(app).toMatch(/v-show="view\s*===\s*'sources'"/)

    const bookshelfTag = app.match(/<Bookshelf\b[^>]*>/)?.[0] ?? ''
    expect(bookshelfTag).not.toBe('')
    expect(bookshelfTag).not.toMatch(/v-if="view\s*===\s*'shelf'"/)
    expect(app).not.toMatch(/<Bookshelf\b[^>]*\bv-if="view\s*===\s*'shelf'"/)
  })

  it('旧的 sourceManagerOpen / statsOpen 弹窗状态已从 App 移除', () => {
    expect(app).not.toContain('sourceManagerOpen')
    expect(app).not.toContain('statsOpen')
  })

  it('统计/书源以 embedded 视图挂载，关闭时回到书架', () => {
    expect(app).toMatch(/<StatsDialog\b[^>]*\bembedded\b/)
    expect(app).toMatch(/<SourceManagerDialog\b[^>]*\bembedded\b/)
    expect(app).toMatch(/<StatsDialog\b[^>]*@close="view\s*=\s*'shelf'"/)
    expect(app).toMatch(/<SourceManagerDialog\b[^>]*@close="view\s*=\s*'shelf'"/)
  })

  it('三处书源入口都落到 view = \'sources\'，统计入口落到 view = \'stats\'', () => {
    expect(app.match(/view(?:\.value)?\s*=\s*['"]sources['"]/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(app).toMatch(/@sources="[^"]*view\s*=\s*'sources'/)
    // 每日推荐弹窗的 @open-sources 内联表达式必须改到 view='sources'（M1：否则 tsc 报未定义）
    expect(app).toMatch(/@open-sources="[^"]*view\s*=\s*'sources'/)
    expect(app).toMatch(/@stats="[^"]*view\s*=\s*'stats'/)
    // 在线搜书弹窗的「书源管理」入口走 openSourcesFromSearch()
    expect(app).toMatch(/function openSourcesFromSearch\(\)[\s\S]{0,400}?view(?:\.value)?\s*=\s*['"]sources['"]/)
  })
})

describe('浮玉 1.4.0: topbar 搜索 / 导入 / 主题 / 诊断锚点', () => {
  it('搜索框在 topbar：aria-label、placeholder、v-model shelfQuery、Enter 跨书搜索、Ctrl/Cmd+K 聚焦', () => {
    expect(app).toContain('aria-label="搜索书架"')
    expect(app).toContain('placeholder="搜索书名、作者或分类"')
    expect(app).toContain('v-model="shelfQuery"')
    expect(app).toMatch(/openGlobalSearch\([^)]*shelfQuery/)
    expect(app).toMatch(/(?:ctrlKey|metaKey)[\s\S]{0,140}?(?:['"]k['"]|['"]K['"]|KeyK)/)
  })

  it('ImportButton 在 topbar，导入完成后 @imported="reload"', () => {
    expect(app).toContain('ImportButton')
    expect(app).toMatch(/<ImportButton\b[^>]*@imported="reload"/)
  })

  it('主题：ui/theme 持久化、dataset.theme 应用、rail 深浅外观按钮（aria-pressed）', () => {
    expect(app).toContain('ui/theme')
    expect(app).toMatch(/dataset\.theme\s*=/)
    expect(app).toMatch(/\btheme\s*=\s*ref\b/)
    expect(app).toContain('aria-pressed')
    expect(app).toMatch(/(?::aria-label="themeLabel"|aria-label="[^"]*(?:深浅|主题|外观)[^"]*")/)
    expect(app).toContain('themeLabel')
  })

  it('备份恢复后重放主题（S8）', () => {
    const start = app.indexOf('function onBackupImported')
    expect(start).toBeGreaterThan(-1)
    const body = app.slice(start, start + 600)
    expect(body).toMatch(/theme|applyTheme|readTheme/)
  })

  it('main.ts 在挂载前同步把 ui/theme 应用到 dataset.theme（深色首帧不闪白）', () => {
    expect(mainTs).toContain('ui/theme')
    expect(mainTs).toContain('dataset.theme')
    const themeAt = mainTs.indexOf('dataset.theme')
    const mountAt = mainTs.indexOf('createApp(App).mount')
    expect(themeAt).toBeGreaterThan(-1)
    expect(mountAt).toBeGreaterThan(-1)
    expect(themeAt).toBeLessThan(mountAt)
  })

  it('preload / runtime 诊断条保留', () => {
    expect(app).toContain('id="preload-diag"')
    expect(app).toContain('runtime-diag')
  })

  it('sr-only 墨玉 仍是模板首节点（smoke 隐藏锚点依赖）', () => {
    const start = app.indexOf('<template>')
    const end = app.indexOf('</template>')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const tpl = app.slice(start + '<template>'.length, end)
    const first = tpl.replace(/<!--[\s\S]*?-->/g, '').trimStart()
    expect(first.startsWith('<div class="sr-only">墨玉</div>')).toBe(true)
  })

  it('Header 仍只含品牌（无搜索 / i-more / top-actions）', () => {
    expect(header).toContain('app-header')
    expect(header).toContain('brand-name')
    expect(header).not.toContain('placeholder="搜索书名、作者或分类"')
    expect(header).not.toContain('i-more')
    expect(header).not.toContain('top-actions')
  })
})

describe('浮玉 1.4.0: tokens.css 玻璃材质与唯一暗色块', () => {
  it('新增玻璃 / 玻璃描边 / 玻璃阴影 / 卡片阴影 / 弹簧 tokens', () => {
    for (const name of ['--glass', '--glass-2', '--glass-border', '--shadow-glass', '--shadow-card', '--spring']) {
      expect(tokens, name).toMatch(new RegExp(name.replace(/-/g, '\\-') + '\\s*:'))
    }
  })

  it('只有唯一一个 [data-theme="dark"] 块（不叠第二套 dark 值）', () => {
    const clean = stripCssComments(tokens)
    const darkSelectors = clean.match(/\[data-theme=["']dark["']\]/g) ?? []
    expect(darkSelectors).toHaveLength(1)
    expect(clean).not.toMatch(/\.dark\s*\{/)
  })

  it('dark 块覆盖功能色 / 玉色 / 纸色 / 玻璃等关键变量（M5 清单）', () => {
    const dark = ruleBody(tokens, '[data-theme="dark"]')
    expect(dark).not.toBe('')
    const required = [
      '--success-50',
      '--success-600',
      '--accent-600',
      '--jade-400',
      '--jade-800',
      '--paper-0',
      '--paper-400',
      '--text-4',
      '--hairline',
      '--glass',
      '--glass-2',
      '--shadow-glass',
    ]
    for (const name of required) {
      expect(dark, `dark override ${name}`).toMatch(new RegExp(name.replace(/-/g, '\\-') + '\\s*:'))
    }
  })

  it('M6：既有 --r-sm/md/lg/xl 值保持不动，浮玉圆角另起 --r-fuyu-* 系列', () => {
    const root = ruleBody(tokens, ':root')
    expect(root).not.toBe('')
    for (const [name, value] of [
      ['--r-sm', '8px'],
      ['--r-md', '12px'],
      ['--r-lg', '16px'],
      ['--r-xl', '20px'],
    ] as const) {
      expect(root, `${name} keeps ${value}`).toMatch(
        new RegExp(name.replace(/-/g, '\\-') + '\\s*:\\s*' + value + '\\s*[;}]'),
      )
    }
    for (const name of ['--r-fuyu-sm', '--r-fuyu-md', '--r-fuyu-lg', '--r-fuyu-xl']) {
      expect(root, `new token ${name}`).toMatch(new RegExp(name.replace(/-/g, '\\-') + '\\s*:'))
    }
  })
})

describe('浮玉 1.4.0: Bookshelf 工具行与既有入口保留', () => {
  it('工具行保留 tool-panel / toolbar-line / action-row / 在线搜书 / 分类 / 排序 / 视图切换', () => {
    expect(bookshelf).toContain('class="tool-panel"')
    expect(bookshelf).toContain('class="toolbar-line"')
    expect(bookshelf).toContain('class="action-row"')
    expect(bookshelf).toContain('在线搜书')
    expect(bookshelf).toContain('class="menu cat-menu"')
    expect(bookshelf).toContain('view-switch')
    expect(bookshelf).toContain('列表视图')
    expect(bookshelf).toContain('网格视图')
    expect(bookshelf).toContain('i-sort')
  })

  it('今日 N′ 与更多菜单的 8 个既有 emit 全部保留', () => {
    expect(bookshelf).toContain('今日')
    expect(bookshelf).toContain('todayMinutes')
    for (const ev of [
      "emit('sources')",
      "emit('legado')",
      "emit('stats')",
      "emit('settings')",
      "emit('backup')",
      "emit('global-search'",
      "emit('mask')",
      "emit('close-reader')",
    ]) {
      expect(bookshelf, ev).toContain(ev)
    }
  })

  it('每行本数 4–8 滑块仍在更多菜单（menu-setting / ms-scale / range / min max step）', () => {
    expect(bookshelf).toContain('每行本数')
    expect(bookshelf).toContain('menu-setting')
    expect(bookshelf).toContain('ms-scale')
    expect(bookshelf).toContain('@input="onColumnsInput"')
    expect(bookshelf).toContain('type="range"')
    expect(bookshelf).toMatch(/min="4"[\s\S]*max="8"[\s\S]*step="1"/)
  })

  it('本地搜索框与 ImportButton 已从 Bookshelf 移除（上移 App topbar）', () => {
    expect(bookshelf).not.toContain('aria-label="搜索书架"')
    expect(bookshelf).not.toContain('placeholder="搜索书名、作者或分类"')
    expect(bookshelf).not.toContain('ImportButton')
  })
})

describe('浮玉 1.4.0: Bookshelf 每日推荐 / 更新 / 计数 / 空态 / 批量 / 帮助', () => {
  it('每日推荐仍在书架头部（head-daily / i-sparkle / daily-recommend）', () => {
    expect(bookshelf).toContain('每日推荐')
    expect(bookshelf).toContain('head-daily')
    expect(bookshelf).toContain('i-sparkle')
    expect(bookshelf).toContain('daily-recommend')
  })

  it('有更新筛选与启动更新条标记保留；更新条在更新行可见时去重', () => {
    expect(bookshelf).toContain('upd-filter')
    expect(bookshelf).toContain('有更新 ({{ updatedCount }})')
    expect(bookshelf).toContain('update-notice')
    expect(bookshelf).toContain('本书有更新')

    const noticeTag = tagWithClassToken(bookshelf, 'update-notice')
    expect(noticeTag).not.toBe('')
    expect(noticeTag).toMatch(/v-if="[^"]*(?:!updatedCount|updatedCount\s*===\s*0|!updatedBooks\.length|!hasUpdated)/)
  })

  it('书架计数原文与三种空态文案保留（含清空搜索 / 去在线搜书找找 / 这个分类下还没有书）', () => {
    expect(bookshelf).toContain('显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本')
    expect(bookshelf).toContain('没有找到匹配的书')
    expect(bookshelf).toContain('清空搜索')
    expect(bookshelf).toContain('去在线搜书找找')
    expect(bookshelf).toContain('这个分类下还没有书')
    expect(bookshelf).toContain('class="es-ico"')
    expect(bookshelf).toContain('class="empty-actions"')
  })

  it('多选模式与批量分类 / 批量删除 / 批量导出保留', () => {
    expect(bookshelf).toContain('多选')
    expect(bookshelf).toContain('批量分类')
    expect(bookshelf).toContain('批量删除')
    expect(bookshelf).toContain('批量导出')
    expect(bookshelf).toContain('selbar')
  })

  it('帮助与反馈 / 忽略文件名单两个小弹窗原样保留', () => {
    expect(bookshelf).toContain('帮助与反馈')
    expect(bookshelf).toContain('忽略文件名单')
    expect(bookshelf).toContain('feedback-link')
    expect(bookshelf).toContain('copyFeedbackTemplate')
  })
})

describe('浮玉 1.4.0: Bookshelf hero 继续阅读与「有更新」横向卡片', () => {
  it('hero：hero / hero-cover / hero-go / continueBook / bookLastReadAt，emit open continueBook', () => {
    expect(hasClassToken(bookshelf, 'hero')).toBe(true)
    expect(hasClassToken(bookshelf, 'hero-cover')).toBe(true)
    expect(hasClassToken(bookshelf, 'hero-go')).toBe(true)
    expect(bookshelf).toContain('continueBook')
    expect(bookshelf).toContain('bookLastReadAt')
    expect(bookshelf).toContain('继续阅读')
    expect(bookshelf).toContain('开始阅读')
    expect(bookshelf).toMatch(/emit\('open',\s*continueBook(?:\.value)?\)/)
  })

  it('有更新横向小卡 up-card + 看新章（不复用 BookCard）', () => {
    expect(hasClassToken(bookshelf, 'up-card')).toBe(true)
    expect(bookshelf).toContain('看新章')
    // 更新行容器（实现用 updates-area；计划里举例 updates-row，两者均表示同一结构）
    expect(bookshelf).toMatch(/class="(?:[^"]*\s)?updates-(?:row|area)(?:\s[^"]*)?"/)
  })
})

describe('浮玉 1.4.0: BookCard 既有交互钩子与封面调色板', () => {
  it('保留 list 行字段 / 最近阅读 / 继续阅读 / 新章速览 / 更新徽标 / 关注更新 / 封面标题盒', () => {
    for (const marker of [
      'list-progress',
      'list-last',
      'row-actions',
      'row-action',
      'row-more',
      '最近阅读',
      '继续阅读',
      'bookChapterLabel',
      'relativeReadLabel',
      'new-chapter-brief',
      'update-badge',
      'update-chip',
      '关注更新',
      'cover-title-box',
    ]) {
      expect(bookCard, marker).toContain(marker)
    }
  })

  it('封面仍锁 3:4（aspect-ratio），8 套调色板 ≥ 24 个 hex', () => {
    expect(bookCard).toMatch(/aspect-ratio:\s*3\s*\/\s*4/)
    expect((bookCard.match(/'#[0-9A-Fa-f]{6}'/g) ?? []).length).toBeGreaterThanOrEqual(24)
  })
})

describe('浮玉 1.4.0: StatsDialog / SourceManagerDialog embedded 外壳', () => {
  for (const [name, src] of [
    ['StatsDialog', statsDialog],
    ['SourceManagerDialog', sourceDialog],
  ] as const) {
    it(`${name} 支持 embedded prop、条件 class、条件 aria-modal 与 .mask.embedded 静态定位`, () => {
      expect(src, 'embedded prop').toMatch(/defineProps<\{[^}]*\bembedded\??\s*:\s*boolean\b/)
      const maskTag = (src.match(/<(?:div|section)\b[^>]*class="mask"[^>]*>/) ?? [''])[0]
      expect(maskTag).not.toBe('')
      expect(maskTag).toMatch(/:class="[^"]*\bembedded\b[^"]*"/)
      expect(src).toMatch(/:aria-modal="[^"]*\bembedded\b[^"]*"/)
      const embeddedRule = ruleBody(src, '.mask.embedded')
      expect(embeddedRule).not.toBe('')
      expect(embeddedRule).toContain('position: static')
    })

    it(`${name} embedded 时 Esc 与遮罩点击都不关闭（onKeydown / onMaskMousedown 守卫）`, () => {
      // 监听仍注册，但 embedded 下 onKeydown 先早退
      expect(src).toMatch(/function onKeydown\([^)]*\)[^{]*\{[\s\S]{0,200}?if\s*\(\s*props\.embedded\s*\)\s*return/)
      // 遮罩点击：仅非 embedded 才关闭（embedded 由头部关闭按钮 / rail 切换）
      expect(src).toMatch(/function onMaskMousedown\(\)[^{]*\{[\s\S]{0,160}?if\s*\(\s*!props\.embedded\s*\)/)
      expect(src).toContain('@mousedown.self="onMaskMousedown"')
    })
  }

  it('SourceManagerDialog 保留清空书源 / 脚本确认 / 安全说明 / 全部测速恰好一次', () => {
    expect(sourceDialog).toContain('清空书源')
    expect(sourceDialog).toContain('我已阅读并同意，启用书源')
    expect(sourceDialog).toContain('safety-note')
    expect(sourceDialog.match(/全部测速/g)?.length).toBe(1)
  })
})

describe('浮玉 1.4.0: ReaderSettingsDialog 右侧玻璃 inspector', () => {
  it('.mask 右对齐、.dialog 玻璃面板，保留 .body 的 padding 18px 24px 68px', () => {
    const mask = ruleBody(settingsDialog, '.mask')
    expect(mask).toContain('justify-content: flex-end')
    const dialog = ruleBody(settingsDialog, '.dialog')
    expect(dialog).toMatch(/width:\s*min\(/)
    expect(dialog).toContain('var(--glass-2)')
    expect(dialog).toContain('backdrop-filter')
    expect(settingsDialog).toContain('padding: 18px 24px 68px')
  })

  it('.appearance 改单列（不再固定 270px 两列）、.preview-col 静态、tabs/foot 可换行', () => {
    const appearance = ruleBody(settingsDialog, '.appearance')
    expect(appearance).toContain('grid-template-columns')
    expect(appearance).not.toContain('270px')
    const cols = appearance.match(/grid-template-columns:\s*([^;]+);/)?.[1]?.trim() ?? ''
    expect(cols).toMatch(/^(?:minmax\(0,\s*1fr\)|1fr)$/)

    const preview = ruleBody(settingsDialog, '.preview-col')
    expect(preview).toContain('position: static')

    expect(ruleBody(settingsDialog, '.foot')).toMatch(/flex-wrap:\s*wrap/)
    expect(ruleBody(settingsDialog, '.tabs')).toContain('flex-wrap')
  })
})
