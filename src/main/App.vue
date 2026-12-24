<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { Book } from '../shared/types'
import { listBooks } from './storage'
import { onReaderProgressChanged, onReaderToast, openBook, reopenAt, closeReader } from './readerController'
import Header from './components/Header.vue'
import Bookshelf from './components/Bookshelf.vue'
import EmptyState from './components/EmptyState.vue'
import ReaderSettingsDialog from './components/dialogs/ReaderSettingsDialog.vue'
import ChapterListDialog from './components/dialogs/ChapterListDialog.vue'
import SourceManagerDialog from './components/dialogs/SourceManagerDialog.vue'
import OnlineSearchDialog from './components/dialogs/OnlineSearchDialog.vue'
import DailyRecommendDialog from './components/dialogs/DailyRecommendDialog.vue'
import NewChapterBriefDialog from './components/dialogs/NewChapterBriefDialog.vue'
import SourceSwitchDialog from './components/dialogs/SourceSwitchDialog.vue'
import LegadoDialog from './components/dialogs/LegadoDialog.vue'
import StatsDialog from './components/dialogs/StatsDialog.vue'
import BackupDialog from './components/dialogs/BackupDialog.vue'
import GlobalSearchDialog from './components/dialogs/GlobalSearchDialog.vue'
import MaskDialog from './components/dialogs/MaskDialog.vue'
import { searchHitPatch, type SearchAllHit } from './searchAll'
import { applyMaskFromSettings, getMaskSettings, type MaskSettings } from './mask'
import { runJunkCleanupOnce } from './junkCleanup'
import { onBooksUpdated } from './autoUpdate'

function readBooks(): Book[] {
  try {
    return listBooks()
  } catch {
    // 非 uTools 环境（例如 file:// smoke）没有 window.utools，按空书架处理
    return []
  }
}

const books = ref<Book[]>(readBooks())
/** 顶部搜索框：实时过滤书架（Bookshelf 的 visibleBooks） */
const shelfQuery = ref('')
const settingsOpen = ref(false)
const sourceManagerOpen = ref(false)
const onlineSearchOpen = ref(false)
const dailyRecommendOpen = ref(false)
/** 「新章速览」（AI roadmap Step 4）：只由用户点有更新书的「新章速览」按钮才打开 */
const newChapterBriefBook = ref<Book | null>(null)
const legadoOpen = ref(false)
const statsOpen = ref(false)
const backupOpen = ref(false)
const maskOpen = ref(false)
const globalSearchOpen = ref(false)
const globalSearchQuery = ref('')
const maskSettings = ref<MaskSettings>(getMaskSettings())
const chapterDialog = ref<{ book: Book; tab: 'chapters' | 'search' } | null>(null)
const sourceSwitchBook = ref<Book | null>(null)
/** preload 自检横幅：window.api 没生效时显示（uTools 没有控制台/插件日志） */
const preloadDiag = ref('')
/** 页面未捕获异常横幅（unhandledrejection / window error） */
const runtimeDiag = ref('')

function buildPreloadDiag(): string {
  const w = window as any
  const detail = w?.__moyuPreloadError
  if (typeof w?.api === 'undefined') {
    return `preload 未生效：window.api 未定义（__moyuPreloadError: ${detail ?? '无'}）`
  }
  if (typeof w.api.parseLocalBook !== 'function') {
    return `preload 未生效：window.api.parseLocalBook 未定义（__moyuPreloadError: ${detail ?? '无'}）`
  }
  return ''
}

/** 异常堆栈前 3 行（单行横幅用 | 连起来）——方便下一次直接看到出错位置。 */
function stackBrief(err: any): string {
  const raw = typeof err?.stack === 'string' ? err.stack : ''
  return raw.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3).join(' | ')
}

function onWindowError(ev: ErrorEvent): void {
  const stack = stackBrief((ev as any)?.error)
  runtimeDiag.value =
    '页面错误：' + (ev?.message || String((ev as any)?.error ?? '未知错误')) + (stack ? ' | ' + stack : '')
}

