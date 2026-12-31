<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import { DEFAULT_READER_CONFIG, type ReaderConfig } from '../../../shared/types'
import { getReaderConfig, saveReaderConfig } from '../../storage'
import { reopenIfOpen } from '../../readerController'
import { clearAllMenuCaches } from '../../chapters'
import {
  BG_COLOR_PRESETS,
  FONT_COLOR_PRESETS,
  FONT_FAMILY_OPTIONS,
  HIDE_TYPE_OPTIONS,
  MOUSE_TYPE_OPTIONS,
  SETTINGS_TABS,
  SHORTCUT_FIELDS,
  SPACING_Y_RANGE,
  TTS_RATE_RANGE,
  WHEEL_TYPE_OPTIONS,
  bgColorFromHex,
  chapterRegexChanged,
  colorDisplayName,
  colorToHex,
  fontColorFromHex,
  fontFamilyStack,
  isReaderSettingsDirty,
  normalizeReaderSettings,
  recordShortcutFromEvent,
  shortcutKeycaps,
  validateChapterRegex,
  type SettingsTab,
} from '../../readerSettings'
import { bytesToDataUrl } from '../../../reader/interactions'
import {
  DEFAULT_AI_SETTINGS,
  normalizeAiSettings,
  readAiSettings,
  saveAiSettings,
  type AiSettings,
} from '../../readerAi'
import { hasAiToolsRegistration, loadAiModels, modelOptionLabel, type AiModelInfo } from '../../aiModels'
import {
  applyUpdateScheduleDraft,
  DEFAULT_UPDATE_SCHEDULE,
  getUpdateScheduleStatus,
  normalizeUpdateSchedule,
  readUpdateScheduleSettings,
  scheduleLabel,
  UPDATE_SCHEDULE_MINUTES,
  type UpdateScheduleSettings,
} from '../../updateSchedule'
import { clearLocalCache, getLocalCacheStats } from '../../localCache'
import { legadoEncryptionSupported } from '../../legadoSync'
import { formatBytes } from '../../systemAssist'

const emit = defineEmits<{ (e: 'close'): void }>()

const draft = ref<ReaderConfig>({ ...getReaderConfig() })
const saved = ref<ReaderConfig>({ ...draft.value })
const tab = ref<SettingsTab>('appearance')
const error = ref('')

const aiDraft = ref<AiSettings>({ ...readAiSettings() })
const savedAi = ref<AiSettings>({ ...aiDraft.value })
const aiDirty = computed(() => JSON.stringify(aiDraft.value) !== JSON.stringify(savedAi.value))
const aiModels = ref<AiModelInfo[]>([])
const aiModelsNote = ref('')
const aiToolsOk = ref(hasAiToolsRegistration())
const scheduleDraft = ref<UpdateScheduleSettings>({ ...readUpdateScheduleSettings() })
const savedSchedule = ref<UpdateScheduleSettings>({ ...scheduleDraft.value })
const scheduleStatus = ref(getUpdateScheduleStatus())
const scheduleDirty = computed(() => JSON.stringify(scheduleDraft.value) !== JSON.stringify(savedSchedule.value))
const dirty = computed(
  () => isReaderSettingsDirty(draft.value, saved.value) || aiDirty.value || scheduleDirty.value,
)
const saving = ref(false)
const cacheStats = ref(getLocalCacheStats())
const cacheNote = ref('')
const legadoEncryptedSupported = legadoEncryptionSupported()

const scheduleStatusText = computed(() => {
  if (!scheduleStatus.value.supported) return scheduleStatus.value.error || '当前 uTools 不支持定时任务'
  if (!scheduleStatus.value.exists) return '未开启（仅在打开插件时自动检查）'
  const info = scheduleStatus.value.info
  const last = info?.lastExecuteAt ? ` · 上次执行 ${new Date(Number(info.lastExecuteAt)).toLocaleString()}` : ''
  const fail = Number(info?.failureCount) > 0 ? ` · 失败 ${info.failureCount} 次` : ''
  return `已创建 · ${scheduleLabel(scheduleDraft.value)}${last}${fail}`
})

function refreshCacheStats(): void {
  cacheStats.value = getLocalCacheStats()
}

function clearCacheNow(): void {
  cacheNote.value = ''
  const res = clearLocalCache()
  if (!res.supported) {
    cacheNote.value = '当前 uTools 不支持本地缓存（继续使用同步库回退）'
    return
  }
  if (res.error) cacheNote.value = '清理缓存失败：' + res.error
  else cacheNote.value = res.removed > 0 ? `已清理本地缓存 ${res.removed} 个文件（${formatBytes(res.bytes)}）` : '本地缓存已清空'
  refreshCacheStats()
}

async function loadModels(): Promise<void> {
  aiModelsNote.value = ''
  try {
    const res = await loadAiModels()
    if (res.supported) {
      aiModels.value = res.models
      if (!res.models.length) aiModelsNote.value = '当前 uTools 暂未返回可用模型，将继续使用默认模型'
    } else {
      aiModels.value = []
      aiModelsNote.value = res.error || '当前 uTools 不支持模型列表，继续使用默认模型'
    }
  } catch {
    aiModels.value = []
    aiModelsNote.value = '加载模型列表失败，继续使用默认模型'
  }
}

