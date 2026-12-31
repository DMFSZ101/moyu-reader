<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Book } from '../shared/types'
import { listBooks } from './storage'
import { onReaderProgressChanged, onReaderToast, openBook, reopenAt, closeReader, applyReaderContentProtection } from './readerController'
import Header from './components/Header.vue'
import Icon from './components/Icon.vue'
import ImportButton from './components/ImportButton.vue'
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
import ShareCardDialog from './components/dialogs/ShareCardDialog.vue'
import { searchHitPatch, type SearchAllHit } from './searchAll'
import { applyMaskFromSettings, getMaskSettings, type MaskSettings } from './mask'
import { runJunkCleanupOnce } from './junkCleanup'
import { onBooksUpdated } from './autoUpdate'
import { countUpdatedBooks } from './bookUpdates'
import { getSources } from './sourceStore'
import { migrateLegacyCaches } from './cacheMigration'
import { migrateLegadoSecret } from './legadoSync'
import { consumePendingUpdateFocus, installUpdateScheduleRuntime } from './updateSchedule'
import { consumeQuickAction } from './quickActions'
import {
  detectSystemTheme,
  listenSystemTheme,
  nextThemeMode,
  readThemeMode,
  resolveTheme,
  saveThemeMode,
  themeButtonLabel,
  type EffectiveTheme,
  type ThemeMode,
} from './theme'

function readBooks(): Book[] {
  try {
    return listBooks()
  } catch {
    // 非 uTools 环境（例如 file:// smoke）没有 window.utools，按空书架处理
    return []
  }
}

type MainView = 'shelf' | 'stats' | 'sources'
const THEME_KEY = 'ui/theme'

/** 应用到 <html data-theme>：tokens.css 的 dark 块靠它命中 */
function applyThemeToDocument(next: EffectiveTheme): void {
  try {
    document.documentElement.dataset.theme = next
  } catch {
    /* 非浏览器环境忽略 */
  }
}

const books = ref<Book[]>(readBooks())
/** 主视图：书架 / 统计 / 书源（三视图 v-show 并存，切视图不卸载 Bookshelf，保留排序/分类/多选/滚动） */
const view = ref<MainView>('shelf')
/** 深浅外观三态：ui/theme = system | light | dark，缺省 system；手动值优先 */
const theme = ref<ThemeMode>(readThemeMode())
const systemTheme = ref<EffectiveTheme>(detectSystemTheme())
const effectiveTheme = computed<EffectiveTheme>(() => resolveTheme(theme.value, systemTheme.value))
const themeLabel = computed(() => themeButtonLabel(theme.value, effectiveTheme.value))
applyThemeToDocument(effectiveTheme.value)
watch(effectiveTheme, (next) => applyThemeToDocument(next))
/** 顶部搜索框：实时过滤书架（Bookshelf 的 visibleBooks） */
const shelfQuery = ref('')
/** topbar 搜索输入框（Ctrl/Cmd+K 聚焦） */
const searchInput = ref<HTMLInputElement | null>(null)
/** 内容滚动容器（.content） */
const contentEl = ref<HTMLElement | null>(null)
/** 书源视图副标题用：进入书源视图时读一次 getSources().length（不轮询） */
const sourceCount = ref(0)
const settingsOpen = ref(false)
const onlineSearchOpen = ref(false)
const dailyRecommendOpen = ref(false)
/** 「新章速览」（AI roadmap Step 4）：只由用户点有更新书的「新章速览」按钮才打开 */
const newChapterBriefBook = ref<Book | null>(null)
const legadoOpen = ref(false)
const backupOpen = ref(false)
const maskOpen = ref(false)
const globalSearchOpen = ref(false)
const globalSearchQuery = ref('')
const maskSettings = ref<MaskSettings>(getMaskSettings())
const shareCardBook = ref<Book | null>(null)
/** 书架组件实例（搜索框推送选「有更新」时调用 showUpdates()） */
const bookshelfRef = ref<any>(null)
const chapterDialog = ref<{ book: Book; tab: 'chapters' | 'search' } | null>(null)
const sourceSwitchBook = ref<Book | null>(null)
/** preload 自检横幅：window.api 没生效时显示（uTools 没有控制台/插件日志） */
const preloadDiag = ref('')
/** 页面未捕获异常横幅（unhandledrejection / window error） */
const runtimeDiag = ref('')

