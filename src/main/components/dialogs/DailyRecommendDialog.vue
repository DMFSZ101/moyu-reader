<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import type { SearchResultItem } from '../../../shared/source-types'
import { getSources } from '../../sourceStore'
import { listBooks, saveBook } from '../../storage'
import { getStats } from '../../stats'
import { searchOnline } from '../../lib/api'
import { makeOnlineBook } from '../../lib/onlineBook'
import {
  generateDailyRecommend,
  isSameDay,
  normalizeBookName,
  readDailyRecommendCache,
  type DailyRecommendCache,
  type DailyRecommendItem,
} from '../../dailyRecommend'

const props = defineProps<{ books: Book[] }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'added'): void
  (e: 'open-sources'): void
}>()

/** 加载状态（首次打开 / 换一批） */
const loading = ref(true)
const stage = ref('正在根据你的书架口味生成今日推荐…')
const items = ref<DailyRecommendItem[]>([])
const keywords = ref<string[]>([])
const mode = ref<'ai' | 'fallback'>('fallback')
const error = ref('')
const notice = ref('')
/** 本次弹窗里刚「加入书架」的书名（归一化）——props.books 刷新前也能立刻显示「已加入」 */
const addedNames = ref<Set<string>>(new Set())
let busy = false
let disposed = false

const shelfNames = computed(() => new Set((props.books || []).map((b) => normalizeBookName(b.name))))

function isAdded(it: DailyRecommendItem): boolean {
  const k = normalizeBookName(it.name)
  return addedNames.value.has(k) || shelfNames.value.has(k)
}

function applyCache(cache: DailyRecommendCache): void {
  items.value = Array.isArray(cache.items) ? cache.items : []
  keywords.value = Array.isArray(cache.keywords) ? cache.keywords : []
  mode.value = cache.mode === 'ai' ? 'ai' : 'fallback'
}

function safeListBooks(): Book[] {
  try {
    return listBooks()
  } catch {
    return []
  }
}

/**
 * 打开弹窗：同一天有缓存就直接用（不再调 searchOnline / utools.ai）；
 * 没有缓存才 generateDailyRecommend。force=true 是「换一批」。
 */
async function load(force = false): Promise<void> {
  if (busy) return
  busy = true
  loading.value = true
  error.value = ''
  stage.value = '正在根据你的书架口味生成今日推荐…'
  try {
    if (!force) {
      const cached = readDailyRecommendCache()
      if (cached && isSameDay(cached.date, new Date()) && cached.items.length) {
        applyCache(cached)
        return
      }
    }
    let sources: ReturnType<typeof getSources> = []
    try {
      sources = getSources()
    } catch {
      sources = []
    }
    if (!sources.length) {
      items.value = []
      error.value = '还没有书源：请先到「书源管理」导入书源，再回来看看。'
      return
    }
    const prevNames = force ? items.value.map((i) => i.name) : []
    const cache = await generateDailyRecommend({
      books: props.books,
      stats: getStats(),
      sources,
      search: searchOnline,
      force,
      excludeNames: prevNames,
      now: new Date(),
      onProgress: (text) => {
        stage.value = text
      },
    })
    if (disposed) return
    applyCache(cache)
    if (!cache.items.length) {
      error.value = '这次没有搜到合适的候选，换一批再试，或去「在线搜书」看看。'
    }
  } catch (e: any) {
    if (!disposed) error.value = String(e?.message || e || '生成推荐失败')
  } finally {
    busy = false
    if (!disposed) loading.value = false
  }
}

/** 与书架现有 id 去重（同一毫秒连续点两个「加入书架」也不会撞 id） */
function freshId(): string {
  let n = Date.now()
  const taken = new Set(safeListBooks().map((b) => b.id))
  while (taken.has(String(n))) n++
  return String(n)
}

/** 缓存里的 pick 若缺 sourceSnapshot，就从当前书源表按 source_name 补回来。 */
function resolvePick(it: DailyRecommendItem): SearchResultItem | null {
  const pick = it.pick
  if (!pick || !pick.name || !pick.url) return null
  if (pick.sourceSnapshot) return pick
  try {
    const src = getSources().find((s) => s.source_name === pick.source)
    if (src) return { ...pick, sourceSnapshot: src }
  } catch {
    /* ignore */
  }
  return pick
}