function syncScheduleFromUTools(): void {
  const status = getUpdateScheduleStatus()
  scheduleStatus.value = status
  if (!status.supported) {
    scheduleDraft.value = normalizeUpdateSchedule({ ...readUpdateScheduleSettings(), enabled: false })
    savedSchedule.value = { ...scheduleDraft.value }
    return
  }
  const stored = readUpdateScheduleSettings()
  const next: UpdateScheduleSettings = { ...stored, enabled: status.exists }
  const trigger = status.info?.trigger
  const cron = trigger && typeof trigger === 'object' ? String(trigger.cron || '') : ''
  const m = cron.match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/)
  if (m) {
    const minute = Number(m[1])
    const hour = Number(m[2])
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) next.hour = hour
    if (UPDATE_SCHEDULE_MINUTES.includes(minute as 0 | 30)) next.minute = minute
  }
  scheduleDraft.value = normalizeUpdateSchedule(next)
  savedSchedule.value = { ...scheduleDraft.value }
}

onMounted(() => {
  syncScheduleFromUTools()
  refreshCacheStats()
  void loadModels()
})

/** 语义色名（如「深色」「自定义」）—— 原始 rgba 值收进默认折叠的「高级」里。 */
const bgColorName = computed(() => colorDisplayName(draft.value.bgColor, BG_COLOR_PRESETS))
const fontColorName = computed(() => colorDisplayName(draft.value.fontColor, FONT_COLOR_PRESETS))

/* ----------------------------- 快捷键录制 ----------------------------- */

type ShortcutFieldKey = (typeof SHORTCUT_FIELDS)[number]['key']
/** 正在录制的快捷键字段：点击键帽后，下一次按键直接写进 draft。 */
const recordingShortcut = ref<ShortcutFieldKey | null>(null)

function startRecordShortcut(key: ShortcutFieldKey): void {
  recordingShortcut.value = key
  error.value = ''
}

function onShortcutKeydown(key: ShortcutFieldKey, e: KeyboardEvent): void {
  if (recordingShortcut.value !== key) return
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Escape') {
    recordingShortcut.value = null
    return
  }
  if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
    draft.value[key] = ''
    recordingShortcut.value = null
    return
  }
  const next = recordShortcutFromEvent(e)
  if (!next) return // 只按了修饰键：继续等主键
  draft.value[key] = next
  recordingShortcut.value = null
}

function onShortcutBlur(key: ShortcutFieldKey): void {
  if (recordingShortcut.value === key) recordingShortcut.value = null
}

function clearShortcut(key: ShortcutFieldKey): void {
  draft.value[key] = ''
}

/* ----------------------------- 小图标 ---------------------------------- */

const DEFAULT_SMALL_ICON = 'logo1.png'
const smallIconInput = ref<HTMLInputElement | null>(null)
/** 预览：默认图标用随包的 logo1.png，自定义附件用 utools.db.getAttachment。 */
const smallIconSrc = computed(() => {
  const name = draft.value.smallIcon
  if (!name || name === DEFAULT_SMALL_ICON) return './logo1.png'
  try {
    return bytesToDataUrl((window as any).utools?.db?.getAttachment?.(name)) || './logo1.png'
  } catch {
    return './logo1.png'
  }
})

function pickSmallIcon(): void {
  smallIconInput.value?.click()
}

function useDefaultSmallIcon(): void {
  draft.value.smallIcon = DEFAULT_SMALL_ICON
}

async function onSmallIconFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    error.value = '请选择图片文件（PNG / JPG / WebP）'
    return
  }
  if (file.size > 2 * 1024 * 1024) {
    error.value = '图片太大了，请选择 2 MB 以内的图片'
    return
  }
  try {
    const buf = new Uint8Array(await file.arrayBuffer())
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'png'
    const key = `reader/small-icon/${Date.now()}.${ext}`
    const db = (window as any).utools?.db
    if (typeof db?.postAttachment !== 'function') {
      error.value = '当前环境不支持保存小图标'
      return
    }
    const res = db.postAttachment(key, buf, file.type || 'image/png')
    if (res && res.ok === false) {
      error.value = '保存小图标失败：' + String(res.message || res.error || '未知原因')
      return
    }
    draft.value.smallIcon = key
    error.value = ''
  } catch (err: any) {
    error.value = '读取图片失败：' + String(err?.message || err)
  }
}

const previewStyle = computed(() => ({
  background: draft.value.bgColor,
  color: draft.value.fontColor,
  fontSize: `${draft.value.fontSize}px`,
  fontFamily: fontFamilyStack(draft.value.fontFamily),
  letterSpacing: `${draft.value.spacing}px`,
  lineHeight: String(Math.max(draft.value.spacingY, 1.25)),
  opacity: String(draft.value.opacity),
  whiteSpace: draft.value.keepFormat ? 'pre-wrap' : 'normal',
}))

/** 给 <input type="color"> 的 #rrggbb 值（bgColor 可能是 rgb()/rgba()）。 */
const bgColorHex = computed(() => colorToHex(draft.value.bgColor))

/** 给 <input type="color"> 的 #rrggbb 值（fontColor 可能是 rgb()/rgba()）。 */
const fontColorHex = computed(() => colorToHex(draft.value.fontColor))

function pickBgPreset(hex: string): void {
  draft.value.bgColor = bgColorFromHex(hex, draft.value.bgColor)
}

function onBgColorInput(e: Event): void {
  draft.value.bgColor = bgColorFromHex((e.target as HTMLInputElement).value, draft.value.bgColor)
}

function pickFontPreset(hex: string): void {
  draft.value.fontColor = fontColorFromHex(hex, draft.value.fontColor)
}

function onFontColorInput(e: Event): void {
  draft.value.fontColor = fontColorFromHex((e.target as HTMLInputElement).value, draft.value.fontColor)
}

function selectTab(key: SettingsTab): void {
  tab.value = key
  error.value = ''
}