/** topbar 标题 / 副标题（按当前视图给确定文案；统计为静态，不复制统计逻辑） */
const updatedCount = computed(() => countUpdatedBooks(books.value))
const viewTitle = computed(() => (view.value === 'stats' ? '统计' : view.value === 'sources' ? '书源' : '书架'))
const viewSub = computed(() => {
  if (view.value === 'stats') return '阅读统计'
  if (view.value === 'sources') return `${sourceCount.value} 个书源 · 全部保存在本机`
  return `${books.value.length} 本在架 · ${updatedCount.value} 本有更新`
})

function refreshSourceCount(): void {
  try {
    sourceCount.value = getSources().length
  } catch {
    sourceCount.value = 0
  }
}
watch(view, (next) => {
  if (next === 'sources') refreshSourceCount()
})

/** 深浅外观切换：三态循环 system → light → dark → system，并写回 ui/theme */
function toggleTheme(): void {
  const next = nextThemeMode(theme.value)
  theme.value = next
  saveThemeMode(next)
  applyThemeToDocument(resolveTheme(next, systemTheme.value))
}

function clearShelfQuery(): void {
  shelfQuery.value = ''
  nextTick(() => searchInput.value?.focus())
}

/** Ctrl/Cmd+K：非书架视图先切回书架再聚焦 topbar 搜索框（全局唯一监听，Bookshelf 旧监听已删） */
function onGlobalKeydown(ev: KeyboardEvent): void {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return
  if (ev.key !== 'k' && ev.key !== 'K') return
  ev.preventDefault()
  if (view.value !== 'shelf') view.value = 'shelf'
  nextTick(() => {
    searchInput.value?.focus()
    searchInput.value?.select()
  })
}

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
  // 备份也覆盖 ui/theme（BACKUP_PREFIXES 含 ui/）：恢复后重读并重放主题，不用重启
  theme.value = readThemeMode()
  systemTheme.value = detectSystemTheme()
  applyThemeToDocument(effectiveTheme.value)
  applyReaderContentProtection()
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

