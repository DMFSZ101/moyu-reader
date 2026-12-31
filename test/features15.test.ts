import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { excerptText, formatBytes, pasteExcerpt, readBrowserUrl } from '../src/main/systemAssist'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const manifest = JSON.parse(read('../plugin.json'))
const app = read('../src/main/App.vue')
const bookshelf = read('../src/main/components/Bookshelf.vue')
const importButton = read('../src/main/components/ImportButton.vue')
const sourceManager = read('../src/main/components/dialogs/SourceManagerDialog.vue')
const globalSearch = read('../src/main/components/dialogs/GlobalSearchDialog.vue')
const readerSettings = read('../src/main/components/dialogs/ReaderSettingsDialog.vue')
const shareCard = read('../src/main/components/dialogs/ShareCardDialog.vue')
const exportActions = read('../src/main/components/ExportResultActions.vue')
const maskDialog = read('../src/main/components/dialogs/MaskDialog.vue')
const legadoDialog = read('../src/main/components/dialogs/LegadoDialog.vue')
const chapterList = read('../src/main/components/dialogs/ChapterListDialog.vue')
const backupDialog = read('../src/main/components/dialogs/BackupDialog.vue')
const preload = read('../node/preload.ts')
const readerController = read('../src/main/readerController.ts')

let oldWindow: any
beforeEach(() => {
  oldWindow = (globalThis as any).window
})
afterEach(() => {
  ;(globalThis as any).window = oldWindow
})

describe('systemAssist: browser URL + paste excerpt', () => {
  it('reads current browser URL with capability detection and readable errors', async () => {
    ;(globalThis as any).window = {}
    expect(await readBrowserUrl()).toMatchObject({ ok: false })
    expect((await readBrowserUrl()).error).toContain('不支持')
    ;(globalThis as any).window = { utools: { readCurrentBrowserUrl: async () => ' https://example.test/sources.json ' } }
    expect(await readBrowserUrl()).toEqual({ ok: true, url: 'https://example.test/sources.json' })
    ;(globalThis as any).window = { utools: { readCurrentBrowserUrl: async () => '' } }
    expect((await readBrowserUrl()).error).toContain('未读取到')
    ;(globalThis as any).window = {
      utools: {
        readCurrentBrowserUrl: async () => {
          throw new Error('not browser')
        },
      },
    }
    expect((await readBrowserUrl()).error).toContain('读取浏览器当前页失败')
  })

  it('pastes short excerpts via hideMainWindowPasteText and rejects empty/too-long/false', () => {
    ;(globalThis as any).window = {}
    expect(pasteExcerpt('摘录').ok).toBe(false)
    const fn = vi.fn(() => true)
    ;(globalThis as any).window = { utools: { hideMainWindowPasteText: fn } }
    expect(pasteExcerpt('  摘录  ')).toEqual({ ok: true })
    expect(fn).toHaveBeenCalledWith('摘录')
    expect(pasteExcerpt('')).toMatchObject({ ok: false })
    expect(pasteExcerpt('字'.repeat(2001))).toMatchObject({ ok: false })
    ;(globalThis as any).window = { utools: { hideMainWindowPasteText: () => false } }
    const failed = pasteExcerpt('摘录')
    expect(failed.ok).toBe(false)
    expect(failed.error).toContain('无法粘贴到前台')
    ;(globalThis as any).window = {
      utools: {
        hideMainWindowPasteText: () => {
          throw new Error('boom')
        },
      },
    }
    expect(pasteExcerpt('摘录').ok).toBe(false)
  })

  it('builds excerpt text (book/chapter/snippet) capped at 2000 chars and formats bytes', () => {
    const t = excerptText({ bookName: '书', chapter: '第一章', snippet: '片段' })
    expect(t).toBe('《书》\n第一章\n片段')
    expect(excerptText({ snippet: 'x'.repeat(3000) })).toHaveLength(2000)
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
  })
})

