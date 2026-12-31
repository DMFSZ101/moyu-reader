<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { Book } from '../../../shared/types'
import { getBookProgress } from '../../bookProgress'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const DEFAULT_QUOTE = '读书，是在别人的故事里，照见自己。'
const quote = ref(DEFAULT_QUOTE)
const theme = ref<'light' | 'dark'>('light')
const loading = ref(false)
const error = ref('')
const notice = ref('')
const dataUrl = ref('')
const saving = ref(false)
const copying = ref(false)
let disposed = false

const progress = computed(() => getBookProgress(props.book).percent)
const author = computed(() => String(props.book.author || '').trim())
const canRender = computed(() => !!dataUrl.value && !loading.value)
const hasSharpApi = computed(() => {
  try {
    const api = (window as any).api
    return !!(api && typeof api.renderShareCard === 'function')
  } catch {
    return false
  }
})

function api(): any {
  try {
    return (window as any).api
  } catch {
    return null
  }
}

async function generate(): Promise<void> {
  if (loading.value) return
  error.value = ''
  notice.value = ''
  const a = api()
  if (!a || typeof a.renderShareCard !== 'function') {
    error.value = '当前环境不支持书卡生成（需要支持内置 Sharp 的 uTools 版本）'
    return
  }
  loading.value = true
  try {
    const res = await a.renderShareCard({
      title: String(props.book.name || '未命名'),
      author: author.value,
      progress: progress.value,
      quote: quote.value,
      theme: theme.value,
    })
    if (disposed) return
    if (res && res.ok && typeof res.dataUrl === 'string') {
      dataUrl.value = res.dataUrl
      notice.value = '书卡已生成，可保存 PNG 或复制到剪贴板'
    } else {
      dataUrl.value = ''
      error.value = String(res?.error || '生成书卡失败')
    }
  } catch (e: any) {
    if (!disposed) error.value = '生成书卡失败：' + String(e?.message || e || '未知错误')
  } finally {
    if (!disposed) loading.value = false
  }
}

async function saveCard(): Promise<void> {
  if (!canRender.value || saving.value) return
  const a = api()
  if (!a || typeof a.saveLastShareCard !== 'function') {
    error.value = '当前环境不支持保存书卡'
    return
  }
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const res = await a.saveLastShareCard()
    if (disposed) return
    if (res?.canceled) notice.value = '已取消保存'
    else if (res?.ok) notice.value = `已保存书卡：${String(res.path ? res.path.split(/[\\/]/).pop() : '墨玉书卡.png')}`
    else error.value = String(res?.error || '保存书卡失败')
  } catch (e: any) {
    if (!disposed) error.value = '保存书卡失败：' + String(e?.message || e || '未知错误')
  } finally {
    if (!disposed) saving.value = false
  }
}

