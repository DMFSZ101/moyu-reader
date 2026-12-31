<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { BookSource } from '../../../shared/source-types'
import { collectSourceScripts, isSourceScriptConfirmed, sourceNeedsScriptConsent, approveSourceScripts } from '../../../shared/sourceScripts'
import { getSources, hostOfUrl, importSourceFromTextOrUrl, mergeSources, saveSources } from '../../sourceStore'
import { readBrowserUrl } from '../../systemAssist'

type TestStatus = 'idle' | 'testing' | 'ok' | 'fail' | 'unavailable'
interface TestState {
  status: TestStatus
  ms?: number
}

const props = defineProps<{ embedded?: boolean }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const sources = ref<BookSource[]>(getSources())
const tests = ref<Record<string, TestState>>({})
/** P1-3：书源一多（78 条）没有搜索很难找 → 按书源名称 / 域名过滤 */
const sourceQuery = ref('')
const addOpen = ref(false)
const addText = ref('')
const addError = ref('')
const notice = ref('')
const busy = ref(false)
const testingAll = ref(false)
const addInputEl = ref<HTMLTextAreaElement | null>(null)
/** 审核整改：书源带可执行脚本时，先展示脚本原文 + 用户明确确认后才允许启用 */
const scriptReview = ref<{ sources: BookSource[]; mode: 'import' | 'legado' | 'existing' } | null>(null)
const readingBrowser = ref(false)
/** 一键清空全部书源：需要二次确认，避免误删 */
const confirmClearAll = ref(false)
const scriptReviewGroups = computed(() =>
  (scriptReview.value?.sources ?? []).map((s) => ({
    source_name: s.source_name,
    pieces: collectSourceScripts(s),
    path: s.legado_js_path || '',
    hash: s.legado_js_hash || '',
  })),
)

/** 书源测速能力（preload.testBookSource：只请求已导入书源的 source_url）没准备好 → 测速显示未测，不崩 */
const hasTestCapability = computed(
  () => typeof (window as unknown as { api?: { testBookSource?: unknown } }).api?.testBookSource === 'function',
)

/** 有没有测过（ok / fail / testing 任一）—— 全「未测」时给一条下一步引导。 */
const hasAnyTest = computed(() =>
  Object.values(tests.value).some((t) => t.status === 'ok' || t.status === 'fail' || t.status === 'testing'),
)
const allUntested = computed(() => sources.value.length > 0 && !hasAnyTest.value)

/** 地址列只显示域名（悬停看完整 URL）；Legado JS 书源显示脚本文件名。 */
function urlLabel(s: BookSource): string {
  if (isLegadoJs(s)) {
    const parts = String(s.legado_js_path || '').split(/[\\/]/).filter(Boolean)
    return parts[parts.length - 1] || '本地脚本'
  }
  return hostOfUrl(s.source_url) || '—'
}

function urlTitle(s: BookSource): string {
  return s.source_url || s.legado_js_path || 'Legado JS 脚本'
}

/** 搜索书源：名称 / 域名（完整 source_url 也一起匹配）。 */
const filteredSources = computed(() => {
  const q = sourceQuery.value.trim().toLowerCase()
  if (!q) return sources.value
  return sources.value.filter((s) => {
    const name = String(s.source_name || '').toLowerCase()
    const host = urlLabel(s).toLowerCase()
    const url = String(s.source_url || '').toLowerCase()
    return name.includes(q) || host.includes(q) || url.includes(q)
  })
})

function clearSourceQuery(): void {
  sourceQuery.value = ''
}

function close(): void {
  emit('close')
}

function reload(): void {
  sources.value = getSources()
}

function testState(s: BookSource): TestState {
  return tests.value[s.source_name] ?? { status: 'idle' }
}

