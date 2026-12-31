<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Book } from '../../shared/types'
import Icon from './Icon.vue'
import BookCard from './BookCard.vue'
import ExportResultActions from './ExportResultActions.vue'
import { getBook, getTags, saveBook, saveTags } from '../storage'
import { getStats } from '../stats'
import { clampShelfColumns, getShelfColumns, saveShelfColumns, shelfScale } from '../shelfColumns'
import { getBookProgress } from '../bookProgress'
import { getSources } from '../sourceStore'
import { clearShelfCaches } from '../shelfActions'
import { DEFAULT_IGNORE_PATTERNS, getCustomIgnorePatterns, saveCustomIgnorePatterns } from '../junkFilter'
import { checkOnlineBook } from '../autoUpdate'
import { filterUpdatedBooks, getNewChapterCount, isBookUpdateFollowed, withUpdateFollowed } from '../bookUpdates'
import {
  BOOK_SORT_OPTIONS,
  batchExportBooks,
  batchRemoveBooks,
  batchSetKind,
  bookLastReadAt,
  filterBooksByQuery,
  sortBooks,
  type BookSortMode,
} from '../shelf'

const props = defineProps<{ books: Book[]; query?: string }>()
const emit = defineEmits<{
  (e: 'open', book: Book): void
  (e: 'chapters', book: Book): void
  (e: 'search', book: Book): void
  (e: 'switch-source', book: Book): void
  (e: 'changed'): void
  (e: 'imported'): void
  (e: 'online-search'): void
  (e: 'settings'): void
  (e: 'sources'): void
  (e: 'legado'): void
  (e: 'stats'): void
  (e: 'backup'): void
  (e: 'global-search', query?: string): void
  (e: 'daily-recommend'): void
  (e: 'new-chapter-brief', book: Book): void
  (e: 'share-card', book: Book): void
  (e: 'mask'): void
  (e: 'close-reader'): void
  (e: 'update:query', value: string): void
}>()

const activeTag = ref('全部')
/** 「有更新」筛选（关注书籍更新 · 规则版，不调 AI）：只看关注中且有 newChapters > 0 的书 */
const updateOnly = ref(false)
/** 启动行内提示是否已被用户关掉（仅本次会话生效，不落盘） */
const updateNoticeDismissed = ref(false)
/** 书架增强：排序（阅读历史 / 字数 / 进度 / 书名） */
const sortMode = ref<BookSortMode>('default')
/** 书架增强：多选（批量分类 / 删除 / 导出） */
const selectMode = ref(false)
const selected = ref<Set<string>>(new Set())
const catOpen = ref(false)
const sortOpen = ref(false)
const moreOpen = ref(false)
const helpOpen = ref(false)
/** P0-1：忽略文件名单设置弹窗（用户自定义的额外规则） */
const ignoreOpen = ref(false)
const ignoreText = ref('')
const ignoreNotice = ref('')
const catDialogOpen = ref(false)
/** v11 视图切换：网格 / 列表（列表每行 5 列，右侧填满） */
const viewMode = ref<'grid' | 'list'>('grid')
const catValue = ref('')
const note = ref('')
const exporting = ref(false)
const flashMsg = ref('')
let flashTimer: ReturnType<typeof setTimeout> | null = null
/** 书单/批量导出成功后的操作条（定位/复制/拖拽/回收站只作用于 preload 记录的最近导出文件） */
const exportReady = ref(false)
const exportVersion = ref(0)

/** 每行本数 4–8：v11 收进「更多」菜单首屏设置区（默认 5，ui/shelf-columns 持久化） */
const columns = ref(getShelfColumns())

function onColumnsInput(e: Event): void {
  const v = clampShelfColumns((e.target as HTMLInputElement).value)
  columns.value = v
  saveShelfColumns(v)
}

/** 更多菜单里书源管理旁的源数（读失败就不显示数字） */
const sourceCount = ref<number | null>(null)
function refreshSourceCount(): void {
  try {
    sourceCount.value = getSources().length
  } catch {
    sourceCount.value = null
  }
}

/** 今日阅读分钟数：来自真实阅读统计（getStats 读 ui/reading-stats） */
const todayMinutes = computed(() => {
  void props.books // 书架 reload 后重算
  try {
    return getStats().todayMinutes
  } catch {
    return 0
  }
})

const tags = computed(() => {
  const counts = new Map<string, number>()
  for (const b of props.books) {
    const name = (b.kind || '').trim()
    // kind === '全部' 会和合成的「全部」chip 撞 key，从分类里排除
    if (name && name !== '全部') counts.set(name, (counts.get(name) || 0) + 1)
  }
  return [
    { name: '全部', count: props.books.length },
    ...Array.from(counts, ([name, count]) => ({ name, count })),
  ]
})

const updatedBooks = computed(() => filterUpdatedBooks(props.books))
const updatedCount = computed(() => updatedBooks.value.length)
/** 启动行内提示的书名摘要（最多 3 本） */
const updatedSummary = computed(() => {
  const names = updatedBooks.value.slice(0, 3).map(b => `《${b.name}》`).join('、')
  return updatedCount.value > 3 ? names + ' 等' : names
})
/* 1.4.0「浮玉」：启动更新提示条由新的「有更新」横向行承接（更新行可见时不再显示本提示条），
   showUpdateNotice / topUpdatedBook / update-notice 源码标记保留，用于兼容 bookUpdates / newChapterBrief 旧断言。 */
const showUpdateNotice = computed(
  () => !updateNoticeDismissed.value && !updateOnly.value && updatedCount.value > 0,
)
/** 启动行内提示的「新章速览」入口：挑最近更新的那本（justUpdatedAt 最大）。 */
const topUpdatedBook = computed(() => {
  const list = updatedBooks.value
    .slice()
    .sort((a, b) => (Number(b.onlineSync?.justUpdatedAt) || 0) - (Number(a.onlineSync?.justUpdatedAt) || 0))
  return list[0] || null
})
function showUpdatedOnly(): void {
  updateOnly.value = true
}

const visibleBooks = computed(() => {
  const inTag = activeTag.value === '全部' ? props.books : props.books.filter(b => (b.kind || '').trim() === activeTag.value)
  const scoped = updateOnly.value ? filterUpdatedBooks(inTag) : inTag
  // 顶部搜索框的实时过滤：书名 / 作者 / 分类（不分大小写包含）
  return filterBooksByQuery(scoped, props.query || '')
})

const sortedBooks = computed(() => sortBooks(visibleBooks.value, sortMode.value))

/* ---------------- 浮玉 hero：继续阅读（按最近阅读时间挑书，独立轻量结构，不复用 BookCard） ---------------- */
const continueBook = computed<Book | null>(() => {
  const list = props.books || []
  if (!list.length) return null
  let best: Book = list[0]
  let bestAt = -1
  for (const b of list) {
    const at = bookLastReadAt(b)
    if (at > bestAt) {
      best = b
      bestAt = at
    }
  }
  return best
})
/** 有阅读记录（最近打开过 / 读到一半）→「继续阅读」；全 0 →「开始阅读」 */
const continueHasHistory = computed(() => {
  const b = continueBook.value
  if (!b) return false
  return bookLastReadAt(b) > 0 || (Number(b.progress) || 0) > 0
})
const continuePercent = computed(() => (continueBook.value ? getBookProgress(continueBook.value).percent : 0))
const continueSub = computed(() => {
  const b = continueBook.value
  if (!b) return ''
  const parts: string[] = []
  if (b.author) parts.push(b.author)
  const kind = (b.kind || '').trim()
  if (kind) parts.push(kind)
  if (continueHasHistory.value) parts.push(`已读 ${continuePercent.value}%`)
  return parts.join(' · ')
})

