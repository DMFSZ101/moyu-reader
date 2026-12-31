<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import type { LegadoConfig } from '../../../shared/types'
import type { LegadoBookItem } from '../../../../node/legado'
import {
  getLegadoBookUrls,
  getLegadoConfig,
  getLegadoConfigDetailed,
  legadoShelfCapacity,
  normalizeLegadoUrl,
  saveLegadoBookUrls,
  saveLegadoConfig,
  syncLegadoBooks,
} from '../../legadoSync'
import { getReadingBookId } from '../../readerController'

const emit = defineEmits<{ (e: 'close'): void; (e: 'synced'): void }>()

const type = ref<1 | 2>(1)
const url = ref('')
const accessToken = ref('')
const open = ref(false)
const showIcon = ref(true)

const books = ref<LegadoBookItem[]>([])
const loading = ref(false)
const syncing = ref(false)
const error = ref('')
const notice = ref('')
const secretNotice = ref('')
/** books 是用哪份配置取回来的：配置改了以后不能拿旧列表配新 cfg 去同步 */
let shelfCfg: LegadoConfig | null = null

function sameLegadoConfig(a: LegadoConfig, b: LegadoConfig): boolean {
  return (
    a.type === b.type &&
    a.accessToken === b.accessToken &&
    normalizeLegadoUrl(a.url) === normalizeLegadoUrl(b.url)
  )
}

const selectedCount = computed(() => books.value.filter((b) => b.checked).length)
const allChecked = computed(() => books.value.length > 0 && selectedCount.value === books.value.length)

function close(): void {
  emit('close')
}

function readForm(): LegadoConfig {
  return {
    open: open.value,
    showIcon: showIcon.value,
    type: type.value,
    accessToken: accessToken.value,
    url: url.value,
  }
}

function validate(): string {
  if (!url.value.trim()) return '请输入 web 服务地址'
  if (type.value === 2 && !accessToken.value.trim()) return '请配置网页版阅读的登录 accessToken'
  return ''
}

/** 保存当前输入到 settings/legado；返回落盘后的配置。 */
function persist(): LegadoConfig | null {
  try {
    const cfg = saveLegadoConfig(readForm())
    url.value = cfg.url
    return cfg
  } catch (e: any) {
    error.value = String(e?.message || e || '保存配置失败')
    return null
  }
}

/** 保存配置 + 测试连接：GET getBookshelf → 显示可选书架。 */
async function loadBookshelf(): Promise<void> {
  if (loading.value) return
  const msg = validate()
  if (msg) {
    error.value = msg
    return
  }
  error.value = ''
  notice.value = ''
  const cfg = persist()
  if (!cfg) return
  loading.value = true
  try {
    const api = window.api
    if (!api || typeof api.legadoGetBookshelfResult !== 'function') {
      error.value = '当前环境不支持 Legado 同步（缺少本地服务接口）'
      return
    }
    const res = await api.legadoGetBookshelfResult({
      type: cfg.type,
      accessToken: cfg.accessToken,
      url: cfg.url,
    })
    if (!res || !res.ok) {
      // 服务端 errorMsg（如「请先登录」）原样显示，不要吞掉
      error.value = '获取书架失败：' + String(res?.error || '请检查 web 服务地址 / accessToken / 网络')
      books.value = []
      shelfCfg = null
      return
    }
    const list = Array.isArray(res.books) ? res.books : []
    const saved = new Set(getLegadoBookUrls())
    books.value = list.map((b: any) => ({
      ...b,
      name: String(b?.name ?? ''),
      url: String(b?.url ?? ''),
      author: String(b?.author ?? ''),
      progress: Number(b?.progress) || 0,
      chapterProgress: Number(b?.chapterProgress) || 0,
      chapterCount: Number(b?.chapterCount) || 0,
      updateTime: Number(b?.updateTime) || 0,
      checked: saved.has(String(b?.url ?? '')),
    }))
    shelfCfg = cfg
    notice.value = `获取书架成功：共 ${books.value.length} 本`
    if (!books.value.length) notice.value = '获取书架成功，但书架是空的'
  } catch (e: any) {
    error.value = '获取书架失败：' + String(e?.message || e)
    books.value = []
    shelfCfg = null
  } finally {
    loading.value = false
  }
}