/** 恢复默认：只改表单草稿（DEFAULT_READER_CONFIG），点「保存设置」才落盘。 */
function resetSettings(): void {
  draft.value = { ...DEFAULT_READER_CONFIG }
  aiDraft.value = { ...DEFAULT_AI_SETTINGS }
  scheduleDraft.value = { ...DEFAULT_UPDATE_SCHEDULE }
  error.value = ''
}

async function saveSettings(): Promise<void> {
  if (saving.value) return
  // 先归一化再校验：chapterRegex 去空白（空白串存 ''），数值夹回合法区间 / 空值回默认。
  const beforeChapterRegex = getReaderConfig().chapterRegex
  const normalized = normalizeReaderSettings(draft.value)
  const regexError = validateChapterRegex(normalized.chapterRegex)
  if (regexError) {
    tab.value = 'window'
    error.value = `章节正则无效：${regexError}`
    return
  }
  saving.value = true
  error.value = ''
  try {
    // 先处理定时任务申请/移除（可能需要用户授权，可能失败）；失败不写任何设置、不关闭面板
    if (scheduleDirty.value) {
      const sres = await applyUpdateScheduleDraft(scheduleDraft.value)
      if (!sres.ok) {
        tab.value = 'other'
        error.value = sres.error || '定时任务设置失败'
        return
      }
      savedSchedule.value = { ...sres.settings }
      scheduleDraft.value = { ...sres.settings }
      scheduleStatus.value = getUpdateScheduleStatus()
    }
    saveReaderConfig(normalized)
    const aiNormalized = normalizeAiSettings(aiDraft.value)
    saveAiSettings(aiNormalized)
    savedAi.value = { ...aiNormalized }
    saved.value = { ...normalized }
    // chapterRegex 真的变了 → 清掉所有 menu-cache，下次 getChapters 才会按新规则重新切章。
    if (chapterRegexChanged(beforeChapterRegex, normalized.chapterRegex)) clearAllMenuCaches()
    reopenIfOpen()
    try {
      window.utools?.showNotification?.('阅读设置已保存')
    } catch {
      /* 非 uTools 环境忽略 */
    }
    emit('close')
  } finally {
    saving.value = false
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

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="close">
    <section class="dialog" role="dialog" aria-label="阅读设置">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-sliders" :size="18" />
        </span>
        <div class="head-text">
          <h2>阅读设置</h2>
          <p>调整阅读器窗口的外观、翻页方式与窗口行为，保存后重新打开阅读器生效。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭阅读设置" @click="close">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="tabs" role="tablist" aria-label="阅读设置分区">
        <button
          v-for="t in SETTINGS_TABS"
          :key="t.key"
          type="button"
          role="tab"
          class="tab"
          :class="{ on: tab === t.key }"
          :aria-selected="tab === t.key"
          @click="selectTab(t.key)"
        >
          {{ t.label }}
        </button>
      </div>

      <div class="body">
        <p v-if="error && tab !== 'window'" class="err settings-err" role="alert">{{ error }}</p>
        <!-- 外观 -->
        <div v-if="tab === 'appearance'" class="panel" role="tabpanel" aria-label="外观">
          <div class="appearance">
            <div class="form">
              <div class="color-block">
                <div class="field field-color">
                  <label for="rs-bgColor">背景颜色</label>
                  <div class="color-panel">
                    <div class="swatches" role="group" aria-label="背景颜色预设">
                      <button
                        v-for="preset in BG_COLOR_PRESETS"
                        :key="preset.value"
                        type="button"
                        class="swatch"
                        :class="{ on: bgColorHex === preset.value.toLowerCase() }"
                        :style="{ background: preset.value }"
                        :title="preset.name"
                        :aria-label="preset.name"
                        :aria-pressed="bgColorHex === preset.value.toLowerCase()"
                        @click="pickBgPreset(preset.value)"
                      ></button>
                    </div>
                    <div class="color-custom">
                      <input id="rs-bgColor" class="color-input" type="color" :value="bgColorHex" title="打开取色器" @input="onBgColorInput" @change="onBgColorInput" />
                      <span class="color-value">{{ bgColorName }}</span>
                    </div>
                  </div>
                </div>
                <div class="field field-color">
                  <label for="rs-fontColor">文字颜色</label>
                  <div class="color-panel">
                    <div class="swatches" role="group" aria-label="文字颜色预设">
                      <button
                        v-for="preset in FONT_COLOR_PRESETS"
                        :key="preset.value"
                        type="button"
                        class="swatch"
                        :class="{ on: fontColorHex === preset.value.toLowerCase() }"
                        :style="{ background: preset.value }"
                        :title="preset.name"
                        :aria-label="preset.name"
                        :aria-pressed="fontColorHex === preset.value.toLowerCase()"
                        @click="pickFontPreset(preset.value)"
                      ></button>
                    </div>
                    <div class="color-custom">
                      <input id="rs-fontColor" class="color-input" type="color" :value="fontColorHex" title="打开取色器" @input="onFontColorInput" @change="onFontColorInput" />
                      <span class="color-value">{{ fontColorName }}</span>
                    </div>
                  </div>
                </div>
              </div>

              <details class="adv-box">
                <summary>高级</summary>
                <div class="adv-body">
                  <div class="adv-row"><span class="adv-k">背景色值</span><code class="adv-v">{{ draft.bgColor }}</code></div>
                  <div class="adv-row"><span class="adv-k">文字色值</span><code class="adv-v">{{ draft.fontColor }}</code></div>
                </div>
              </details>

              <div class="form-grid appearance-grid">
                <div class="field">
                  <label for="rs-opacity">透明度</label>
                  <div class="range">
                    <input id="rs-opacity" v-model.number="draft.opacity" type="range" min="0" max="1" step="0.05" />
                    <span class="val">{{ Math.round(draft.opacity * 100) }}%</span>
                  </div>
                </div>
                <div class="field">
                  <label for="rs-fontSize">字号</label>
                  <div class="range">
                    <input id="rs-fontSize" v-model.number="draft.fontSize" type="range" min="10" max="28" step="1" />
                    <span class="val">{{ draft.fontSize }} px</span>
                  </div>
                </div>
                <div class="field">
                  <label for="rs-fontFamily">字体</label>
                  <select id="rs-fontFamily" v-model="draft.fontFamily" class="select">
                    <option v-for="opt in FONT_FAMILY_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                  </select>
                </div>
                <div class="field">
                  <label for="rs-spacing">字间距</label>
                  <div class="range">
                    <input id="rs-spacing" v-model.number="draft.spacing" type="range" min="-2" max="15" step="1" />
                    <span class="val">{{ draft.spacing }} px</span>
                  </div>
                </div>
                <div class="field">
                  <label for="rs-spacingY">行间距</label>
                  <div class="range">
                    <input
                      id="rs-spacingY"
                      v-model.number="draft.spacingY"
                      type="range"
                      :min="SPACING_Y_RANGE.min"
                      :max="SPACING_Y_RANGE.max"
                      :step="SPACING_Y_RANGE.step"
                    />
                    <span class="val">{{ draft.spacingY }}</span>
                  </div>
                </div>
              </div>

              <div class="field">
                <span class="lbl">分页方式</span>
                <div class="seg">
                  <label class="seg-item"><input v-model="draft.pageType" type="radio" name="rs-pageType" :value="1" />自适应</label>
                  <label class="seg-item"><input v-model="draft.pageType" type="radio" name="rs-pageType" :value="2" />固定字数</label>
                  <input v-model.number="draft.numOfPage" class="input num" type="number" min="1" max="15000" :disabled="draft.pageType !== 2" aria-label="每页字数" />
                  <span class="unit">字 / 页</span>
                </div>
              </div>
              <div class="field">
                <span class="lbl">原文格式</span>
                <label class="check"><input v-model="draft.keepFormat" type="checkbox" /><span>保留原文格式（不折叠空白）</span></label>
              </div>
            </div>

            <aside class="preview-col">
              <div class="preview">
                <div class="preview-win" :style="previewStyle">
                  <p>萧炎缓缓吐出一口浊气，抬起头望着天空。三年之前，他是家族中最耀眼的少年；三年之后，却沦为众人笑柄……</p>
                  <p>但自他戴上那枚古老的戒指起，一切都在改变。药老的声音在脑海中响起：“小子，该你上场了。”</p>
                  <span v-if="draft.showPercent" class="preview-pct">42%</span>
                </div>
              </div>
              <p class="preview-cap"><i class="dot" aria-hidden="true"></i>实时预览 · {{ draft.fontSize }}px / {{ draft.spacingY }} 行距 / {{ Math.round(draft.opacity * 100) }}%</p>
              <p class="preview-cap sub">
                {{ draft.pageType === 2 ? `固定 ${draft.numOfPage} 字 / 页` : '自适应分页' }} ·
                百分比{{ draft.showPercent ? '显示' : '隐藏' }} · 字体 {{ draft.fontFamily }}
              </p>
            </aside>
          </div>
        </div>

        <!-- 翻页 -->
        <div v-else-if="tab === 'paging'" class="panel" role="tabpanel" aria-label="翻页">
          <h3 class="section-title">快捷键</h3>
          <div class="shortcut-grid">
            <div v-for="s in SHORTCUT_FIELDS" :key="s.key" class="field">
              <label :for="'rs-' + s.key">{{ s.label }}</label>
              <div class="keycap-wrap">
                <button
                  :id="'rs-' + s.key"
                  type="button"
                  class="keycap-field"
                  :class="{ recording: recordingShortcut === s.key, empty: !shortcutKeycaps(draft[s.key]).length }"
                  :aria-label="`${s.label}快捷键：${shortcutKeycaps(draft[s.key]).join(' + ') || '未设置'}，点击后按下新按键`"
                  @click="startRecordShortcut(s.key)"
                  @keydown="onShortcutKeydown(s.key, $event)"
                  @blur="onShortcutBlur(s.key)"
                >
                  <template v-if="recordingShortcut === s.key">
                    <span class="recording-hint">按下新按键… <em>Esc 取消 · Backspace 清除</em></span>
                  </template>
                  <template v-else-if="shortcutKeycaps(draft[s.key]).length">
                    <kbd v-for="(cap, i) in shortcutKeycaps(draft[s.key])" :key="i" class="keycap">{{ cap }}</kbd>
                  </template>
                  <span v-else class="keycap-empty">点击录制</span>
                </button>
                <button
                  v-if="draft[s.key]"
                  class="keycap-clear"
                  type="button"
                  :aria-label="`清除 ${s.label} 快捷键`"
                  @click="clearShortcut(s.key)"
                >
                  <Icon name="i-close" :size="12" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          <p class="hint">点一下键帽，然后直接按下想要的按键即可（可加 Ctrl / Shift 等）；留空表示不绑定。</p>

          <h3 class="section-title">鼠标与滚轮</h3>
          <div class="form-grid">
            <div class="field">
              <label for="rs-mouseType">鼠标翻页</label>
              <select id="rs-mouseType" v-model.number="draft.mouseType" class="select">
                <option v-for="opt in MOUSE_TYPE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </div>
            <div class="field">
              <label for="rs-wheelType">滚轮翻页</label>
              <select id="rs-wheelType" v-model.number="draft.wheelType" class="select">
                <option v-for="opt in WHEEL_TYPE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </div>
            <div class="field">
              <label for="rs-wheelDelay">滚轮间隔</label>
              <div class="range">
                <input id="rs-wheelDelay" v-model.number="draft.wheelDelay" type="number" min="0" max="5000" step="50" />
                <span class="unit">毫秒</span>
              </div>
            </div>
            <div class="field">
              <label for="rs-autoPage">自动翻页</label>
              <div class="range">
                <input id="rs-autoPage" v-model.number="draft.autoPage" type="number" min="0" max="300" step="1" />
                <span class="unit">秒 / 页（0 关闭）</span>
              </div>
            </div>
          </div>

          <div class="check-row">
            <label class="check"><input v-model="draft.holdKeepPage" type="checkbox" /><span>翻页保持当前位置</span></label>
          </div>
        </div>

        <!-- 窗口与隐藏 -->
        <div v-else-if="tab === 'window'" class="panel" role="tabpanel" aria-label="窗口与隐藏">
          <div class="form-grid">
            <div class="field">
              <label for="rs-winWidth">窗口宽度 <em class="reopen-tag">需重开</em></label>
              <div class="range">
                <input id="rs-winWidth" v-model.number="draft.winWidth" type="number" min="200" max="2000" step="10" />
                <span class="unit">px</span>
              </div>
            </div>
            <div class="field">
              <label for="rs-winHeight">窗口高度 <em class="reopen-tag">需重开</em></label>
              <div class="range">
                <input id="rs-winHeight" v-model.number="draft.winHeight" type="number" min="30" max="1200" step="2" />
                <span class="unit">px</span>
              </div>
            </div>
            <div class="field">
              <label for="rs-hideType">快速隐藏</label>
              <select id="rs-hideType" v-model.number="draft.hideType" class="select">
                <option v-for="opt in HIDE_TYPE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </div>
            <div class="field">
              <label for="rs-intoDelay">移入延迟</label>
              <div class="range">
                <input id="rs-intoDelay" v-model.number="draft.intoDelay" type="number" min="0" max="10" step="0.1" />
                <span class="unit">秒</span>
              </div>
            </div>
            <div class="field">
              <span class="lbl">小图标 <em class="reopen-tag">需重开</em></span>
              <div class="icon-picker">
                <span class="icon-thumb" aria-hidden="true"><img :src="smallIconSrc" alt="" /></span>
                <input
                  id="rs-smallIcon"
                  ref="smallIconInput"
                  class="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  @change="onSmallIconFile"
                />
                <button class="btn sm" type="button" @click="pickSmallIcon">更换</button>
                <button v-if="draft.smallIcon !== 'logo1.png'" class="link-btn" type="button" @click="useDefaultSmallIcon">用默认</button>
              </div>
            </div>
          </div>

          <div class="check-groups">
            <div class="check-group">
              <div class="group-title">窗口行为</div>
              <div class="check-row">
                <label class="check"><input v-model="draft.isMove" type="checkbox" /><span>允许拖动窗口（窗口移动模式）</span></label>
                <label class="check"><input v-model="draft.customDrag" type="checkbox" /><span>自定义拖拽</span></label>
              </div>
            </div>
            <div class="check-group">
              <div class="group-title">显示</div>
              <div class="check-row">
                <label class="check"><input v-model="draft.showPercent" type="checkbox" /><span>显示百分比</span></label>
              </div>
            </div>
          </div>

          <details class="adv-box" :open="!!error">
            <summary>高级</summary>
            <div class="adv-body">
              <div class="field chapter-field">
                <label for="rs-chapterRegex">章节正则</label>
                <input id="rs-chapterRegex" v-model="draft.chapterRegex" class="input mono" type="text" spellcheck="false" placeholder="留空使用默认的「第…章」规则" />
              </div>
              <p class="hint">用于识别目录里的章节标题；留空即按「第 123 章 / 第 12 节 / 第 3 回」等常见写法匹配。修改后会清空已缓存的章节列表，下次打开章节列表时按新规则重新识别。</p>
            </div>
          </details>
          <p v-if="error" class="err" role="alert">{{ error }}</p>
        </div>

        <!-- 其他 -->
        <div v-else-if="tab === 'other'" class="panel" role="tabpanel" aria-label="其他">
          <h3 class="section-title">TTS 朗读</h3>
          <div class="field">
            <label for="rs-ttsRate">朗读语速</label>
            <div class="range">
              <input
                id="rs-ttsRate"
                v-model.number="draft.ttsRate"
                type="range"
                :min="TTS_RATE_RANGE.min"
                :max="TTS_RATE_RANGE.max"
                :step="TTS_RATE_RANGE.step"
              />
              <span class="val">{{ Number(draft.ttsRate).toFixed(2) }}×</span>
            </div>
          </div>
          <p class="hint">阅读器右上角的朗读按钮或当前页右键菜单「TTS 朗读」会朗读当前页全文；这里是朗读语速（0.8–2.0，默认 1.0）。朗读由系统内置语音合成（Web Speech API）完成，不调用第三方接口、不上传文本。</p>

          <h3 class="section-title">后台更新检查</h3>
          <div class="settings-box">
            <label class="check">
              <input id="rs-updateEnabled" v-model="scheduleDraft.enabled" type="checkbox" :disabled="!scheduleStatus.supported || saving" />
              <span>每日自动检查关注书籍更新（保存时由 uTools 请求授权）</span>
            </label>
            <div class="field">
              <label for="rs-updateHour">检查时间</label>
              <div class="range">
                <select
                  id="rs-updateHour"
                  v-model.number="scheduleDraft.hour"
                  class="select"
                  :disabled="!scheduleDraft.enabled || (scheduleStatus.exists && !scheduleDirty) || saving"
                >
                  <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ String(h - 1).padStart(2, '0') }} 时</option>
                </select>
                <select
                  id="rs-updateMinute"
                  v-model.number="scheduleDraft.minute"
                  class="select"
                  :disabled="!scheduleDraft.enabled || (scheduleStatus.exists && !scheduleDirty) || saving"
                >
                  <option v-for="m in UPDATE_SCHEDULE_MINUTES" :key="m" :value="m">{{ String(m).padStart(2, '0') }} 分</option>
                </select>
              </div>
            </div>
            <p class="hint">需要你在保存时同意 uTools 的定时任务授权；拒绝则保持关闭，打开插件时的自动更新（约 5 秒后及每 15 分钟）仍照常工作。插件未运行时触发会由 uTools 启动插件执行；无更新不写同步库、不通知，有更新只发一条系统通知。</p>
            <p class="hint">当前状态：{{ scheduleStatusText }}</p>
          </div>

          <h3 class="section-title">本地缓存</h3>
          <div class="settings-box">
            <p id="rs-cacheStats" class="hint">
              <template v-if="cacheStats.supported">本机缓存目录：{{ cacheStats.files }} 个缓存文件 · {{ formatBytes(cacheStats.bytes) }}。仅保存在当前设备，不参与同步与备份，可随时清理并重新生成。</template>
              <template v-else>当前 uTools 不支持本地缓存目录，缓存继续暂存在同步库（新版 uTools 会自动使用本机缓存）。</template>
            </p>
            <div class="cache-actions">
              <button class="btn sm" type="button" @click="refreshCacheStats">刷新</button>
              <button class="btn sm" type="button" :disabled="!cacheStats.supported" @click="clearCacheNow">清理本地缓存</button>
              <span v-if="cacheNote" class="hint" role="status">{{ cacheNote }}</span>
            </div>
          </div>

          <h3 class="section-title">隐私</h3>
          <p class="hint">
            Legado 访问令牌：{{ legadoEncryptedSupported ? '已使用 uTools 本地加密保存，仅当前设备可解密，换机或恢复备份后需重新输入；不会以明文写入同步配置。' : '当前 uTools 不支持本地加密，访问令牌暂以明文保存在同步配置中（请升级 uTools）。' }}
          </p>
          <p class="hint">摸鱼模式启用时，本插件创建的阅读器窗口会在支持的系统上启用内容保护（防截屏/录屏，Windows / macOS）；uTools 托管的主窗口不在该 API 的保护范围，不承诺主窗口不被录屏。</p>
        </div>

        <!-- AI 功能（第 5 个 tab） -->
        <div v-else class="panel" role="tabpanel" aria-label="AI 功能">
          <h3 class="section-title">AI 功能</h3>
          <div class="check-groups">
            <div class="check-group">
              <div class="group-title">阅读器 AI</div>
              <div class="check-row">
                <label class="check"><input id="rs-aiEnabled" v-model="aiDraft.enabled" type="checkbox" /><span>启用 AI 功能</span></label>
              </div>
            </div>
            <div class="check-group">
              <div class="group-title">隐私</div>
              <p class="hint">使用会将选中文本 / 当前章节发送给 uTools AI。只有在你明确点击「AI 解释」「本章速览」「前情提要」时才会发送，不会自动调用。</p>
              <div class="check-row">
                <label class="check"><input id="rs-aiSendBookTitle" v-model="aiDraft.sendBookTitle" type="checkbox" /><span>发送书名</span></label>
              </div>
            </div>
          </div>
          <div class="check-groups">
            <div class="check-group settings-box">
              <div class="group-title">模型与思考模式</div>
              <div class="field">
                <label for="rs-aiModel">模型</label>
                <select id="rs-aiModel" v-model="aiDraft.model" class="select" :disabled="!aiDraft.enabled || saving">
                  <option value="">跟随 uTools 默认模型</option>
                  <option v-if="aiDraft.model && !aiModels.some((m) => m.id === aiDraft.model)" :value="aiDraft.model">当前模型（不在列表）</option>
                  <option v-for="m in aiModels" :key="m.id" :value="m.id">{{ modelOptionLabel(m) }}</option>
                </select>
              </div>
              <p v-if="aiModelsNote" class="hint">{{ aiModelsNote }}</p>
              <label class="check">
                <input id="rs-aiThinking" v-model="aiDraft.thinking" type="checkbox" :disabled="!aiDraft.enabled || saving" />
                <span>思考模式（更慢，适合复杂推理；默认关闭以加快响应）</span>
              </label>
            </div>
            <div class="check-group settings-box">
              <div class="group-title">AI 查询书架（只读工具）</div>
              <label class="check">
                <input id="rs-aiTools" v-model="aiDraft.allowTools" type="checkbox" :disabled="!aiDraft.enabled || !aiToolsOk || saving" />
                <span>允许 AI 在回答时查询书架、进度与章节片段</span>
              </label>
              <p class="hint">
                查询在本机由只读工具执行（不写数据、不联网），但查询结果会交给所调用的 AI 模型；默认关闭。{{ aiToolsOk ? '' : '当前环境不支持 registerTool，此开关不可用。' }}
              </p>
            </div>
          </div>
          <p class="hint">关闭「启用 AI 功能」后，阅读器里的 AI 入口会提示：AI 功能未开启：阅读设置 → AI 功能。AI 结果会按章节缓存，同一章再次查看不重复消耗额度。</p>
        </div>
      </div>

      <footer class="foot">
        <span class="dirty" :class="{ on: dirty }">{{ dirty ? '有未保存的更改' : '所有更改已保存' }}</span>
        <button class="btn" type="button" @click="resetSettings">
          <Icon name="i-sync" :size="14" aria-hidden="true" />恢复默认
        </button>
        <button class="btn" type="button" @click="close">取消</button>
        <button class="btn primary" type="button" :disabled="saving" @click="saveSettings">
          <Icon name="i-check" :size="15" aria-hidden="true" />{{ saving ? '保存中…' : '保存设置' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
/* ===== 浮玉：阅读设置改为右侧玻璃抽屉（inspector 面板） =====
   遮罩透明且 pointer-events: none（不挡 rail / 书架），只有面板本身可交互；
   仍由既有 Esc 监听 / 关闭按钮 / 取消 / 保存关闭。 */
.mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  justify-content: flex-end;
  align-items: stretch;
  padding: 10px;
  background: transparent;
  pointer-events: none;
}

.dialog {
  pointer-events: auto;
  width: min(420px, 100%);
  height: 100%;
  max-height: none;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--glass-2);
  -webkit-backdrop-filter: blur(26px) saturate(180%);
  backdrop-filter: blur(26px) saturate(180%);
  border: 1px solid var(--glass-border);
  border-radius: var(--r-fuyu-xl, 28px);
  box-shadow: var(--shadow-glass);
}

