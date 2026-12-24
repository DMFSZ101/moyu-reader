<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import type { SearchResultItem } from '../../../shared/source-types'
import {
  candidateSourceName,
  isSameSourceBook,
  searchSourceCandidates,
  switchBookSourceByChoice,
} from '../../sourceSwitch'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'switched'): void }>()

const loading = ref(true)
const candidates = ref<SearchResultItem[]>([])
const error = ref('')
const switching = ref('')

function sourceName(item: SearchResultItem): string {
  return candidateSourceName(item) || item.source || '未知书源'
}

function keyOf(item: SearchResultItem): string {
  return `${item.source || ''}|${item.url || ''}`
}

function isCurrent(item: SearchResultItem): boolean {
  return isSameSourceBook(props.book, item)
}

function close(): void {
  emit('close')
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    candidates.value = await searchSourceCandidates(props.book)
  } catch (e: any) {
    error.value = String(e?.message || e || '换源搜索失败')
  } finally {
    loading.value = false
  }
}

async function choose(item: SearchResultItem): Promise<void> {
  if (switching.value || isCurrent(item)) return
  switching.value = keyOf(item)
  error.value = ''
  try {
    const next = await switchBookSourceByChoice(props.book.id, item.url, candidateSourceName(item))
    if (!next) {
      error.value = '换源失败，请重试'
      return
    }
    emit('switched')
    close()
  } catch (e: any) {
    error.value = String(e?.message || e || '换源失败')
  } finally {
    switching.value = ''
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void load()
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" :aria-label="`换源 · ${book.name}`">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-sync" :size="18" />
        </span>
        <div class="head-text">
          <h2 :title="book.name">换源 · {{ book.name }}</h2>
          <p>用书名在全部书源里搜索同一本书，选一个候选书源切换。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭换源" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <div v-if="loading" class="empty">正在搜索可换书源…</div>
        <template v-else-if="candidates.length">
          <div class="meta">找到 <b>{{ candidates.length }}</b> 个可换书源</div>
          <div class="candidate-list">
            <button
              v-for="c in candidates"
              :key="keyOf(c)"
              type="button"
              class="candidate"
              :disabled="!!switching || isCurrent(c)"
              @click="choose(c)"
            >
              <span class="cand-cover" aria-hidden="true">{{ (c.name || '书').slice(0, 1) }}</span>
              <span class="cand-main">
                <span class="cand-name">{{ c.name || '（无书名）' }}</span>
                <span class="cand-sub">作者：{{ c.author || '未知' }} · 最新：{{ c.newest || '—' }}</span>
              </span>
              <span class="cand-src" :title="sourceName(c)">{{ sourceName(c) }}</span>
              <span v-if="isCurrent(c)" class="cand-tag">当前书源</span>
              <span v-else-if="switching === keyOf(c)" class="cand-tag">切换中…</span>
            </button>
          </div>
        </template>
        <div v-else class="empty">
          <p>没有找到可换书源</p>
          <p class="hint">可以到「书源管理」检查书源是否可用，或稍后再试。</p>
        </div>
        <p v-if="error" class="err" role="alert">{{ error }}</p>
      </div>

      <footer class="foot">
        <span class="foot-note">点击候选书源即切换；切换会清掉旧书源的缓存。</span>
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
  width: min(640px, 100%);
  max-height: min(84vh, 720px);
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

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 24px 16px;
}

.meta { margin: 0 0 10px; font-size: var(--fs-xs); color: var(--text-3); }
.meta b { color: var(--text-1); font-variant-numeric: tabular-nums; }

.candidate-list { display: flex; flex-direction: column; gap: 8px; }
.candidate {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  background: var(--bg-surface);
  transition: all var(--dur-2) var(--ease-out);
}
.candidate:hover:not(:disabled) { border-color: var(--border-default); box-shadow: var(--shadow-2); }
.candidate:disabled { cursor: default; opacity: .72; }

.cand-cover {
  width: 34px;
  height: 46px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-family: var(--font-serif);
  font-weight: 700;
  font-size: 16px;
}
.cand-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cand-name { font-size: 14px; font-weight: 600; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cand-sub { font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cand-src {
  flex: none;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  border: 1px solid var(--brand-line);
  border-radius: 5px;
  padding: 1px 6px;
  color: var(--brand-ink);
  background: var(--brand-soft);
}
.cand-tag { flex: none; font-size: 10px; font-weight: 600; color: var(--brand-ink); background: var(--brand-soft-2); border-radius: var(--r-full); padding: 1px 8px; }

.empty { padding: 28px 12px; text-align: center; font-size: var(--fs-xs); color: var(--text-3); }
.empty p { margin: 0 0 6px; }
.hint { font-size: var(--fs-2xs); color: var(--text-4); }
.err { color: var(--danger-600); font-size: var(--fs-xs); margin: 8px 0 0; }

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
