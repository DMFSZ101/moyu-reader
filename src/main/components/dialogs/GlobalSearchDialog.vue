<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import { searchAllBooks, splitSnippet, type SearchAllHit } from '../../searchAll'
import { excerptText, pasteExcerpt } from '../../systemAssist'

const props = defineProps<{ books: Book[]; initialQuery?: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-hit', payload: { book: Book; hit: SearchAllHit }): void
}>()

const keyword = ref(props.initialQuery || '')
const results = ref<SearchAllHit[]>([])
const searching = ref(false)
const searched = ref(false)
const progress = ref('')
const error = ref('')
const inputEl = ref<HTMLInputElement | null>(null)
const pasteNote = ref('')

async function runSearch(): Promise<void> {
  const kw = keyword.value.trim()
  if (!kw || searching.value) return
  searching.value = true
  searched.value = true
  error.value = ''
  results.value = []
  progress.value = '正在搜索…'
  try {
    results.value = await searchAllBooks(kw, {
      books: props.books,
      onProgress: (done, total) => {
        progress.value = `正在搜索 ${done} / ${total} 本书…`
      },
    })
  } catch (e: any) {
    error.value = '搜索失败：' + String(e?.message || e)
  } finally {
    searching.value = false
    progress.value = ''
  }
}

function openHit(hit: SearchAllHit): void {
  const book = props.books.find((b) => b.id === hit.bookId)
  if (book) emit('open-hit', { book, hit })
}

/** 把这条搜索摘录（书名/章名/局部片段）粘贴到调用前正在使用的外部应用窗口。 */
function pasteHit(hit: SearchAllHit): void {
  const res = pasteExcerpt(excerptText({ bookName: hit.bookName, chapter: hit.chapter, snippet: hit.snippet }))
  pasteNote.value = res.ok ? '摘录已粘贴到之前使用的外部应用窗口' : String(res.error || '粘贴失败')
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

function snippetParts(snippet: string): { pre: string; match: string; post: string } {
  return splitSnippet(snippet, keyword.value.trim())
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void nextTick(() => inputEl.value?.focus())
  if (keyword.value.trim()) void runSearch()
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="emit('close')">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="跨书全文搜索">
      <header class="head">
        <span class="head-icon" aria-hidden="true"><Icon name="i-search" :size="18" /></span>
        <div class="head-text">
          <h2>跨书全文搜索</h2>
          <p>搜所有本地书的全文 + 在线书已缓存章节 · 点击结果直接跳到阅读器。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭跨书全文搜索" @click="emit('close')">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="searchrow">
        <label class="searchbox">
          <Icon name="i-search" :size="15" aria-hidden="true" />
          <input
            ref="inputEl"
            v-model="keyword"
            type="search"
            placeholder="输入关键词，回车搜索全部书籍…"
            autocomplete="off"
            aria-label="跨书全文搜索关键词"
            @keydown.enter.prevent="runSearch"
          />
        </label>
        <button class="btn primary" type="button" :disabled="searching || !keyword.trim()" @click="runSearch">
          {{ searching ? '搜索中…' : '搜索' }}
        </button>
      </div>

      <div class="body">
        <div v-if="searching" class="state">{{ progress || '正在搜索…' }}</div>
        <div v-else-if="error" class="state err">{{ error }}</div>
        <template v-else-if="searched">
          <div v-if="results.length" class="count">找到 {{ results.length }} 条结果</div>
          <p v-if="pasteNote" class="paste-note" role="status">{{ pasteNote }}</p>
          <ul v-if="results.length" class="hits">
            <li v-for="(hit, i) in results" :key="`${hit.bookId}:${hit.index}:${i}`">
              <div class="hit-row">
                <button class="hit" type="button" @click="openHit(hit)">
                  <span class="hit-book"><Icon name="i-book" :size="13" aria-hidden="true" />{{ hit.bookName }}</span>
                  <span v-if="hit.chapter" class="hit-chapter">{{ hit.chapter }}</span>
                  <span class="hit-snippet">
                    <template v-if="snippetParts(hit.snippet).match">
                      {{ snippetParts(hit.snippet).pre }}<mark>{{ snippetParts(hit.snippet).match }}</mark>{{ snippetParts(hit.snippet).post }}
                    </template>
                    <template v-else>{{ hit.snippet }}</template>
                  </span>
                </button>
                <button class="hit-paste" type="button" title="把这条局部摘录粘贴到之前使用的外部应用窗口" @click="pasteHit(hit)">摘录到前台</button>
              </div>
            </li>
          </ul>
          <div v-else class="state">没有找到包含「{{ keyword.trim() }}」的内容</div>
        </template>
        <div v-else class="state">输入关键词搜索所有书的全文（在线书只搜已缓存章节）</div>
      </div>

      <footer class="foot">
        <span class="foot-note">只搜索已缓存章节，最多 200 条</span>
        <button class="btn" type="button" @click="emit('close')">关闭</button>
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
  max-height: min(88vh, 760px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-4);
}
.head { display: flex; align-items: flex-start; gap: 12px; padding: 20px 24px 0; }
.head-icon {
  width: 36px; height: 36px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 11px; border: 1px solid var(--brand-line);
  background: var(--brand-soft); color: var(--brand-ink);
}
.head-text { flex: 1; min-width: 0; }
.head h2 { margin: 0; font-family: var(--font-serif); font-size: var(--fs-xl); line-height: var(--lh-tight); }
.head p { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-3); }
.icon-btn {
  width: 30px; height: 30px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 9px; background: transparent; color: var(--text-3); transition: all var(--dur-2) var(--ease-out);
}
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }

