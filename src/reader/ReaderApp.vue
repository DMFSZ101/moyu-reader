<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import type { MainToReaderMsg, ReaderAiAction, ReaderContentMsg } from '../shared/protocol'
import type { ReaderConfig } from '../shared/types'
import { adaptivePageCount, fixedPage } from './pagination'
import { findShortcutAction, type ShortcutAction } from './shortcuts'
import { bytesToDataUrl, clampPercent, isMousePageControlTarget, mousePageDirection, wheelPageDirection } from './interactions'
import { colorAlpha, colorToHex, fontFamilyStack } from '../main/readerSettings'
import { buildSelectionContext, normalizeSelection } from '../main/readerAi'
import { DEFAULT_CHAPTER_REGEX } from '../shared/chapterSplit'
import { getTtsStatus, setTtsStatusListener, stop as stopTts, toggleSpeak, type TtsStatus } from '../main/tts'

const HIDDEN_CLASS = 'reader-hidden'
const DEFAULT_SMALL_ICON = 'logo1.png'

let config: ReaderConfig | null = null
let bookType = ''

let bookContentEl: HTMLElement | null = null
let chapterHeadEl: HTMLElement | null = null
let percentEl: HTMLElement | null = null
let percentInputEl: HTMLInputElement | null = null
let myPicEl: HTMLElement | null = null
let tipsEl: HTMLElement | null = null
let loadingEl: HTMLElement | null = null
let ttsBtnEl: HTMLButtonElement | null = null
let ttsMenuEl: HTMLElement | null = null
let ttsMenuItemEl: HTMLButtonElement | null = null
let aiExplainBtnEl: HTMLButtonElement | null = null
let aiPanelEl: HTMLElement | null = null
let aiPanelTitleEl: HTMLElement | null = null
let aiPanelBodyEl: HTMLElement | null = null
let aiPanelCloseEl: HTMLButtonElement | null = null
let aiExplainMenuItemEl: HTMLButtonElement | null = null
let aiChapterMenuItemEl: HTMLButtonElement | null = null
let aiRecapMenuItemEl: HTMLButtonElement | null = null

let autoPageTimer: ReturnType<typeof setInterval> | null = null
let showDelayTimer: ReturnType<typeof setTimeout> | null = null
let tipTimer: ReturnType<typeof setTimeout> | null = null
let loadingTimer: ReturnType<typeof setTimeout> | null = null
let wheelUnlockTimer: ReturnType<typeof setTimeout> | null = null

let wheelUnlocked = true
let holdKeepAt = 0
let isMinimize = false
let isHidden = false
let isVisible = true
let pauseSelf = false
/** 当前页对应的章节标题（来自 content 消息）；用于把正文开头的章节行包成 .chapter-title */
let currentChapterTitle = ''
/** 当前 AI 请求 id（'' = 没有打开的 AI 面板）；回包按 id 匹配 */
let aiReqId = ''
let aiReqSeq = 0
/** 「AI 解释」小按钮对应的选区（mouseup 时记下） */
let aiPendingSelection: { text: string; context: string } | null = null
/** 右键菜单弹出那一刻的选区（点菜单项时 window.getSelection 可能已丢） */
let aiMenuSelection: { text: string; context: string } | null = null

let mouseDownPageX: number | null = null
let mouseDownPageY: number | null = null
let mouseDownScreenX: number | null = null
let mouseDownScreenY: number | null = null

function send(msg: unknown): void {
  // IPC 消息要过 structured clone（utools.sendToParent）：JSON 往返拍平成纯对象，
  // 防止 Vue 响应式代理等非普通原型对象触发 "An object could not be cloned."。
  window.bookServices?.sendMsg(JSON.parse(JSON.stringify(msg)))
}

/** 快速隐藏（isHidden）或主窗口要求不可见（!isVisible）时，正文都要套隐藏类。 */
function refreshHiddenClass(): void {
  bookContentEl?.classList.toggle(HIDDEN_CLASS, isHidden || !isVisible)
  chapterHeadEl?.classList.toggle(HIDDEN_CLASS, isHidden || !isVisible)
  ttsBtnEl?.classList.toggle('tts-hidden', isHidden || !isVisible)
  if (isHidden || !isVisible) {
    hideTtsMenu()
    hideAiExplainButton()
    closeAiPanel()
  }
}

// ---------- 配置 ----------