/** hero / 更新行的小封面配色（与 BookCard 调色板同源的暖宣 · 松玉色） */
const MINI_COVER_PALETTES = [
  { bg: '#0F7B68', bg2: '#093F3A', ink: '#F8F6F1' },
  { bg: '#D5F0E7', bg2: '#7ECDB8', ink: '#0B6154' },
  { bg: '#F2EFE8', bg2: '#D8D2C3', ink: '#5A564B' },
  { bg: '#1C1A15', bg2: '#3A3730', ink: '#F8F6F1' },
  { bg: '#FCEEE8', bg2: '#F0C9B8', ink: '#C8552F' },
  { bg: '#5A564B', bg2: '#3A3730', ink: '#F2EFE8' },
  { bg: '#0C4E45', bg2: '#0B4039', ink: '#EEF8F4' },
  { bg: '#E8E4D9', bg2: '#D8D2C3', ink: '#1C1A15' },
]
function miniCoverTone(book: Book | null): { bg: string; bg2: string; ink: string } {
  const s = `${book?.name || ''}|${book?.id || ''}`
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return MINI_COVER_PALETTES[Math.abs(h) % MINI_COVER_PALETTES.length]
}
const heroCoverStyle = computed(() => {
  const tone = miniCoverTone(continueBook.value)
  return { '--hero-cv-bg': tone.bg, '--hero-cv-bg2': tone.bg2, '--hero-cv-ink': tone.ink }
})
function upCoverStyle(book: Book): Record<string, string> {
  const tone = miniCoverTone(book)
  return { '--up-cv-bg': tone.bg, '--up-cv-bg2': tone.bg2, '--up-cv-ink': tone.ink }
}

const hasQuery = computed(() => !!(props.query || '').trim())
const queryText = computed(() => (props.query || '').trim())

const selectedBooks = computed(() => props.books.filter((b) => selected.value.has(b.id)))

const knownCats = computed(() => {
  const set = new Set<string>()
  for (const b of props.books) if ((b.kind || '').trim()) set.add((b.kind || '').trim())
  try {
    for (const t of getTags()) if (t && t !== '全部') set.add(t)
  } catch {
    /* ignore */
  }
  return [...set]
})

const sortLabel = computed(() => BOOK_SORT_OPTIONS.find((o) => o.value === sortMode.value)?.label ?? '默认排序')

// 书变了（如删掉当前分类最后一本）当前 tag 不存在时，回到「全部」
watch(
  () => props.books,
  () => {
    if (activeTag.value !== '全部' && !tags.value.some(t => t.name === activeTag.value)) activeTag.value = '全部'
    // 选中的书不在了就从选择里剔掉
    const ids = new Set(props.books.map((b) => b.id))
    if ([...selected.value].some((id) => !ids.has(id))) {
      const next = new Set([...selected.value].filter((id) => ids.has(id)))
      selected.value = next
    }
    // 「有更新」筛选下已经没有有更新的书了（例如打开书后 newChapters 清 0）→ 自动回到全部
    if (updateOnly.value && updatedCount.value === 0) updateOnly.value = false
  },
  { deep: true },
)

/* ---------------- 搜索（1.4.0 起输入框上移到 App topbar；这里只接收 props.query 过滤，空态仍可清空） ---------------- */
function clearQuery(): void {
  emit('update:query', '')
}

/* ---------------- 菜单开关 / 全局键盘 ---------------- */
function closeMenus(): void {
  catOpen.value = false
  sortOpen.value = false
  moreOpen.value = false
}
function toggleCat(): void {
  const will = !catOpen.value
  closeMenus()
  catOpen.value = will
}
function toggleSort(): void {
  const will = !sortOpen.value
  closeMenus()
  sortOpen.value = will
}
function toggleMore(): void {
  const will = !moreOpen.value
  closeMenus()
  moreOpen.value = will
  if (will) refreshSourceCount()
}
function chooseSort(v: BookSortMode): void {
  sortMode.value = v
  sortOpen.value = false
}
function onDocClick(e: MouseEvent): void {
  const t = e.target as Element | null
  if (t && typeof t.closest === 'function' && t.closest('.tool-wrap')) return
  closeMenus()
}
function onDocKey(e: KeyboardEvent): void {
  // Ctrl/Cmd+K 聚焦搜索由 App 统一监听（全局唯一）；这里只处理 Esc 关闭菜单
  if (e.key === 'Escape') closeMenus()
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocKey)
  refreshSourceCount()
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onDocKey)
  if (flashTimer) clearTimeout(flashTimer)
})

function flash(msg: string): void {
  flashMsg.value = msg
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    flashMsg.value = ''
    flashTimer = null
  }, 2600)
}

/* ---------------- 更多菜单里的低频动作 ---------------- */
function onClearCache(): void {
  closeMenus()
  const n = clearShelfCaches(props.books)
  flash(n > 0 ? `已清理缓存 · ${n} 项` : '缓存已清空')
}

async function exportBookList(): Promise<void> {
  closeMenus()
  const rows = sortedBooks.value
  const lines = ['书名\t作者\t分类\t进度']
  for (const b of rows) {
    lines.push(`${b.name}\t${b.author || ''}\t${b.kind || ''}\t${getBookProgress(b).percent}%`)
  }
  let ok = false
  try {
    // 审核整改：保存对话框与写文件都由 preload 完成（渲染层只传文本与默认文件名）
    const res = await (window as any).api?.saveTextFile?.(lines.join('\n'), {
      title: '导出书单',
      defaultName: '墨玉书单.txt',
      kind: 'txt',
    })
    ok = !!(res && res.ok)
    if (ok) {
      exportReady.value = true
      exportVersion.value++
    }
  } catch (e: any) {
    flash('导出书单失败：' + String(e?.message || e))
    return
  }
  flash(ok ? `已导出书单 · ${rows.length} 本` : '导出书单失败')
}

function onHelp(): void {
  closeMenus()
  feedbackNote.value = ''
  helpOpen.value = true
}

/* ---------------- P0-1：忽略文件名单设置 ---------------- */
function openIgnoreDialog(): void {
  closeMenus()
  ignoreText.value = getCustomIgnorePatterns().join('\n')
  ignoreNotice.value = ''
  ignoreOpen.value = true
}

function saveIgnoreDialog(): void {
  const list = saveCustomIgnorePatterns(ignoreText.value)
  ignoreNotice.value = list.length ? `已保存 ${list.length} 条自定义规则` : '已清空自定义规则（默认规则仍然生效）'
  emit('changed')
}

/** 反馈入口：复制反馈模板到剪贴板（本地插件没有在线工单系统）。 */
const feedbackNote = ref('')
async function copyFeedbackTemplate(): Promise<void> {
  const text = [
    '墨玉 反馈',
    '模块：',
    '问题现象：',
    '复现步骤：',
    '截图：',
  ].join('\n')
  try {
    await navigator.clipboard.writeText(text)
    feedbackNote.value = '已复制反馈模板，粘贴到任意窗口即可填写'
  } catch {
    feedbackNote.value = '复制失败，请手动写下问题现象与复现步骤'
  }
}

/* ---------------- 在线书「刷新目录」 ---------------- */
async function onRefreshBook(book: Book): Promise<void> {
  try {
    const r = await checkOnlineBook(book)
    flash(r.updated ? `目录已更新 · ${book.name}` : `目录已是最新 · ${book.name}`)
    if (r.checked) emit('changed')
  } catch {
    flash('刷新目录失败')
  }
}

/** 书卡菜单「关注更新 / 取消关注更新」：写 onlineSync.followed 并刷新书架 */
function onToggleFollow(book: Book): void {
  let fresh: Book = book
  try {
    fresh = getBook(book.id) || book
  } catch {
    /* ignore */
  }
  const wasFollowed = isBookUpdateFollowed(fresh)
  saveBook(withUpdateFollowed(fresh, !wasFollowed))
  flash(wasFollowed ? `已取消关注《${book.name}》的更新` : `已关注《${book.name}》的更新`)
  emit('changed')
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
  if (!selectMode.value) selected.value = new Set()
  note.value = ''
}