function statusLabel(s: BookSource): string {
  const st = testState(s)
  if (st.status === 'testing') return '测速中…'
  if (st.status === 'ok') return `${st.ms ?? 0} ms`
  if (st.status === 'fail') return '失败'
  if (st.status === 'unavailable') return '未测'
  return '未测'
}

function toggleAdd(): void {
  addOpen.value = !addOpen.value
  addError.value = ''
  notice.value = ''
  if (addOpen.value) void nextTick(() => addInputEl.value?.focus())
}

async function submitAdd(): Promise<void> {
  if (busy.value) return
  addError.value = ''
  notice.value = ''
  if (!addText.value.trim()) {
    addError.value = '请输入书源地址或书源 JSON'
    return
  }
  busy.value = true
  try {
    const r = await importSourceFromTextOrUrl(addText.value)
    reload()
    addText.value = ''
    addOpen.value = false
    notice.value = `导入完成：新增 ${r.added} 个书源，更新 ${r.updated} 个书源`
  } catch (e: any) {
    if (e?.code === 'SOURCE_SCRIPT_CONFIRM_REQUIRED' && Array.isArray(e.sources)) {
      scriptReview.value = { sources: e.sources, mode: 'import' }
      return
    }
    addError.value = String(e?.message || e || '导入失败')
  } finally {
    busy.value = false
  }
}

/** 读取当前浏览器页地址填入输入框（由用户确认后手动点导入；不自动抓取/导入）。 */
async function fillFromBrowser(): Promise<void> {
  if (readingBrowser.value || busy.value) return
  readingBrowser.value = true
  addError.value = ''
  notice.value = ''
  try {
    const res = await readBrowserUrl()
    if (res.ok && res.url) {
      addText.value = res.url
      notice.value = '已填入当前浏览器页地址；请确认它是书源 JSON 地址后再点「导入」'
      await nextTick(() => addInputEl.value?.focus())
    } else {
      addError.value = res.error || '读取浏览器当前页失败'
    }
  } finally {
    readingBrowser.value = false
  }
}

/** 用户已阅读脚本原文并点「同意」→ 真正启用这批源 */
async function confirmScriptReview(): Promise<void> {
  if (!scriptReview.value || busy.value) return
  const rv = scriptReview.value
  busy.value = true
  try {
    if (rv.mode === 'import') {
      const r = await importSourceFromTextOrUrl(addText.value, { allowScripts: true })
      reload()
      addText.value = ''
      addOpen.value = false
      notice.value = `导入完成：新增 ${r.added} 个书源，更新 ${r.updated} 个书源`
    } else if (rv.mode === 'legado') {
      const merged = mergeSources(getSources(), rv.sources)
      approveSourceScripts(rv.sources)
      saveSources(merged.sources)
      reload()
      notice.value = `Legado JS 书源：新增 ${merged.added} 个，更新 ${merged.updated} 个`
    } else {
      approveSourceScripts(rv.sources)
      reload()
      notice.value = '已确认脚本，书源已启用'
    }
    scriptReview.value = null
  } catch (e: any) {
    addError.value = String(e?.message || e || '启用失败')
  } finally {
    busy.value = false
  }
}

function confirmSourceScript(s: BookSource): void {
  scriptReview.value = { sources: [s], mode: 'existing' }
}

function isLegadoJs(s: BookSource): boolean {
  return s.type === 'legado-js'
}

/** 载入 Legado JS 书源：由 preload 自己弹目录选择框，只读用户选中的目录里的 .js 文件 */
async function loadLegado(): Promise<void> {
  const api = (window as unknown as { api?: { loadLegadoSources?: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; sources: BookSource[] }> } }).api
  if (typeof api?.loadLegadoSources !== 'function') {
    notice.value = '当前环境不支持 Legado JS 书源加载（window.api.loadLegadoSources 不可用）'
    return
  }
  try {
    const res = await api.loadLegadoSources()
    if (res && res.canceled) return
    if (res && res.ok === false) {
      notice.value = '读取 Legado JS 书源失败：' + String(res.error || '未知错误')
      return
    }
    const list = res && Array.isArray(res.sources) ? res.sources : []
    if (!list || !list.length) {
      notice.value = '所选目录里没有找到 .js 书源文件。'
      return
    }
    // 不直接启用：先把脚本原文展示给用户，确认后才写入书源列表
    scriptReview.value = { sources: list, mode: 'legado' }
  } catch (e: any) {
    notice.value = '读取 Legado JS 书源失败：' + String(e?.message || e)
  }
}