function applyConfig(cfg: ReaderConfig): void {
  config = cfg
  if (!bookContentEl) return
  const s = bookContentEl.style
  s.fontSize = `${cfg.fontSize}px`
  s.color = cfg.fontColor
  s.background = cfg.bgColor
  // 行高保底 1.5 倍字号：1.25 中文长段太挤；spacingY 填 1（行高 = 字号）时还会裁到字形顶部。
  s.lineHeight = cfg.spacingY ? `${Math.ceil(Math.max(cfg.spacingY, 1.5) * cfg.fontSize)}px` : ''
  // 用户没设字距（默认 0）时给一点默认字距，中文长段更松快；设了值就照用户的来。
  s.letterSpacing = cfg.spacing ? `${cfg.spacing}px` : '.01em'
  s.fontFamily = fontFamilyStack(cfg.fontFamily || 'default')
  if (chapterHeadEl) {
    chapterHeadEl.style.color = cfg.fontColor
    chapterHeadEl.style.fontFamily = fontFamilyStack(cfg.fontFamily || 'default')
    chapterHeadEl.style.fontSize = `${Math.min(Math.max(11, Math.round(cfg.fontSize * 0.7)), 14)}px`
  }
  if (ttsBtnEl) ttsBtnEl.style.color = cfg.fontColor
  applyAiPalette()
  if (percentEl) {
    percentEl.style.display = cfg.showPercent ? '' : 'none'
    percentEl.style.color = cfg.fontColor
    percentEl.style.fontSize = `${Math.max(10, Math.min(13, Math.round(cfg.fontSize * 0.6)))}px`
  }
  if (percentInputEl) percentInputEl.disabled = bookType === '在线' || bookType === '阅读'

  isMinimize = false
  isHidden = false
  pauseSelf = false
  refreshHiddenClass()
  if (myPicEl) myPicEl.style.display = 'none'

  applySmallIcon()
  setupQuickHide()
  startAutoPage()
}

function applySmallIcon(): void {
  const el = myPicEl
  if (!el) return
  el.style.backgroundImage = `url("./${DEFAULT_SMALL_ICON}")`
  const smallIcon = config?.smallIcon
  if (!smallIcon || smallIcon === DEFAULT_SMALL_ICON) return
  try {
    const u = (window as any).utools
    const data = u?.db?.getAttachment?.(smallIcon)
    const url = bytesToDataUrl(data)
    if (url) el.style.backgroundImage = `url("${url}")`
  } catch {
    // 附件读不出来就保留默认小图标
  }
}

// ---------- 分页 ----------

/** 章节标题行的匹配规则：优先使用用户配置的 chapterRegex，否则用默认规则。 */
function chapterHeadingRegex(): RegExp {
  const src = (config?.chapterRegex || '').trim() || DEFAULT_CHAPTER_REGEX
  try {
    return new RegExp(src)
  } catch {
    return new RegExp(DEFAULT_CHAPTER_REGEX)
  }
}

function isChapterHeadingLine(line: string, re: RegExp): boolean {
  const bare = line.replace(/\r$/, '').trim()
  if (!bare) return false
  if (currentChapterTitle && bare === currentChapterTitle) return true
  return re.test(bare)
}

/**
 * 把当前页文字写进 #bookContent。页面里所有「第X章 …」章节行（或当前 chapterTitle 行）
 * 都用 .chapter-title 的 span 包起来，让章节行有宋体 / 加粗 / 略大一号的层级（P0-5）。
 * 只包 span 不改文字内容 —— textContent 仍与传入 text 完全一致，分页量测也走这里，结果一致。
 */
function setBookText(text: string): void {
  const el = bookContentEl
  if (!el) return
  if (!text) {
    el.textContent = ''
    return
  }
  const re = chapterHeadingRegex()
  const lines = text.split('\n')
  if (!lines.some((line) => isChapterHeadingLine(line, re))) {
    el.textContent = text
    return
  }
  el.textContent = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (isChapterHeadingLine(line, re)) {
      const span = document.createElement('span')
      span.className = 'chapter-title'
      span.textContent = line
      el.appendChild(span)
    } else {
      el.appendChild(document.createTextNode(line))
    }
    if (i < lines.length - 1) el.appendChild(document.createTextNode('\n'))
  }
}

/** 自适应分页（pageType 1）：二分找「能放下的最长前缀」。fits(n) 单调：小 true、大 false。 */
function measurePrefix(text: string): number {
  const el = bookContentEl
  if (!el) return 0
  return adaptivePageCount(text.length, (len) => {
    setBookText(text.slice(0, len))
    return el.scrollHeight <= el.clientHeight
  })
}

/** prev：同一套量测找「能放下的最长后缀」（text 的末尾是当前阅读位置）。 */
function measureSuffix(text: string): number {
  const el = bookContentEl
  if (!el) return 0
  return adaptivePageCount(text.length, (len) => {
    setBookText(text.slice(text.length - len))
    return el.scrollHeight <= el.clientHeight
  })
}

/** 顶部章节行：`{章节标题} · {序号}/{总数}`（没有章节信息就隐藏；不再用「显示：」调试口吻）。 */
function renderChapterHead(msg: ReaderContentMsg): void {
  const el = chapterHeadEl
  if (!el) return
  const title = (msg.chapterTitle || '').trim()
  currentChapterTitle = title
  if (!title) {
    el.textContent = ''
    el.hidden = true
    return
  }
  const idx = typeof msg.chapterIndex === 'number' ? msg.chapterIndex : -1
  const count = typeof msg.chapterCount === 'number' ? msg.chapterCount : 0
  // 两级层次：标题用 .ch-title，章序 .ch-meta 更小更淡（不再用「· 1/4」和标题抢注意力）。
  el.textContent = ''
  const titleEl = document.createElement('span')
  titleEl.className = 'ch-title'
  titleEl.textContent = title
  el.appendChild(titleEl)
  if (idx >= 0 && count > 0) {
    const metaEl = document.createElement('span')
    metaEl.className = 'ch-meta'
    metaEl.textContent = `· ${idx + 1} / ${count}`
    el.appendChild(metaEl)
  }
  el.hidden = false
}

