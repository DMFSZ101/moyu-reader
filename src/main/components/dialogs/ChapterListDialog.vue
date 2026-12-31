<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import ExportResultActions from '../ExportResultActions.vue'
import type { Book, ChapterItem } from '../../../shared/types'
import { reopenAt } from '../../readerController'
import {
  CHAPTER_PAGE_SIZE,
  SEARCH_CONTEXT_CHARS,
  SEARCH_MAX_HITS,
  chapterIndexAt,
  chapterPage,
  chapterPageCount,
  getChapters,
  searchInBook,
  type BookSearchHit,
} from '../../chapters'
import {
  addBatchCacheTask,
  exportTxt,
  readBatchCacheIndices,
  type BatchCacheProgress,
  type ExportTxtProgress,
} from '../../batchCache'

type TabKey = 'chapters' | 'search'

const props = withDefaults(defineProps<{ book: Book; initialTab?: TabKey }>(), { initialTab: 'chapters' })
const emit = defineEmits<{ (e: 'close'): void }>()

const chapters = ref<ChapterItem[]>([])
const loading = ref(true)
const loadError = ref('')
const page = ref(0)
/** P1-5：跳章输入（1-based 章号） */
const jumpChapter = ref<number | null>(null)
const jumpError = ref('')

const pageCount = computed(() => chapterPageCount(chapters.value.length))
const pageChapters = computed(() => chapterPage(chapters.value, page.value))
const currentChapter = computed(() => chapterIndexAt(chapters.value, Number(props.book.progress) || 0))

const isOnlineBook = computed(() => props.book.type === '在线' || props.book.type === '阅读')
const cachedIndices = ref<Set<number>>(new Set())
const cachedCount = computed(() => cachedIndices.value.size)

const batchOpen = ref(false)
const batchFrom = ref(1)
const batchTo = ref(1)
const batchConcurrency = ref(2)
const batchRunning = ref(false)
const batchProgress = ref<BatchCacheProgress | null>(null)
const batchMessage = ref('')
let batchAbort: AbortController | null = null

const exporting = ref(false)
const exportMessage = ref('')
const exportOk = ref(false)
const exportVersion = ref(0)
const exportProgress = ref<ExportTxtProgress | null>(null)
let exportAbort: AbortController | null = null

const batchPercent = computed(() => {
  const p = batchProgress.value
  if (!p || !p.total) return 0
  return Math.min(100, Math.round((p.done / p.total) * 100))
})

const exportPercent = computed(() => {
  const p = exportProgress.value
  if (!p || !p.total) return 0
  return Math.min(100, Math.round((p.done / p.total) * 100))
})

const searchInput = ref('')
const searchInputEl = ref<HTMLInputElement | null>(null)
const searchedKeyword = ref('')
const searchHits = ref<BookSearchHit[]>([])
const searching = ref(false)
const searchError = ref('')
const searchTextLength = ref(0)
let searchText: string | null = null

function chapterNameAt(index: number): string {
  const i = chapterIndexAt(chapters.value, index)
  return i >= 0 ? chapters.value[i].name : ''
}

function close(): void {
  emit('close')
}

function goPage(next: number): void {
  page.value = Math.max(0, Math.min(next, pageCount.value - 1))
}

/** P1-5 跳章：输入 1-based 章号 → jumpTo(章索引)。1005 章的书也能直达。 */
function goToChapter(): void {
  const total = chapters.value.length
  const n = Math.floor(Number(jumpChapter.value))
  if (!Number.isFinite(n) || n < 1 || n > total) {
    jumpError.value = total ? `请输入 1–${total} 之间的章号` : '没有可跳转的章节'
    return
  }
  jumpError.value = ''
  jumpTo(n - 1)
}

function refreshCachedIndices(): void {
  try {
    cachedIndices.value = new Set(readBatchCacheIndices(props.book.id))
  } catch (e) {
    console.error('读取批量缓存清单失败:', e)
  }
}

function toggleBatchPanel(): void {
  if (batchRunning.value) return
  batchOpen.value = !batchOpen.value
  if (batchOpen.value) {
    batchMessage.value = ''
    batchProgress.value = null
    batchFrom.value = 1
    batchTo.value = Math.max(1, chapters.value.length)
    batchConcurrency.value = 2
  }
}