async function testOne(s: BookSource): Promise<void> {
  if (testState(s).status === 'testing') return
  if (isLegadoJs(s)) {
    notice.value = 'Legado JS 书源是 .js 脚本，不走 HTTP 测速。'
    tests.value = { ...tests.value, [s.source_name]: { status: 'unavailable' } }
    return
  }
  if (!hasTestCapability.value) {
    tests.value = { ...tests.value, [s.source_name]: { status: 'unavailable' } }
    return
  }
  tests.value = { ...tests.value, [s.source_name]: { status: 'testing' } }
  const api = (window as unknown as { api: { testBookSource: (name: string) => Promise<{ ok: boolean; ms?: number; error?: string }> } }).api
  try {
    // 审核整改：测速只请求已导入书源的 source_url（测试请求由 preload 发起，渲染层不传 URL）
    const res = await api.testBookSource(s.source_name)
    if (res && res.ok) {
      tests.value = { ...tests.value, [s.source_name]: { status: 'ok', ms: Math.round(Number(res.ms) || 0) } }
    } else {
      tests.value = { ...tests.value, [s.source_name]: { status: 'fail' } }
    }
  } catch {
    tests.value = { ...tests.value, [s.source_name]: { status: 'fail' } }
  }
}

async function testAll(): Promise<void> {
  if (!sources.value.length) return
  if (!hasTestCapability.value) {
    notice.value = '当前环境没有书源测速能力（window.api.testBookSource 不可用），测速不可用。'
    return
  }
  notice.value = ''
  testingAll.value = true
  try {
    await Promise.all(sources.value.map(s => testOne(s)))
  } finally {
    testingAll.value = false
  }
}

function removeSource(s: BookSource): void {
  const next = sources.value.filter(x => x.source_name !== s.source_name)
  sources.value = next
  saveSources(next)
  notice.value = `已删除书源「${s.source_name}」`
}

function askClearAll(): void {
  if (!sources.value.length || busy.value) return
  confirmClearAll.value = true
}

function doClearAll(): void {
  confirmClearAll.value = false
  if (!sources.value.length) return
  const n = sources.value.length
  sources.value = []
  saveSources([])
  tests.value = {}
  notice.value = `已清空全部书源（${n} 个）`
}

function cancelClearAll(): void {
  confirmClearAll.value = false
}