function toggleSelect(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

function selectAllVisible(): void {
  const next = new Set(selected.value)
  for (const b of visibleBooks.value) next.add(b.id)
  selected.value = next
}

function clearSelection(): void {
  selected.value = new Set()
}

function openCategoryDialog(): void {
  if (!selected.value.size) return
  catValue.value = ''
  // 使用独立弹窗（不是分类下拉）
  catDialogOpen.value = true
}

function applyCategory(): void {
  const cat = catValue.value.trim()
  if (!cat) return
  const n = batchSetKind([...selected.value], cat)
  // 新分类记进 tags（下次分类筛选/设置里也能看到）
  try {
    const all = getTags()
    if (!all.includes(cat)) saveTags([...all, cat])
  } catch {
    /* ignore */
  }
  catDialogOpen.value = false
  note.value = `已把 ${n} 本书归入「${cat}」`
  emit('changed')
}

function removeSelected(): void {
  const n = selected.value.size
  if (!n) return
  try {
    if (typeof window.confirm === 'function' && !window.confirm(`确定删除选中的 ${n} 本书吗？`)) return
  } catch {
    /* ignore */
  }
  const removed = batchRemoveBooks([...selected.value])
  selected.value = new Set()
  note.value = `已删除 ${removed} 本书`
  // 用删掉的条数判断是否已清空（props.books 要等 emit 后父组件 reload 才更新）
  if (removed >= props.books.length) toggleSelectMode()
  emit('changed')
}

async function exportSelected(): Promise<void> {
  if (!selected.value.size || exporting.value) return
  let dir = ''
  try {
    // 审核整改：导出目录由 preload 自己弹目录对话框并记住（之后的写入只允许落在该目录）
    const picked = await (window as any).api?.pickExportDirectory?.()
    dir = typeof picked === 'string' ? picked : ''
  } catch (e) {
    console.error('pickExportDirectory error', e)
  }
  if (!dir) return
  exporting.value = true
  note.value = '正在导出…'
  try {
    const res = await batchExportBooks(selectedBooks.value, dir)
    note.value = `已导出 ${res.ok} 本${res.failed ? `（${res.failed} 本失败）` : ''}到 ${res.dir}`
    if (res.ok > 0) {
      exportReady.value = true
      exportVersion.value++
    }
  } catch (e: any) {
    note.value = '导出失败：' + String(e?.message || e)
  } finally {
    exporting.value = false
  }
}

/** 搜索框推送「有更新」：直接切到更新筛选（由 App 通过 ref 调用）。 */
function showUpdates(): void {
  updateOnly.value = true
  catOpen.value = false
  sortOpen.value = false
  moreOpen.value = false
}

defineExpose({ showUpdates })
</script>

<template>
  <section class="shelf">
    <!-- 工具面板：浮玉玻璃小浮面；在线搜书 / 分类 / 有更新 / 多选 / 关闭阅读器 / 更多 全在一行（搜索与导入已上移 App topbar） -->
    <div class="tool-panel">
      <div class="toolbar-line">
        <div class="action-row">
          <button class="icon-btn tool" type="button" title="在线搜书" aria-label="在线搜书" @click="emit('online-search')">
            <Icon name="i-globe" :size="16" aria-hidden="true" />
          </button>
        </div>

        <span class="line-divider" aria-hidden="true"></span>

        <!-- 分类收成「全部 ▾」下拉：3×3 网格 + 等宽计数 -->
        <div class="tool-wrap">
          <button
            class="icon-btn tool with-label"
            type="button"
            aria-haspopup="true"
            :aria-expanded="catOpen"
            title="按分类筛选"
            @click.stop="toggleCat"
          >
            <Icon name="i-filter" :size="16" aria-hidden="true" />
            <span>{{ activeTag }}</span>
            <Icon name="i-chev" class="chev" :size="12" aria-hidden="true" />
          </button>
          <div v-if="catOpen" class="menu cat-menu" role="menu" aria-label="按分类筛选">
            <div class="menu-title">按分类筛选</div>
            <div class="cats" role="tablist" aria-label="书籍分类">
              <button
                v-for="tag in tags"
                :key="tag.name"
                type="button"
                class="cat"
                role="tab"
                :aria-selected="activeTag === tag.name"
                @click="activeTag = tag.name; catOpen = false"
              >
                {{ tag.name }}<span class="cnt">{{ tag.count }}</span>
              </button>
            </div>
          </div>
        </div>

        <!-- 「有更新」筛选（关注书籍更新 · 规则版）：只显示关注中且 newChapters > 0 的书 -->
        <button
          v-if="updatedCount > 0"
          class="upd-filter"
          :class="{ 'is-active': updateOnly }"
          type="button"
          :aria-pressed="updateOnly"
          :title="updateOnly ? '显示全部书籍' : '只看有更新的书'"
          @click="updateOnly = !updateOnly"
        >
          <Icon name="i-sparkle" :size="13" aria-hidden="true" />
          <span>有更新 ({{ updatedCount }})</span>
        </button>

        <button
          class="icon-btn tool"
          :class="{ 'is-active': selectMode }"
          type="button"
          :aria-pressed="selectMode"
          title="多选模式"
          aria-label="多选模式"
          @click="toggleSelectMode"
        >
          <Icon name="i-check" :size="16" aria-hidden="true" />
        </button>

        <!-- 右端常驻：关闭阅读器（独立图标） + 更多（低频设置收纳） -->
        <div class="tool-tail">
          <button class="icon-btn tool close-reader" type="button" title="关闭阅读器" aria-label="关闭阅读器" @click="emit('close-reader')">
            <Icon name="i-exit" :size="16" aria-hidden="true" />
          </button>
          <div class="tool-wrap">
            <button
              class="icon-btn tool"
              type="button"
              aria-haspopup="menu"
              :aria-expanded="moreOpen"
              title="更多设置"
              aria-label="更多设置"
              @click.stop="toggleMore"
            >
              <Icon name="i-more" :size="16" aria-hidden="true" />
            </button>
            <div v-if="moreOpen" class="menu more-menu" role="menu" aria-label="更多设置">
              <div class="menu-title">更多 · 低频功能</div>
              <div class="menu-setting" title="网格视图每行书籍数">
                <div class="ms-head">
                  <Icon name="i-layout" :size="14" aria-hidden="true" />
                  <span>每行本数</span>
                  <b>{{ columns }}</b>
                </div>
                <input
                  class="cols-range"
                  type="range"
                  min="4"
                  max="8"
                  step="1"
                  :value="columns"
                  aria-label="每行本数"
                  @input="onColumnsInput"
                />
                <div class="ms-scale" aria-hidden="true"><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span></div>
              </div>
              <button class="menu-item" type="button" role="menuitem" @click="openIgnoreDialog">
                <Icon name="i-filter" :size="16" aria-hidden="true" />忽略文件名单
              </button>
              <div class="menu-sep" role="separator"></div>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('sources')">
                <Icon name="i-layers" :size="16" aria-hidden="true" />书源管理<span v-if="sourceCount !== null" class="mi-note">{{ sourceCount }} 源</span>
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('legado')">
                <Icon name="i-sync" :size="16" aria-hidden="true" />Legado 同步
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('stats')">
                <Icon name="i-chart" :size="16" aria-hidden="true" />阅读统计
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('settings')">
                <Icon name="i-sliders" :size="16" aria-hidden="true" />阅读设置
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('global-search', (query || '').trim())">
                <Icon name="i-book" :size="16" aria-hidden="true" />跨书全文搜索
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('mask')">
                <Icon name="i-eyeoff" :size="16" aria-hidden="true" />摸鱼增强
              </button>
              <div class="menu-sep" role="separator"></div>
              <button class="menu-item" type="button" role="menuitem" @click="closeMenus(); emit('backup')">
                <Icon name="i-backup" :size="16" aria-hidden="true" />数据备份与恢复
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="exportBookList">
                <Icon name="i-folder" :size="16" aria-hidden="true" />导出书单
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="onClearCache">
                <Icon name="i-clear" :size="16" aria-hidden="true" />清理缓存
              </button>
              <button class="menu-item" type="button" role="menuitem" @click="onHelp">
                <Icon name="i-help" :size="16" aria-hidden="true" />帮助与反馈
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ExportResultActions
      v-if="exportReady"
      class="shelf-export-actions"
      :version="exportVersion"
      @trashed="exportReady = false"
    />

    <!-- 启动行内更新提示：源码保留（bookUpdates 测试标记）；新「有更新」横排可见时不再同时出现（8.3-13 视觉去重） -->
    <div v-if="showUpdateNotice && !updatedCount && !hasQuery" class="update-notice" role="status" aria-live="polite">
      <span class="un-dot" aria-hidden="true"></span>
      <span class="un-text"><b>{{ updatedCount }} 本书有更新</b>：{{ updatedSummary }}</span>
      <button class="un-link" type="button" @click="showUpdatedOnly">只看有更新</button>
      <button
        v-if="topUpdatedBook"
        class="un-link"
        type="button"
        :title="`《${topUpdatedBook.name}》新章速览`"
        @click="emit('new-chapter-brief', topUpdatedBook)"
      >新章速览</button>
      <button class="un-x" type="button" title="关闭更新提示" aria-label="关闭更新提示" @click="updateNoticeDismissed = true">
        <Icon name="i-x" :size="13" aria-hidden="true" />
      </button>
    </div>

    <div v-if="selectMode" class="selbar">
      <span class="sel-count">已选 <b>{{ selected.size }}</b> 本</span>
      <button class="btn sm" type="button" @click="selectAllVisible">全选当前</button>
      <button class="btn sm" type="button" :disabled="!selected.size" @click="clearSelection">清空</button>
      <span class="sel-gap"></span>
      <button class="btn sm" type="button" :disabled="!selected.size" @click="openCategoryDialog">批量分类</button>
      <button class="btn sm" type="button" :disabled="!selected.size" @click="removeSelected">批量删除</button>
      <button class="btn sm" type="button" :disabled="!selected.size || exporting" @click="exportSelected">批量导出 TXT</button>
      <span v-if="note" class="sel-note">{{ note }}</span>
    </div>

    <!-- 主滚动区：hero 继续阅读 → 有更新横排 → 书架头 → 网格/空态 -->
    <div class="list-scroll">
      <!-- 浮玉 hero：继续阅读（独立轻量结构，不复用 BookCard）；搜索过滤/空态时隐藏，避免把结果与空态挤出首屏 -->
      <section v-if="continueBook && !hasQuery" class="hero" aria-label="继续阅读">
        <div class="hero-cover" :style="heroCoverStyle" aria-hidden="true">
          <span class="hero-cover-name">{{ continueBook.name }}</span>
          <span class="hero-cover-seal">{{ (continueBook.name || '书').slice(0, 1) }}</span>
        </div>
        <div class="hero-main">
          <div class="hero-eyebrow">
            <span class="pulse" aria-hidden="true"></span>{{ continueHasHistory ? '继续阅读' : '开始阅读' }}
          </div>
          <h2 :title="continueBook.name">{{ continueBook.name }}</h2>
          <div v-if="continueSub" class="hero-sub">{{ continueSub }}</div>
        </div>
        <div class="hero-side">
          <div class="ring" :style="{ '--p': continuePercent }" role="img" :aria-label="`已读 ${continuePercent}%`">
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <circle class="rb" cx="32" cy="32" r="27" />
              <circle class="rf" cx="32" cy="32" r="27" />
            </svg>
            <span>{{ continuePercent }}%</span>
          </div>
          <button class="hero-go" type="button" @click="continueBook && emit('open', continueBook)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>{{ continueHasHistory ? '继续阅读' : '开始阅读' }}
          </button>
          <button class="hero-card-btn" type="button" title="用这本书生成一张书卡 / 金句图" @click="continueBook && emit('share-card', continueBook)">
            生成书卡
          </button>
        </div>
      </section>

      <!-- 有更新横向行：关注书籍更新 · 规则版（不调 AI）；每张 up-card 独立轻结构，不复用 BookCard -->
      <section v-if="updatedCount > 0 && !hasQuery" class="updates-area updates-row" aria-label="有更新的书">
        <div class="updates-head">
          <h2>有更新 {{ updatedCount }} 本</h2>
          <button class="up-all" type="button" @click="updateOnly = true">查看全部</button>
        </div>
        <div class="up-row">
          <button
            v-for="b in updatedBooks.slice(0, 12)"
            :key="b.id"
            class="up-card"
            type="button"
            :title="`打开《${b.name}》`"
            @click="emit('open', b)"
          >
            <span class="up-cv" :style="upCoverStyle(b)" aria-hidden="true">{{ (b.name || '书').slice(0, 1) }}</span>
            <span class="up-tx">
              <b>{{ b.name }}</b>
              <span><em>+{{ getNewChapterCount(b) }} 章</em><template v-if="b.author"> · {{ b.author }}</template></span>
            </span>
            <span class="up-go">看新章</span>
          </button>
        </div>
      </section>

      <div class="books-head">
        <h2>我的书架</h2>
        <span class="count">显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本</span>
        <button
          class="head-daily"
          type="button"
          title="根据你的书架口味，今日推荐 3 本"
          aria-label="每日推荐"
          @click="emit('daily-recommend')"
        >
          <Icon name="i-sparkle" :size="13" aria-hidden="true" />每日推荐
        </button>
        <button
          v-if="updatedCount > 0"
          class="head-upd"
          :class="{ 'is-active': updateOnly }"
          type="button"
          :aria-pressed="updateOnly"
          :title="updateOnly ? '显示全部书籍' : '只看有更新的书'"
          @click="updateOnly = !updateOnly"
        >{{ updatedCount }} 本有更新</button>
        <span class="rule" aria-hidden="true"></span>
        <!-- 书架头右侧控件：排序 / 视图切换 / 今日阅读 -->
        <div class="head-tools">
          <div class="tool-wrap">
            <button
              class="icon-btn tool"
              type="button"
              aria-haspopup="true"
              :aria-expanded="sortOpen"
              :title="`排序方式：${sortLabel}`"
              aria-label="排序方式"
              @click.stop="toggleSort"
            >
              <Icon name="i-sort" :size="16" aria-hidden="true" />
            </button>
            <div v-if="sortOpen" class="menu sort-menu" role="menu" aria-label="排序方式">
              <div class="menu-title">排序方式</div>
              <button
                v-for="o in BOOK_SORT_OPTIONS"
                :key="o.value"
                type="button"
                class="menu-item"
                :class="{ 'is-active': sortMode === o.value }"
                role="menuitemradio"
                :aria-checked="sortMode === o.value"
                @click="chooseSort(o.value)"
              >{{ o.label }}</button>
            </div>
          </div>
          <div class="view-switch" role="group" aria-label="视图切换">
            <button type="button" title="网格视图" aria-label="网格视图" :aria-pressed="viewMode === 'grid'" @click="viewMode = 'grid'">
              <Icon name="i-grid" :size="15" aria-hidden="true" />
            </button>
            <button type="button" title="列表视图" aria-label="列表视图" :aria-pressed="viewMode === 'list'" @click="viewMode = 'list'">
              <Icon name="i-list" :size="15" aria-hidden="true" />
            </button>
          </div>
          <span class="today" :title="`今日阅读 ${todayMinutes} 分钟`">今日 <b>{{ todayMinutes }}′</b></span>
        </div>
      </div>

      <div
        v-if="sortedBooks.length"
        class="grid"
        :class="{ 'is-list': viewMode === 'list' }"
        :style="{ '--book-cols': columns, '--book-scale': shelfScale(columns) }"
      >
        <BookCard
          v-for="book in sortedBooks"
          :key="book.id"
          :book="book"
          :selectable="selectMode"
          :selected="selected.has(book.id)"
          :view="viewMode"
          @open="emit('open', $event)"
          @chapters="emit('chapters', $event)"
          @search="emit('search', $event)"
          @switch-source="emit('switch-source', $event)"
          @refresh="onRefreshBook"
          @toggle-follow="onToggleFollow"
          @toggle-select="toggleSelect($event.id)"
          @new-chapter-brief="emit('new-chapter-brief', $event)"
        />
      </div>
      <div v-else class="no-match">
        <div class="empty-state" role="status">
          <span class="es-ico" aria-hidden="true"><Icon :name="hasQuery ? 'i-search' : 'i-book'" :size="26" /></span>
          <h3>{{ hasQuery ? '没有找到匹配的书' : updateOnly ? '没有有更新的书' : '这个分类下还没有书' }}</h3>
          <p v-if="hasQuery">没有找到和「{{ queryText }}」相关的书，换个关键词试试，或者去在线书源找找。</p>
          <p v-else-if="updateOnly">打开有更新的书后，更新徽标会自动清除。也可以回去看全部书籍。</p>
          <p v-else>换个分类看看，或者把书加入这个分类。</p>
          <div v-if="hasQuery" class="empty-actions">
            <button class="btn" type="button" @click="clearQuery">清空搜索</button>
            <button class="btn primary" type="button" @click="emit('online-search')">去在线搜书找找</button>
          </div>
          <div v-else-if="updateOnly" class="empty-actions">
            <button class="btn" type="button" @click="updateOnly = false">查看全部书籍</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="catDialogOpen" class="mini-mask" @mousedown.self="catDialogOpen = false">
      <div class="mini-dialog" role="dialog" aria-modal="true" aria-label="批量分类">
        <h4>批量分类（{{ selected.size }} 本）</h4>
        <input v-model="catValue" class="cat-input" list="shelf-cat-list" placeholder="输入或选择分类名" aria-label="分类名" />
        <datalist id="shelf-cat-list">
          <option v-for="c in knownCats" :key="c" :value="c" />
        </datalist>
        <div class="mini-actions">
          <button class="btn sm" type="button" @click="catDialogOpen = false">取消</button>
          <button class="btn sm primary" type="button" :disabled="!catValue.trim()" @click="applyCategory">确定</button>
        </div>
      </div>
    </div>

    <div v-if="helpOpen" class="mini-mask" @mousedown.self="helpOpen = false">
      <div class="mini-dialog help-dialog" role="dialog" aria-modal="true" aria-label="帮助与反馈">
        <header class="help-head">
          <span class="help-ico" aria-hidden="true"><Icon name="i-help" :size="18" /></span>
          <h4>帮助与反馈</h4>
          <button class="help-x" type="button" aria-label="关闭帮助" @click="helpOpen = false">
            <Icon name="i-close" :size="16" aria-hidden="true" />
          </button>
        </header>

        <div class="help-sections">
          <section class="help-sec">
            <h5><span class="hs-ico" aria-hidden="true"><Icon name="i-search" :size="14" /></span>搜索与筛选</h5>
            <ul class="help-list">
              <li>顶部搜索框按书名 / 作者 / 分类实时筛选，回车开启跨书全文搜索。</li>
              <li>「分类」下拉按分类筛选；「排序」可按阅读历史 / 字数 / 进度 / 书名排列。</li>
            </ul>
          </section>
          <section class="help-sec">
            <h5><span class="hs-ico" aria-hidden="true"><Icon name="i-layout" :size="14" /></span>显示与布局</h5>
            <ul class="help-list">
              <li>网格视图每行 4–8 本：在「更多 → 每行本数」里调。</li>
              <li>列表视图：书名 / 阅读进度与章节 / 最近阅读 / 继续阅读。</li>
              <li>多选模式可批量分类、删除或导出 TXT。</li>
            </ul>
          </section>
          <section class="help-sec">
            <h5><span class="hs-ico" aria-hidden="true"><Icon name="i-sync" :size="14" /></span>数据同步</h5>
            <ul class="help-list">
              <li>书源管理：导入、测速在线书源；Legado 同步可从阅读 APP 获取书架。</li>
              <li>数据备份与恢复：导出的 JSON 可迁移到另一台电脑。</li>
            </ul>
          </section>
        </div>

        <div class="help-keys">
          <h5><span class="hs-ico" aria-hidden="true"><Icon name="i-sliders" :size="14" /></span>快捷键</h5>
          <div class="key-table" role="table" aria-label="快捷键">
            <div class="key-row key-head" role="row"><span role="columnheader">操作</span><span role="columnheader">按键</span></div>
            <div class="key-row" role="row"><span>聚焦书架搜索</span><kbd>Ctrl+K</kbd></div>
            <div class="key-row" role="row"><span>跨书全文搜索</span><kbd>搜索框回车</kbd></div>
            <div class="key-row" role="row"><span>关闭菜单 / 弹窗</span><kbd>Esc</kbd></div>
          </div>
        </div>

        <div class="help-feedback">
          <span>遇到问题或有建议？</span>
          <button class="feedback-link" type="button" @click="copyFeedbackTemplate">反馈问题</button>
          <span v-if="feedbackNote" class="feedback-note" role="status">{{ feedbackNote }}</span>
        </div>
        <div class="mini-actions">
          <button class="btn sm primary" type="button" @click="helpOpen = false">知道了</button>
        </div>
      </div>
    </div>

    <div v-if="ignoreOpen" class="mini-mask" @mousedown.self="ignoreOpen = false">
      <div class="mini-dialog ignore-dialog" role="dialog" aria-modal="true" aria-label="忽略文件名单">
        <h4>忽略文件名单</h4>
        <p class="ignore-hint">导入和书架会跳过这些文件（每行一条，支持 * 和 ? 通配）。</p>
        <textarea v-model="ignoreText" class="ignore-input" rows="5" spellcheck="false" placeholder="例如：_tmp_*" aria-label="忽略文件名单"></textarea>
        <p class="ignore-builtin">内置规则（始终生效）：{{ DEFAULT_IGNORE_PATTERNS.join('、') }}</p>
        <p v-if="ignoreNotice" class="ignore-note" role="status">{{ ignoreNotice }}</p>
        <div class="mini-actions">
          <button class="btn sm" type="button" @click="ignoreOpen = false">关闭</button>
          <button class="btn sm primary" type="button" @click="saveIgnoreDialog">保存名单</button>
        </div>
      </div>
    </div>

    <Transition name="toast">
      <div v-if="flashMsg" class="shelf-toast" role="status" aria-live="polite">{{ flashMsg }}</div>
    </Transition>
  </section>
</template>

<style scoped>
/* 书架撑满父容器；只有书目区域滚动（工具行 / 更新提示 / 多选条固定） */
.shelf {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 0 20px 0;
  box-sizing: border-box;
}

/* 主滚动区：hero + 有更新横排 + 书架头 + 网格 */
.list-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 0 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scrollbar-width: thin;
}