async function startBatch(): Promise<void> {
  if (batchRunning.value || !chapters.value.length) return
  const totalChapters = chapters.value.length
  const fromNum = Math.floor(Number(batchFrom.value))
  const toNum = Math.floor(Number(batchTo.value))
  const from = Math.max(1, Math.min(Number.isFinite(fromNum) ? fromNum : 1, totalChapters)) - 1
  const to = Math.max(1, Math.min(Number.isFinite(toNum) ? toNum : totalChapters, totalChapters)) - 1
  if (to < from) {
    batchMessage.value = '结束章节必须大于等于开始章节'
    return
  }
  batchRunning.value = true
  batchMessage.value = ''
  batchAbort = new AbortController()
  try {
    const res = await addBatchCacheTask(props.book, from, to, batchConcurrency.value, {
      menus: chapters.value,
      signal: batchAbort.signal,
      onProgress: (p) => {
        batchProgress.value = p
      },
    })
    batchProgress.value = res
    batchMessage.value = `批量缓存${res.cancelled ? '已取消' : '完成'}：成功 ${res.success} 章，失败 ${res.failed} 章，跳过 ${res.skipped} 章`
  } catch (e: any) {
    batchMessage.value = String(e?.message || e || '批量缓存失败')
  } finally {
    batchRunning.value = false
    batchAbort = null
    refreshCachedIndices()
  }
}

function cancelBatch(): void {
  batchAbort?.abort()
}

async function runExport(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  exportMessage.value = ''
  exportOk.value = false
  exportProgress.value = null
  exportAbort = new AbortController()
  try {
    const res = await exportTxt(props.book, {
      menus: chapters.value,
      signal: exportAbort.signal,
      onProgress: (p) => {
        exportProgress.value = p
      },
    })
    if (res.ok) {
      exportMessage.value = `已导出：${res.path}${res.failed ? `（${res.failed} 章失败）` : ''}`
      exportOk.value = true
      exportVersion.value++
    } else if (res.canceled) {
      exportMessage.value = '已取消导出'
    } else {
      exportMessage.value = res.error || '导出失败'
    }
  } catch (e: any) {
    exportMessage.value = String(e?.message || e || '导出失败')
  } finally {
    exporting.value = false
    exportAbort = null
    exportProgress.value = null
    refreshCachedIndices()
  }
}

function cancelExport(): void {
  exportAbort?.abort()
}

/** 跳转：写 book.progress 并重开阅读器（reopenAt 内含 saveBook；已开 → 关掉后重开，未开 → openBook）。 */
function jumpTo(progress: number): void {
  reopenAt(props.book.id, { progress })
  close()
}

onMounted(async () => {
  // initialTab === 'search'（书卡搜索入口）聚焦右侧常驻的内容搜索框
  if (props.initialTab === 'search') void nextTick(() => searchInputEl.value?.focus())
  try {
    chapters.value = await getChapters(props.book)
    refreshCachedIndices()
    const cur = currentChapter.value
    if (cur >= 0) page.value = Math.floor(cur / CHAPTER_PAGE_SIZE)
  } catch (e: any) {
    loadError.value = String(e?.message || e || '章节加载失败')
  } finally {
    loading.value = false
  }
})