.head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 20px 0;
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

.head p {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
  line-height: 1.55;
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

.tabs {
  display: flex;
  gap: 3px;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
  margin: 12px 20px 0;
  padding: 3px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-sunken);
}
.tabs::-webkit-scrollbar { display: none; }

.tab {
  flex: none;
  border: 0;
  background: transparent;
  padding: 7px 12px;
  border-radius: 9px;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text-3);
  white-space: nowrap;
  transition: all var(--dur-2) var(--ease-out);
}
.tab:hover { color: var(--text-1); }
.tab.on {
  background: var(--bg-surface);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: var(--shadow-1);
}

/* 底部留白 = 固定 footer 的高度：滚到底时最后一个控件不会被 footer 压住 */
.body { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 24px 68px; scroll-padding-bottom: 24px; }

.appearance {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

/* 背景色 / 文字色两块同款面板：色块 + 取色器 + 色值，上下对齐 */
.color-block {
  margin-bottom: 6px;
  padding-bottom: 2px;
  border-bottom: 1px dashed var(--border-subtle);
}
.field-color { align-items: start; }
.field-color > label { padding-top: 5px; }
.appearance-grid .field { grid-template-columns: 64px minmax(0, 1fr); }

.field {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.field > label,
.field > .lbl {
  font-size: var(--fs-sm);
  color: var(--text-2);
  font-weight: 500;
}

.form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}

.shortcut-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}
/* 快捷键标签较长（如「上一页（副 2）」≈ 89px）：标签列加宽到 100px + 不折行，整行显示 */
.shortcut-grid .field { grid-template-columns: 100px minmax(0, 1fr); }
.shortcut-grid .field > label { white-space: nowrap; }
.keycap-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; }
.keycap-field {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-sm);
  background: var(--bg-surface);
  color: var(--text-1);
  text-align: left;
  transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
}
.keycap-field:hover { border-color: var(--brand-line); }
.keycap-field.recording { border-color: var(--brand); box-shadow: var(--ring); }
.keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-bottom-width: 2px;
  border-radius: 6px;
  background: var(--bg-inset);
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  line-height: 1;
  color: var(--text-1);
  white-space: nowrap;
}
.keycap-empty { font-size: var(--fs-2xs); color: var(--text-4); }
.recording-hint { font-size: var(--fs-2xs); color: var(--brand-ink); }
.recording-hint em { font-style: normal; color: var(--text-4); }
.keycap-clear {
  flex: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-4);
}
.keycap-clear:hover { color: var(--danger-600); background: var(--danger-50); }