function handleContent(msg: ReaderContentMsg): void {
  stopTts()
  hideTtsMenu()
  hideAiExplainButton()
  closeAiPanel()
  renderChapterHead(msg)
  const el = bookContentEl
  if (!el) return
  const text = msg.text ?? ''
  const dir = msg.dir ?? 'next'

  if (config && config.pageType === 2) {
    const { start, end } = fixedPage(text, config.numOfPage, dir === 'prev')
    setBookText(text.slice(start, end))
    send({ kind: 'pageShown', count: end - start, dir })
  } else if (dir === 'prev') {
    const count = measureSuffix(text)
    setBookText(text.slice(text.length - count))
    send({ kind: 'pageShown', count, dir })
  } else {
    const count = measurePrefix(text)
    setBookText(text.slice(0, count))
    send({ kind: 'pageShown', count, dir })
  }

  if (percentInputEl) percentInputEl.value = String(msg.percent ?? 0)
}

// ---------- 提示 / loading ----------

function showTip(text: string, ms = 1400): void {
  if (!config || !config.showReadAlert) return
  const el = tipsEl
  if (!el) return
  el.textContent = text
  el.classList.add('show')
  if (tipTimer) clearTimeout(tipTimer)
  tipTimer = setTimeout(() => {
    el.classList.remove('show')
    tipTimer = null
  }, ms)
}

function hideTip(): void {
  if (tipTimer) {
    clearTimeout(tipTimer)
    tipTimer = null
  }
  tipsEl?.classList.remove('show')
}

function setLoading(show: boolean, text?: string): void {
  const el = loadingEl
  if (!el) return
  if (show) {
    const textEl = el.querySelector('.loading-text')
    if (textEl && text) textEl.textContent = text
    el.style.display = 'flex'
    void el.offsetHeight
    el.classList.add('show')
    if (loadingTimer) clearTimeout(loadingTimer)
    loadingTimer = setTimeout(() => setLoading(false), 8000)
  } else {
    el.classList.remove('show')
    el.style.display = 'none'
    if (loadingTimer) {
      clearTimeout(loadingTimer)
      loadingTimer = null
    }
  }
}

// ---------- 翻页 ----------

type TurnBy = 'keyboard' | 'mouse' | 'wheel' | 'auto'

function turnPage(dir: ShortcutAction, by: TurnBy): void {
  send({ kind: 'turn', dir, by })
  if (config && config.autoPage > 0 && !pauseSelf) startAutoPage()
  hideTip()
  wheelUnlocked = false
  if (wheelUnlockTimer) clearTimeout(wheelUnlockTimer)
  wheelUnlockTimer = setTimeout(() => {
    wheelUnlocked = true
    wheelUnlockTimer = null
  }, 200)
}

// ---------- 自动翻页 ----------

function stopAutoPage(): void {
  if (autoPageTimer !== null) {
    clearInterval(autoPageTimer)
    autoPageTimer = null
  }
}

function startAutoPage(): void {
  stopAutoPage()
  if (!config) return
  const seconds = Number(config.autoPage) || 0
  if (seconds <= 0 || pauseSelf || isHidden || !isVisible) return
  autoPageTimer = setInterval(() => {
    send({ kind: 'turn', dir: 'next', by: 'auto' })
  }, seconds * 1000)
}

// ---------- 键盘 ----------

function onKeydown(e: KeyboardEvent): void {
  if (!config) return
  if (e.key === 'Escape') {
    if (aiPanelEl && !aiPanelEl.hidden) {
      e.preventDefault()
      closeAiPanel()
      return
    }
    if (aiExplainBtnEl && !aiExplainBtnEl.hidden) {
      hideAiExplainButton()
      return
    }
    if (ttsMenuEl && !ttsMenuEl.hidden) {
      hideTtsMenu()
      return
    }
  }
  if (e.target === percentInputEl) return
  if (bookContentEl?.classList.contains(HIDDEN_CLASS)) return

  if (config.holdKeepPage) {
    const now = Date.now()
    if (now - holdKeepAt < 100) return
    holdKeepAt = now
  } else if (e.repeat) {
    return
  }

  const action = findShortcutAction(e, config)
  if (!action) return
  e.preventDefault()
  turnPage(action, 'keyboard')
}

// ---------- 鼠标 ----------