/** 与在线搜书弹窗同一套「加入书架」通路：makeOnlineBook → saveBook → emit('added') */
function addToShelf(it: DailyRecommendItem): void {
  if (isAdded(it)) return
  if (safeListBooks().length >= 300) {
    error.value = '书架已满（最多 300 本），请先删除部分书籍后再添加'
    return
  }
  try {
    const pick = resolvePick(it)
    if (!pick) {
      error.value = '这条推荐缺少加入书架的信息，请换一批再试'
      return
    }
    const book = makeOnlineBook(pick, freshId())
    saveBook(book)
    const next = new Set(addedNames.value)
    next.add(normalizeBookName(it.name))
    addedNames.value = next
    notice.value = `已加入书架：《${book.name}》`
    error.value = ''
    emit('added')
  } catch (e: any) {
    error.value = String(e?.message || e || '加入书架失败')
  }
}

function close(): void {
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void load(false)
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="每日推荐">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-sparkle" :size="18" />
        </span>
        <div class="head-text">
          <h2>每日推荐</h2>
          <p>根据你的书架口味 · 今日 {{ items.length ? items.length + ' 本' : '精选' }}</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭每日推荐" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="loading" class="body loading" role="status" aria-live="polite">
        <div class="loading-line">
          <span class="spinner" aria-hidden="true"></span>生成中…
        </div>
        <p class="stage">{{ stage }}</p>
        <div class="skel"></div>
        <div class="skel"></div>
        <div class="skel"></div>
        <p class="loading-hint">正在从你的在线书源里找候选，再由 AI 排序 · 第一次会慢一点</p>
      </div>

      <div v-else class="body">
        <p v-if="error" class="err" role="alert">
          {{ error }}
          <button class="link-btn" type="button" @click="emit('open-sources')">去书源管理</button>
        </p>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>

        <template v-if="items.length">
          <p v-if="mode === 'fallback'" class="mode-tip" role="status">
            AI 暂不可用，已按书源收录数为你在候选里挑了这几本。
          </p>
          <div class="meta">
            今日已生成 · 关键词：
            <span v-for="k in keywords" :key="k" class="kw">{{ k }}</span>
          </div>
          <div class="reclist">
            <article v-for="(it, i) in items" :key="it.name" class="rec-card">
              <span class="rank" aria-hidden="true">{{ i + 1 }}</span>
              <div class="cover">
                <img v-if="it.cover" :src="it.cover" alt="" loading="lazy" />
                <span v-else aria-hidden="true">{{ (it.name || '书').slice(0, 1) }}</span>
              </div>
              <div class="rc-main">
                <div class="rc-top">
                  <b class="rc-name" :title="it.name">{{ it.name }}</b>
                  <span class="rc-author">{{ it.author || '未知作者' }}</span>
                </div>
                <p class="rc-intro" :title="it.intro || ''">{{ it.intro || '暂无简介' }}</p>
                <p class="rc-reason">
                  <Icon name="i-sparkle" :size="13" aria-hidden="true" />
                  <span>{{ it.reason }}</span>
                </p>
                <div class="rc-meta">
                  <span class="src-chip">{{ it.source || '未知来源' }}</span>
                  <span v-if="it.sourceCount > 1" class="src-count">{{ it.sourceCount }} 个来源</span>
                  <span v-if="mode === 'ai'" class="score" title="AI 匹配分">匹配 {{ it.score }}</span>
                </div>
              </div>
              <div class="rc-side">
                <span v-if="isAdded(it)" class="add-btn is-added" role="status">
                  <Icon name="i-check" :size="15" aria-hidden="true" /><span>已加入</span>
                </span>
                <button
                  v-else
                  class="add-btn"
                  type="button"
                  :aria-label="`加入书架：${it.name}`"
                  :title="`加入书架：${it.name}（${it.source}）`"
                  @click="addToShelf(it)"
                >
                  <Icon name="i-plus" :size="15" aria-hidden="true" /><span>加入书架</span>
                </button>
              </div>
            </article>
          </div>
        </template>

        <div v-else-if="!error" class="empty-state" role="status">
          <span class="es-ico" aria-hidden="true"><Icon name="i-sparkle" :size="26" /></span>
          <h3>今天暂时没有可推荐的书</h3>
          <p>书源这次没搜到合适的候选。可以换一批再试，或去「在线搜书」里找找。</p>
          <div class="empty-actions">
            <button class="btn primary" type="button" :disabled="loading" @click="load(true)">换一批</button>
          </div>
        </div>
      </div>

      <footer class="foot">
        <span class="hint">候选来自你的在线书源 · AI 只负责排序和写理由，不会编书名</span>
        <!-- 成功/正常态的书源入口（错误态已由 .err 里的「去书源管理」承担，不重复出现） -->
        <button
          v-if="!loading && (items.length || !error)"
          class="btn"
          type="button"
          @click="emit('open-sources')"
        >
          <Icon name="i-db" :size="15" aria-hidden="true" />书源管理
        </button>
        <button class="btn" type="button" :disabled="loading" @click="load(true)">
          <Icon name="i-sync" :size="15" aria-hidden="true" />换一批
        </button>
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
  width: min(760px, 100%);
  max-height: min(88vh, 820px);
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

.body { flex: 1; min-height: 0; overflow: auto; padding: 12px 24px 16px; }

.loading-line {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 6px;
  font-size: var(--fs-sm);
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
.stage { margin: 0 0 12px; font-size: var(--fs-xs); color: var(--text-3); }
.loading-hint { margin: 2px 0 0; font-size: var(--fs-2xs); color: var(--text-4); }
.skel {
  height: 88px;
  margin-bottom: 9px;
  border-radius: 16px;
  background: linear-gradient(90deg, var(--paper-100) 25%, var(--paper-50) 37%, var(--paper-100) 63%);
  background-size: 400% 100%;
  animation: shimmer 1.2s ease infinite;
}
@keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }

.err {
  margin: 4px 0 8px;
  font-size: var(--fs-xs);
  color: var(--danger-600);
}
.notice {
  margin: 4px 0 8px;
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
.mode-tip {
  margin: 4px 0 10px;
  padding: 6px 12px;
  border-radius: var(--r-sm);
  background: var(--bg-inset);
  border: 1px solid var(--border-subtle);
  color: var(--text-3);
  font-size: var(--fs-xs);
}
.meta {
  margin: 2px 0 12px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.kw {
  display: inline-block;
  padding: 1px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-full);
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: var(--fs-2xs);
}

.reclist { display: flex; flex-direction: column; gap: 10px; }
.rec-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  box-shadow: var(--shadow-1);
  transition: all var(--dur-2) var(--ease-out);
}
.rec-card:hover { border-color: var(--border-default); box-shadow: var(--shadow-2); }
.rank {
  width: 24px;
  flex: none;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 700;
  color: var(--brand);
  text-align: center;
}
.cover {
  width: 46px;
  height: 62px;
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
  font-size: 19px;
}
.cover img { width: 100%; height: 100%; object-fit: cover; }
.rc-main { flex: 1; min-width: 0; }
.rc-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.rc-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-family: var(--font-serif);
  color: var(--text-1);
}
.rc-author { flex: none; font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; }
.rc-intro {
  margin: 4px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.rc-reason {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 6px 0 0;
  font-size: var(--fs-sm);
  color: var(--brand-ink);
}
.rc-reason span { min-width: 0; }
.rc-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.src-chip {
  display: inline-flex;
  align-items: center;
  max-width: 220px;
  padding: 2px 8px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-full);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: var(--fs-2xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.src-count { font-size: var(--fs-2xs); color: var(--text-4); }
.score { margin-left: auto; font-family: var(--font-mono); font-size: 10.5px; color: var(--text-4); }
.rc-side { flex: none; display: flex; align-items: center; }
.add-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: 9px;
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: var(--fs-xs);
  transition: all var(--dur-2) var(--ease-out);
  white-space: nowrap;
}
.add-btn:hover,
.add-btn:focus-visible {
  border-color: var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
}
.add-btn.is-added {
  border-color: transparent;
  background: transparent;
  color: var(--text-4);
  cursor: default;
}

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
.empty-actions { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; }

.foot {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  row-gap: 6px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-inset);
}
.foot .btn { flex: 0 0 auto; }
.hint { flex: 1 1 200px; min-width: 0; font-size: var(--fs-2xs); color: var(--text-3); }
</style>
