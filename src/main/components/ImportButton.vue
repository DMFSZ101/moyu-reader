<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { importPickedLocalBooks, getLastImportErrors, getLastImportSkipped } from '../importer'
import { IMPORT_EMPTY_MESSAGE, formatImportError } from '../importError'

// 根节点改成 span + 错误文案（fragment）：class 等透传属性手动绑到 button 上
defineOptions({ inheritAttrs: false })

const emit = defineEmits<{ (e: 'imported', count: number): void }>()

const busy = ref(false)
/** 可见的导入错误（原来只有 console.error，uTools 里根本看不到） */
const importError = ref('')
/** 解析进度（preload 在 worker 解析时派发 moyu:local-book-progress） */
const parseProgress = ref<{ done: number; total: number } | null>(null)

function onLocalBookProgress(e: Event): void {
  const d = (e as CustomEvent).detail
  if (d && d.phase === 'parse' && busy.value) parseProgress.value = { done: Number(d.done) || 0, total: Number(d.total) || 1 }
}
onMounted(() => window.addEventListener('moyu:local-book-progress', onLocalBookProgress))
onUnmounted(() => window.removeEventListener('moyu:local-book-progress', onLocalBookProgress))

/** 0 本成功时把逐文件错误写到 os.tmpdir() 的固定日志（渲染层只传文本，文件名由 preload 固定） */
function writeImportErrorLog(paths: string[], details: string[]): void {
  try {
    const api = (window as any).api
    if (typeof api?.writeImportErrorLog !== 'function') return
    const lines = [
      `[${new Date().toISOString()}] ${IMPORT_EMPTY_MESSAGE}`,
      `文件数：${paths.length}`,
      ...paths.map((p) => `- ${p}`),
      '错误：',
      ...(details.length ? details.map((d) => `- ${d}`) : ['- （无详情）']),
      '',
    ]
    api.writeImportErrorLog(lines.join('\n'))
  } catch (e) {
    console.error('writeImportErrorLog failed', e)
  }
}

async function pickLocalBooks() {
  if (busy.value) return
  importError.value = ''
  const api = (window as any).api
  if (!api || typeof api.pickLocalBooks !== 'function') {
    importError.value = formatImportError(new Error('当前环境不支持导入本地书（window.api.pickLocalBooks 不可用）'))
    return
  }
  busy.value = true
  try {
    // 审核整改：由 preload 自己弹文件对话框、记住本次允许路径并解析（渲染层不再传路径）
    const picked = await api.pickLocalBooks()
    if (!picked || picked.canceled) return
    if (!picked.ok) {
      importError.value = formatImportError(new Error(picked.error || '选择本地书籍失败'))
      return
    }
    const files = Array.isArray(picked.files) ? picked.files : []
    const paths = files.map((f: any) => String(f.path))
    if (!files.length) return
    const imported = await importPickedLocalBooks(files)
    if (imported.length === 0) {
      const details = getLastImportErrors()
      const skipped = getLastImportSkipped()
      if (skipped.length && !details.length) {
        // P0-1：全是 `_tmp_*` / 隐藏文件 / 缓存文件 → 明说被忽略，而不是笼统的「没有导入成功」
        importError.value = `已忽略 ${skipped.length} 个临时或隐藏文件（按忽略规则不导入）`
        return
      }
      importError.value = IMPORT_EMPTY_MESSAGE
      if (details.length) importError.value += '\n' + details.join('\n')
      writeImportErrorLog(paths, details)
      return
    }
    emit('imported', imported.length)
  } catch (e) {
    console.error('importLocalPaths failed', e)
    importError.value = formatImportError(e)
  } finally {
    busy.value = false
    parseProgress.value = null
  }
}
</script>

<template>
  <span class="import-wrap">
    <button type="button" v-bind="$attrs" :disabled="busy" @click="pickLocalBooks">
      <slot />
    </button>
    <span v-if="parseProgress && busy" class="import-progress" role="status">正在解析 {{ parseProgress.done }} / {{ parseProgress.total }}</span>
    <span v-if="importError" class="import-error" role="alert">{{ importError }}</span>
  </span>
</template>

<style scoped>
.import-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* 浮玉 topbar「导入」主按钮（只给带 .import-btn 的场景；空态里的 .btn.primary 不受影响） */
.import-wrap > button.import-btn {
  height: 36px;
  padding: 0 14px 0 11px;
  border: none;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 650;
  line-height: 1;
  white-space: nowrap;
  color: #fff;
  /* F6：白字需 ≥4.5:1 —— 加深顶部色（#1b9079 上白字仅 3.95:1；#0d6e5e 约 6.1:1） */
  background: linear-gradient(180deg, #0d6e5e, #0a5a4d);
  box-shadow: 0 8px 18px -8px rgba(15, 123, 104, .75), inset 0 1px 0 rgba(255, 255, 255, .28);
  transition: transform .22s var(--spring), filter .2s var(--ease-out);
}
.import-wrap > button.import-btn:hover:not(:disabled) { filter: brightness(1.07); }
.import-wrap > button.import-btn:active:not(:disabled) { transform: scale(.95); }
html[data-theme="dark"] .import-wrap > button.import-btn {
  background: linear-gradient(180deg, #0d6e5e, #0a5a4d);
  box-shadow: 0 8px 18px -8px rgba(0, 0, 0, .7), inset 0 1px 0 rgba(255, 255, 255, .2);
}

/* 解析进度 / 错误提示：浮层挂在按钮下方，不撑开 topbar（暗色用提亮后的 --danger-600） */
.import-progress {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: 11.5px;
  line-height: 1.4;
  box-shadow: var(--shadow-1);
}
.import-error {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 60;
  width: max-content;
  max-width: min(380px, 72vw);
  max-height: 9em;
  overflow-y: auto;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  color: var(--danger-600);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  text-align: left;
  box-shadow: var(--shadow-2);
}
</style>
