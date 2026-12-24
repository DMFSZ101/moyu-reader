<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import { getNewChapterCount } from '../../bookUpdates'
import { generateNewChapterBrief, splitNewChapterBriefBullets } from '../../newChapterBrief'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const loading = ref(true)
const error = ref('')
const text = ref('')
const chapterTitles = ref<string[]>([])
const cached = ref(false)
let disposed = false

const newCount = computed(() => getNewChapterCount(props.book))
const bullets = computed(() => splitNewChapterBriefBullets(text.value))
const hasBullets = computed(() => bullets.value.length > 0)

/** 打开弹窗（用户点击「新章速览」才 mount）→ 生成；同一更新命中缓存则不再调用 AI。 */
async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const out = await generateNewChapterBrief({ book: props.book })
    if (disposed) return
    if (out.ok) {
      text.value = out.text
      chapterTitles.value = out.chapterTitles
      cached.value = out.cached
    } else {
      error.value = out.message
    }
  } catch (e: any) {
    if (!disposed) error.value = String(e?.message || e || '生成新章速览失败')
  } finally {
    if (!disposed) loading.value = false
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
  void load()
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="新章速览">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-sparkle" :size="18" />
        </span>
        <div class="head-text">
          <h2>《{{ book.name }}》新章速览</h2>
          <p>
            更新 +{{ newCount }} 章<span v-if="chapterTitles.length"> · {{ chapterTitles.join('、') }}</span>
          </p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭新章速览" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="loading" class="body loading" role="status" aria-live="polite">
        <div class="loading-line">
          <span class="spinner" aria-hidden="true"></span>正在生成新章速览…
        </div>
        <p class="stage">AI 正在读刚更新的章节…</p>
        <div class="skel"></div>
        <div class="skel"></div>
      </div>

      <div v-else class="body">
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <template v-else>
          <div v-if="chapterTitles.length" class="chapter-chips">
            <span v-for="(t, i) in chapterTitles" :key="i" class="chapter-chip">{{ t }}</span>
          </div>
          <ul v-if="hasBullets" class="brief-list">
            <li v-for="(b, i) in bullets" :key="i">{{ b }}</li>
          </ul>
          <p v-else class="brief-text">{{ text }}</p>
          <p v-if="cached" class="cached-tip" role="status">同一次更新已生成过，直接复用缓存（不再调用 AI）</p>
        </template>
      </div>

      <footer class="foot">
        <span class="hint">只总结新章节内容 · 不剧透后文</span>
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
  width: min(560px, 100%);
  max-height: min(86vh, 720px);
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.head p {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.body { flex: 1; min-height: 0; overflow: auto; padding: 14px 24px 16px; }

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
.skel {
  height: 56px;
  margin-bottom: 8px;
  border-radius: 12px;
  background: linear-gradient(90deg, var(--paper-100) 25%, var(--paper-50) 37%, var(--paper-100) 63%);
  background-size: 400% 100%;
  animation: shimmer 1.2s ease infinite;
}
@keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }

.err { margin: 4px 0; font-size: var(--fs-sm); color: var(--danger-600); line-height: 1.6; }

.chapter-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.chapter-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 9px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-full);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: var(--fs-2xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.brief-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: var(--fs-md);
  line-height: 1.75;
  color: var(--text-1);
}
.brief-list li {
  position: relative;
  padding-left: 16px;
}
.brief-list li::before {
  content: '·';
  position: absolute;
  left: 2px;
  top: 0;
  color: var(--brand);
  font-weight: 700;
}
.brief-text { margin: 0; font-size: var(--fs-md); line-height: 1.75; color: var(--text-1); white-space: pre-wrap; }
.cached-tip { margin: 12px 0 0; font-size: var(--fs-2xs); color: var(--text-4); }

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