/** 鼠标翻页豁免区：百分比输入、TTS 按钮/菜单。点是它们不算翻页点击（否则点 TTS 会先翻页 → stopTts）。 */
function isMousePageExempt(target: EventTarget | null): boolean {
  if (isMousePageControlTarget(target, [percentEl, ttsBtnEl, ttsMenuEl, ttsMenuItemEl])) return true
  return isMousePageControlTarget(target, [
    aiExplainBtnEl,
    aiPanelEl,
    aiExplainMenuItemEl,
    aiChapterMenuItemEl,
    aiRecapMenuItemEl,
  ])
}

function onMouseDown(e: MouseEvent): void {
  if (document.activeElement === percentInputEl && !percentEl?.contains(e.target as Node)) {
    percentInputEl.blur()
  }
  if (isMousePageExempt(e.target)) return
  mouseDownPageX = e.pageX
  mouseDownPageY = e.pageY
  mouseDownScreenX = window.screenLeft
  mouseDownScreenY = window.screenTop
}

function onMouseUp(e: MouseEvent): void {
  if (!config) return
  if (isMousePageExempt(e.target)) return
  if (bookContentEl?.classList.contains(HIDDEN_CLASS)) return

  // AI 划词解释：有选区 → 在选区旁浮出「AI 解释」小按钮，这一次 mouseup 不翻页。
  if (e.button === 0) {
    const sel = readBookSelection()
    if (sel) {
      showAiExplainButton(sel)
      return
    }
    hideAiExplainButton()
  }

  if (e.button === 0 && config.isMove && mouseDownScreenX !== null && mouseDownScreenY !== null) {
    if (
      Math.abs(window.screenLeft - mouseDownScreenX) >= 2 ||
      Math.abs(window.screenTop - mouseDownScreenY) >= 2
    ) {
      return // 拖动窗口，不算点击
    }
  }
  if (e.button === 0 && mouseDownPageX !== null && mouseDownPageY !== null) {
    if (Math.abs(e.pageX - mouseDownPageX) >= 4 || Math.abs(e.pageY - mouseDownPageY) >= 4) return
  }

  const direction = mousePageDirection(config.mouseType, e.button)
  if (!direction) return
  turnPage(direction, 'mouse')
}

// ---------- 滚轮 ----------

function onWheel(e: WheelEvent): void {
  if (!config || isHidden || bookContentEl?.classList.contains(HIDDEN_CLASS)) return
  let wheelType = config.wheelType
  if (wheelType === 2 && config.keepFormat) wheelType = 1
  const direction = wheelPageDirection(wheelType, e.deltaY)
  if (!direction) return

  if (!wheelUnlocked) return
  e.preventDefault()
  turnPage(direction, 'wheel')
}

// ---------- 百分比输入 ----------

function onPercentKeydown(e: KeyboardEvent): void {
  if (e.key === '+' || e.key === '-' || e.key === 'e' || e.key === 'E') {
    e.preventDefault()
    return
  }
  if (e.key === 'Enter' && percentInputEl) {
    const value = clampPercent(percentInputEl.value)
    if (value === null) return
    percentInputEl.value = String(value)
    send({ kind: 'jump', percent: value })
    percentInputEl.blur()
    e.preventDefault()
  }
}

// ---------- 快速隐藏 / 小图标 ----------

function usePercentQuickHide(): boolean {
  if (!config || !config.isMove || config.customDrag) return false
  const u = (window as any).utools
  if (!u) return false
  try {
    if (u.isWindows?.()) return true
    if (u.isMacOS?.() && parseInt(String(u.getAppVersion?.() ?? '0'), 10) >= 8) return true
  } catch {
    // ignore
  }
  return false
}

function isCursorInWindow(e?: MouseEvent): boolean {
  if (!e) return true
  const u = (window as any).utools
  if (!u?.getCursorScreenPoint) return true
  try {
    const cursor = u.getCursorScreenPoint()
    if (!cursor) return true
    const left = window.screenLeft
    const top = window.screenTop
    const width = document.body.clientWidth || window.innerWidth
    const height = document.body.clientHeight || window.innerHeight
    return cursor.x >= left && cursor.y >= top && cursor.x <= left + width && cursor.y <= top + height
  } catch {
    return true
  }
}

function hideMain(e?: MouseEvent): void {
  if (!config || isMinimize) return
  if (e && e.currentTarget === percentEl && percentEl) {
    const rect = percentEl.getBoundingClientRect()
    if (
      e.clientX >= rect.left + 1 &&
      e.clientY >= rect.top + 1 &&
      e.clientX < rect.right - 1 &&
      e.clientY < rect.bottom - 1
    ) {
      return
    }
  }

  if (showDelayTimer) {
    clearTimeout(showDelayTimer)
    showDelayTimer = null
  }
  bookContentEl?.classList.add(HIDDEN_CLASS)

  const h = config.hideType
  if (!config.showPercent && h === 2) {
    if (percentEl) percentEl.style.display = ''
  } else if (config.showPercent && (h === 1 || h === 3 || h === 4 || h === 5)) {
    if (h === 3 || h === 5) {
      if (percentEl) percentEl.style.display = 'none'
    } else percentEl?.classList.add(HIDDEN_CLASS)
  }

  if (h === 3 || h === 5) {
    if (myPicEl) myPicEl.style.display = 'block'
    isMinimize = true
    send({ kind: 'minimize' })
  }
  stopAutoPage()
  isHidden = true
  refreshHiddenClass()
}

