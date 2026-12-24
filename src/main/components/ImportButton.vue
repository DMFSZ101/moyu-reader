<script setup lang="ts">
import { ref } from 'vue'
import { importLocalPaths, getLastImportErrors, getLastImportSkipped } from '../importer'
import { IMPORT_EMPTY_MESSAGE, IMPORT_ERROR_LOG_FILE, formatImportError } from '../importError'

// 根节点改成 span + 错误文案（fragment）：class 等透传属性手动绑到 button 上
defineOptions({ inheritAttrs: false })

const emit = defineEmits<{ (e: 'imported', count: number): void }>()

const busy = ref(false)
/** 可见的导入错误（原来只有 console.error，uTools 里根本看不到） */
const importError = ref('')

function utoolsShowOpenDialog(): string[] | undefined {
  const w = window as any
  const utools = w?.utools ?? (globalThis as any).utools
  const showOpenDialog = utools?.showOpenDialog
  if (typeof showOpenDialog !== 'function') {
    throw new Error('uTools showOpenDialog 不可用（window.utools 未注入）')
  }
  return showOpenDialog.call(utools, {
    filters: [{ name: '电子书', extensions: ['txt', 'epub', 'mobi'] }],
    properties: ['openFile', 'multiSelections'],
  })
}

/** 0 本成功时把逐文件错误写到 os.tmpdir()/moyu-reader-v2-import-error.log（uTools 没有控制台） */
function writeImportErrorLog(paths: string[], details: string[]): void {
  try {
    const api = (window as any).api
    if (typeof api?.writeTempLog !== 'function') return
    const lines = [
      `[${new Date().toISOString()}] ${IMPORT_EMPTY_MESSAGE}`,
      `文件数：${paths.length}`,
      ...paths.map((p) => `- ${p}`),
      '错误：',
      ...(details.length ? details.map((d) => `- ${d}`) : ['- （无详情）']),
      '',
    ]
    api.writeTempLog(IMPORT_ERROR_LOG_FILE, lines.join('\n'))
  } catch (e) {
    console.error('writeImportErrorLog failed', e)
  }
}

async function pickLocalBooks() {
  if (busy.value) return
  importError.value = ''
  let paths: string[] | undefined
  try {
    paths = utoolsShowOpenDialog()
  } catch (e) {
    console.error('showOpenDialog failed', e)
    importError.value = formatImportError(e)
    return
  }
  if (!paths || paths.length === 0) return
  busy.value = true
  try {
    const imported = await importLocalPaths(paths)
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
  }
}
</script>

<template>
  <span class="import-wrap">
    <button type="button" v-bind="$attrs" :disabled="busy" @click="pickLocalBooks">
      <slot />
    </button>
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