async function runSearch(): Promise<void> {
  const keyword = searchInput.value.trim()
  if (!keyword) {
    searchError.value = '请输入搜索关键词'
    searchInputEl.value?.focus()
    return
  }
  searchError.value = ''
  searching.value = true
  try {
    if (searchText === null) {
      searchText = (await window.api.readBookText(props.book)) ?? ''
      searchTextLength.value = searchText.length
    }
    searchHits.value = searchInBook(searchText, keyword)
    searchedKeyword.value = keyword
  } catch (e: any) {
    searchError.value = String(e?.message || e || '搜索失败')
    searchHits.value = []
    searchedKeyword.value = ''
  } finally {
    searching.value = false
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  batchAbort?.abort()
  exportAbort?.abort()
})
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" :aria-label="`章节列表 · ${book.name}`">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-chapters" :size="18" />
        </span>
        <div class="head-text">
          <h2 :title="book.name">章节列表 · {{ book.name }}</h2>
          <p>点击章节或内容搜索结果，立即跳转到该位置继续阅读。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭章节列表" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <!-- 左：章节列表（100 章/页，分页 + 跳章输入保留） -->
        <section class="panel pane-chapters" role="region" aria-label="章节列表">
          <h3 class="pane-title">章节列表</h3>
          <div v-if="loading" class="empty">正在加载章节…</div>
          <div v-else-if="loadError" class="empty err" role="alert">{{ loadError }}</div>
          <template v-else>
            <div class="meta">
              <span>共 <b>{{ chapters.length }}</b> 章</span>
              <span v-if="currentChapter >= 0">· 当前第 <b>{{ currentChapter + 1 }}</b> 章</span>
              <span class="meta-note">每页 {{ CHAPTER_PAGE_SIZE }} 章</span>
            </div>
            <div class="ch-jump-row">
              <label class="ch-jump">
                跳到第
                <input
                  v-model.number="jumpChapter"
                  class="input ch-jump-input"
                  type="number"
                  min="1"
                  :max="chapters.length"
                  :disabled="loading || !chapters.length"
                  aria-label="跳章输入"
                  @keydown.enter.prevent="goToChapter"
                />
                章
              </label>
              <button class="btn sm" type="button" :disabled="!chapters.length" @click="goToChapter">跳转</button>
              <span v-if="jumpError" class="err" role="alert">{{ jumpError }}</span>
            </div>
            <div class="ch-tools">
              <span v-if="isOnlineBook && cachedCount" class="ch-tools-note">已缓存 <b>{{ cachedCount }}</b> 章</span>
              <span v-if="exportMessage" class="ch-tools-note" role="status">{{ exportMessage }}</span>
              <span class="spacer" />
              <button
                v-if="isOnlineBook"
                class="btn sm"
                type="button"
                :disabled="batchRunning"
                @click="toggleBatchPanel"
              >
                <Icon name="i-download" :size="14" aria-hidden="true" />批量缓存
              </button>
              <button class="btn sm" type="button" :disabled="exporting" @click="runExport">
                <Icon name="i-download" :size="14" aria-hidden="true" />{{ exporting ? '导出中…' : '导出 TXT' }}
              </button>
              <button v-if="exporting" class="btn sm" type="button" @click="cancelExport">取消导出</button>
            </div>
            <ExportResultActions
              v-if="exportOk"
              class="chap-export-actions"
              :version="exportVersion"
              @trashed="exportOk = false; exportMessage = '已把刚导出的 TXT 移入回收站'"
            />
            <div v-if="exporting && exportProgress" class="batch-progress export-progress">
              <div class="batch-bar" role="progressbar" :aria-valuenow="exportPercent" aria-valuemin="0" aria-valuemax="100">
                <i :style="{ width: exportPercent + '%' }"></i>
              </div>
              <span class="batch-text">导出 {{ exportProgress.done }} / {{ exportProgress.total }}（{{ exportPercent }}%）</span>
            </div>
            <div v-if="batchOpen && isOnlineBook" class="batch-panel">
              <div class="batch-row">
                <label class="batch-field">
                  起始章
                  <input
                    v-model.number="batchFrom"
                    class="input batch-num"
                    type="number"
                    min="1"
                    :max="chapters.length"
                    :disabled="batchRunning"
                    aria-label="起始章"
                  />
                </label>
                <label class="batch-field">
                  结束章
                  <input
                    v-model.number="batchTo"
                    class="input batch-num"
                    type="number"
                    min="1"
                    :max="chapters.length"
                    :disabled="batchRunning"
                    aria-label="结束章"
                  />
                </label>
                <label class="batch-field">
                  并发
                  <input
                    v-model.number="batchConcurrency"
                    class="input batch-num"
                    type="number"
                    min="1"
                    max="20"
                    :disabled="batchRunning"
                    aria-label="并发数"
                  />
                </label>
                <button class="btn sm primary" type="button" :disabled="batchRunning || !chapters.length" @click="startBatch">
                  {{ batchRunning ? '缓存中…' : '开始缓存' }}
                </button>
                <button v-if="batchRunning" class="btn sm" type="button" @click="cancelBatch">取消</button>
              </div>
              <div v-if="batchProgress" class="batch-progress">
                <div class="batch-bar" role="progressbar" :aria-valuenow="batchPercent" aria-valuemin="0" aria-valuemax="100">
                  <i :style="{ width: batchPercent + '%' }"></i>
                </div>
                <span class="batch-text">
                  {{ batchProgress.done }} / {{ batchProgress.total }} 成功 {{ batchProgress.success }} · 失败
                  {{ batchProgress.failed }} · 跳过 {{ batchProgress.skipped }}
                </span>
              </div>
              <p v-if="batchMessage" class="hint">{{ batchMessage }}</p>
            </div>
            <div v-if="chapters.length" class="chapter-list">
              <button
                v-for="(c, i) in pageChapters"
                :key="c.index + '-' + i"
                type="button"
                class="ch-item"
                :class="{ on: page * CHAPTER_PAGE_SIZE + i === currentChapter }"
                @click="jumpTo(c.index)"
              >
                <span class="ch-no">{{ page * CHAPTER_PAGE_SIZE + i + 1 }}</span>
                <span class="ch-name">{{ c.name }}</span>
                <span v-if="cachedIndices.has(page * CHAPTER_PAGE_SIZE + i)" class="ch-cached">已缓存</span>
                <span v-if="page * CHAPTER_PAGE_SIZE + i === currentChapter" class="ch-cur">当前</span>
              </button>
            </div>
            <div v-else class="empty">未识别到章节。可在「阅读设置 → 窗口与隐藏 → 章节正则」里调整规则。</div>
            <div v-if="pageCount > 1" class="pager">
              <button class="btn sm" type="button" :disabled="page <= 0" @click="goPage(page - 1)">
                <Icon name="i-left" :size="14" aria-hidden="true" />上一页
              </button>
              <span class="page-info">第 {{ page + 1 }} / {{ pageCount }} 页</span>
              <button class="btn sm" type="button" :disabled="page >= pageCount - 1" @click="goPage(page + 1)">
                下一页<Icon name="i-right" :size="14" aria-hidden="true" />
              </button>
            </div>
          </template>
        </section>

        <!-- 右：内容搜索常驻（双栏）—— searchInBook → 前后 17 字数组 -->
        <section class="panel pane-search" role="region" aria-label="内容搜索">
          <h3 class="pane-title">内容搜索</h3>
          <div class="search-row">
            <input
              ref="searchInputEl"
              v-model="searchInput"
              class="input"
              type="search"
              placeholder="输入关键词，例如：萧炎"
              aria-label="搜索关键词"
              autocomplete="off"
              @keydown.enter.prevent="runSearch"
            />
            <button class="btn primary" type="button" :disabled="searching" @click="runSearch">
              <Icon name="i-search" :size="15" aria-hidden="true" />{{ searching ? '搜索中…' : '搜索' }}
            </button>
          </div>
          <p class="hint">在全书正文中查找关键词，结果展示匹配处前后各 {{ SEARCH_CONTEXT_CHARS }} 字；点击结果跳转到该位置。</p>
          <p v-if="searchError" class="err" role="alert">{{ searchError }}</p>

          <template v-if="searchedKeyword">
            <div class="result-head">
              找到 {{ searchHits.length }} 处「{{ searchedKeyword }}」的匹配
              <span v-if="searchHits.length >= SEARCH_MAX_HITS">（最多显示前 {{ SEARCH_MAX_HITS }} 条）</span>
            </div>
            <div v-if="searchHits.length" class="hit-list">
              <button v-for="hit in searchHits" :key="hit.index" type="button" class="hit" @click="jumpTo(hit.index)">
                <span v-if="chapterNameAt(hit.index)" class="hit-ch">{{ chapterNameAt(hit.index) }}</span>
                <span class="hit-snip">
                  <span v-if="hit.index > SEARCH_CONTEXT_CHARS" class="ell">…</span>{{ hit.before }}<mark>{{ hit.match }}</mark>{{ hit.after }}<span v-if="hit.index + hit.match.length + SEARCH_CONTEXT_CHARS < searchTextLength" class="ell">…</span>
                </span>
              </button>
            </div>
            <div v-else class="empty">未找到包含「{{ searchedKeyword }}」的内容，换个关键词试试</div>
          </template>
          <div v-else class="empty">输入关键词开始搜索</div>
        </section>
      </div>

      <footer class="foot">
        <span class="foot-note">点击条目即跳转并继续阅读</span>
        <button class="btn" type="button" @click="close">关闭</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--bg-overlay);
}