/** 在线搜书弹窗里的「书源管理」入口：关掉搜索弹窗并切到书源视图 */
function openSourcesFromSearch() {
  onlineSearchOpen.value = false
  view.value = 'sources'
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

function onMaskSaved(next: MaskSettings): void {
  maskSettings.value = next
  applyReaderContentProtection()
}

function onSystemThemeChange(next: EffectiveTheme): void {
  systemTheme.value = next
  if (theme.value === 'system') applyThemeToDocument(next)
}

/** 进入插件时的增强处理：补偿 isDarkColors（无事件）、消费搜索框推送选择、消费定时更新焦点。 */
function handleEnterEnhancements(): void {
  systemTheme.value = detectSystemTheme()
  if (theme.value === 'system') applyThemeToDocument(systemTheme.value)
  const action = consumeQuickAction()
  if (action) {
    if (action.kind === 'updates') {
      view.value = 'shelf'
      nextTick(() => bookshelfRef.value?.showUpdates?.())
      return
    }
    if (action.kind === 'continue') {
      reload()
      const book = books.value.find((b) => b.name === action.bookName)
      if (book) handleOpen(book)
      else {
        toast.value = `未找到《${action.bookName}》（可能已从书架移除）`
        if (toastTimer) clearTimeout(toastTimer)
        toastTimer = setTimeout(() => {
          toast.value = ''
          toastTimer = null
        }, 3000)
      }
      return
    }
    return
  }
  if (consumePendingUpdateFocus()) {
    view.value = 'shelf'
    nextTick(() => bookshelfRef.value?.showUpdates?.())
  }
}

// 阅读进度写回存储后刷新书架，否则进度 % 要等一次 reload 才更新
let offProgress: (() => void) | null = null
// 自动更新（autoUpdate）改了 storage 后刷新书架：徽标 / 有更新筛选 / 启动提示才会出来
let offBooksUpdated: (() => void) | null = null
let offToast: (() => void) | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let stopThemeListen: (() => void) | null = null
let stopScheduleRuntime: (() => void) | null = null
const toast = ref('')
onMounted(() => {
  // 启动一次性迁移：可重建缓存 → 本地目录；Legado 旧明文令牌 → 本机加密（失败保留旧值）
  try {
    migrateLegacyCaches()
  } catch (e) {
    console.error('cache migration failed', e)
  }
  try {
    migrateLegadoSecret()
  } catch (e) {
    console.error('legado secret migration failed', e)
  }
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
  refreshSourceCount()
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('moyu:plugin-enter', handleEnterEnhancements)
  stopThemeListen = listenSystemTheme(onSystemThemeChange)
  stopScheduleRuntime = installUpdateScheduleRuntime(window)
  handleEnterEnhancements()
})
onUnmounted(() => {
  window.removeEventListener('error', onWindowError)
  window.removeEventListener('unhandledrejection', onUnhandledRejection)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('moyu:plugin-enter', handleEnterEnhancements)
  stopThemeListen?.()
  stopThemeListen = null
  stopScheduleRuntime?.()
  stopScheduleRuntime = null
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

    <!-- 浮玉环境光（松玉 / 暖杏 / 浅松玉）：纯装饰，不拦截点击 -->
    <div class="amb amb-a" aria-hidden="true"></div>
    <div class="amb amb-b" aria-hidden="true"></div>
    <div class="amb amb-c" aria-hidden="true"></div>

    <!-- 左侧玻璃 rail：品牌 / 三视图导航 / 深浅外观 + 阅读设置 -->
    <aside class="rail glass" aria-label="主导航">
      <Header :mask="maskSettings" />
      <nav class="rail-nav" aria-label="视图">
        <i class="rail-pill" aria-hidden="true" :style="{ '--rail-i': view === 'shelf' ? 0 : view === 'stats' ? 1 : 2 }"></i>
        <button
          type="button"
          class="rail-btn"
          :class="{ on: view === 'shelf' }"
          data-view="shelf"
          aria-label="书架"
          :aria-current="view === 'shelf' ? 'page' : undefined"
          @click="view = 'shelf'"
        >
          <Icon name="i-book" :size="20" />
          <span class="rail-label">书架</span>
        </button>
        <button
          type="button"
          class="rail-btn"
          :class="{ on: view === 'stats' }"
          data-view="stats"
          aria-label="统计"
          :aria-current="view === 'stats' ? 'page' : undefined"
          @click="view = 'stats'"
        >
          <Icon name="i-chart" :size="20" />
          <span class="rail-label">统计</span>
        </button>
        <button
          type="button"
          class="rail-btn"
          :class="{ on: view === 'sources' }"
          data-view="sources"
          aria-label="书源"
          :aria-current="view === 'sources' ? 'page' : undefined"
          @click="view = 'sources'"
        >
          <Icon name="i-db" :size="20" />
          <span class="rail-label">书源</span>
        </button>
      </nav>
      <div class="rail-grow"></div>
      <div class="rail-foot">
        <button
          type="button"
          class="rail-theme"
          :aria-label="themeLabel"
          :aria-pressed="effectiveTheme === 'dark'"
          @click="toggleTheme"
        >
          <!-- 内联 SVG 画太阳/月亮：不动 icon-sprite（保持 49 个 symbol） -->
          <svg v-if="effectiveTheme === 'dark'" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="4.2" />
            <path d="M12 2.8v2.4M12 18.8v2.4M4.3 4.3l1.7 1.7M18 18l1.7 1.7M2.8 12h2.4M18.8 12h2.4M4.3 19.7L6 18M18 6l1.7-1.7" />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20.5 14.5A8.5 8.5 0 019.5 3.5a8.5 8.5 0 1011 11z" />
          </svg>
          <span class="rail-tip">深浅外观</span>
        </button>
        <button type="button" class="rail-settings" aria-label="阅读设置" @click="settingsOpen = true">
          <Icon name="i-sliders" :size="19" />
          <span class="rail-tip">阅读设置</span>
        </button>
      </div>
    </aside>

    <!-- 主舞台：玻璃 topbar + 内容区（书架内部滚动，统计/书源由 .content 滚动） -->
    <div class="stage">
      <header class="topbar glass">
        <div class="tb-title">
          <h1>{{ viewTitle }}</h1>
          <span class="tb-sub">{{ viewSub }}</span>
        </div>
        <div class="tb-grow"></div>
        <div v-show="view === 'shelf'" class="tb-search">
          <Icon name="i-search" :size="15" />
          <input
            ref="searchInput"
            v-model="shelfQuery"
            type="search"
            class="tb-search-input"
            aria-label="搜索书架"
            placeholder="搜索书名、作者或分类"
            autocomplete="off"
            spellcheck="false"
            @keydown.enter.prevent="openGlobalSearch(shelfQuery)"
            @keydown.esc.prevent="clearShelfQuery"
          />
          <button v-if="shelfQuery" type="button" class="tb-search-clear" aria-label="清空搜索" @click="clearShelfQuery">
            <Icon name="i-x" :size="12" />
          </button>
          <!-- F5：有搜索值时不显示 Ctrl K 提示，只留 × 清除按钮，避免 topbar 搜索区拥挤 -->
          <kbd v-if="!shelfQuery" class="tb-kbd" aria-hidden="true">Ctrl K</kbd>
        </div>
        <ImportButton class="import-btn" title="导入书籍" aria-label="导入书籍" @imported="reload">
          <Icon name="i-plus" :size="15" />
          <span>导入</span>
        </ImportButton>
      </header>

      <main ref="contentEl" class="content" :class="'content--' + view">
        <div class="view-shelf" v-show="view === 'shelf'">
          <Bookshelf
            v-if="books.length"
            ref="bookshelfRef"
            v-model:query="shelfQuery"
            :books="books"
            @imported="reload"
            @online-search="onlineSearchOpen = true"
            @daily-recommend="dailyRecommendOpen = true"
            @settings="settingsOpen = true"
            @sources="view = 'sources'"
            @legado="legadoOpen = true"
            @stats="view = 'stats'"
            @backup="backupOpen = true"
            @global-search="openGlobalSearch"
            @mask="maskOpen = true"
            @close-reader="onCloseReader"
            @open="handleOpen"
            @chapters="openChapters"
            @search="openSearch"
            @switch-source="openSourceSwitch"
            @new-chapter-brief="openNewChapterBrief"
            @share-card="shareCardBook = $event"
            @changed="reload"
          />
          <EmptyState v-else @imported="reload" @search="onlineSearchOpen = true" />
        </div>
        <div class="view-embed" v-show="view === 'stats'">
          <StatsDialog embedded @close="view = 'shelf'" />
        </div>
        <div class="view-embed" v-show="view === 'sources'">
          <SourceManagerDialog embedded @close="view = 'shelf'" />
        </div>
      </main>
    </div>
  </div>
  <Transition name="toast">
    <div v-if="toast" class="main-toast" role="status" aria-live="polite">{{ toast }}</div>
  </Transition>
  <ReaderSettingsDialog v-if="settingsOpen" @close="settingsOpen = false" />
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
    @open-sources="dailyRecommendOpen = false; view = 'sources'"
  />
  <NewChapterBriefDialog
    v-if="newChapterBriefBook"
    :key="newChapterBriefBook.id + ':' + (newChapterBriefBook.onlineSync?.justUpdatedAt || 0)"
    :book="newChapterBriefBook"
    @close="newChapterBriefBook = null"
  />
  <LegadoDialog v-if="legadoOpen" @close="legadoOpen = false" @synced="reload" />
  <BackupDialog v-if="backupOpen" @close="backupOpen = false" @imported="onBackupImported" />
  <MaskDialog v-if="maskOpen" @close="maskOpen = false" @saved="onMaskSaved" />
  <ShareCardDialog v-if="shareCardBook" :key="shareCardBook.id" :book="shareCardBook" @close="shareCardBook = null" />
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
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 12px;
  height: 100vh;
  min-height: 0;
  padding: 16px;
  overflow: hidden;
  isolation: isolate;
}

/* ── 浮玉环境光（松玉 / 暖杏 / 浅松玉）：纯装饰，不拦截点击 ── */
.amb {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
  z-index: 0;
  opacity: .62;
  transition: opacity .8s var(--ease-out);
}
.amb-a {
  width: 560px;
  height: 560px;
  left: 4%;
  top: -240px;
  background: radial-gradient(circle, rgba(185, 226, 211, .55), rgba(185, 226, 211, 0) 68%);
}
.amb-b {
  width: 480px;
  height: 480px;
  right: -130px;
  top: 8%;
  background: radial-gradient(circle, rgba(236, 220, 196, .55), rgba(236, 220, 196, 0) 68%);
}
.amb-c {
  width: 560px;
  height: 560px;
  left: 28%;
  bottom: -320px;
  background: radial-gradient(circle, rgba(207, 224, 232, .40), rgba(207, 224, 232, 0) 68%);
}
html[data-theme="dark"] .amb { opacity: .3; }

/* ── 左侧玻璃 rail（材质由全局 .glass 提供） ── */
.rail {
  position: relative;
  z-index: 5;
  flex: none;
  width: 78px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 14px 0 12px;
  border-radius: 26px;
  transition: width .35s var(--spring-soft), border-radius .35s var(--spring-soft);
}

.rail-nav {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--rail-gap, 6px);
  width: 100%;
  margin-top: 18px;
  padding: 0 9px;
}
.rail-pill {
  position: absolute;
  left: 9px;
  right: 9px;
  top: 0;
  height: var(--rail-h, 54px);
  border-radius: 16px;
  z-index: 0;
  background: var(--bg-surface);
  box-shadow: 0 1px 2px rgba(28, 26, 21, .06), 0 8px 18px -10px rgba(28, 26, 21, .35);
  transform: translateY(calc(var(--rail-i, 0) * (var(--rail-h, 54px) + var(--rail-gap, 6px))));
  transition: transform .55s var(--spring);
  pointer-events: none;
}
html[data-theme="dark"] .rail-pill {
  background: rgba(255, 255, 255, .11);
  box-shadow: 0 1px 0 rgba(255, 255, 255, .09) inset;
}
.rail-btn {
  position: relative;
  z-index: 1;
  width: 100%;
  height: var(--rail-h, 54px);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0;
  border: none;
  border-radius: 16px;
  background: transparent;
  color: var(--text-3);
  transition: color .3s var(--ease-out), transform .3s var(--spring);
}
.rail-btn:hover { color: var(--text-1); }
.rail-btn:active { transform: scale(.93); }
.rail-btn.on { color: var(--accent); }
.rail-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .04em;
  line-height: 1;
}
.rail-grow { flex: 1; min-height: 8px; }
.rail-foot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 0 9px;
}
.rail-foot button {
  position: relative;
  width: 100%;
  height: 44px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 14px;
  background: transparent;
  color: var(--text-3);
  transition: background-color .2s var(--ease-out), color .2s var(--ease-out), transform .3s var(--spring);
}
.rail-foot button:hover { background: rgba(28, 26, 21, .06); color: var(--text-1); }
html[data-theme="dark"] .rail-foot button:hover { background: rgba(255, 255, 255, .08); }
.rail-foot button:active { transform: scale(.92); }
.rail-foot button svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rail-tip {
  position: absolute;
  left: calc(100% + 8px);
  top: 50%;
  transform: translate(-6px, -50%);
  opacity: 0;
  pointer-events: none;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-1);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  padding: 5px 9px;
  border-radius: 9px;
  box-shadow: 0 8px 18px -10px rgba(0, 0, 0, .3);
  transition: opacity .22s var(--spring), transform .22s var(--spring);
  z-index: 30;
}
.rail-foot button:hover .rail-tip,
.rail-foot button:focus-visible .rail-tip { opacity: 1; transform: translate(0, -50%); }

