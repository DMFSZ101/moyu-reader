<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import type { SearchResultItem } from '../../../shared/source-types'
import { getSources } from '../../sourceStore'
import { listBooks, saveBook } from '../../storage'
import { searchOnline } from '../../lib/api'
import { makeOnlineBook } from '../../lib/onlineBook'
import {
  SEARCH_GROUP_DEFAULT_SOURCES,
  groupSearchResults,
  visibleGroupItems,
  type SearchResultGroup,
} from '../../searchGroups'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'added'): void
  (e: 'open-sources'): void
}>()

/** 热门搜索词：默认只露 4 个，其余收进「更多」。 */
const HOT_KEYWORDS = ['斗破苍穹', '诡秘之主', '雪中悍刀行', '剑来']
const HOT_KEYWORDS_MORE = ['凡人修仙传', '遮天', '完美世界', '大奉打更人']
const hotExpanded = ref(false)
const visibleHotKeywords = computed(() =>
  hotExpanded.value ? [...HOT_KEYWORDS, ...HOT_KEYWORDS_MORE] : HOT_KEYWORDS,
)

const keyword = ref('')
const searchedKeyword = ref('')
const inputEl = ref<HTMLInputElement | null>(null)
const searching = ref(false)
const searched = ref(false)
const error = ref('')
const notice = ref('')
const results = ref<SearchResultItem[]>([])
const elapsedMs = ref(0)
/** null = 不筛选（显示全部书源）；数组 = 只显示这些书源 */
const enabledSources = ref<string[] | null>(null)
const filterOpen = ref(false)
const filterWrap = ref<HTMLElement | null>(null)
/** P1-2：按书聚合后的来源 chip 展开状态 / 当前选中的来源下标（key = group.key） */
const expandedGroups = ref<Set<string>>(new Set())
const selectedSourceByGroup = ref<Record<string, number>>({})

const sourcesCount = computed(() => {
  try {
    return getSources().length
  } catch {
    return 0
  }
})

const sourceNames = computed(() => Array.from(new Set(results.value.map(r => r.source).filter(Boolean))))

const sourceCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const r of results.value) counts.set(r.source, (counts.get(r.source) ?? 0) + 1)
  return counts
})

const visibleResults = computed(() => {
  if (!enabledSources.value) return results.value
  const set = new Set(enabledSources.value)
  return results.value.filter(r => set.has(r.source))
})

/** P1-2：同名结果聚合成一个书名卡片（来源 chip 列出多个源）。 */
const visibleGroups = computed(() => groupSearchResults(visibleResults.value))

function groupShowItems(g: SearchResultGroup): SearchResultItem[] {
  return visibleGroupItems(g, expandedGroups.value.has(g.key))
}

function groupMoreCount(g: SearchResultGroup): number {
  return Math.max(0, g.items.length - SEARCH_GROUP_DEFAULT_SOURCES)
}