.section-title {
  margin: 16px 0 8px;
  font-family: var(--font-serif);
  font-size: var(--fs-md);
  color: var(--text-1);
}
.section-title:first-child { margin-top: 0; }

.input,
.select {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--r-sm);
  background: var(--bg-surface);
  color: var(--text-1);
  font-size: var(--fs-sm);
  outline: none;
  transition: border-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
}
.input:focus,
.select:focus { border-color: var(--brand); box-shadow: var(--ring); }
.input:disabled { opacity: .5; }
.input.mono { font-family: var(--font-mono); font-size: var(--fs-xs); }
.input.num { width: 92px; flex: none; }

.range { display: flex; align-items: center; gap: 10px; min-width: 0; }
.range input[type='range'] { flex: 1; min-width: 0; accent-color: var(--brand); cursor: pointer; }
.range input[type='number'] { width: 96px; flex: none; }

.color-panel { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; min-width: 0; }
.color-custom { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.swatches { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border-default);
  border-radius: 50%;
  cursor: pointer;
  transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
}
.swatch:hover { transform: scale(1.1); }
.swatch.on { outline: 2px solid var(--brand); outline-offset: 1px; }
.color-input {
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border-default);
  border-radius: var(--r-sm);
  background: none;
  cursor: pointer;
}
.color-value { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--text-3); white-space: nowrap; }