/* ── 主舞台：topbar + content ── */
.stage {
  position: relative;
  z-index: 2;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.topbar {
  position: relative;
  z-index: 6;
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  padding: 10px 12px 10px 20px;
  border-radius: 24px;
}
.tb-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.tb-title h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: .04em;
  line-height: 1.2;
  white-space: nowrap;
}
.tb-sub {
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tb-grow { flex: 1; min-width: 4px; }

.tb-search {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  width: min(272px, 32vw);
  min-width: 168px;
  padding: 0 8px 0 12px;
  border-radius: 12px;
  background: rgba(28, 26, 21, .05);
  color: var(--text-3);
  font-size: 12.5px;
  transition: background-color .2s var(--ease-out), box-shadow .2s var(--ease-out), color .2s var(--ease-out);
}
html[data-theme="dark"] .tb-search { background: rgba(255, 255, 255, .07); }
.tb-search:hover { background: rgba(28, 26, 21, .085); color: var(--text-2); }
html[data-theme="dark"] .tb-search:hover { background: rgba(255, 255, 255, .10); }
.tb-search:focus-within {
  background: var(--bg-surface);
  color: var(--text-1);
  box-shadow: var(--ring);
}
.tb-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-1);
  font-size: 12.5px;
}
.tb-search-input::placeholder { color: var(--text-4); }
.tb-search-input::-webkit-search-cancel-button { display: none; }
.tb-search-clear {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(28, 26, 21, .08);
  color: var(--text-3);
  transition: background-color .2s var(--ease-out), color .2s var(--ease-out);
}
html[data-theme="dark"] .tb-search-clear { background: rgba(255, 255, 255, .10); }
.tb-search-clear:hover { background: rgba(28, 26, 21, .14); color: var(--text-1); }
.tb-kbd {
  flex: none;
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-4);
  border: 1px solid var(--border-subtle);
  border-radius: 5px;
  padding: 1px 5px;
  background: var(--paper-50);
  white-space: nowrap;
}
.topbar :deep(.import-wrap) { flex: none; }