/* ---------- 工具行：浮玉玻璃小浮面 ---------- */
.tool-panel {
  flex: none;
  margin-top: 10px;
  padding: 7px 9px;
  background: var(--glass, rgba(252, 251, 248, .66));
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid var(--glass-border, rgba(255, 255, 255, .72));
  border-radius: var(--r-fuyu-lg, 22px);
  box-shadow: var(--shadow-glass, 0 18px 44px -22px rgba(28, 26, 21, .42), 0 2px 6px rgba(28, 26, 21, .05));
  position: relative;
  z-index: 8;
  box-sizing: border-box;
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .tool-panel { background: var(--bg-surface); }
}

.toolbar-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.line-divider { width: 1px; height: 20px; background: var(--border-subtle); flex: none; margin: 0 2px; }

/* 操作区：在线搜书（导入已上移 App topbar） */
.action-row { display: flex; align-items: center; gap: 6px; }

/* 工具行里的紧凑图标按钮 */
.icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  display: grid;
  place-items: center;
  color: var(--text-2);
  cursor: pointer;
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.icon-btn:hover { border-color: var(--brand-line); background: var(--brand-soft); color: var(--brand-ink); }
.icon-btn.tool { width: 36px; height: 36px; border-radius: 12px; border-color: transparent; background: transparent; }
.icon-btn.tool:hover,
.icon-btn.tool[aria-expanded="true"],
.icon-btn.tool.is-active { background: var(--brand-soft); border-color: var(--brand-line); color: var(--brand-ink); }
.icon-btn.tool.with-label { width: auto; padding: 0 10px; display: inline-flex; gap: 6px; font-size: 12px; color: var(--text-2); }
.chev { color: var(--text-4); }
.icon-btn.tool.close-reader { color: var(--text-3); }
.icon-btn.tool.close-reader:hover { background: var(--accent-50); border-color: var(--accent-line); color: var(--accent-600); }