.searchrow { display: flex; align-items: center; gap: 8px; padding: 14px 24px 0; }
.searchbox {
  flex: 1;
  display: flex; align-items: center; gap: 8px;
  height: 38px; padding: 0 12px;
  border: 1px solid var(--border-default); border-radius: 12px;
  background: var(--bg-inset); color: var(--text-3);
}
.searchbox:focus-within { background: var(--bg-surface); border-color: var(--brand); box-shadow: var(--ring); }
.searchbox input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font-size: 13px; color: var(--text-1); }

.body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 24px 16px; }
.state { padding: 30px 12px; text-align: center; color: var(--text-3); font-size: var(--fs-xs); }
.state.err { color: var(--accent-600); }
.count { font-size: var(--fs-2xs); color: var(--text-3); margin: 2px 0 8px; }
.paste-note { margin: 0 0 8px; padding: 6px 9px; border-radius: 9px; background: var(--brand-soft); border: 1px solid var(--brand-line); color: var(--brand-ink); font-size: var(--fs-2xs); line-height: 1.5; }
.hits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.hit-row { display: flex; align-items: stretch; gap: 6px; min-width: 0; }
.hit {
  flex: 1; min-width: 0; text-align: left; border: 1px solid var(--border-subtle);
  border-radius: 12px; background: var(--bg-surface); padding: 10px 12px;
  display: flex; flex-direction: column; gap: 4px;
  transition: all var(--dur-2) var(--ease-out);
}
.hit:hover { border-color: var(--brand-line); background: var(--brand-soft); }
.hit-paste {
  flex: none; max-width: 92px; padding: 8px 9px; border: 1px solid var(--border-default);
  border-radius: 12px; background: var(--bg-surface); color: var(--text-2);
  font-size: var(--fs-2xs); line-height: 1.35; white-space: normal;
  transition: all var(--dur-2) var(--ease-out);
}
.hit-paste:hover { border-color: var(--brand-line); color: var(--brand-ink); background: var(--brand-soft); }
.hit-book { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); font-weight: 700; font-family: var(--font-serif); color: var(--text-1); }
.hit-chapter { font-size: var(--fs-2xs); color: var(--brand-ink); }
.hit-snippet { font-size: var(--fs-xs); color: var(--text-2); line-height: 1.65; }
.hit-snippet mark { background: var(--brand-soft-2); color: var(--text-1); border-radius: 3px; padding: 0 1px; }

.foot { display: flex; align-items: center; gap: 9px; padding: 12px 24px; border-top: 1px solid var(--border-default); background: var(--bg-inset); }
.foot-note { flex: 1; font-size: var(--fs-2xs); color: var(--text-4); }
</style>