function toggleGroupExpanded(key: string): void {
  const next = new Set(expandedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedGroups.value = next
}

/** 当前选中来源：用户点过哪个用哪个；否则第一个还没加入书架的。 */
function selectedGroupIndex(g: SearchResultGroup): number {
  const cur = selectedSourceByGroup.value[g.key]
  if (typeof cur === 'number' && cur >= 0 && cur < g.items.length) return cur
  const first = g.items.findIndex(it => !it.isAdd)
  return first >= 0 ? first : 0
}

function selectedGroupItem(g: SearchResultGroup): SearchResultItem {
  return g.items[selectedGroupIndex(g)]
}

function pickGroupSource(g: SearchResultGroup, index: number): void {
  selectedSourceByGroup.value = { ...selectedSourceByGroup.value, [g.key]: index }
}

function groupAllAdded(g: SearchResultGroup): boolean {
  return g.items.length > 0 && g.items.every(it => it.isAdd)
}

const elapsedText = computed(() => `${(elapsedMs.value / 1000).toFixed(1)}s`)

function safeListBooks(): Book[] {
  try {
    return listBooks()
  } catch {
    return []
  }
}

function shelfUrlSet(): Set<string> {
  return new Set(safeListBooks().filter(b => b.type === '在线').map(b => b.path))
}

function close(): void {
  emit('close')
}

function isSourceEnabled(name: string): boolean {
  return !enabledSources.value || enabledSources.value.includes(name)
}

function toggleSource(name: string, on: boolean): void {
  const all = sourceNames.value
  const cur = new Set(enabledSources.value ?? all)
  if (on) cur.add(name)
  else cur.delete(name)
  enabledSources.value = cur.size === all.length ? null : Array.from(cur)
}

function toggleSourceFromEvent(name: string, e: Event): void {
  const target = e.target as HTMLInputElement | null
  toggleSource(name, !!target?.checked)
}

function selectAllSources(): void {
  enabledSources.value = null
}

function clearSources(): void {
  enabledSources.value = []
}

async function runSearch(text?: string): Promise<void> {
  if (searching.value) return
  const q = String(text ?? keyword.value).trim()
  if (!q) {
    error.value = '请输入书名或关键词'
    inputEl.value?.focus()
    return
  }
  keyword.value = q
  searchedKeyword.value = q
  error.value = ''
  notice.value = ''
  filterOpen.value = false
  enabledSources.value = null
  expandedGroups.value = new Set()
  selectedSourceByGroup.value = {}

  const sources = (() => {
    try {
      return getSources()
    } catch {
      return []
    }
  })()
  if (!sources.length) {
    searched.value = true
    results.value = []
    error.value = '还没有书源：请先到「书源管理」导入书源，再回来搜索。'
    return
  }

  searching.value = true
  searched.value = true
  results.value = []
  const t0 = performance.now()
  try {
    const list = await searchOnline(q, sources)
    const shelf = shelfUrlSet()
    results.value = list.map(it => ({ ...it, isAdd: !!it.isAdd || shelf.has(it.url) }))
    elapsedMs.value = Math.round(performance.now() - t0)
  } catch (e: any) {
    error.value = String(e?.message || e || '搜索失败')
    results.value = []
  } finally {
    searching.value = false
  }
}

/** 与书架现有 id 去重（同一毫秒连续点两个「加入书架」也不会撞 id） */
function freshId(): string {
  let n = Date.now()
  const taken = new Set(safeListBooks().map(b => b.id))
  while (taken.has(String(n))) n++
  return String(n)
}

function addToShelf(item: SearchResultItem): void {
  if (item.isAdd) return
  if (safeListBooks().length >= 300) {
    error.value = '书架已满（最多 300 本），请先删除部分书籍后再添加'
    return
  }
  try {
    const book = makeOnlineBook(item, freshId())
    saveBook(book)
    item.isAdd = true
    notice.value = `已加入书架：《${book.name}》`
    error.value = ''
    emit('added')
  } catch (e: any) {
    error.value = String(e?.message || e || '加入书架失败')
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

function onDocumentClick(e: MouseEvent): void {
  if (!filterOpen.value) return
  const wrap = filterWrap.value
  if (wrap && e.target instanceof Node && wrap.contains(e.target)) return
  filterOpen.value = false
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('click', onDocumentClick)
  void nextTick(() => inputEl.value?.focus())
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="在线搜书">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-globe" :size="18" />
        </span>
        <div class="head-text">
          <h2>在线搜书</h2>
          <p>跨书源并发搜索 · 结果按匹配度排序 · 一键加入书架（带书源快照）</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭在线搜书" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="search-row">
        <div class="sinput">
          <Icon name="i-search" class="sinput-ic" :size="16" aria-hidden="true" />
          <input
            ref="inputEl"
            v-model="keyword"
            type="search"
            placeholder="输入书名或作者，例如：斗破苍穹"
            autocomplete="off"
            aria-label="搜索在线书源"
            @keydown.enter.prevent="runSearch()"
          />
        </div>
        <button class="btn primary search-btn" type="button" :disabled="searching" @click="runSearch()">
          <Icon name="i-search" :size="15" aria-hidden="true" />{{ searching ? '搜索中…' : '搜索' }}
        </button>
        <div ref="filterWrap" class="filter-wrap">
          <button
            class="btn"
            type="button"
            aria-haspopup="true"
            :aria-expanded="filterOpen"
            @click.stop="filterOpen = !filterOpen"
          >
            <Icon name="i-sliders" :size="15" aria-hidden="true" />筛选书源
          </button>
          <div v-if="filterOpen" class="filter-pop">
            <p class="pop-title">只显示以下书源的结果</p>
            <p v-if="!sourceNames.length" class="pop-empty">还没有搜索结果</p>
            <label v-for="name in sourceNames" :key="name" class="filter-item">
              <input
                type="checkbox"
                :checked="isSourceEnabled(name)"
                @change="toggleSourceFromEvent(name, $event)"
              />
              <span class="filter-name">{{ name }}</span>
              <span class="filter-count">{{ sourceCounts.get(name) ?? 0 }}</span>
            </label>
            <div class="filter-foot">
              <button class="link-btn" type="button" @click="selectAllSources">全选</button>
              <button class="link-btn" type="button" @click="clearSources">清空</button>
            </div>
          </div>
        </div>
      </div>

      <div class="hotrow">
        <span>热门搜索：</span>
        <button
          v-for="h in visibleHotKeywords"
          :key="h"
          class="hot"
          type="button"
          @click="runSearch(h)"
        >
          {{ h }}
        </button>
        <button class="hot-more" type="button" :aria-expanded="hotExpanded" @click="hotExpanded = !hotExpanded">
          {{ hotExpanded ? '收起' : '更多' }}
        </button>
      </div>

      <p v-if="error" class="err" role="alert">
        {{ error }}
        <button class="link-btn" type="button" @click="emit('open-sources')">去书源管理</button>
      </p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>

      <div class="body">
        <div v-if="searching" class="loading">
          <div class="loading-line">
            <span class="spinner" aria-hidden="true"></span>正在并发搜索 {{ sourcesCount }} 个书源「{{ searchedKeyword }}」…
          </div>
          <div class="skel"></div>
          <div class="skel"></div>
          <div class="skel"></div>
        </div>

        <template v-else-if="searched">
          <div v-if="!results.length && error" class="empty">
            <p>修正后重试，或到「书源管理」检查书源。</p>
          </div>
          <div v-else-if="!results.length" class="empty-state" role="status">
            <span class="es-ico" aria-hidden="true"><Icon name="i-search" :size="26" /></span>
            <h3>这个关键词没有结果</h3>
            <p>没有找到「{{ searchedKeyword }}」相关的书。换个关键词试试，或从热门搜索里挑一个：</p>
            <div class="empty-hot">
              <button v-for="h in HOT_KEYWORDS" :key="h" class="hot" type="button" @click="runSearch(h)">{{ h }}</button>
            </div>
          </div>
          <div v-else-if="!visibleResults.length" class="empty">
            <p>当前筛选条件下没有结果。</p>
            <button class="btn sm" type="button" @click="selectAllSources">显示全部书源</button>
          </div>
          <template v-else>
            <div class="meta">
              共 <b>{{ sourceNames.length }}</b> 个书源有结果 · <b>{{ visibleGroups.length }}</b> 本书 · <b>{{ visibleResults.length }}</b> 条 · {{ elapsedText }}
            </div>
            <div class="resultlist">
              <article
                v-for="g in visibleGroups"
                :key="g.key"
                class="result group-card"
                :title="g.newest ? `最新：${g.newest}` : undefined"
              >
                <div class="cover">
                  <img v-if="g.cover" :src="g.cover" alt="" loading="lazy" />
                  <span v-else aria-hidden="true">{{ (g.name || '书').slice(0, 1) }}</span>
                </div>
                <div class="rt">
                  <div class="rt-top">
                    <b class="rt-name" :title="g.name">{{ g.name }}</b>
                    <span class="rt-author">{{ g.author || '未知作者' }}</span>
                    <span class="g-count">{{ g.items.length }} 个来源</span>
                  </div>
                  <p class="rt-remark" :title="g.remark || ''">{{ g.remark || '暂无简介' }}</p>
                  <div class="src-chips" aria-label="来源">
                    <button
                      v-for="it in groupShowItems(g)"
                      :key="it.source + '|' + it.url"
                      class="src-chip"
                      :class="{ on: selectedGroupIndex(g) === g.items.indexOf(it), added: it.isAdd }"
                      type="button"
                      :aria-pressed="selectedGroupIndex(g) === g.items.indexOf(it)"
                      :title="it.latencyMs ? `${it.source} · ${it.latencyMs}ms` : it.source"
                      @click="pickGroupSource(g, g.items.indexOf(it))"
                    >
                      <span class="src-chip-name">{{ it.source }}</span>
                      <span v-if="it.latencyMs" class="src-chip-ms">{{ it.latencyMs }}ms</span>
                      <Icon v-if="it.isAdd" name="i-check" :size="11" aria-hidden="true" />
                    </button>
                    <button
                      v-if="g.items.length > SEARCH_GROUP_DEFAULT_SOURCES"
                      class="src-chip src-chip-more"
                      type="button"
                      @click="toggleGroupExpanded(g.key)"
                    >{{ expandedGroups.has(g.key) ? '收起' : `+${groupMoreCount(g)} 个来源` }}</button>
                  </div>
                </div>
                <div class="rt-side">
                  <span v-if="selectedGroupItem(g).isAdd || groupAllAdded(g)" class="add-btn is-added" role="status">
                    <Icon name="i-check" :size="15" aria-hidden="true" /><span class="add-label">已加入</span>
                  </span>
                  <button
                    v-else
                    class="add-btn"
                    type="button"
                    :aria-label="`加入书架：${g.name}`"
                    :title="`加入书架：${g.name}（${selectedGroupItem(g).source}）`"
                    @click="addToShelf(selectedGroupItem(g))"
                  >
                    <Icon name="i-plus" :size="16" aria-hidden="true" /><span class="add-label">加入书架</span>
                  </button>
                </div>
              </article>
            </div>
          </template>
        </template>

        <div v-else class="empty">
          <p>输入书名或作者，点击「搜索」开始跨书源搜索。</p>
        </div>
      </div>

      <footer class="foot">
        <span class="hint">共 {{ sourcesCount }} 个书源 · 搜索请求由本机直接向书源发起</span>
        <button class="btn" type="button" @click="emit('open-sources')">书源管理</button>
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
  width: min(880px, 100%);
  max-height: min(88vh, 860px);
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
}
.head p { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-3); }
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

.search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 16px 24px 0;
}
.sinput {
  flex: 1 1 300px;
  display: flex;
  align-items: center;
  gap: 9px;
  height: 42px;
  padding: 0 14px;
  border: 1px solid var(--border-default);
  border-radius: 13px;
  background: var(--bg-surface);
  box-shadow: var(--shadow-1);
  transition: all var(--dur-2) var(--ease-out);
}
.sinput:focus-within { border-color: var(--brand); box-shadow: var(--ring); }
.sinput-ic { color: var(--text-3); flex: none; }
.sinput input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  outline: none;
  font-size: 14px;
  color: var(--text-1);
}
.sinput input::placeholder { color: var(--text-4); }
.search-btn { height: 42px; border-radius: 13px; padding: 0 18px; }