function showMain(e?: MouseEvent, fromTimer = false): void {
  if (!config) return
  // 只监听百分比时，文档 mouseenter 不算「恢复」（小图标状态除外），避免文字区随便动一下就恢复。
  if (
    e &&
    e.currentTarget === document &&
    e.type === 'mouseenter' &&
    usePercentQuickHide() &&
    !isMinimize
  ) {
    return
  }
  const h = config.hideType
  if (!fromTimer && h !== 4 && h !== 5 && config.intoDelay > 0) {
    if (showDelayTimer) clearTimeout(showDelayTimer)
    showDelayTimer = setTimeout(() => {
      showDelayTimer = null
      showMain(e, true)
    }, config.intoDelay * 1000)
    return
  }
  if (!isCursorInWindow(e)) return

  isHidden = false
  refreshHiddenClass()
  if (config.showPercent && (h === 1 || h === 3 || h === 4 || h === 5)) {
    if (h === 3 || h === 5) {
      if (percentEl) percentEl.style.display = ''
    } else percentEl?.classList.remove(HIDDEN_CLASS)
  }
  if (!config.showPercent && h === 2) {
    if (percentEl) percentEl.style.display = 'none'
  }
  if ((h === 3 || h === 5) && isMinimize) {
    if (myPicEl) myPicEl.style.display = 'none'
    send({ kind: 'recovery' })
    isMinimize = false
  }
  if (!pauseSelf) startAutoPage()
}

function onDocumentMouseLeave(e: Event): void {
  hideMain(e as MouseEvent)
}

function onDocumentMouseEnter(e: Event): void {
  showMain(e as MouseEvent)
}

function onDocumentDblClick(e: Event): void {
  showMain(e as MouseEvent)
}

function clearQuickHideListeners(): void {
  for (const target of [document, percentEl]) {
    if (!target) continue
    target.removeEventListener('mouseleave', onDocumentMouseLeave)
    target.removeEventListener('mouseenter', onDocumentMouseEnter)
    target.removeEventListener('dblclick', onDocumentDblClick)
  }
}

function setupQuickHide(): void {
  clearQuickHideListeners()
  if (!config || config.hideType === 0) return

  const quick = usePercentQuickHide()
  const target: EventTarget = quick && percentEl ? percentEl : document
  target.addEventListener('mouseleave', onDocumentMouseLeave)
  if (config.hideType === 4 || config.hideType === 5) {
    document.addEventListener('dblclick', onDocumentDblClick)
  } else {
    target.addEventListener('mouseenter', onDocumentMouseEnter)
    if (quick) document.addEventListener('mouseenter', onDocumentMouseEnter)
  }
}

// ---------- TTS 朗读 ----------

function renderTtsButton(status: TtsStatus): void {
  const el = ttsBtnEl
  if (!el) return
  el.textContent = status === 'speaking' ? '⏸' : status === 'paused' ? '▶' : '🔊'
  const label = status === 'speaking' ? '暂停 TTS 朗读' : status === 'paused' ? '继续 TTS 朗读' : 'TTS 朗读'
  el.title = label
  el.setAttribute('aria-label', label)
  el.classList.toggle('on', status !== 'idle')
  updateTtsMenuItem(status)
}

function updateTtsMenuItem(status: TtsStatus = getTtsStatus()): void {
  if (!ttsMenuItemEl) return
  ttsMenuItemEl.textContent =
    status === 'speaking' ? '暂停 TTS 朗读' : status === 'paused' ? '继续 TTS 朗读' : 'TTS 朗读'
}

/** 朗读当前页全文（bookContent 的 textContent 就是当前页的文字）。 */
function togglePageTts(): void {
  toggleSpeak(bookContentEl?.textContent ?? '', config?.ttsRate)
}

function hideTtsMenu(): void {
  if (ttsMenuEl) ttsMenuEl.hidden = true
}

function onTtsMenuClick(e: MouseEvent): void {
  e.stopPropagation()
  hideTtsMenu()
  togglePageTts()
}

/** 当前页右键菜单：→ TTS 朗读（右键用于翻页时不抢右键）。 */
function onContextMenu(e: MouseEvent): void {
  if (!config) return
  if (bookContentEl?.classList.contains(HIDDEN_CLASS)) return
  if (mousePageDirection(config.mouseType, 2)) return
  if (isMousePageExempt(e.target)) return
  e.preventDefault()
  const el = ttsMenuEl
  if (!el) return
  const sel = readBookSelection()
  aiMenuSelection = sel ? { text: sel.text, context: sel.context } : null
  el.hidden = false
  updateTtsMenuItem()
  updateAiMenuItems()
  const w = el.offsetWidth || 160
  const h = el.offsetHeight || 120
  el.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - w - 4))}px`
  el.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - h - 4))}px`
}