function selectAll(on: boolean): void {
  for (const b of books.value) b.checked = on
}

function toggleBook(b: LegadoBookItem): void {
  b.checked = !b.checked
}

/** 把选中的 Legado 书架书同步为本地 type:'阅读' 书；同时把阅读里的进度同步到本地。 */
function syncSelected(): void {
  if (syncing.value) return
  const chosen = books.value.filter((b) => b.checked)
  if (!chosen.length) {
    error.value = '请选择需要同步的书籍'
    return
  }
  const cfg = persist()
  if (!cfg) return
  if (!shelfCfg || !sameLegadoConfig(shelfCfg, cfg)) {
    // books 还是旧配置拉回来的：配置变了必须重新获取书架，不能拿旧列表配新 cfg 同步
    error.value = '配置已修改，请重新「保存并获取书架」后再同步'
    return
  }
  const capacity = legadoShelfCapacity()
  if (chosen.length > capacity) {
    error.value =
      capacity <= 0
        ? '添加失败【书架已满，请删除部分书籍后再试】'
        : `您选择了【${chosen.length}】本书籍，本次只可选择【${capacity}】本书籍，请重新选择`
    return
  }
  error.value = ''
  syncing.value = true
  try {
    saveLegadoBookUrls(chosen.map((b) => b.url))
    const readingId = getReadingBookId()
    const res = syncLegadoBooks(books.value, cfg, readingId ? { skipIds: [readingId] } : {})
    notice.value = `同步完成：新增 ${res.added} 本，更新 ${res.updated} 本，移除 ${res.removed} 本`
    emit('synced')
  } catch (e: any) {
    error.value = '同步失败：' + String(e?.message || e)
  } finally {
    syncing.value = false
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

onMounted(() => {
  const detailed = getLegadoConfigDetailed()
  const cfg = detailed.config
  type.value = cfg.type
  url.value = cfg.url
  accessToken.value = cfg.accessToken
  open.value = cfg.open
  showIcon.value = cfg.showIcon
  if (detailed.decryptFailed) {
    secretNotice.value = '已保存的访问令牌无法在当前设备解密（本机加密与设备绑定），请重新输入访问令牌；不输入新令牌时保存其它字段会保留原密文，不会清空。'
  } else if (detailed.encrypted) {
    secretNotice.value = '访问令牌已用本机加密保存，仅当前设备可解密；换机或恢复备份后需重新输入。'
  } else if (!detailed.encryptionSupported) {
    secretNotice.value = '当前 uTools 不支持本地加密，访问令牌暂以明文保存在同步配置中；建议升级 uTools。'
  }
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="Legado 同步">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-sync" :size="18" />
        </span>
        <div class="head-text">
          <h2>Legado 同步</h2>
          <p>对接「阅读」WEB 服务：拉取书架 → 选书 → 同步为「阅读」书籍，并同步阅读进度。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭 Legado 同步" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <div class="form">
          <div class="field">
            <label for="legado-type">阅读服务类型</label>
            <select id="legado-type" v-model.number="type" class="select">
              <option :value="1">安卓阅读APP自带的WEB服务</option>
              <option :value="2">独立部署的服务端网页版阅读服务</option>
            </select>
          </div>

          <div class="field">
            <label for="legado-url">web 服务地址</label>
            <input
              id="legado-url"
              v-model="url"
              class="input"
              type="text"
              spellcheck="false"
              placeholder="http://127.0.0.1:8080/"
              @keydown.enter.prevent="loadBookshelf"
            />
          </div>

          <div v-if="type === 2" class="field">
            <label for="legado-token">accessToken</label>
            <input
              id="legado-token"
              v-model="accessToken"
              class="input"
              type="password"
              spellcheck="false"
              placeholder="阅读网页版登录后的Cookie"
            />
          </div>
          <p v-if="secretNotice" class="hint secret-note">{{ secretNotice }}</p>

          <div class="checks">
            <label class="check"><input v-model="open" type="checkbox" /><span>开启同步</span></label>
            <label class="check"><input v-model="showIcon" type="checkbox" /><span>显示同步图标</span></label>
          </div>

          <div class="form-actions">
            <button class="btn primary" type="button" :disabled="loading" @click="loadBookshelf">
              <Icon name="i-sync" :size="15" aria-hidden="true" />
              {{ loading ? '正在获取书架…' : '保存并获取书架' }}
            </button>
            <span class="hint">先保存配置，再测试获取书架</span>
          </div>
        </div>

        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="error" class="err" role="alert">{{ error }}</p>

        <template v-if="books.length">
          <div class="list-head">
            <span class="meta">书架 <b>{{ books.length }}</b> 本 · 已选 <b>{{ selectedCount }}</b> 本</span>
            <span class="list-actions">
              <button class="btn tiny" type="button" @click="selectAll(!allChecked)">
                {{ allChecked ? '全不选' : '全选' }}
              </button>
            </span>
          </div>
          <div class="book-list">
            <label v-for="b in books" :key="b.url" class="book-row" :class="{ checked: b.checked }">
              <input type="checkbox" :checked="b.checked" @change="toggleBook(b)" />
              <span class="book-main">
                <span class="book-name" :title="b.name">{{ b.name || '（无书名）' }}</span>
                <span class="book-sub">作者：{{ b.author || '未知' }} · 进度 {{ b.progress || 0 }} / {{ b.chapterCount || 0 }} 章</span>
              </span>
              <span v-if="b.checked" class="tick" aria-hidden="true"><Icon name="i-check" :size="14" /></span>
            </label>
          </div>
        </template>
      </div>

      <footer class="foot">
        <span class="foot-note">同步会覆盖本地「阅读」书里较旧的进度（以阅读里更新的进度为准）。</span>
        <button class="btn" type="button" @click="close">关闭</button>
        <button class="btn primary" type="button" :disabled="syncing || !selectedCount" @click="syncSelected">
          {{ syncing ? '正在同步…' : `同步选中（${selectedCount}）` }}
        </button>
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
  width: min(660px, 100%);
  max-height: min(86vh, 760px);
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
  color: var(--text-3);
  transition: all var(--dur-2) var(--ease-out);
}
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 24px 16px;
}

.form { display: flex; flex-direction: column; gap: 10px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label { font-size: var(--fs-xs); color: var(--text-2); font-weight: 600; }

.input,
.select {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: 9px;
  background: var(--bg-inset);
  color: var(--text-1);
  font-size: 13px;
  outline: none;
}
.input:focus,
.select:focus { border-color: var(--brand); box-shadow: var(--ring); }

.checks { display: flex; gap: 16px; flex-wrap: wrap; }
.check { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-xs); color: var(--text-2); }

.form-actions { display: flex; align-items: center; gap: 10px; }
.hint { font-size: var(--fs-2xs); color: var(--text-4); }

.notice { margin: 10px 0 0; font-size: var(--fs-xs); color: var(--brand-ink); }
.err { margin: 10px 0 0; font-size: var(--fs-xs); color: var(--danger-600); }

.list-head { display: flex; align-items: center; justify-content: space-between; margin: 14px 0 8px; }
.meta { font-size: var(--fs-xs); color: var(--text-3); }
.meta b { color: var(--text-1); font-variant-numeric: tabular-nums; }
.btn.tiny { padding: 2px 8px; font-size: var(--fs-2xs); }

.book-list { display: flex; flex-direction: column; gap: 6px; }
.book-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  cursor: pointer;
  transition: all var(--dur-2) var(--ease-out);
}
.book-row:hover { border-color: var(--border-default); }
.book-row.checked { border-color: var(--brand-line); background: var(--brand-soft); }
.book-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.book-name { font-size: 13px; font-weight: 600; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.book-sub { font-size: var(--fs-2xs); color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tick { flex: none; color: var(--brand-ink); display: inline-flex; }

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