function onUnhandledRejection(ev: PromiseRejectionEvent): void {
  const reason: any = (ev as any)?.reason
  const stack = stackBrief(reason)
  runtimeDiag.value = '未处理的 Promise 异常：' + (reason?.message || String(reason)) + (stack ? ' | ' + stack : '')
}

/** 导入/删除等操作后重新读一遍书架（listBooks 只在 setup 时快照过一次） */
function reload() {
  books.value = readBooks()
}

/** 备份恢复可能连 ui/mask 一起覆盖：书架之外还要重新应用摸鱼设置（document.title 等） */
function onBackupImported() {
  reload()
  maskSettings.value = applyMaskFromSettings()
}

function handleOpen(book: Book) {
  void openBook(book)
}

/** 更多菜单「关闭阅读器」：与摸鱼阅读一致 —— 在插件主窗口里就能关掉阅读器窗口（没开则 no-op）。 */
function onCloseReader() {
  closeReader()
  reload()
}

function openChapters(book: Book) {
  chapterDialog.value = { book, tab: 'chapters' }
}

function openSearch(book: Book) {
  chapterDialog.value = { book, tab: 'search' }
}

/** 在线书的「换源」入口（BookCard 上的小按钮） */
function openSourceSwitch(book: Book) {
  sourceSwitchBook.value = book
}

/** 「新章速览」：有更新书上的入口（书卡徽标 / 书卡菜单 / 更新提示条）→ 打开 AI 摘要弹窗 */
function openNewChapterBrief(book: Book) {
  newChapterBriefBook.value = book
}

function onSourceSwitched() {
  reload()
}

function closeChapterDialog() {
  chapterDialog.value = null
  // 章节/搜索跳转会改写 book.progress，关闭后刷新书架上的进度
  reload()
}

/** 在线搜书弹窗里的「书源管理」入口：关掉搜索弹窗并打开书源管理 */
function openSourcesFromSearch() {
  onlineSearchOpen.value = false
  sourceManagerOpen.value = true
}

/** 跨书全文搜索：带搜索词打开弹窗；点中一条命中 → 写回 book 的进度补丁并重开阅读器。 */
function openGlobalSearch(query?: string) {
  globalSearchQuery.value = query || ''
  globalSearchOpen.value = true
}

function onGlobalSearchHit(payload: { book: Book; hit: SearchAllHit }) {
  globalSearchOpen.value = false
  reopenAt(payload.book.id, searchHitPatch(payload.book, payload.hit))
  reload()
}

// 阅读进度写回存储后刷新书架，否则进度 % 要等一次 reload 才更新
let offProgress: (() => void) | null = null
// 自动更新（autoUpdate）改了 storage 后刷新书架：徽标 / 有更新筛选 / 启动提示才会出来
let offBooksUpdated: (() => void) | null = null
let offToast: (() => void) | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
const toast = ref('')
onMounted(() => {
  // P0-1：启动时做一次垃圾书迁移清理（`_tmp_*` 等已入库记录），清完刷新书架。
  try {
    if (runJunkCleanupOnce().length) reload()
  } catch (e) {
    console.error('junk cleanup failed', e)
  }
  preloadDiag.value = buildPreloadDiag()
  window.addEventListener('error', onWindowError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)
  // 摸鱼增强：启动时把 utools.dbStorage 'ui/mask' 的标题 / 图标设置应用到 document
  maskSettings.value = applyMaskFromSettings()
  offProgress = onReaderProgressChanged(reload)
  offBooksUpdated = onBooksUpdated(reload)
  // utools.showNotification 在部分系统通知被关时看不到 —— 主窗口内置一条提示条兜底。
  offToast = onReaderToast((text) => {
    toast.value = text
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toast.value = ''
      toastTimer = null
    }, 3000)
  })
})
onUnmounted(() => {
  window.removeEventListener('error', onWindowError)
  window.removeEventListener('unhandledrejection', onUnhandledRejection)
  offProgress?.()
  offProgress = null
  offBooksUpdated?.()
  offBooksUpdated = null
  offToast?.()
  offToast = null
  if (toastTimer) clearTimeout(toastTimer)
})

defineExpose({ reload })
</script>