/* ── 内容区：shelf 视图 overflow hidden（Bookshelf 内部 .list-scroll 滚动）；
   统计 / 书源嵌入视图由 .content 自己滚动（W2/W3 契约） ── */
.content {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 12px 22px;
  scroll-behavior: smooth;
}
.content--shelf { overflow: hidden; padding: 0; }
.content--stats,
.content--sources { overflow-y: auto; }

.view-shelf {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.view-shelf > :deep(*) {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
}
.view-embed {
  flex: none;
  width: 100%;
  max-width: 1120px;
  min-width: 0;
  margin: 0 auto;
  padding: 2px 0 4px;
}

.preload-diag,
.runtime-diag {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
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

/* ── 窄窗：rail 收成图标宽度（文案隐藏），topbar/内容留白收紧 ── */
@media (max-width: 1000px) {
  .app { padding: 12px; gap: 10px; }
  .rail { width: 68px; border-radius: 22px; }
  .rail-nav { padding: 0 7px; }
  .rail-pill { left: 7px; right: 7px; border-radius: 14px; }
  .rail-foot { padding: 0 7px; }
  .tb-search { width: min(220px, 30vw); min-width: 140px; }
}
@media (max-width: 860px) {
  .app { padding: 10px; gap: 8px; }
  .rail { --rail-h: 50px; width: 58px; padding: 10px 0; border-radius: 20px; }
  .rail-nav { margin-top: 12px; padding: 0 6px; }
  .rail-pill { left: 6px; right: 6px; border-radius: 14px; }
  .rail-label { display: none; }
  .rail-foot { gap: 4px; padding: 0 6px; }
  .rail-foot button { height: 40px; border-radius: 12px; }
  .topbar { min-height: 52px; padding: 8px 8px 8px 14px; gap: 8px; border-radius: 20px; }
  .tb-title h1 { font-size: 17px; }
  .tb-kbd { display: none; }
  .content { padding: 2px 8px 16px; }
  .content--shelf { padding: 0; }
}
@media (max-width: 620px) {
  .tb-sub { display: none; }
  .tb-search { width: 100%; min-width: 0; }
}
</style>