function onKeydown(e: KeyboardEvent): void {
  // embedded：作为主窗口视图挂载时不响应 Esc（避免在「添加书源」textarea 里按 Esc 丢输入/误退视图）
  if (props.embedded) return
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

/** 模态：点遮罩关闭；embedded：点自身不关闭（退出视图由头部关闭按钮负责）。 */
function onMaskMousedown(): void {
  if (!props.embedded) close()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" :class="{ embedded: props.embedded }" @mousedown.self="onMaskMousedown">
    <section class="dialog" role="dialog" :aria-modal="props.embedded ? undefined : 'true'" aria-label="书源管理">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-db" :size="18" />
        </span>
        <div class="head-text">
          <h2>书源管理</h2>
          <p>管理在线书源：粘贴书源 JSON 或地址导入，测速查看各书源的连通性。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭书源管理" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="dialog-scroll">
      <div class="toolbar">
        <button class="btn" :class="{ primary: !addOpen }" type="button" @click="toggleAdd">
          <Icon name="i-plus" :size="15" aria-hidden="true" />添加书源
        </button>
        <button class="btn" type="button" @click="loadLegado">载入 Legado JS</button>
        <button class="btn" type="button" :disabled="testingAll || !sources.length" @click="testAll">
          <Icon name="i-zap" :size="15" aria-hidden="true" />{{ testingAll ? '测速中…' : '全部测速' }}
        </button>
        <button class="btn danger" type="button" :disabled="testingAll || !sources.length" @click="askClearAll">
          <Icon name="i-trash" :size="15" aria-hidden="true" />清空书源
        </button>
        <span class="count">共 {{ sources.length }} 个书源</span>
      </div>

      <div v-if="confirmClearAll" class="clear-confirm" role="alertdialog" aria-label="确认清空全部书源">
        <p class="cc-text">确定清空全部 {{ sources.length }} 个书源吗？此操作不可撤销。</p>
        <div class="add-actions">
          <button class="btn danger" type="button" @click="doClearAll">确认清空</button>
          <button class="btn" type="button" @click="cancelClearAll">取消</button>
        </div>
      </div>

      <div class="source-search">
        <label class="ss-box">
          <Icon name="i-search" :size="15" aria-hidden="true" />
          <input
            v-model="sourceQuery"
            type="search"
            placeholder="搜索书源名称 / 域名"
            aria-label="搜索书源名称 / 域名"
            autocomplete="off"
          />
          <button v-if="sourceQuery" class="ss-clear" type="button" title="清空搜索" aria-label="清空书源搜索" @click="clearSourceQuery">
            <Icon name="i-close" :size="13" aria-hidden="true" />
          </button>
        </label>
        <span v-if="sourceQuery" class="ss-count">匹配 {{ filteredSources.length }} / {{ sources.length }} 个</span>
      </div>

      <details class="safety-note">
        <summary><Icon name="i-shield" :size="14" aria-hidden="true" />安全说明</summary>
        <p>Legado JS 书源是本地 .js 脚本，会在本机 Node 环境里执行代码；Worker 隔离可限制超时和内存，但 Node 的 vm / worker_threads 不是安全边界。只加载你自己信任的本地 .js 文件。</p>
      </details>

      <div v-if="allUntested" class="untested-guide" role="status">
        <span class="ug-icon" aria-hidden="true"><Icon name="i-zap" :size="16" /></span>
        <div class="ug-text">
          <b>书源还没测过</b>
          <span>测速后才能判断可用性，连不上的书源可以删掉。</span>
        </div>
      </div>

      <div v-if="addOpen" class="add-panel">
        <label class="add-label" for="sm-add-text">书源地址或书源 JSON</label>
        <textarea
          id="sm-add-text"
          ref="addInputEl"
          v-model="addText"
          class="add-textarea"
          rows="4"
          spellcheck="false"
          placeholder="请输入书源地址，或在此粘贴书源 JSON（以 [ 开头）"
        ></textarea>
        <p class="hint">请只导入你有权使用的书源；书源内容来自第三方，可能涉及版权内容。本插件不内置任何书源，亦不对第三方内容负责。</p>
        <p v-if="addError" class="err" role="alert">{{ addError }}</p>
        <div class="add-actions">
          <button class="btn" type="button" :disabled="busy || readingBrowser" @click="fillFromBrowser">
            {{ readingBrowser ? '读取中…' : '读取当前浏览器页' }}
          </button>
          <button class="btn primary" type="button" :disabled="busy" @click="submitAdd">
            {{ busy ? '导入中…' : '导入' }}
          </button>
          <button class="btn" type="button" @click="addOpen = false">取消</button>
        </div>
      </div>

      <p v-if="notice" class="notice" role="status">{{ notice }}</p>

      <div v-if="scriptReview" class="add-panel script-review" role="alertdialog" aria-label="书源脚本确认">
        <h3 class="sr-title">此批书源包含可执行脚本，请先阅读原文</h3>
        <p class="sr-warn">
          下面的脚本会在本机执行，可能访问网络或读取你的数据。只有你信任其来源时才确认启用。
        </p>
        <div class="sr-scroll">
          <div v-for="g in scriptReviewGroups" :key="g.source_name" class="sr-group">
            <div class="sr-name">{{ g.source_name }}</div>
            <div v-if="g.path" class="sr-meta">来源文件：<code>{{ g.path }}</code></div>
            <div v-if="g.hash" class="sr-meta">脚本 SHA-256：<code>{{ g.hash }}</code></div>
            <div v-for="p in g.pieces" :key="p.field" class="sr-piece">
              <code>{{ p.field }}</code>
              <pre>{{ p.code }}</pre>
            </div>
          </div>
        </div>
        <div class="add-actions">
          <button class="btn primary" type="button" :disabled="busy" @click="confirmScriptReview">我已阅读并同意，启用书源</button>
          <button class="btn" type="button" @click="scriptReview = null">取消</button>
        </div>
      </div>

      <div class="body">
        <table class="source-table">
          <colgroup>
            <col class="col-name" />
            <col />
            <col class="col-status" />
            <col class="col-ops" />
          </colgroup>
          <thead>
            <tr>
              <th>名称</th>
              <th>地址</th>
              <th class="col-status">状态</th>
              <th class="col-ops">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in filteredSources" :key="s.source_name">
              <td class="cell-name">
                <span class="name-text" :title="s.source_name">{{ s.source_name }}</span>
                <span v-if="isLegadoJs(s)" class="type-tag type-tag-legado" title="Legado JS 书源：本地 .js 脚本">Legado JS</span>
                <span v-else-if="s.source_type === '2'" class="type-tag" title="API 书源：通过接口直接返回结构化数据">API</span>
                <span v-if="sourceNeedsScriptConsent(s) && !isSourceScriptConfirmed(s)" class="type-tag" title="该源含可执行脚本，阅读原文并确认后才可启用">脚本待确认</span>
              </td>
              <td class="cell-url"><span :title="urlTitle(s)">{{ urlLabel(s) }}</span></td>
              <td class="cell-status">
                <span class="status" :class="'st-' + testState(s).status">{{ statusLabel(s) }}</span>
              </td>
              <td class="cell-ops">
                <button
                  v-if="sourceNeedsScriptConsent(s) && !isSourceScriptConfirmed(s)"
                  class="mini-btn"
                  type="button"
                  @click="confirmSourceScript(s)"
                >确认脚本</button>
                <button
                  class="mini-btn"
                  type="button"
                  :disabled="testState(s).status === 'testing'"
                  @click="testOne(s)"
                >
                  <Icon name="i-zap" :size="12" aria-hidden="true" />测速
                </button>
                <button class="mini-btn danger" type="button" @click="removeSource(s)"><Icon name="i-trash" :size="12" aria-hidden="true" />删除</button>
              </td>
            </tr>
            <tr v-if="!filteredSources.length">
              <td colspan="4" class="empty">
                <template v-if="sources.length">没有找到匹配「{{ sourceQuery }}」的书源，换个关键词试试。</template>
                <template v-else>还没有书源。点「添加书源」粘贴你有权使用的书源 JSON。</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      </div>

      <footer class="foot">
        <span class="hint">书源只保存在本机，不会上传。</span>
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
  width: min(900px, 100%);
  max-height: min(88vh, 860px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-4);
}

/* ===== 浮玉：embedded 视图外壳（作为主窗口「书源」视图挂载，不再做遮罩弹窗） ===== */
.mask.embedded {
  position: static;
  inset: auto;
  padding: 0;
  background: transparent;
  display: block;
}
.mask.embedded .dialog {
  width: 100%;
  max-height: none;
  background: var(--glass-2);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid var(--glass-border);
  border-radius: var(--r-fuyu-lg, 22px);
  box-shadow: var(--shadow-glass);
}
/* 外层 App 的 .content 负责滚动：embedded 下关闭内部滚动，避免双滚动条；表头不再吸顶（可接受） */
.mask.embedded .dialog-scroll { overflow: visible; }
.mask.embedded .source-table th {
  position: static;
  background: transparent;
}
.mask.embedded .foot {
  background: transparent;
  border-top: 1px solid var(--border-subtle);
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

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 14px 24px 0;
}
.toolbar .count { margin-left: auto; font-size: var(--fs-2xs); color: var(--text-3); }
.btn.danger { color: var(--danger-600, #b3261e); border-color: var(--danger-600, #b3261e); }
/* 暗色下 danger 系列由 tokens 改写（亮红字 + 深红半透明底），这里不再写死 rgba */
.btn.danger:hover { background: var(--danger-50); }
.btn.danger:disabled { opacity: 0.55; cursor: default; }
.clear-confirm {
  margin: 10px 24px 0;
  padding: 10px 12px;
  border: 1px solid var(--danger-600, #b3261e);
  border-radius: var(--r-md);
  background: var(--danger-50);
}
.clear-confirm .cc-text { margin: 0 0 4px; font-size: var(--fs-sm); color: var(--text-1); }
.clear-confirm .add-actions { margin-top: 6px; }


/* P1-3：书源搜索框（名称 / 域名） */
.source-search { display: flex; align-items: center; gap: 10px; padding: 10px 24px 0; }
.ss-box {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px;
  height: 36px; padding: 0 12px;
  border: 1px solid var(--border-default); border-radius: 10px;
  background: var(--bg-inset); color: var(--text-3);
}
.ss-box:focus-within { border-color: var(--brand); background: var(--bg-surface); box-shadow: var(--ring); }
.ss-box input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font-size: var(--fs-sm); color: var(--text-1); }
.ss-clear {
  width: 22px; height: 22px; display: grid; place-items: center; padding: 0;
  border: 0; border-radius: var(--r-full); background: transparent; color: var(--text-3);
}
.ss-clear:hover { background: var(--paper-200); color: var(--text-1); }
.ss-count { flex: none; font-size: var(--fs-2xs); color: var(--text-3); }

.add-panel {
  margin: 12px 24px 0;
  padding: 12px 14px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-md);
  background: var(--bg-inset);
}
.add-label { display: block; margin-bottom: 6px; font-size: var(--fs-xs); color: var(--text-2); font-weight: 500; }
.add-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-sm);
  background: var(--bg-surface);
  color: var(--text-1);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  line-height: 1.55;
  resize: vertical;
  outline: none;
}
.add-textarea:focus { border-color: var(--brand); box-shadow: var(--ring); }
.add-actions { display: flex; gap: 8px; margin-top: 8px; }