function onDocumentClick(e: MouseEvent): void {
  if (ttsMenuEl && !ttsMenuEl.contains(e.target as Node)) hideTtsMenu()
  if (aiExplainBtnEl && !aiExplainBtnEl.contains(e.target as Node)) hideAiExplainButton()
}

// ---------- AI 划词解释 / 本章速览 / 前情提要 ----------

interface BookSelection {
  text: string
  context: string
  rect: DOMRect | null
}

/** 当前 #bookContent 里的选区（不在正文里的选区忽略）。 */
function readBookSelection(): BookSelection | null {
  const el = bookContentEl
  if (!el) return null
  const sel = window.getSelection?.()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const raw = sel.toString()
  if (!raw.trim()) return null
  const range = sel.getRangeAt(0)
  if (!range || !el.contains(range.commonAncestorContainer)) return null
  const text = normalizeSelection(raw)
  if (!text) return null
  const r = range.getBoundingClientRect()
  return {
    text,
    context: buildSelectionContext(el.textContent ?? '', raw),
    rect: r && (r.width > 0 || r.height > 0) ? r : null,
  }
}

/** 在选区旁浮出「AI 解释」小按钮（贴近选区，不超出小窗口）。 */
function showAiExplainButton(sel: BookSelection): void {
  const btn = aiExplainBtnEl
  if (!btn) return
  aiPendingSelection = { text: sel.text, context: sel.context }
  btn.hidden = false
  const bw = btn.offsetWidth || 68
  const bh = btn.offsetHeight || 24
  let x = sel.rect ? sel.rect.left + sel.rect.width / 2 - bw / 2 : window.innerWidth / 2 - bw / 2
  let y = sel.rect ? sel.rect.bottom + 6 : window.innerHeight / 2
  x = Math.max(4, Math.min(x, window.innerWidth - bw - 4))
  if (y + bh + 4 > window.innerHeight) y = sel.rect ? sel.rect.top - bh - 6 : window.innerHeight - bh - 4
  y = Math.max(4, Math.min(y, window.innerHeight - bh - 4))
  btn.style.left = `${Math.round(x)}px`
  btn.style.top = `${Math.round(y)}px`
}

function hideAiExplainButton(): void {
  if (aiExplainBtnEl) aiExplainBtnEl.hidden = true
  aiPendingSelection = null
}

function aiPanelTitleFor(action: ReaderAiAction): string {
  if (action === 'chapterSummary') {
    const t = currentChapterTitle.trim()
    return t ? `本章速览 · ${t}` : '本章速览'
  }
  return action === 'recap' ? '前情提要' : 'AI 解释'
}

/** 右键菜单里的「本章速览 · 第1章…」标签（章节标题过长时截短，别撑破小窗口）。 */
function updateAiMenuItems(): void {
  if (!aiChapterMenuItemEl) return
  const t = currentChapterTitle.trim()
  const short = t.length > 18 ? `${t.slice(0, 17)}…` : t
  aiChapterMenuItemEl.textContent = t ? `本章速览 · ${short}` : '本章速览'
}

/** 面板 / 按钮跟阅读器同色（bgColor / fontColor）；alpha 抬到 0.92 保证可读。 */
function applyAiPalette(): void {
  let bg = 'rgba(255,255,255,0.96)'
  let fg = '#1c1a15'
  let family = fontFamilyStack('default')
  if (config) {
    const hex = colorToHex(config.bgColor)
    const r = parseInt(hex.slice(1, 3), 16)
    const g = parseInt(hex.slice(3, 5), 16)
    const b = parseInt(hex.slice(5, 7), 16)
    const alpha = Math.max(0.92, Math.min(1, colorAlpha(config.bgColor)))
    bg = `rgba(${r}, ${g}, ${b}, ${alpha})`
    fg = config.fontColor || fg
    family = fontFamilyStack(config.fontFamily || 'default')
  }
  if (aiPanelEl) {
    aiPanelEl.style.background = bg
    aiPanelEl.style.color = fg
    aiPanelEl.style.fontFamily = family
  }
  if (aiExplainBtnEl) {
    aiExplainBtnEl.style.background = bg
    aiExplainBtnEl.style.color = fg
    aiExplainBtnEl.style.fontFamily = family
  }
}

function setAiPanelText(text: string, isError = false): void {
  if (!aiPanelBodyEl) return
  aiPanelBodyEl.textContent = text
  aiPanelBodyEl.classList.toggle('ai-error', isError)
  aiPanelBodyEl.classList.remove('ai-loading')
}

function openAiPanel(action: ReaderAiAction): void {
  if (!aiPanelEl) return
  const title = aiPanelTitleFor(action)
  if (aiPanelTitleEl) aiPanelTitleEl.textContent = title
  aiPanelEl.setAttribute('aria-label', title)
  setAiPanelText('正在思考…')
  aiPanelBodyEl?.classList.add('ai-loading')
  aiPanelEl.hidden = false
  applyAiPalette()
}