.tool-tail { margin-left: auto; display: flex; align-items: center; gap: 4px; flex: none; padding-left: 4px; }
.tool-wrap { position: relative; }

/* 通用下拉 */
.menu {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  z-index: 60;
  min-width: 222px;
  padding: 7px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-fuyu-md, 14px);
  box-shadow: var(--shadow-3);
}
.menu-title { padding: 8px 10px 6px; font-size: 10.5px; letter-spacing: .1em; color: var(--text-4); }
.menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  font-size: 12.5px;
  color: var(--text-2);
  text-align: left;
  cursor: pointer;
}
.menu-item:hover { background: var(--brand-soft); color: var(--brand-ink); }
.menu-item.is-active { background: var(--brand-soft); color: var(--brand-ink); font-weight: 600; }
.menu-item.is-active::after { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--brand); margin-left: auto; }
.mi-note { margin-left: auto; font-size: 10px; color: var(--text-4); font-family: var(--font-mono); }
.menu-sep { height: 1px; background: var(--border-subtle); margin: 6px 4px; }
.more-menu { min-width: 224px; max-height: min(72vh, 560px); overflow-y: auto; }

/* 更多菜单内的每行本数设置 */
.menu-setting { padding: 7px 10px 8px; margin: 2px 2px 4px; border-radius: var(--r-sm); background: var(--bg-inset); }
.ms-head { display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: var(--text-2); }
.ms-head b { margin-left: auto; padding: 2px 7px; border-radius: 5px; background: var(--brand-soft); color: var(--brand-ink); font: 600 11px var(--font-mono); }
.menu-setting input[type=range] {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  margin: 11px 0 6px;
  border-radius: 99px;
  background: var(--paper-200);
  outline: none;
  cursor: pointer;
}
.menu-setting input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--brand);
  border: 2px solid var(--bg-surface);
  box-shadow: 0 0 0 1px var(--brand);
}
.ms-scale { display: flex; justify-content: space-between; padding: 0 2px; font: 10px var(--font-mono); color: var(--text-4); }