/* 默认收起的高级折叠区：原始色值 / 章节正则等技术项放这里 */
.adv-box {
  margin: 10px 0 4px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-sm);
  background: var(--bg-inset);
}
.adv-box summary {
  cursor: pointer;
  padding: 7px 10px;
  font-size: var(--fs-2xs);
  color: var(--text-3);
  user-select: none;
}
.adv-body { padding: 2px 10px 8px; }
.adv-row { display: flex; align-items: center; gap: 10px; margin: 4px 0; }
.adv-k { font-size: var(--fs-2xs); color: var(--text-3); }
.adv-v { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--text-2); }

.val {
  min-width: 54px;
  text-align: right;
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.unit { font-size: var(--fs-2xs); color: var(--text-3); white-space: normal; }

/* 分页方式分段控件：单行不换行（自适应 / 固定字数 / 200 / 字每页 在 420px 面板内排成一行；
   极窄环境才退化为段内横向滚动，不撑破面板） */
.seg {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.seg::-webkit-scrollbar { display: none; }

.seg-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  border: 1px solid var(--border-default);
  border-radius: 9px;
  padding: 5px 8px;
  font-size: var(--fs-xs);
  color: var(--text-2);
  cursor: pointer;
  background: var(--bg-surface);
  white-space: nowrap;
  transition: all var(--dur-2) var(--ease-out);
}
.seg-item:has(input:checked) { border-color: var(--brand-line); background: var(--brand-soft); color: var(--brand-ink); font-weight: 600; }
.seg-item input { accent-color: var(--brand); margin: 0; }
/* 分段里的数字框与单位收紧并禁止折行，避免「字 / 页」掉到第二行 */
.seg .input.num { width: 64px; padding: 0 6px; flex: none; }
.seg .unit { flex: none; white-space: nowrap; }

.check { display: inline-flex; align-items: center; gap: 7px; font-size: var(--fs-sm); color: var(--text-2); cursor: pointer; }
.check input { width: 15px; height: 15px; accent-color: var(--brand); }

.check-row { display: flex; flex-wrap: wrap; gap: 8px 22px; padding: 8px 0 4px; }

.check-groups { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
.check-group { border: 1px solid var(--border-subtle); border-radius: 10px; padding: 8px 12px 4px; }
.group-title { font-size: var(--fs-2xs); font-weight: 600; letter-spacing: .06em; color: var(--text-3); }
.check-group .check-row { padding: 6px 0 4px; }

.icon-picker { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.icon-thumb {
  width: 32px;
  height: 32px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-inset);
}
.icon-thumb img { width: 100%; height: 100%; object-fit: cover; }
.link-btn { border: 0; background: transparent; padding: 0 2px; color: var(--brand-ink); font-size: var(--fs-2xs); text-decoration: underline; }
.reopen-tag {
  font-style: normal;
  font-size: 10px;
  font-weight: 500;
  color: var(--text-4);
  border: 1px solid var(--border-default);
  border-radius: var(--r-full);
  padding: 0 5px;
  white-space: nowrap;
  vertical-align: 1px;
}

.hint { margin: 2px 0 0; font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.65; }
.err { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--danger-600); }
.chapter-field { margin-top: 4px; }

.preview-col { position: static; }

.preview {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 210px;
  padding: 22px 16px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-lg);
  background: linear-gradient(160deg, var(--paper-100), var(--paper-200));
}