/* 审核整改：书源脚本确认面板——内容可能很长（多个书源 + 脚本原文），限制高度并内部滚动，
   标题/警告与「我已阅读并同意」按钮固定可见，避免按钮被内容挤出弹窗而无法确认 */
.script-review {
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  max-height: min(56vh, 520px);
  overflow: hidden;
}
.sr-title { flex: none; margin: 0 0 6px; font-size: var(--fs-md); font-weight: 600; }
.sr-warn { flex: none; margin: 0 0 8px; font-size: var(--fs-xs); color: var(--danger-600); line-height: 1.6; }
.sr-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.sr-group {
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px dashed var(--border-default);
}
.sr-group:last-child { border-bottom: 0; }
.sr-name { font-size: var(--fs-sm); font-weight: 600; margin-bottom: 4px; }
.sr-meta { font-size: var(--fs-2xs); color: var(--text-3); word-break: break-all; margin-bottom: 4px; }
.sr-meta code { font-family: var(--font-mono); }
.sr-piece { margin-top: 6px; }
.sr-piece > code { display: inline-block; margin-bottom: 4px; font-size: var(--fs-2xs); color: var(--text-3); }
.sr-piece pre {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 220px;
  overflow: auto;
}
.script-review .add-actions { flex: none; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-subtle); }