<template>
  <div class="sr-only">墨玉</div>
  <div class="app">
    <div v-if="preloadDiag" id="preload-diag" class="preload-diag" role="alert">{{ preloadDiag }}</div>
    <div v-if="runtimeDiag" id="runtime-diag" class="runtime-diag" role="alert">{{ runtimeDiag }}</div>
    <!-- v11 顶栏只留品牌；搜索 / 更多 / 操作全部下移到 Bookshelf 的白色工具面板 -->
    <Header :mask="maskSettings" />
    <Bookshelf
      v-if="books.length"
      v-model:query="shelfQuery"
      :books="books"
      @imported="reload"
      @online-search="onlineSearchOpen = true"
      @daily-recommend="dailyRecommendOpen = true"
      @settings="settingsOpen = true"
      @sources="sourceManagerOpen = true"
      @legado="legadoOpen = true"
      @stats="statsOpen = true"
      @backup="backupOpen = true"
      @global-search="openGlobalSearch"
      @mask="maskOpen = true"
      @close-reader="onCloseReader"
      @open="handleOpen"
      @chapters="openChapters"
      @search="openSearch"
      @switch-source="openSourceSwitch"
      @new-chapter-brief="openNewChapterBrief"
      @changed="reload"
    />
    <EmptyState v-else @imported="reload" @search="onlineSearchOpen = true" />
  </div>
  <Transition name="toast">
    <div v-if="toast" class="main-toast" role="status" aria-live="polite">{{ toast }}</div>
  </Transition>
  <ReaderSettingsDialog v-if="settingsOpen" @close="settingsOpen = false" />
  <SourceManagerDialog v-if="sourceManagerOpen" @close="sourceManagerOpen = false" />
  <OnlineSearchDialog
    v-if="onlineSearchOpen"
    @close="onlineSearchOpen = false"
    @added="reload"
    @open-sources="openSourcesFromSearch"
  />
  <DailyRecommendDialog
    v-if="dailyRecommendOpen"
    :books="books"
    @close="dailyRecommendOpen = false"
    @added="reload"
    @open-sources="dailyRecommendOpen = false; sourceManagerOpen = true"
  />
  <NewChapterBriefDialog
    v-if="newChapterBriefBook"
    :key="newChapterBriefBook.id + ':' + (newChapterBriefBook.onlineSync?.justUpdatedAt || 0)"
    :book="newChapterBriefBook"
    @close="newChapterBriefBook = null"
  />
  <LegadoDialog v-if="legadoOpen" @close="legadoOpen = false" @synced="reload" />
  <StatsDialog v-if="statsOpen" @close="statsOpen = false" />
  <BackupDialog v-if="backupOpen" @close="backupOpen = false" @imported="onBackupImported" />
  <MaskDialog v-if="maskOpen" @close="maskOpen = false" @saved="maskSettings = $event" />
  <GlobalSearchDialog
    v-if="globalSearchOpen"
    :books="books"
    :initial-query="globalSearchQuery"
    @close="globalSearchOpen = false"
    @open-hit="onGlobalSearchHit"
  />
  <ChapterListDialog
    v-if="chapterDialog"
    :key="chapterDialog.book.id + ':' + chapterDialog.tab"
    :book="chapterDialog.book"
    :initial-tab="chapterDialog.tab"
    @close="closeChapterDialog"
  />
  <SourceSwitchDialog
    v-if="sourceSwitchBook"
    :key="sourceSwitchBook.id"
    :book="sourceSwitchBook"
    @close="sourceSwitchBook = null"
    @switched="onSourceSwitched"
  />
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 0;
  overflow: hidden;
}

.preload-diag,
.runtime-diag {
  position: sticky;
  top: 0;
  z-index: 999;
  padding: 8px 14px;
  background: #c62828;
  color: #fff;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

.main-toast {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 200;
  max-width: min(90vw, 560px);
  padding: 8px 14px;
  border-radius: var(--r-full);
  background: var(--text-1);
  color: var(--text-on-brand);
  font-size: var(--fs-sm);
  box-shadow: var(--shadow-3);
  pointer-events: none;
}
.toast-enter-active,
.toast-leave-active { transition: opacity .15s ease, transform .15s ease; }
.toast-enter-from,
.toast-leave-to { opacity: 0; transform: translate(-50%, 6px); }
</style>
