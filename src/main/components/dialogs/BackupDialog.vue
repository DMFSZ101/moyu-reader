<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import ExportResultActions from '../ExportResultActions.vue'
import {
  exportBackup,
  clearAllLocalData,
  getBackupOverview,
  importBackup,
  validateBackup,
  type BackupOverview,
  type ExportBackupResult,
  type ImportBackupResult,
} from '../../backup'

const emit = defineEmits<{ (e: 'close'): void; (e: 'imported'): void }>()

const overview = ref<BackupOverview>({ docCount: 0, attachmentCount: 0, bookCount: 0, estimatedBytes: 0 })
const busy = ref(false)
const notice = ref('')
const error = ref('')
const lastExport = ref<ExportBackupResult | null>(null)
const lastImport = ref<ImportBackupResult | null>(null)
const importErrors = ref<string[]>([])
const exportOk = ref(false)
const exportVersion = ref(0)
/** 选完文件后待确认的导入（校验通过才设置；确认前不写库） */
const pendingImport = ref<{ name: string; text: string; docCount: number; attachmentCount: number } | null>(null)
/** 清空本地数据的二次确认 */
const confirmClear = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const sizeText = computed(() => {
  const n = overview.value.estimatedBytes
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
  return n + ' B'
})

function refresh(): void {
  try {
    overview.value = getBackupOverview()
  } catch {
    /* ignore */
  }
}

async function doExport(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const res = await exportBackup()
    lastExport.value = res
    if (res.ok) {
      notice.value = `已导出 ${res.docCount} 条数据（${res.attachmentCount} 个附件） → ${res.path}`
      exportOk.value = true
      exportVersion.value++
    } else if (res.canceled) {
      exportOk.value = false
      notice.value = '已取消导出'
    } else {
      exportOk.value = false
      error.value = res.error || '导出失败'
    }
  } catch (e: any) {
    error.value = '导出失败：' + String(e?.message || e)
  } finally {
    busy.value = false
  }
}

function chooseImportFile(): void {
  if (busy.value) return
  fileInput.value?.click()
}

function onFileChange(e: Event): void {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f) return
  const reader = new FileReader()
  reader.onload = () => {
    const text = String(reader.result ?? '')
    prepareImport(text, f.name)
  }
  reader.onerror = () => {
    error.value = '读取备份文件失败'
  }
  reader.readAsText(f)
}

/** 选完文件先校验但不写库：恢复会覆盖同 id 数据且不能撤销，必须用户确认。 */
function prepareImport(text: string, name: string): void {
  error.value = ''
  notice.value = ''
  importErrors.value = []
  pendingImport.value = null
  const v = validateBackup(text)
  if (!v.ok || !v.backup) {
    error.value = v.error || '备份格式不正确'
    return
  }
  pendingImport.value = {
    name,
    text,
    docCount: v.backup.meta.docCount,
    attachmentCount: v.backup.meta.attachmentCount,
  }
}

function cancelImport(): void {
  pendingImport.value = null
}

function confirmImport(): void {
  const pending = pendingImport.value
  if (!pending || busy.value) return
  pendingImport.value = null
  busy.value = true
  error.value = ''
  notice.value = ''
  importErrors.value = []
  try {
    const res = importBackup(pending.text)
    lastImport.value = res
    importErrors.value = res.errors || []
    if (res.ok) {
      notice.value = `恢复完成：导入 ${res.imported} 条数据，${res.attachments} 个附件`
    } else {
      error.value = res.error || '导入失败'
      if (res.imported > 0) notice.value = `已部分恢复：导入 ${res.imported} 条数据，${res.attachments} 个附件`
    }
    if (res.imported > 0) {
      refresh()
      emit('imported')
    }
  } catch (e: any) {
    error.value = '导入失败：' + String(e?.message || e)
  } finally {
    busy.value = false
  }
}