.err { margin: 6px 0 0; font-size: var(--fs-xs); color: var(--danger-600); }
.safety-note {
  margin: 12px 24px 0;
  padding: 6px 12px;
  border-radius: var(--r-sm);
  background: var(--bg-inset);
  border: 1px solid var(--border-default);
  color: var(--text-3);
  font-size: var(--fs-2xs);
  line-height: 1.6;
}
.safety-note summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  list-style: none;
  user-select: none;
}
.safety-note summary::-webkit-details-marker { display: none; }
.safety-note[open] summary { margin-bottom: 4px; }
.safety-note p { margin: 0; }

.untested-guide {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px 24px 0;
  padding: 10px 12px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-md);
  background: var(--brand-soft);
  color: var(--brand-ink);
}
.ug-icon { flex: none; display: inline-flex; color: var(--brand); }
.ug-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; font-size: var(--fs-2xs); }
.ug-text b { font-size: var(--fs-xs); }
.ug-text span { color: var(--text-3); }
.notice {
  margin: 10px 24px 0;
  padding: 7px 12px;
  border-radius: var(--r-sm);
  background: var(--brand-soft);
  border: 1px solid var(--brand-line);
  color: var(--brand-ink);
  font-size: var(--fs-xs);
}

.dialog-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
.body { flex: 1 1 auto; min-height: 120px; overflow: visible; padding: 12px 24px 16px; }