.dialog {
  width: min(980px, 100%);
  /* P1-5：高度自适应内容（3 章不再占满 720px）；上限 + 滚动交给 .body / .chapter-list */
  max-height: min(88vh, 760px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-4);
}

.head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 20px 24px 0;
}

.head-icon {
  width: 36px;
  height: 36px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 11px;
  border: 1px solid var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
}

.head-text { flex: 1; min-width: 0; }

.head h2 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: var(--fs-xl);
  line-height: var(--lh-tight);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.head p {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.icon-btn {
  width: 30px;
  height: 30px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-3);
  transition: all var(--dur-2) var(--ease-out);
}
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px 18px;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr);
  gap: 18px;
  align-items: start;
}

.panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.pane-title {
  margin: 0 0 8px;
  font-family: var(--font-serif);
  font-size: var(--fs-md);
  font-weight: 600;
  color: var(--text-1);
}
.pane-search { border-left: 1px solid var(--border-subtle); padding-left: 18px; }

@media (max-width: 720px) {
  .body { grid-template-columns: 1fr; }
  .pane-search { border-left: 0; padding-left: 0; border-top: 1px solid var(--border-subtle); padding-top: 14px; }
}

.meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fs-xs);
  color: var(--text-3);
  margin-bottom: 10px;
}
.meta b { color: var(--text-1); font-variant-numeric: tabular-nums; }
.meta-note { margin-left: auto; color: var(--text-4); }