/* 分类下拉：3×3 网格 + 等宽计数 */
.cat-menu { right: auto; left: 0; min-width: 320px; }
.cat-menu .cats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 0 4px 4px; }
.cat {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--r-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-3);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.cat:hover { background: var(--paper-100); color: var(--text-1); }
.cat .cnt { font-family: var(--font-mono); font-size: 10.5px; color: var(--text-4); }
.cat[aria-selected="true"] { background: var(--brand-soft); color: var(--brand-ink); border-color: var(--brand-line); font-weight: 600; }
.cat[aria-selected="true"] .cnt { color: var(--brand); }

/* 「有更新」筛选 chip（关注书籍更新 · 规则版）：只有存在更新时才出现 */
.upd-filter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-full);
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.upd-filter :deep(.moyu-icon) { color: var(--accent-500); }
.upd-filter:hover { border-color: var(--border-strong); color: var(--text-1); }
.upd-filter.is-active { background: var(--brand-soft); border-color: var(--brand-line); color: var(--brand-ink); font-weight: 600; }

/* 视图切换 */
.view-switch { display: inline-flex; gap: 2px; padding: 3px; background: var(--bg-inset); border: 1px solid var(--border-subtle); border-radius: 12px; }
.view-switch button {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  display: grid;
  place-items: center;
  color: var(--text-4);
  padding: 0;
  cursor: pointer;
  transition: background var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1)), color var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.view-switch button:hover { color: var(--text-2); }
.view-switch button[aria-pressed="true"] { background: var(--bg-surface); color: var(--brand); box-shadow: var(--shadow-1); }

.today { display: inline-flex; align-items: baseline; gap: 3px; color: var(--text-3); font-size: 12px; white-space: nowrap; padding: 0 2px; }
.today b { font-family: var(--font-mono); font-size: 13px; font-weight: 600; color: var(--brand-ink); }