function doClearLocalData(): void {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const r = clearAllLocalData()
    confirmClear.value = false
    if (r.ok) notice.value = `已清空本地数据：${r.removed} 条`
    else error.value = r.error || '清空失败'
    refresh()
    if (r.removed > 0) emit('imported')
  } catch (e: any) {
    error.value = '清空失败：' + String(e?.message || e)
  } finally {
    busy.value = false
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => {
  refresh()
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="emit('close')">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="数据备份 / 导出">
      <header class="head">
        <span class="head-icon" aria-hidden="true"><Icon name="i-db" :size="18" /></span>
        <div class="head-text">
          <h2>数据备份 / 导出</h2>
          <p>把书架、阅读进度、设置、书源与缓存打包成 JSON；可迁移到另一台电脑的 uTools 恢复。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭数据备份" @click="emit('close')">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <div class="cards">
          <article class="card">
            <span class="card-lbl">书架</span>
            <div class="card-num">{{ overview.bookCount }}<small>本</small></div>
          </article>
          <article class="card">
            <span class="card-lbl">数据文档</span>
            <div class="card-num">{{ overview.docCount }}<small>条</small></div>
          </article>
          <article class="card">
            <span class="card-lbl">附件</span>
            <div class="card-num">{{ overview.attachmentCount }}<small>个</small></div>
          </article>
          <article class="card">
            <span class="card-lbl">约大小</span>
            <div class="card-num small">{{ sizeText }}</div>
          </article>
        </div>

        <p class="hint">
          备份内容：书架、阅读进度、阅读设置、书源、阅读统计、Legado 同步配置（访问令牌只保存本机密文），以及本地书正文 / 封面（随备份文件一并保存）。
          可重建缓存（批量缓存、目录缓存、在线章节临时缓存、AI/推荐结果）仅保存在本机，不进入备份。
        </p>

        <div v-if="notice" class="note ok" role="status">
          <Icon name="i-check" :size="16" aria-hidden="true" />{{ notice }}
        </div>
        <div v-if="error" class="note err" role="alert">
          <Icon name="i-flag" :size="16" aria-hidden="true" />{{ error }}
        </div>
        <ExportResultActions
          v-if="exportOk"
          :version="exportVersion"
          @trashed="exportOk = false; notice = '已把刚导出的备份文件移入回收站'"
        />
        <ul v-if="importErrors.length" class="err-list" role="alert">
          <li v-for="(msg, i) in importErrors" :key="i">{{ msg }}</li>
        </ul>

        <div class="actions">
          <button class="btn primary" type="button" :disabled="busy || !!pendingImport" @click="doExport">
            <Icon name="i-download" :size="16" aria-hidden="true" />导出备份
          </button>
          <button class="btn" type="button" :disabled="busy || !!pendingImport" @click="chooseImportFile">
            <Icon name="i-upload" :size="16" aria-hidden="true" />从备份恢复
          </button>
          <button class="btn" type="button" :disabled="busy || !!pendingImport" @click="confirmClear = true">
            <Icon name="i-trash" :size="16" aria-hidden="true" />清空本地数据
          </button>
          <input
            ref="fileInput"
            class="file-input"
            type="file"
            accept=".json,application/json"
            aria-hidden="true"
            tabindex="-1"
            @change="onFileChange"
          />
        </div>

        <div v-if="pendingImport" class="confirm" role="alertdialog" aria-modal="true" aria-label="确认从备份恢复">
          <p class="confirm-title">确认从「{{ pendingImport.name }}」恢复？</p>
          <p class="confirm-text">
            将导入 {{ pendingImport.docCount }} 条文档、{{ pendingImport.attachmentCount }} 个附件；
            同 id 的数据会被备份覆盖，且无法撤销。
          </p>
          <div class="confirm-actions">
            <button class="btn sm" type="button" :disabled="busy" @click="cancelImport">取消</button>
            <button class="btn sm primary" type="button" :disabled="busy" @click="confirmImport">确认恢复</button>
          </div>
        </div>

        <div v-if="confirmClear" class="confirm" role="alertdialog" aria-modal="true" aria-label="确认清空本地数据">
          <p class="confirm-title">确认清空全部本地数据？</p>
          <p class="confirm-text">
            将删除本机 uTools 中墨玉阅读的全部数据（书架、阅读进度、设置、书源、缓存、统计）——不可恢复；建议先「导出备份」。
          </p>
          <div class="confirm-actions">
            <button class="btn sm" type="button" :disabled="busy" @click="confirmClear = false">取消</button>
            <button class="btn sm primary" type="button" :disabled="busy" @click="doClearLocalData">确认清空</button>
          </div>
        </div>

        <p class="warn">从备份恢复会按文档 id 覆盖同名数据（同 id 的书 / 设置以备份为准）。</p>
      </div>

      <footer class="foot">
        <span class="foot-note">导出文件：moyu-reader-backup-日期-时间.json</span>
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
  width: min(640px, 100%);
  max-height: min(88vh, 700px);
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
.head h2 { margin: 0; font-family: var(--font-serif); font-size: var(--fs-xl); line-height: var(--lh-tight); }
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
  color: var(--text-3); transition: all var(--dur-2) var(--ease-out);
}
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }

.body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px 18px; }

.cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  padding: 12px 14px;
  box-shadow: var(--shadow-1);
  min-width: 0;
}
.card-lbl { font-size: var(--fs-2xs); color: var(--text-3); }
.card-num {
  font-family: var(--font-serif);
  font-size: var(--fs-2xl);
  font-weight: 700;
  color: var(--text-1);
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}
.card-num.small { font-size: var(--fs-lg); }
.card-num small { font-family: var(--font-sans); font-size: var(--fs-2xs); font-weight: 500; color: var(--text-3); margin-left: 3px; }

.hint { margin: 14px 0 0; font-size: var(--fs-xs); color: var(--text-3); line-height: 1.7; }
.hint code { font-family: var(--font-mono); font-size: 11px; background: var(--bg-inset); border-radius: 4px; padding: 1px 4px; }

.note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 12px;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: var(--fs-xs);
  line-height: 1.6;
  word-break: break-all;
}
.note.ok { background: var(--brand-soft); color: var(--brand-ink); border: 1px solid var(--brand-line); }
.note.err { background: var(--accent-50); color: var(--accent-600); border: 1px solid var(--accent-600); }

.err-list {
  margin: 8px 0 0;
  padding: 8px 12px 8px 28px;
  border-radius: 10px;
  background: var(--accent-50);
  color: var(--accent-600);
  font-size: var(--fs-2xs);
  line-height: 1.6;
  word-break: break-all;
}

.confirm {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--brand-line);
  border-radius: 12px;
  background: var(--brand-soft);
}
.confirm-title { margin: 0; font-weight: 600; font-size: var(--fs-sm); color: var(--text-1); }
.confirm-text { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-2); line-height: 1.6; }
.confirm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }

.actions { display: flex; align-items: center; gap: 9px; margin-top: 16px; }
.file-input { display: none; }

.warn { margin: 12px 0 0; font-size: var(--fs-2xs); color: var(--text-4); }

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