function copyCard(): void {
  if (!canRender.value || copying.value) return
  const a = api()
  if (!a || typeof a.copyLastShareCard !== 'function') {
    error.value = '当前环境不支持复制图片'
    return
  }
  copying.value = true
  error.value = ''
  notice.value = ''
  try {
    const res = a.copyLastShareCard()
    if (res?.ok) notice.value = '书卡图片已复制到剪贴板'
    else error.value = String(res?.error || '复制图片失败')
  } catch (e: any) {
    error.value = '复制图片失败：' + String(e?.message || e || '未知错误')
  } finally {
    copying.value = false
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
  if (hasSharpApi.value) void generate()
  else error.value = '当前环境不支持书卡生成（缺少 Sharp 能力），不影响阅读与导出 TXT'
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="书卡">
      <header class="head">
        <span class="head-icon" aria-hidden="true"><Icon name="i-sparkle" :size="18" /></span>
        <div class="head-text">
          <h2>书卡 · 《{{ book.name }}》</h2>
          <p>竖版 3:4 分享图 · 纯本地生成，不上传任何内容</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭书卡" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <div class="form">
          <div class="meta-row">
            <span class="meta-label">书名</span>
            <span class="meta-val">{{ book.name }}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">作者</span>
            <span class="meta-val">{{ author || '佚名' }}</span>
            <span class="meta-pct">已读 {{ progress }}%</span>
          </div>

          <div class="field">
            <label for="share-quote">金句 / 摘录</label>
            <textarea
              id="share-quote"
              v-model="quote"
              class="quote"
              rows="4"
              maxlength="160"
              placeholder="写一句想留在书卡上的话"
            ></textarea>
            <span class="hint">{{ Array.from(quote).length }} / 160 字 · 留空会用默认短句</span>
          </div>

          <div class="field">
            <span class="lbl">配色</span>
            <div class="seg" role="group" aria-label="书卡配色">
              <button type="button" class="seg-btn" :class="{ on: theme === 'light' }" :aria-pressed="theme === 'light'" @click="theme = 'light'">浅玉</button>
              <button type="button" class="seg-btn" :class="{ on: theme === 'dark' }" :aria-pressed="theme === 'dark'" @click="theme = 'dark'">深墨</button>
            </div>
          </div>

          <p v-if="error" class="err" role="alert">{{ error }}</p>
          <p v-if="notice" class="notice" role="status">{{ notice }}</p>

          <div class="actions">
            <button class="btn primary" type="button" :disabled="loading" @click="generate">
              <Icon name="i-sparkle" :size="14" aria-hidden="true" />{{ loading ? '生成中…' : dataUrl ? '重新生成' : '生成书卡' }}
            </button>
            <button class="btn" type="button" :disabled="!canRender || saving" @click="saveCard">
              {{ saving ? '保存中…' : '保存 PNG' }}
            </button>
            <button class="btn" type="button" :disabled="!canRender || copying" @click="copyCard">
              {{ copying ? '复制中…' : '复制图片' }}
            </button>
          </div>
          <p class="hint">保存位置由系统保存对话框选择；生成与保存由本机 uTools Sharp 完成。</p>
        </div>

        <div class="preview-col" aria-live="polite">
          <div class="preview-frame" :class="{ empty: !dataUrl }">
            <div v-if="loading" class="preview-state" role="status">
              <span class="spinner" aria-hidden="true"></span>正在生成书卡…
            </div>
            <img v-else-if="dataUrl" class="preview-img" :src="dataUrl" alt="书卡预览" />
            <div v-else class="preview-state">
              <Icon name="i-book" :size="26" aria-hidden="true" />
              <span>生成后在这里预览</span>
            </div>
          </div>
          <p class="preview-cap">1080 × 1440 · 书卡只包含书名、作者、进度与你输入的金句</p>
        </div>
      </div>

      <footer class="foot">
        <span class="foot-note">读书片刻，留一张自己的书卡</span>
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
  width: min(820px, 100%);
  max-height: min(90vh, 760px);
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
.head h2 { margin: 0; font-family: var(--font-serif); font-size: var(--fs-xl); line-height: var(--lh-tight); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head p { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-3); }
.icon-btn {
  width: 30px; height: 30px; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 9px; background: transparent; color: var(--text-3);
  transition: all var(--dur-2) var(--ease-out);
}
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }
.body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 24px 16px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 280px); gap: 20px; align-items: start; }
.form { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.meta-row { display: flex; align-items: baseline; gap: 8px; font-size: var(--fs-xs); min-width: 0; }
.meta-label { color: var(--text-3); flex: none; }
.meta-val { color: var(--text-1); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta-pct { margin-left: auto; color: var(--brand-ink); font-weight: 600; flex: none; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.field > label, .lbl { font-size: var(--fs-xs); font-weight: 600; color: var(--text-2); }
.quote {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 96px;
  padding: 10px 12px; border: 1px solid var(--border-default); border-radius: 12px;
  background: var(--bg-surface); color: var(--text-1); font-family: var(--font-serif); font-size: 15px; line-height: 1.7;
}
.quote:focus { outline: none; border-color: var(--brand); box-shadow: var(--ring); }
.hint { font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.6; }
.seg { display: inline-flex; gap: 6px; align-self: flex-start; padding: 3px; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--bg-inset); }
.seg-btn { border: 0; background: transparent; color: var(--text-2); padding: 6px 14px; border-radius: 9px; font-size: var(--fs-xs); font-weight: 600; }
.seg-btn.on { background: var(--bg-surface); color: var(--brand-ink); box-shadow: var(--shadow-1); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.err { margin: 0; font-size: var(--fs-xs); color: var(--danger-600); line-height: 1.6; }
.notice { margin: 0; font-size: var(--fs-xs); color: var(--brand-ink); background: var(--brand-soft); border: 1px solid var(--brand-line); border-radius: 10px; padding: 8px 10px; }
.preview-col { min-width: 0; }
.preview-frame { width: 100%; aspect-ratio: 3 / 4; border-radius: 16px; overflow: hidden; border: 1px solid var(--border-subtle); background: var(--bg-inset); display: flex; align-items: center; justify-content: center; }
.preview-img { width: 100%; height: 100%; object-fit: contain; display: block; }
.preview-state { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--text-3); font-size: var(--fs-xs); text-align: center; padding: 14px; }
.spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--brand-line); border-top-color: var(--brand); animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.preview-cap { margin: 8px 2px 0; font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.6; }
.foot { display: flex; align-items: center; gap: 9px; padding: 12px 24px; border-top: 1px solid var(--border-default); background: var(--bg-inset); }
.foot-note { flex: 1; font-size: var(--fs-2xs); color: var(--text-3); }
@media (max-width: 760px) {
  .mask { padding: 12px; }
  .dialog { max-height: calc(100vh - 24px); }
  .head { padding: 16px 16px 0; }
  .body { grid-template-columns: minmax(0, 1fr); padding: 12px 16px 14px; gap: 14px; }
  .preview-col { order: -1; }
  .preview-frame { max-width: 220px; margin: 0 auto; }
  .preview-cap { text-align: center; }
  .foot { padding: 10px 16px; }
  .foot-note { display: none; }
}
</style>