function closeAiPanel(sendCancel = true): void {
  const id = aiReqId
  aiReqId = ''
  if (sendCancel && id) send({ kind: 'aiCancel', id })
  if (aiPanelEl) aiPanelEl.hidden = true
  if (aiPanelBodyEl) {
    aiPanelBodyEl.textContent = ''
    aiPanelBodyEl.classList.remove('ai-loading', 'ai-error')
  }
  if (aiPanelTitleEl) aiPanelTitleEl.textContent = 'AI 解释'
}

function showAiNotice(title: string, text: string): void {
  if (!aiPanelEl) return
  if (aiReqId) {
    send({ kind: 'aiCancel', id: aiReqId })
    aiReqId = ''
  }
  if (aiPanelTitleEl) aiPanelTitleEl.textContent = title
  aiPanelEl.setAttribute('aria-label', title)
  setAiPanelText(text, true)
  aiPanelEl.hidden = false
  applyAiPalette()
}

function startAiRequest(action: ReaderAiAction, selection?: string, context?: string): void {
  const id = `ai-${Date.now().toString(36)}-${++aiReqSeq}`
  if (aiReqId) send({ kind: 'aiCancel', id: aiReqId })
  aiReqId = id
  openAiPanel(action)
  send({ kind: 'aiRequest', id, action, selection, context, chapterTitle: currentChapterTitle })
}

function onAiExplainBtnClick(e: MouseEvent): void {
  e.stopPropagation()
  const sel = aiPendingSelection
  hideAiExplainButton()
  if (!sel) return
  startAiRequest('explain', sel.text, sel.context)
}

function onAiExplainMenuItemClick(e: MouseEvent): void {
  e.stopPropagation()
  hideTtsMenu()
  const sel = aiMenuSelection
  aiMenuSelection = null
  if (!sel) {
    showAiNotice('AI 解释', '请先选择要解释的文字')
    return
  }
  startAiRequest('explain', sel.text, sel.context)
}

function onAiChapterMenuItemClick(e: MouseEvent): void {
  e.stopPropagation()
  hideTtsMenu()
  startAiRequest('chapterSummary')
}

function onAiRecapMenuItemClick(e: MouseEvent): void {
  e.stopPropagation()
  hideTtsMenu()
  startAiRequest('recap')
}

function onAiPanelCloseClick(e: MouseEvent): void {
  e.stopPropagation()
  closeAiPanel()
}

// ---------- 消息 ----------

function handleMessage(msg: MainToReaderMsg): void {
  if (!msg || typeof msg !== 'object') return
  if (msg.kind === 'init') {
    bookType = msg.bookType ?? ''
    applyConfig(msg.config)
  } else if (msg.kind === 'content') {
    handleContent(msg)
  } else if (msg.kind === 'visible') {
    isVisible = msg.visible
    refreshHiddenClass()
    if (msg.visible) startAutoPage()
    else stopAutoPage()
  } else if (msg.kind === 'autoPage') {
    if (msg.on) {
      pauseSelf = false
      startAutoPage()
      showTip('自动翻页已恢复', 1400)
    } else {
      pauseSelf = true
      stopAutoPage()
      showTip('自动翻页已暂停', 1400)
    }
  } else if (msg.kind === 'tip') {
    showTip(msg.text, msg.ms ?? 1400)
  } else if (msg.kind === 'loading') {
    setLoading(msg.show, msg.text)
  } else if (msg.kind === 'move') {
    if (config) config.isMove = msg.isMove
  } else if (msg.kind === 'percent') {
    if (percentInputEl) percentInputEl.value = String(msg.percent ?? 0)
  } else if (msg.kind === 'aiStream') {
    if (msg.id === aiReqId) setAiPanelText(msg.text)
  } else if (msg.kind === 'aiResult') {
    if (msg.id !== aiReqId) return
    if (msg.ok) {
      setAiPanelText(msg.text ?? '')
    } else {
      const fallback: Record<string, string> = {
        disabled: 'AI 功能未开启：阅读设置 → AI 功能',
        unsupported: '当前 uTools 不支持 AI',
        empty: '请先选择要解释的文字',
        'no-session': '没有打开的书',
      }
      const text = msg.message || fallback[msg.error ?? ''] || 'AI 调用失败，请稍后再试'
      setAiPanelText(text, true)
      showTip(text, 2400)
    }
  }
}

function cleanup(): void {
  stopAutoPage()
  clearQuickHideListeners()
  if (showDelayTimer) clearTimeout(showDelayTimer)
  if (tipTimer) clearTimeout(tipTimer)
  if (loadingTimer) clearTimeout(loadingTimer)
  if (wheelUnlockTimer) clearTimeout(wheelUnlockTimer)
  stopTts()
  setTtsStatusListener(null)
  hideTtsMenu()
  hideAiExplainButton()
  closeAiPanel()
}

