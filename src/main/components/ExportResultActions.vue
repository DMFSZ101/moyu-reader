<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'

const props = defineProps<{ version?: number | string }>()
const emit = defineEmits<{ (e: 'trashed'): void }>()

interface ExportInfo {
  exists: boolean
  name: string
  path: string
  kind: string
}

const info = ref<ExportInfo | null>(null)
const message = ref('')
const busy = ref(false)

function api(): any {
  try {
    return (window as any).api
  } catch {
    return null
  }
}

function refresh(): void {
  const a = api()
  if (!a || typeof a.getLastExportInfo !== 'function') {
    info.value = null
    return
  }
  try {
    const i = a.getLastExportInfo()
    info.value = i && typeof i === 'object' && i.name ? (i as ExportInfo) : null
  } catch {
    info.value = null
  }
  message.value = ''
}

function callAction(fnName: 'revealLastExport' | 'copyLastExport' | 'startDragLastExport'): void {
  const a = api()
  if (!a || typeof a[fnName] !== 'function') {
    message.value = '当前 uTools 不支持该操作'
    return
  }
  try {
    const res = a[fnName]()
    if (!res || res.ok !== true) message.value = String(res?.error || '操作失败')
    else if (fnName === 'copyLastExport') message.value = '文件已复制到剪贴板，可粘贴到文件管理器'
    else if (fnName === 'startDragLastExport') message.value = '拖拽中…'
    else message.value = ''
  } catch (e: any) {
    message.value = '操作失败：' + String(e?.message || e || '未知错误')
  }
}

function onDragStart(e: DragEvent): void {
  e.preventDefault()
  callAction('startDragLastExport')
}

async function trash(): Promise<void> {
  if (!info.value || !info.value.exists || busy.value) return
  const a = api()
  if (!a || typeof a.trashLastExport !== 'function') {
    message.value = '当前 uTools 不支持移入回收站'
    return
  }
  let confirmed = true
  try {
    if (typeof window.confirm === 'function') confirmed = window.confirm(`确定把刚导出的「${info.value.name}」移入系统回收站吗？`)
  } catch {
    confirmed = false
  }
  if (!confirmed) return
  busy.value = true
  message.value = ''
  try {
    const res = await a.trashLastExport()
    if (res?.ok) {
      info.value = null
      message.value = '已移入系统回收站'
      emit('trashed')
    } else {
      message.value = String(res?.error || '移入回收站失败')
    }
  } catch (e: any) {
    message.value = '移入回收站失败：' + String(e?.message || e || '未知错误')
  } finally {
    busy.value = false
  }
}

watch(() => props.version, refresh)
onMounted(refresh)
</script>

<template>
  <div v-if="info" class="export-actions" role="group" aria-label="导出文件操作">
    <span class="ea-file" :title="info.path">
      <Icon name="i-check" :size="13" aria-hidden="true" />
      <span class="ea-name">已导出 · {{ info.name }}</span>
    </span>
    <div class="ea-btns">
      <button class="ea-btn" type="button" :disabled="!info.exists" title="在系统文件管理器中显示刚导出的文件" @click="callAction('revealLastExport')">
        在文件夹中显示
      </button>
      <button class="ea-btn" type="button" :disabled="!info.exists" title="把文件复制到剪贴板（不复制文件内容）" @click="callAction('copyLastExport')">
        复制文件
      </button>
      <button
        class="ea-btn ea-drag"
        type="button"
        :disabled="!info.exists"
        draggable="true"
        title="按住拖到外部应用"
        @dragstart="onDragStart"
        @click="message = '按住此按钮拖到外部应用窗口；也可以点「复制文件」再粘贴'"
      >
        拖到外部应用
      </button>
      <button class="ea-btn danger" type="button" :disabled="!info.exists || busy" title="把刚导出的文件移入系统回收站（会先确认）" @click="trash">
        移入回收站
      </button>
    </div>
    <span v-if="message" class="ea-msg" role="status">{{ message }}</span>
  </div>
</template>

<style scoped>
.export-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-inset);
  font-size: var(--fs-2xs);
  color: var(--text-2);
}
.ea-file { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; color: var(--brand-ink); font-weight: 600; }
.ea-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 260px; }
.ea-btns { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
.ea-btn {
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-surface);
  color: var(--text-2);
  padding: 4px 8px;
  font-size: var(--fs-2xs);
  line-height: 1.4;
  white-space: nowrap;
  transition: all var(--dur-2) var(--ease-out);
}
.ea-btn:hover:not(:disabled) { border-color: var(--brand-line); color: var(--brand-ink); }
.ea-btn:disabled { opacity: .5; cursor: not-allowed; }
.ea-btn.danger:hover:not(:disabled) { border-color: var(--danger-600); color: var(--danger-600); }
.ea-drag { cursor: grab; }
.ea-msg { color: var(--text-3); flex-basis: 100%; line-height: 1.5; }
</style>