.filter-wrap { position: relative; }
.filter-pop {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  z-index: 30;
  min-width: 240px;
  max-height: 320px;
  overflow: auto;
  padding: 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  box-shadow: var(--shadow-3);
}
.pop-title {
  margin: 0 0 8px 6px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: .08em;
  color: var(--text-3);
}
.pop-empty { margin: 4px 6px; font-size: var(--fs-xs); color: var(--text-3); }
.filter-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px;
  border-radius: 9px;
  font-size: var(--fs-xs);
  color: var(--text-2);
  cursor: pointer;
}
.filter-item:hover { background: var(--bg-inset); }
.filter-item input { accent-color: var(--brand); width: 14px; height: 14px; }
.filter-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.filter-count { color: var(--text-4); font-variant-numeric: tabular-nums; }
.filter-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.hotrow {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 12px 24px 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.hot {
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  border-radius: var(--r-full);
  padding: 3px 10px;
  font-size: var(--fs-xs);
  color: var(--text-2);
  transition: all var(--dur-2) var(--ease-out);
}
.hot:hover { border-color: var(--brand-line); color: var(--brand-ink); background: var(--brand-soft); }
.hot-more {
  border: 0;
  background: transparent;
  padding: 3px 4px;
  font-size: var(--fs-xs);
  color: var(--brand-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.err {
  margin: 8px 24px 0;
  font-size: var(--fs-xs);
  color: var(--danger-600);
}
.notice {
  margin: 8px 24px 0;
  padding: 7px 12px;
  border-radius: var(--r-sm);
  background: var(--brand-soft);
  border: 1px solid var(--brand-line);
  color: var(--brand-ink);
  font-size: var(--fs-xs);
}
.link-btn {
  border: 0;
  background: transparent;
  color: var(--brand-ink);
  font-size: var(--fs-xs);
  text-decoration: underline;
  padding: 0 2px;
}

.body { flex: 1; min-height: 0; overflow: auto; padding: 12px 24px 16px; }

.loading-line {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 8px;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--brand-ink);
}
.spinner {
  width: 15px;
  height: 15px;
  flex: none;
  border-radius: 50%;
  border: 2px solid var(--brand-line);
  border-top-color: var(--brand);
  animation: spin .7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.skel {
  height: 60px;
  margin-bottom: 9px;
  border-radius: 16px;
  background: linear-gradient(90deg, var(--paper-100) 25%, var(--paper-50) 37%, var(--paper-100) 63%);
  background-size: 400% 100%;
  animation: shimmer 1.2s ease infinite;
}
@keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }

.meta {
  margin: 2px 0 12px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.meta b { color: var(--text-1); font-weight: 600; }

.resultlist { display: flex; flex-direction: column; gap: 8px; }
.result {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  box-shadow: var(--shadow-1);
  transition: all var(--dur-2) var(--ease-out);
}
.result:hover { border-color: var(--border-default); box-shadow: var(--shadow-2); }
.cover {
  width: 42px;
  height: 56px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-family: var(--font-serif);
  font-weight: 700;
  font-size: 18px;
}
.cover img { width: 100%; height: 100%; object-fit: cover; }
.rt { flex: 1; min-width: 0; }
.rt-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.rt-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-family: var(--font-serif);
  color: var(--text-1);
}
.rt-author { flex: none; font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; }
.g-count {
  flex: none;
  margin-left: auto;
  padding: 1px 8px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-full);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
.src-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.src-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  padding: 2px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-full);
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  transition: all var(--dur-2) var(--ease-out);
}
.src-chip:hover { border-color: var(--brand-line); color: var(--brand-ink); background: var(--brand-soft); }
.src-chip.on { border-color: var(--brand); background: var(--brand-soft); color: var(--brand-ink); font-weight: 600; }
.src-chip.added { color: var(--brand-ink); }
.src-chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.src-chip-ms { font-family: var(--font-mono); font-size: 10px; color: var(--text-4); }
.src-chip-more { border-style: dashed; color: var(--brand-ink); }
.rt-remark {
  margin: 4px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.rt-side {
  flex: none;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}
.srcbadge {
  flex: none;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  border: 1px solid var(--brand-line);
  border-radius: 5px;
  padding: 1px 6px;
  color: var(--brand-ink);
  background: var(--brand-soft);
  white-space: nowrap;
}
.add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  height: 30px;
  min-width: 30px;
  padding: 0 7px;
  border: 1px solid var(--border-default);
  border-radius: 9px;
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  transition: all var(--dur-2) var(--ease-out);
}
.add-btn .add-label {
  max-width: 0;
  opacity: 0;
  overflow: hidden;
  white-space: nowrap;
  transition: max-width var(--dur-2) var(--ease-out), opacity var(--dur-2) var(--ease-out);
}
.add-btn:hover,
.add-btn:focus-visible {
  gap: 4px;
  border-color: var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
}
.add-btn:hover .add-label,
.add-btn:focus-visible .add-label {
  max-width: 72px;
  opacity: 1;
}
.add-btn.is-added {
  border-color: transparent;
  background: transparent;
  color: var(--text-4);
  cursor: default;
}

.empty {
  padding: 30px 10px;
  text-align: center;
  color: var(--text-3);
  font-size: var(--fs-xs);
}
.empty p { margin: 0 0 8px; }

/* P0-2 在线搜书无结果空态：复用阅读统计空态的视觉结构（图标 + 标题 + 热门搜索词胶囊） */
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
.empty-state p { margin: 0; font-size: var(--fs-sm); color: var(--text-3); }
.empty-hot { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 4px; }
.empty-hot .hot { font-size: var(--fs-xs); }

.foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-inset);
}
.hint { flex: 1; min-width: 0; font-size: var(--fs-2xs); color: var(--text-3); }
</style>