/* P1-5：跳章输入（1-based 章号） */
.ch-jump-row { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; font-size: var(--fs-2xs); color: var(--text-3); }
.ch-jump { display: inline-flex; align-items: center; gap: 4px; }

.ch-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.ch-tools-note { font-size: var(--fs-2xs); color: var(--text-3); }
.ch-tools-note b { color: var(--text-1); font-variant-numeric: tabular-nums; }
.ch-tools .spacer { flex: 1; }

.batch-panel {
  border: 1px solid var(--border-default);
  border-radius: var(--r-md);
  background: var(--bg-inset);
  padding: 10px 12px;
  margin-bottom: 10px;
}
.batch-row { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; }
.batch-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-2xs); color: var(--text-3); }
.batch-num { width: 80px; height: 30px; padding: 0 8px; font-size: var(--fs-xs); }
.batch-progress { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.batch-bar {
  flex: 1;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--bg-surface);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
}
.batch-bar i { display: block; height: 100%; background: var(--brand); transition: width .1s linear; }
.batch-text { font-size: var(--fs-2xs); color: var(--text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }

.chapter-list {
  border: 1px solid var(--border-default);
  border-radius: var(--r-md);
  overflow-y: auto;
  flex: none;
  max-height: min(46vh, 440px);
}

.ch-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--border-subtle);
  background: transparent;
  padding: 9px 12px;
  text-align: left;
  font-size: var(--fs-sm);
  color: var(--text-1);
  transition: background var(--dur-1);
}
.ch-item:last-child { border-bottom: 0; }
.ch-item:hover { background: var(--bg-inset); }
.ch-item.on { background: var(--brand-soft); color: var(--brand-ink); font-weight: 600; }

.ch-no {
  width: 40px;
  flex: none;
  text-align: right;
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  color: var(--text-4);
  font-variant-numeric: tabular-nums;
}
.ch-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ch-cur {
  flex: none;
  font-size: 10px;
  font-weight: 600;
  color: var(--brand-ink);
  background: var(--brand-soft-2);
  border-radius: var(--r-full);
  padding: 1px 8px;
}
.ch-cached {
  flex: none;
  font-size: 10px;
  color: var(--text-3);
  background: var(--bg-inset);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-full);
  padding: 0 7px;
}

.pager { display: flex; align-items: center; justify-content: center; gap: 12px; padding-top: 12px; }
.page-info { font-size: var(--fs-xs); color: var(--text-3); font-variant-numeric: tabular-nums; }

.search-row { display: flex; gap: 8px; align-items: center; }

.input {
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--border-default);
  border-radius: 11px;
  background: var(--bg-surface);
  color: var(--text-1);
  font-size: var(--fs-sm);
  outline: none;
  transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
}
.input:focus { border-color: var(--brand); box-shadow: var(--ring); }
.ch-jump-input { flex: none; width: 68px; height: 28px; padding: 0 6px; border-radius: 7px; font-size: var(--fs-xs); }

.hint { margin: 8px 0 0; font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.65; }
.err { color: var(--danger-600); font-size: var(--fs-xs); margin: 6px 0 0; }

.result-head { margin: 14px 0 8px; font-size: var(--fs-xs); color: var(--text-2); }

.hit-list { display: flex; flex-direction: column; gap: 6px; padding-bottom: 8px; }

.hit {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  width: 100%;
  text-align: left;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-sm);
  background: var(--bg-surface);
  padding: 9px 12px;
  transition: all var(--dur-2) var(--ease-out);
}
.hit:hover { border-color: var(--border-strong); background: var(--bg-inset); }
.hit-ch { font-size: var(--fs-2xs); color: var(--brand-ink); font-weight: 600; }
.hit-snip { font-size: var(--fs-sm); color: var(--text-2); line-height: 1.6; word-break: break-word; }
.hit-snip mark { background: var(--brand-soft-2); color: var(--brand-ink); border-radius: 3px; padding: 0 2px; font-weight: 600; }
.ell { color: var(--text-4); }

.empty { padding: 28px 12px; text-align: center; font-size: var(--fs-xs); color: var(--text-3); }

.foot {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-inset);
}
.foot-note { flex: 1; font-size: var(--fs-2xs); color: var(--text-4); }
</style>
