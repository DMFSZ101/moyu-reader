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
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.import-error {
  color: #c62828;
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-all;
  max-width: 520px;
  max-height: 7.5em;
  overflow-y: auto;
}
</style>