/* ---------- 浮玉 hero：继续阅读（深松玉渐变 + 光晕 + 进度环） ---------- */
.hero {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 18px 24px;
  border-radius: var(--r-fuyu-xl, 28px);
  overflow: hidden;
  color: #fff;
  background: linear-gradient(118deg, #0f7261 0%, #0b5449 48%, #093f3a 100%);
  box-shadow: 0 26px 46px -26px rgba(11, 84, 73, .8), inset 0 1px 0 rgba(255, 255, 255, .2);
  box-sizing: border-box;
}
.hero::before {
  content: "";
  position: absolute;
  right: -70px;
  top: -190px;
  width: 460px;
  height: 460px;
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(circle, rgba(140, 222, 200, .55), transparent 62%);
}
.hero::after {
  content: "";
  position: absolute;
  left: -80px;
  bottom: -170px;
  width: 360px;
  height: 360px;
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(circle, rgba(255, 214, 150, .26), transparent 62%);
}
.hero-cover {
  position: relative;
  z-index: 1;
  flex: none;
  width: 92px;
  aspect-ratio: 3 / 4;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 12px 10px 10px 15px;
  border-radius: 6px 12px 12px 6px;
  overflow: hidden;
  background: linear-gradient(155deg, var(--hero-cv-bg, #0F7B68), var(--hero-cv-bg2, #093F3A));
  color: var(--hero-cv-ink, #F8F6F1);
  box-shadow: 0 22px 30px -14px rgba(0, 0, 0, .6), 0 0 0 1px rgba(255, 255, 255, .08);
  transform: rotate(-4.5deg) translateY(2px);
  transition: transform .65s var(--spring, cubic-bezier(.22, 1.28, .36, 1));
  box-sizing: border-box;
}
.hero:hover .hero-cover { transform: rotate(0deg) translateY(-3px) scale(1.035); }
.hero-cover::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 9px;
  background: linear-gradient(90deg, rgba(0, 0, 0, .22), rgba(0, 0, 0, 0));
  pointer-events: none;
}
.hero-cover::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(158deg, rgba(255, 255, 255, .22), rgba(255, 255, 255, 0) 44%, rgba(0, 0, 0, .10));
}
.hero-cover-name {
  position: relative;
  z-index: 1;
  font-family: var(--font-serif);
  font-weight: 600;
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: .04em;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.hero-cover-seal {
  position: relative;
  z-index: 1;
  align-self: flex-end;
  margin-top: 7px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid currentColor;
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: 11px;
  opacity: .82;
}
.hero-main { position: relative; z-index: 1; min-width: 0; flex: 1; }
.hero-eyebrow { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; letter-spacing: .05em; color: rgba(255, 255, 255, .84); }
.hero-eyebrow .pulse { width: 7px; height: 7px; border-radius: 50%; background: #9be8d2; box-shadow: 0 0 0 0 rgba(155, 232, 210, .7); animation: heroPulse 2.2s infinite; }
@keyframes heroPulse {
  0% { box-shadow: 0 0 0 0 rgba(155, 232, 210, .55); }
  70% { box-shadow: 0 0 0 9px rgba(155, 232, 210, 0); }
  100% { box-shadow: 0 0 0 0 rgba(155, 232, 210, 0); }
}
.hero h2 {
  margin: 4px 0 4px;
  font-family: var(--font-serif);
  font-size: 28px;
  font-weight: 600;
  letter-spacing: .04em;
  line-height: 1.22;
  text-shadow: 0 2px 12px rgba(0, 0, 0, .18);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hero-sub { font-size: 12.5px; color: rgba(255, 255, 255, .74); letter-spacing: .02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hero-side { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; gap: 12px; flex: none; }
.ring { position: relative; width: 58px; height: 58px; flex: none; }
.ring svg { width: 100%; height: 100%; transform: rotate(-90deg); display: block; }
.ring circle { fill: none; stroke-width: 5.5; stroke-linecap: round; }
.ring .rb { stroke: rgba(255, 255, 255, .18); }
.ring .rf { stroke: #9be8d2; stroke-dasharray: 169.6; stroke-dashoffset: calc(169.6 * (1 - var(--p, 0) / 100)); transition: stroke-dashoffset 1.3s var(--ease, cubic-bezier(.22, .7, .2, 1)); }
.ring span { position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; font-weight: 650; font-variant-numeric: tabular-nums; color: #fff; }
.hero-go {
  height: 36px;
  padding: 0 16px 0 13px;
  border: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  cursor: pointer;
  background: #fdfdfb;
  color: #0b5a4d;
  font-size: 13px;
  font-weight: 650;
  box-shadow: 0 12px 24px -12px rgba(0, 0, 0, .55), inset 0 1px 0 #fff;
  transition: transform .26s var(--spring, cubic-bezier(.22, 1.28, .36, 1)), box-shadow .26s;
}
.hero-go svg { width: 12px; height: 12px; fill: currentColor; }
.hero-go:hover { transform: translateY(-1px) scale(1.02); box-shadow: 0 16px 28px -12px rgba(0, 0, 0, .6); }
.hero-go:active { transform: scale(.96); }
.hero-card-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .26);
  background: rgba(255, 255, 255, .10);
  color: rgba(255, 255, 255, .9);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .03em;
  backdrop-filter: blur(8px);
  transition: background .2s var(--ease-out), transform .2s var(--spring);
}
.hero-card-btn:hover { background: rgba(255, 255, 255, .18); transform: translateY(-1px); }
.hero-card-btn:active { transform: scale(.96); }
.shelf-export-actions { margin-top: 8px; }

/* ---------- 「有更新」横向行（白卡圆角 18px） ---------- */
.updates-area { flex: none; min-width: 0; }
.updates-head { display: flex; align-items: baseline; gap: 10px; padding: 0 4px 10px; }
.updates-head h2 { margin: 0; font-family: var(--font-serif); font-size: 18px; font-weight: 600; letter-spacing: .05em; color: var(--text-1); }
.updates-head .up-all {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--brand-ink);
  font-size: 12.5px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background .2s;
}
.updates-head .up-all::after { content: " →"; }
.updates-head .up-all:hover { background: var(--brand-soft); }
.up-row { display: flex; gap: 12px; overflow-x: auto; padding: 2px 2px 10px; scroll-snap-type: x mandatory; scrollbar-width: none; }
.up-row::-webkit-scrollbar { display: none; }
.up-card {
  flex: 0 0 240px;
  scroll-snap-align: start;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px 10px 11px;
  text-align: left;
  cursor: pointer;
  appearance: none;
  font-family: inherit;
  border-radius: 18px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-card, 0 1px 2px rgba(28, 26, 21, .05), 0 12px 26px -18px rgba(28, 26, 21, .3));
  transition: transform .38s var(--spring, cubic-bezier(.22, 1.28, .36, 1)), box-shadow .3s;
  position: relative;
  box-sizing: border-box;
}
.up-card:hover { transform: translateY(-3px); box-shadow: 0 2px 4px rgba(28, 26, 21, .05), 0 20px 30px -18px rgba(28, 26, 21, .38); }
.up-card:active { transform: scale(.985); }
.up-card:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
.up-cv {
  width: 42px;
  height: 56px;
  flex: none;
  border-radius: 7px;
  overflow: hidden;
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-weight: 600;
  font-size: 15px;
  background: linear-gradient(155deg, var(--up-cv-bg, #0F7B68), var(--up-cv-bg2, #093F3A));
  color: var(--up-cv-ink, #F8F6F1);
  box-shadow: 0 8px 14px -9px rgba(0, 0, 0, .5);
}
.up-tx { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.up-tx b { font-size: 13px; font-weight: 650; letter-spacing: .01em; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.up-tx span { margin-top: 2px; font-size: 11px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.up-tx span em { --upd-ink: #96411F; font-style: normal; color: var(--upd-ink); font-weight: 600; }
/* 深色主题仍由 token 提供浅橙字（#ffab8f on #1e1c18 = 9.29:1）；浅色加深为 #96411F on #FFFFFF = 6.83:1（原 4.38:1） */
html[data-theme="dark"] .up-tx span em { --upd-ink: var(--accent-600); }
.up-go {
  flex: none;
  height: 28px;
  padding: 0 11px;
  border-radius: 99px;
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 650;
  color: var(--brand-ink);
  background: var(--brand-soft);
  border: 1px solid var(--brand-line);
  transition: background .2s;
}
.up-card:hover .up-go { background: var(--brand-soft-2, var(--jade-100)); }

/* ---------- 书架头：我的书架 + 计数 + 每日推荐 + 右侧控件（排序 / 视图 / 今日） ---------- */
.books-head {
  flex: none;
  margin: 4px 0 0;
  padding: 0 4px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  position: relative;
}
.books-head h2 { margin: 0; font-family: var(--font-serif); font-size: 20px; font-weight: 600; letter-spacing: .05em; color: var(--text-1); }
.books-head .count {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-3);
  background: var(--bg-inset);
  border: 1px solid var(--border-subtle);
  padding: 2px 8px;
  border-radius: 99px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.books-head .count b { font-family: var(--font-mono); font-weight: 600; color: var(--text-2); }
.books-head .head-daily {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  border-radius: var(--r-full);
  padding: 4px 10px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-2);
  white-space: nowrap;
  cursor: pointer;
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.books-head .head-daily :deep(.moyu-icon) { color: var(--brand); }
.books-head .head-daily:hover { border-color: var(--brand-line); color: var(--brand-ink); background: var(--brand-soft); }
.books-head .rule { flex: 1; height: 1px; background: linear-gradient(90deg, var(--border-subtle), transparent); margin-left: 6px; min-width: 12px; }
.books-head .head-upd {
  border: 0;
  background: transparent;
  padding: 4px 8px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 600;
  /* 浅色加深：在暖宣底 #F5F3ED 上 #9A4424 = 5.87:1（原 --accent-600 仅 3.95:1）；暗色由 token 覆盖 */
  --upd-ink: #9A4424;
  color: var(--upd-ink);
  white-space: nowrap;
  cursor: pointer;
}
html[data-theme="dark"] .books-head .head-upd { --upd-ink: var(--accent-600); }
.books-head .head-upd:hover,
.books-head .head-upd.is-active { background: var(--brand-soft); color: var(--brand-ink); }
.head-tools { display: flex; align-items: center; gap: 6px; flex: none; }
.head-tools .icon-btn.tool { width: 32px; height: 32px; }
.head-tools .view-switch { padding: 2px; }
.head-tools .view-switch button { width: 26px; height: 26px; }

/* 启动行内更新提示（源码保留；有新「有更新」横排时不再同时展示）：安静的一条，不是系统通知也不是弹窗 */
.update-notice {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 7px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-md);
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.5;
  box-shadow: var(--shadow-1);
}
.update-notice .un-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent-500); flex: none; }
.update-notice .un-text { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.update-notice .un-text b { color: var(--text-1); font-weight: 600; }
.update-notice .un-link {
  border: 0;
  background: transparent;
  color: var(--brand-ink);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  padding: 2px 5px;
  border-radius: 5px;
}
.update-notice .un-link:hover { background: var(--bg-inset); }
.update-notice .un-x {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-4);
  padding: 0;
  flex: none;
}
.update-notice .un-x:hover { background: var(--bg-inset); color: var(--text-1); }

.selbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 8px;
  padding: 8px 14px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-fuyu-md, 14px);
  background: var(--brand-soft);
  font-size: 12px;
}
.sel-count b { font-variant-numeric: tabular-nums; }
.sel-gap { flex: 1; }
.sel-note { font-size: 11px; color: var(--brand-ink); }

.grid {
  flex: none;
  display: grid;
  grid-template-columns: repeat(var(--book-cols, 5), minmax(0, 1fr));
  gap: calc(28px * var(--book-scale, 1)) calc(22px * var(--book-scale, 1));
  padding: 4px 4px 8px;
}
.grid.is-list { display: flex; flex-direction: column; gap: 8px; }

.no-match { flex: 1 1 auto; padding: 36px 16px 48px; }

/* P0-2 搜索无结果空态：复用阅读统计空态（.empty-state / .es-ico）的视觉结构 */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 34px 20px;
  text-align: center;
}
.es-ico {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  border: 1px solid var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
  margin-bottom: 4px;
}
.empty-state h3 { margin: 0; font-family: var(--font-serif); font-size: var(--fs-lg); color: var(--text-1); }
.empty-state p { margin: 0 0 6px; font-size: var(--fs-sm); color: var(--text-3); }
.empty-actions { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; }

.mini-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-overlay);
}
.mini-dialog {
  width: min(360px, 90vw);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-4);
}
.mini-dialog h4 { margin: 0; font-size: var(--fs-base); }

/* P1-4 帮助弹窗：三分组 + 快捷键表 + 反馈入口 */
.help-dialog { width: min(620px, 92vw); max-height: min(86vh, 720px); overflow-y: auto; gap: 14px; }
.help-head { display: flex; align-items: center; gap: 10px; }
.help-ico {
  width: 32px; height: 32px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 10px; border: 1px solid var(--brand-line); background: var(--brand-soft); color: var(--brand-ink);
}
.help-head h4 { flex: 1; margin: 0; font-family: var(--font-serif); font-size: var(--fs-lg); }
.help-x {
  width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 8px; background: transparent; color: var(--text-3);
}
.help-x:hover { background: var(--bg-inset); color: var(--text-1); }
.help-sections { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.help-sec { min-width: 0; padding: 10px 12px; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--bg-inset); }
.help-sec h5 { display: flex; align-items: center; gap: 6px; margin: 0 0 5px; font-size: 12px; color: var(--text-1); }
.hs-ico {
  width: 22px; height: 22px; flex: none; display: inline-flex; align-items: center; justify-content: center;
  border-radius: 7px; background: var(--brand-soft); color: var(--brand-ink);
}
.help-list { margin: 0; padding-left: 16px; font-size: 11.5px; line-height: 1.75; color: var(--text-2); }
.help-list li::marker { color: var(--brand); }
.help-keys { padding-top: 10px; border-top: 1px solid var(--border-subtle); }
.help-keys h5 { display: flex; align-items: center; gap: 6px; margin: 0 0 5px; font-size: 12px; color: var(--text-1); }
.key-table { display: flex; flex-direction: column; border: 1px solid var(--border-subtle); border-radius: 10px; overflow: hidden; }
.key-row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 12px; padding: 5px 10px; border-bottom: 1px solid var(--border-subtle); font-size: 12px; color: var(--text-2); }
.key-row:last-child { border-bottom: 0; }
.key-row.key-head { font-size: 10.5px; color: var(--text-4); background: var(--bg-inset); }
.key-row kbd {
  font: 600 11px var(--font-mono); color: var(--text-1);
  background: var(--bg-inset); border: 1px solid var(--border-default); border-radius: 5px; padding: 1px 7px;
}
.help-feedback { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--text-2); }
.feedback-link {
  border: 1px solid var(--brand-line); border-radius: 7px; padding: 3px 10px;
  background: var(--brand-soft); color: var(--brand-ink); font-size: 11.5px; cursor: pointer;
}
.feedback-link:hover { border-color: var(--brand); }
.feedback-note { font-size: 11px; color: var(--brand-ink); }

