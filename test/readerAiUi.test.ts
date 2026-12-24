import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const readerApp = readFileSync(new URL('../src/reader/ReaderApp.vue', import.meta.url), 'utf8')
const readerCss = readFileSync(new URL('../src/reader/reader.css', import.meta.url), 'utf8')
const protocol = readFileSync(new URL('../src/shared/protocol.ts', import.meta.url), 'utf8')
const settingsDialog = readFileSync(
  new URL('../src/main/components/dialogs/ReaderSettingsDialog.vue', import.meta.url),
  'utf8',
)

describe('reader AI UI: protocol + DOM anchors', () => {
  it('protocol has aiRequest / aiCancel / aiStream / aiResult and both unions include them', () => {
    expect(protocol).toContain("kind: 'aiRequest'")
    expect(protocol).toContain("kind: 'aiCancel'")
    expect(protocol).toContain("kind: 'aiStream'")
    expect(protocol).toContain("kind: 'aiResult'")
    expect(protocol).toContain('ReaderAiRequestMsg')
    expect(protocol).toContain('ReaderAiResultMsg')
  })

  it('reader has the selection button, panel, close button and 3 AI menu items', () => {
    expect(readerApp).toContain('id="aiExplainBtn"')
    expect(readerApp).toContain('>AI 解释</button>')
    expect(readerApp).toContain('id="aiPanel"')
    expect(readerApp).toContain('id="aiPanelTitle"')
    expect(readerApp).toContain('id="aiPanelBody"')
    expect(readerApp).toContain('id="aiPanelClose"')
    expect(readerApp).toContain('id="aiExplainMenuItem"')
    expect(readerApp).toContain('id="aiChapterMenuItem"')
    expect(readerApp).toContain('id="aiRecapMenuItem"')
    expect(readerApp).toContain('本章速览')
    expect(readerApp).toContain('前情提要')
  })

  it('reader handles mouseup selection, Esc close, and sends aiRequest / aiCancel over bookServices', () => {
    expect(readerApp).toContain('window.getSelection')
    expect(readerApp).toContain("e.key === 'Escape'")
    expect(readerApp).toContain("kind: 'aiRequest'")
    expect(readerApp).toContain("kind: 'aiCancel'")
    expect(readerApp).toContain("msg.kind === 'aiStream'")
    expect(readerApp).toContain("msg.kind === 'aiResult'")
    expect(readerApp).toContain('readBookSelection()')
  })

  it('AI panel/button CSS: ai- class prefix, same-color inline palette, hidden-scrollbar scrollable body', () => {
    expect(readerCss).toContain('.ai-explain-btn')
    expect(readerCss).toContain('.ai-panel')
    expect(readerCss).toContain('.ai-panel-body')
    expect(readerCss).toContain('user-select: text')
    expect(readerCss).toContain('overflow-y:auto')
    expect(readerCss).toContain('scrollbar-width:none')
    expect(readerApp).toContain('config.bgColor')
    expect(readerApp).toContain('config.fontColor')
  })
})

describe('ReaderSettingsDialog: 第 5 个 AI 功能 tab', () => {
  it('has the AI tab panel with enable switch, 发送书名 toggle and privacy text', () => {
    expect(settingsDialog).toContain('aria-label="AI 功能"')
    expect(settingsDialog).toContain('id="rs-aiEnabled"')
    expect(settingsDialog).toContain('启用 AI 功能')
    expect(settingsDialog).toContain('id="rs-aiSendBookTitle"')
    expect(settingsDialog).toContain('发送书名')
    expect(settingsDialog).toContain('使用会将选中文本 / 当前章节发送给 uTools AI')
    expect(settingsDialog).toContain('saveAiSettings')
    expect(settingsDialog).toContain('readAiSettings')
  })
})