.source-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--fs-sm); }
.source-table th {
  text-align: left;
  font-weight: 600;
  font-size: var(--fs-2xs);
  color: var(--text-3);
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-default);
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-surface);
}
.source-table td { padding: 7px 10px; border-bottom: 1px solid var(--border-subtle); vertical-align: middle; }
.source-table tbody tr:hover td { background: var(--bg-inset); }

.col-name { width: 26%; }
.col-status { width: 96px; }
.col-ops { width: 140px; }

.cell-name { min-width: 0; }
.name-text {
  display: inline-block;
  max-width: calc(100% - 34px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
  font-weight: 600;
  color: var(--text-1);
}
.type-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: var(--r-full);
  border: 1px solid var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: 10px;
  font-weight: 600;
  vertical-align: middle;
}
.type-tag-legado {
  border-color: var(--accent-600);
  background: transparent;
  color: var(--accent-600);
}
.cell-url span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-3);
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
}

.status {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--r-full);
  font-size: var(--fs-2xs);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  background: var(--bg-sunken);
  color: var(--text-3);
}
.st-testing { color: var(--warn-600); background: var(--warn-50); }
.st-ok { color: var(--success-600); background: var(--success-50); font-weight: 600; }
.st-fail { color: var(--danger-600); background: var(--danger-50); }
.st-unavailable { color: var(--text-4); background: var(--bg-inset); }

.cell-ops { white-space: normal; }
.cell-ops .mini-btn { margin: 2px 4px 2px 0; }
.mini-btn {
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: 7px;
  background: var(--bg-surface);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: all var(--dur-2) var(--ease-out);
}
.mini-btn:hover:not(:disabled) { border-color: var(--border-strong); color: var(--text-1); }
.mini-btn:disabled { opacity: .5; cursor: default; }
.mini-btn.danger:hover:not(:disabled) { color: var(--danger-600); border-color: var(--danger-600); }

.empty { text-align: center; padding: 26px 10px; color: var(--text-3); font-size: var(--fs-xs); }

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

/* 无 backdrop-filter 时的兜底：玻璃不可用就退到近似实色，保证可读 */
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .mask.embedded .dialog {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: var(--glass-2-solid);
  }
}
</style>