/* P0-1 忽略文件名单设置 */
.ignore-dialog { width: min(460px, 92vw); }
.ignore-hint { margin: 0; font-size: var(--fs-xs); color: var(--text-3); line-height: 1.6; }
.ignore-input {
  width: 100%; box-sizing: border-box; padding: 8px 10px;
  border: 1px solid var(--border-default); border-radius: 10px;
  background: var(--bg-surface); color: var(--text-1);
  font: 12px/1.6 var(--font-mono); resize: vertical;
}
.ignore-builtin { margin: 0; font-size: 11px; color: var(--text-4); line-height: 1.6; word-break: break-word; }
.ignore-note { margin: 0; font-size: 11.5px; color: var(--brand-ink); }

.cat-input {
  height: 36px;
  border: 1px solid var(--border-default);
  border-radius: 10px;
  padding: 0 10px;
  background: var(--bg-surface);
  font-size: var(--fs-sm);
}
.mini-actions { display: flex; justify-content: flex-end; gap: 8px; }

.shelf-toast {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 200;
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

/* 窄窗断点：加上 W1 左侧 rail 宽度后略上调（1240 / 1080 / 860 / 760 / 520） */
@media (max-width: 1240px) {
  .shelf { padding: 0 18px 0; }
  .today { display: none; }
  .grid { gap: 24px 20px; }
}
@media (max-width: 1080px) {
  .shelf { padding: 0 16px 0; }
  .toolbar-line { gap: 5px; }
  .icon-btn,
  .icon-btn.tool { width: 32px; height: 32px; }
  .line-divider { display: none; }
  .upd-filter { padding: 0 8px; }
  .icon-btn.tool.with-label { padding: 0 8px; gap: 4px; }
  .books-head h2 { font-size: 18px; }
  .updates-head h2 { font-size: 17px; }
}
@media (max-width: 860px) {
  .hero { padding: 16px; gap: 14px; flex-wrap: wrap; border-radius: var(--r-fuyu-lg, 22px); }
  .hero-cover { width: 64px; }
  .hero-main { flex: 1 1 58%; }
  .hero h2 { font-size: 21px; }
  .hero-side { flex-direction: row; width: 100%; justify-content: flex-end; gap: 12px; }
  .ring { width: 46px; height: 46px; }
  .hero-go { height: 34px; font-size: 12.5px; }
  .books-head .rule { display: none; }
  .head-tools { margin-left: auto; }
}
@media (max-width: 760px) {
  .shelf { padding: 0 12px 0; }
  .tool-panel { padding: 6px 7px; }
  .cat-menu { min-width: 280px; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px 14px; }
  .help-sections { grid-template-columns: 1fr; }
  .up-card { flex-basis: 216px; }
}
@media (max-width: 520px) {
  .shelf { padding: 0 10px 0; }
  .grid { gap: 18px 10px; }
  .tool-tail { padding-left: 0; }
  .books-head { gap: 8px; }
  .hero { padding: 14px; gap: 12px; }
  .hero h2 { font-size: 18px; }
  .updates-head h2 { font-size: 16px; }
  .up-row { gap: 10px; }
}
</style>