.preview-win {
  position: relative;
  width: 100%;
  padding: 14px 16px 24px;
  border: 1px solid var(--brand-line);
  border-radius: var(--r-md);
  box-shadow: var(--shadow-3);
  overflow: hidden;
  transition: all var(--dur-1) linear;
}
.preview-win p { margin: 0 0 .5em; text-indent: 2em; }
.preview-win p:last-of-type { margin-bottom: 0; }
.preview-pct { position: absolute; right: 10px; bottom: 6px; font-size: 10.5px; opacity: .65; font-family: var(--font-mono); }

.preview-cap { display: flex; align-items: center; gap: 6px; margin: 8px 4px 0; font-size: var(--fs-2xs); color: var(--text-3); }
.preview-cap.sub { margin-top: 3px; color: var(--text-4); }
.dot { width: 6px; height: 6px; border-radius: 50%; background: var(--brand); display: inline-block; }

.foot {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-subtle);
  background: transparent;
}

.dirty { flex: 1; min-width: 120px; font-size: var(--fs-xs); color: var(--text-3); }
.dirty.on { color: var(--warn-600); font-weight: 600; }

/* ===== 浮玉：窄面板（420px）内部规则覆盖，防止 400px 破版 ===== */
.appearance { grid-template-columns: minmax(0, 1fr); gap: 14px; }
.preview-col { position: static; }
.form-grid,
.shortcut-grid { grid-template-columns: minmax(0, 1fr); }
.field { grid-template-columns: 84px minmax(0, 1fr); }
.tabs { flex-wrap: nowrap; overflow-x: auto; }
.foot { flex-wrap: wrap; }
/* 底部状态单独一行，三个按钮均分一行，窄面板也不挤爆 */
.dirty { flex: 1 1 100%; min-width: 0; }
.foot .btn { flex: 1 1 0; justify-content: center; }

/* 1.5.0 智能/后台/缓存/隐私区块 */
.settings-err { margin: 0 0 10px; }
.settings-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-inset);
  min-width: 0;
}
.settings-box .field { margin-bottom: 0; }
.settings-box .hint { margin: 0; }
.settings-box .check { align-items: flex-start; line-height: 1.5; }
.settings-box .range { flex-wrap: wrap; }
.cache-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

/* 无 backdrop-filter 时的兜底：玻璃不可用就退到近似实色，保证可读 */
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .dialog {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: var(--glass-2-solid);
  }
}
</style>
