<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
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
/** 导入方式菜单（选择本地文件 / 导入当前文件夹） */
const menuOpen = ref(false)
const wrapRef = ref<HTMLElement | null>(null)
const icons = ref<{ txt: string; epub: string; mobi: string; folder: string }>({ txt: '', epub: '', mobi: '', folder: '' })

const typeIcons = computed(() =>
  (['txt', 'epub', 'mobi'] as const)
    .map((k) => ({ key: k, label: k.toUpperCase(), src: icons.value[k] }))
    .filter((x) => !!x.src),
)

function onLocalBookProgress(e: Event): void {
  const d = (e as CustomEvent).detail
  if (d && d.phase === 'parse' && busy.value) parseProgress.value = { done: Number(d.done) || 0, total: Number(d.total) || 1 }
}

function toggleMenu(): void {
  if (busy.value) return
  menuOpen.value = !menuOpen.value
}

function onDocDown(e: MouseEvent): void {
  const t = e.target as Node | null
  if (wrapRef.value && t && wrapRef.value.contains(t)) return
  menuOpen.value = false
}

function onDocKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') menuOpen.value = false
}

onMounted(() => {
  window.addEventListener('moyu:local-book-progress', onLocalBookProgress)
  document.addEventListener('mousedown', onDocDown)
  document.addEventListener('keydown', onDocKey)
  try {
    const api = (window as any).api
    if (api && typeof api.getBookFileIcons === 'function') {
      const got = api.getBookFileIcons()
      if (got && typeof got === 'object') {
        icons.value = {
          txt: typeof got.txt === 'string' ? got.txt : '',
          epub: typeof got.epub === 'string' ? got.epub : '',
          mobi: typeof got.mobi === 'string' ? got.mobi : '',
          folder: typeof got.folder === 'string' ? got.folder : '',
        }
      }
    }
  } catch {
    icons.value = { txt: '', epub: '', mobi: '', folder: '' }
  }
})
onUnmounted(() => {
  window.removeEventListener('moyu:local-book-progress', onLocalBookProgress)
  document.removeEventListener('mousedown', onDocDown)
  document.removeEventListener('keydown', onDocKey)
})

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

async function runImport(fetch: () => Promise<any>): Promise<void> {
  if (busy.value) return
  importError.value = ''
  busy.value = true
  try {
    const picked = await fetch()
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

function pickLocalBooks(): void {
  if (busy.value) return
  menuOpen.value = false
  const api = (window as any).api
  if (!api || typeof api.pickLocalBooks !== 'function') {
    importError.value = formatImportError(new Error('当前环境不支持导入本地书（window.api.pickLocalBooks 不可用）'))
    return
  }
  // 审核整改：由 preload 自己弹文件对话框、记住本次允许路径并解析（渲染层不再传路径）
  void runImport(() => api.pickLocalBooks())
}

function importCurrentFolder(): void {
  if (busy.value) return
  menuOpen.value = false
  const api = (window as any).api
  if (!api || typeof api.pickCurrentFolderBooks !== 'function') {
    importError.value = '当前环境不支持导入当前文件夹：请先用「选择本地文件」导入'
    return
  }
  // 零路径参数：preload 自己读文件管理器当前目录（只读直接子书文件并登记白名单）
  void runImport(() => api.pickCurrentFolderBooks())
}
</script>

<template>
  <span ref="wrapRef" class="import-wrap">
    <button type="button" v-bind="$attrs" class="import-btn" :disabled="busy" @click="pickLocalBooks">
      <slot />
    </button>
    <button
      type="button"
      class="import-menu-btn"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      aria-label="更多导入方式"
      title="更多导入方式"
      :disabled="busy"
      @click="toggleMenu"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
    </button>
    <div v-if="menuOpen" class="import-menu" role="menu" aria-label="导入方式">
      <button class="import-menu-item" type="button" role="menuitem" @click="pickLocalBooks">
        <img v-if="icons.txt" class="import-ico" :src="icons.txt" alt="" aria-hidden="true" />
        <span class="import-menu-tx">
          <b>选择本地文件…</b>
          <small>TXT / EPUB / MOBI，可多选</small>
        </span>
      </button>
      <button class="import-menu-item" type="button" role="menuitem" @click="importCurrentFolder">
        <img v-if="icons.folder" class="import-ico" :src="icons.folder" alt="" aria-hidden="true" />
        <span class="import-menu-tx">
          <b>导入当前文件夹</b>
          <small>读取文件资源管理器当前目录的书（最多 50 个，不递归）</small>
        </span>
      </button>
      <div v-if="typeIcons.length" class="import-types" aria-hidden="true">
        <span v-for="t in typeIcons" :key="t.key" class="import-type">
          <img class="import-ico xs" :src="t.src" alt="" />{{ t.label }}
        </span>
      </div>
    </div>
    <span v-if="parseProgress && busy" class="import-progress" role="status">正在解析 {{ parseProgress.done }} / {{ parseProgress.total }}</span>
    <span v-if="importError" class="import-error" role="alert">{{ importError }}</span>
  </span>
</template>

<style scoped>
.import-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
  box-shadow: 8px 8px 18px -8px rgba(15, 123, 104, .75), inset 0 1px 0 rgba(255, 255, 255, .28);
  transition: transform .22s var(--spring), filter .2s var(--ease-out);
}
.import-wrap > button.import-btn:hover:not(:disabled) { filter: brightness(1.07); }
.import-wrap > button.import-btn:active:not(:disabled) { transform: scale(.95); }
html[data-theme="dark"] .import-wrap > button.import-btn {
  background: linear-gradient(180deg, #0d6e5e, #0a5a4d);
  box-shadow: 8px 8px 18px -8px rgba(0, 0, 0, .7), inset 0 1px 0 rgba(255, 255, 255, .2);
}

.import-menu-btn {
  width: 22px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-surface);
  color: var(--text-2);
  transition: all var(--dur-2) var(--ease-out);
}
.import-menu-btn:hover:not(:disabled) { border-color: var(--brand-line); color: var(--brand-ink); }
.import-menu-btn svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

.import-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 70;
  width: min(400px, 88vw);
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  background: var(--glass-2, var(--bg-surface));
  backdrop-filter: blur(22px) saturate(170%);
  -webkit-backdrop-filter: blur(22px) saturate(170%);
  box-shadow: var(--shadow-3, var(--shadow-2));
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
}
.import-menu-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  box-sizing: border-box;
  padding: 8px 9px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  transition: background var(--dur-2) var(--ease-out);
}
.import-menu-item:hover { background: var(--brand-soft); }
.import-ico { width: 20px; height: 20px; flex: none; object-fit: contain; margin-top: 1px; }
.import-ico.xs { width: 13px; height: 13px; margin-top: 0; }
.import-menu-tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.import-menu-tx b { font-size: 12.5px; font-weight: 650; color: var(--text-1); }
.import-menu-tx small { font-size: 10.5px; line-height: 1.5; color: var(--text-3); white-space: normal; overflow-wrap: anywhere; }
.import-types { display: flex; flex-wrap: wrap; gap: 6px 10px; padding: 6px 10px 3px; margin-top: 3px; border-top: 1px solid var(--border-subtle); }
.import-type { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; color: var(--text-3); }

/* 解析进度 / 错误提示：浮层挂在按钮下方，不撑开 topbar（暗色用提亮后的 --danger-600） */
.import-progress {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 80;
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
  z-index: 80;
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