onMounted(() => {
  bookContentEl = document.getElementById('bookContent')
  chapterHeadEl = document.getElementById('chapterHead')
  percentEl = document.getElementById('percent')
  percentInputEl = document.querySelector<HTMLInputElement>('#percent input')
  myPicEl = document.getElementById('myPic')
  tipsEl = document.getElementById('tips')
  loadingEl = document.getElementById('loading')
  ttsBtnEl = document.getElementById('ttsBtn') as HTMLButtonElement | null
  ttsMenuEl = document.getElementById('ttsMenu')
  ttsMenuItemEl = document.getElementById('ttsMenuItem') as HTMLButtonElement | null
  aiExplainBtnEl = document.getElementById('aiExplainBtn') as HTMLButtonElement | null
  aiPanelEl = document.getElementById('aiPanel')
  aiPanelTitleEl = document.getElementById('aiPanelTitle')
  aiPanelBodyEl = document.getElementById('aiPanelBody')
  aiPanelCloseEl = document.getElementById('aiPanelClose') as HTMLButtonElement | null
  aiExplainMenuItemEl = document.getElementById('aiExplainMenuItem') as HTMLButtonElement | null
  aiChapterMenuItemEl = document.getElementById('aiChapterMenuItem') as HTMLButtonElement | null
  aiRecapMenuItemEl = document.getElementById('aiRecapMenuItem') as HTMLButtonElement | null

  document.addEventListener('keydown', onKeydown)
  document.addEventListener('mousedown', onMouseDown)
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('wheel', onWheel, { passive: false })
  document.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('click', onDocumentClick)
  percentInputEl?.addEventListener('keydown', onPercentKeydown)
  ttsBtnEl?.addEventListener('click', togglePageTts)
  ttsMenuItemEl?.addEventListener('click', onTtsMenuClick)
  aiExplainBtnEl?.addEventListener('click', onAiExplainBtnClick)
  aiExplainMenuItemEl?.addEventListener('click', onAiExplainMenuItemClick)
  aiChapterMenuItemEl?.addEventListener('click', onAiChapterMenuItemClick)
  aiRecapMenuItemEl?.addEventListener('click', onAiRecapMenuItemClick)
  aiPanelCloseEl?.addEventListener('click', onAiPanelCloseClick)
  setTtsStatusListener(renderTtsButton)
  renderTtsButton(getTtsStatus())
  applyAiPalette()

  // file:// smoke 没有 preload（window.bookServices 不存在）时，靠模板里的 .sr-only 墨玉 锚点过检。
  window.bookServices?.receiveMsg((msg: MainToReaderMsg) => handleMessage(msg))
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mousedown', onMouseDown)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('wheel', onWheel)
  document.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('click', onDocumentClick)
  percentInputEl?.removeEventListener('keydown', onPercentKeydown)
  ttsBtnEl?.removeEventListener('click', togglePageTts)
  ttsMenuItemEl?.removeEventListener('click', onTtsMenuClick)
  aiExplainBtnEl?.removeEventListener('click', onAiExplainBtnClick)
  aiExplainMenuItemEl?.removeEventListener('click', onAiExplainMenuItemClick)
  aiChapterMenuItemEl?.removeEventListener('click', onAiChapterMenuItemClick)
  aiRecapMenuItemEl?.removeEventListener('click', onAiRecapMenuItemClick)
  aiPanelCloseEl?.removeEventListener('click', onAiPanelCloseClick)
  cleanup()
})
</script>

<template>
  <div class="sr-only">墨玉</div>
  <div id="chapterHead" hidden></div>
  <div id="bookContent"></div>
  <div id="myPic"></div>
  <div id="percent"><input type="number" step="0.01" aria-label="阅读进度百分比" />%</div>
  <div id="tips"></div>
  <div id="loading"><div class="loading-text">加载中</div></div>
  <button id="ttsBtn" type="button" title="TTS 朗读" aria-label="TTS 朗读">🔊</button>
  <div id="ttsMenu" class="tts-menu" role="menu" aria-label="当前页菜单" hidden>
    <button id="ttsMenuItem" type="button" role="menuitem">TTS 朗读</button>
    <div class="ai-menu-sep" role="separator"></div>
    <button id="aiExplainMenuItem" type="button" role="menuitem">AI 解释</button>
    <button id="aiChapterMenuItem" type="button" role="menuitem">本章速览</button>
    <button id="aiRecapMenuItem" type="button" role="menuitem">前情提要</button>
  </div>
  <button id="aiExplainBtn" class="ai-explain-btn" type="button" hidden>AI 解释</button>
  <div id="aiPanel" class="ai-panel" role="dialog" aria-label="AI 解释" hidden>
    <div class="ai-panel-head">
      <span id="aiPanelTitle" class="ai-panel-title">AI 解释</span>
      <button id="aiPanelClose" class="ai-panel-close" type="button" aria-label="关闭 AI 面板">×</button>
    </div>
    <div id="aiPanelBody" class="ai-panel-body" aria-live="polite"></div>
  </div>
</template>