describe('features15: UI / manifest / wiring contracts', () => {
  it('plugin.json adapts main window setting, adds mainPush feature and 4 read-only tools, keeps features cmds ≤5', () => {
    expect(manifest.pluginSetting).toMatchObject({ single: true, height: 640, width: 1040, autoDetach: false })
    for (const f of manifest.features) expect(f.cmds.length).toBeLessThanOrEqual(5)
    const main = manifest.features.find((f: any) => f.code === 'secret-reader')
    expect(main.cmds).toHaveLength(5)
    expect(manifest.features.find((f: any) => f.code === 'moyu-quick')).toMatchObject({ mainPush: true })
    expect(Object.keys(manifest.tools).sort()).toEqual([
      'moyu_get_bookshelf',
      'moyu_get_chapter_text',
      'moyu_get_reading_progress',
      'moyu_search_books',
    ])
    for (const t of Object.values(manifest.tools) as any[]) {
      expect(typeof t.description).toBe('string')
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
    }
  })

  it('A 存储分层：preload cache API + migration + consumers no longer write cache directly to dbStorage', () => {
    expect(preload).toContain('getPluginLocalDataPath')
    expect(preload).toContain('cacheGet')
    expect(preload).toContain('cacheClear')
    expect(app).toContain('migrateLegacyCaches')
    expect(app).toContain('applyReaderContentProtection')
    for (const f of ['batchCache.ts', 'chapters.ts', 'readerOnline.ts', 'readerAi.ts', 'dailyRecommend.ts', 'newChapterBrief.ts']) {
      const src = read(`../src/main/${f}`)
      expect(src).toContain('localCache')
    }
    expect(readerSettings).toContain('本地缓存')
    expect(readerSettings).toContain('getLocalCacheStats')
  })

  it('D/E 设置面板：AI 模型/思考/工具与后台更新/隐私区块；保存异步先申请调度', () => {
    for (const id of ['rs-aiModel', 'rs-aiThinking', 'rs-aiTools', 'rs-updateEnabled', 'rs-updateHour', 'rs-updateMinute', 'rs-cacheStats']) {
      expect(readerSettings).toContain(`id="${id}"`)
    }
    expect(readerSettings).toContain('async function saveSettings')
    expect(readerSettings).toContain('applyUpdateScheduleDraft')
    expect(readerSettings).toContain('loadAiModels')
    expect(readerSettings).toContain('clearLocalCache')
    expect(readerSettings).toContain('legadoEncryptedSupported')
    expect(readerSettings).toContain('思考模式')
    expect(readerSettings).toContain('允许 AI 在回答时查询')
    // 5 个 tab 维持不变
    expect(readerSettings).toContain('SETTINGS_TABS')
  })

  it('C 主题三态 + rail 文案；G 搜索框推送消费；书架 showUpdates / 书卡入口', () => {
    expect(app).toContain('themeLabel')
    expect(app).toContain('effectiveTheme')
    expect(app).toContain('consumePendingUpdateFocus')
    expect(app).toContain("moyu:plugin-enter")
    expect(app).toContain('ShareCardDialog')
    expect(bookshelf).toContain('hero-card-btn')
    expect(bookshelf).toContain("emit('share-card'")
    expect(bookshelf).toContain('defineExpose({ showUpdates })')
    expect(bookshelf).toContain('ExportResultActions')
  })

  it('H 导入/书源/摘录/导出动作：固定用途入口，无任意路径参数', () => {
    expect(importButton).toContain('导入当前文件夹')
    expect(importButton).toContain('pickCurrentFolderBooks')
    expect(importButton).toContain('getBookFileIcons')
    expect(importButton).toContain('import-menu')
    expect(sourceManager).toContain('读取当前浏览器页')
    expect(sourceManager).toContain('readBrowserUrl')
    expect(sourceManager).toContain('addText.value = res.url')
    expect(globalSearch).toContain('摘录到前台')
    expect(globalSearch).toContain('pasteExcerpt')
    expect(exportActions).toContain('getLastExportInfo')
    expect(exportActions).toContain('revealLastExport')
    expect(exportActions).toContain('copyLastExport')
    expect(exportActions).toContain('startDragLastExport')
    expect(exportActions).toContain('trashLastExport')
    expect(exportActions).toContain('window.confirm')
    expect(exportActions).toContain('draggable="true"')
    expect(chapterList).toContain('ExportResultActions')
    expect(backupDialog).toContain('ExportResultActions')
    expect(backupDialog).toContain('可重建缓存')
    // 固定用途方法不接受路径参数：签名里没有 path/fullPath 形参
    for (const fn of ['function revealLastExport\\s*\\(', 'function copyLastExport\\s*\\(', 'function startDragLastExport\\s*\\(', 'function trashLastExport\\s*\\(', 'function getLastExportInfo\\s*\\(']) {
      expect(preload).toMatch(new RegExp(fn + '\\s*\\)'))
    }
    expect(preload).toContain('async function pickCurrentFolderBooks(): Promise<PickLocalBooksResult>')
  })

  it('I 书卡弹窗：生成/保存/复制入口与降级提示；J 摸鱼/隐私提示与窗口内容保护', () => {
    expect(shareCard).toContain('renderShareCard')
    expect(shareCard).toContain('saveLastShareCard')
    expect(shareCard).toContain('copyLastShareCard')
    expect(shareCard).toContain('1080')
    expect(shareCard).toContain('error.value =')
    expect(shareCard).toContain('纯本地生成')
    expect(maskDialog).toContain('内容保护')
    expect(maskDialog).toContain('主窗口不在该 API 保护范围')
    expect(preload).toContain('buildShareCardSvg')
    expect(preload).toContain('utools.sharp')
    expect(app).toContain('onMaskSaved')
    expect(readerController).toContain('function applyReaderContentProtection')
    expect(readerController).toContain('setContentProtection')
    expect(legadoDialog).toContain('getLegadoConfigDetailed')
    expect(legadoDialog).toContain('secretNotice')
    expect(legadoDialog).toContain('重新输入访问令牌')
  })

  it('审核红线：新增模块无 eval / new Function / 远程脚本 / 任意路径参数导出', () => {
    for (const [name, src] of Object.entries({
      preload,
      readerSettings,
      shareCard,
      exportActions,
      importButton,
      sourceManager,
      globalSearch,
      maskDialog,
      legadoDialog,
      chapterList,
      backupDialog,
    })) {
      expect(src, name).not.toMatch(/\beval\s*\(/)
      expect(src, name).not.toMatch(/new\s+Function\s*\(/)
    }
    // 不引入商业化接入
    const all = [app, bookshelf, importButton, sourceManager, globalSearch, readerSettings, shareCard, exportActions, preload].join('\n')
    for (const banned of ['openPurchase', 'isPurchasedUser']) expect(all).not.toContain(banned)
  })
})
