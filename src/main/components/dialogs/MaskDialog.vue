<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import {
  applyMask,
  DEFAULT_MASK_SETTINGS,
  getMaskSettings,
  MASK_SHORTCUTS,
  saveMaskSettings,
  type MaskSettings,
} from '../../mask'

const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', settings: MaskSettings): void }>()

const form = ref<MaskSettings>(getMaskSettings())
const notice = ref('')
const iconInput = ref<HTMLInputElement | null>(null)

function save(): void {
  const next = saveMaskSettings(form.value)
  form.value = next
  applyMask(next)
  emit('saved', next)
  notice.value = next.enabled
    ? '已开启摸鱼模式：窗口标题已伪装；阅读器窗口会在支持的平台启用内容保护'
    : '已关闭摸鱼模式：窗口标题恢复「墨玉」，阅读器内容保护已关闭'
}

function reset(): void {
  form.value = { ...DEFAULT_MASK_SETTINGS }
  notice.value = '已恢复默认（点「保存并应用」生效）'
}

function pickIcon(): void {
  iconInput.value?.click()
}

function onIconChange(e: Event): void {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f) return
  const reader = new FileReader()
  reader.onload = () => {
    form.value = { ...form.value, icon: String(reader.result ?? ''), hideIcon: true }
  }
  reader.readAsDataURL(f)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mask" @mousedown.self="emit('close')">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="摸鱼增强">
      <header class="head">
        <span class="head-icon" aria-hidden="true"><Icon name="i-eyeoff" :size="18" /></span>
        <div class="head-text">
          <h2>摸鱼增强</h2>
          <p>把窗口标题伪装成普通办公名、隐藏品牌图标；原有快捷指令仍然可用。开启后阅读器窗口会在 Windows / macOS 上启用内容保护（防截屏录屏）；uTools 托管的主窗口不在该 API 保护范围。</p>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭摸鱼增强" @click="emit('close')">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="body">
        <label class="switch-row">
          <span class="sw-text">
            <b>开启摸鱼模式</b>
            <small>把主窗口标题（document.title）改成下面的普通名字</small>
          </span>
          <input v-model="form.enabled" type="checkbox" aria-label="开启摸鱼模式" />
        </label>

        <label class="field">
          <span class="field-label">窗口标题（伪装名）</span>
          <input v-model="form.title" class="input" type="text" placeholder="工作台 · 待办与周报" />
        </label>

        <label class="field">
          <span class="field-label">品牌名（左上角）</span>
          <input v-model="form.brandName" class="input" type="text" placeholder="工作台" />
        </label>

        <label class="switch-row">
          <span class="sw-text">
            <b>隐藏图标</b>
            <small>隐藏左上角的「墨」品牌图标（可自定义成别的图片）</small>
          </span>
          <input v-model="form.hideIcon" type="checkbox" aria-label="隐藏图标" />
        </label>

        <div class="iconrow">
          <img v-if="form.icon" class="icon-preview" :src="form.icon" alt="自定义隐藏图标预览" />
          <span v-else class="icon-placeholder" aria-hidden="true">墨</span>
          <button class="btn sm" type="button" @click="pickIcon">选择隐藏图标图片</button>
          <button v-if="form.icon" class="btn sm ghost" type="button" @click="form.icon = ''">清除</button>
          <input ref="iconInput" class="file-input" type="file" accept="image/*" aria-hidden="true" tabindex="-1" @change="onIconChange" />
        </div>

        <div class="shortcuts">
          <h4>快捷指令</h4>
          <p class="sc-note">在 uTools 搜索框输入下面的指令触发（也可在 uTools 里给它们绑定快捷键）。</p>
          <div class="sc-table" role="table" aria-label="快捷指令">
            <div class="sc-row sc-head" role="row"><span role="columnheader">操作</span><span role="columnheader">uTools 指令</span></div>
            <div v-for="s in MASK_SHORTCUTS" :key="s.code" class="sc-row" role="row">
              <span class="sc-label" role="cell">{{ s.label }}</span>
              <span class="sc-keys" role="cell"><kbd v-for="c in s.cmds" :key="c">{{ c }}</kbd></span>
            </div>
          </div>
          <details class="sc-advanced">
            <summary>高级：feature id</summary>
            <ul class="sc-ids">
              <li v-for="s in MASK_SHORTCUTS" :key="s.code"><code>{{ s.code }}</code><span>{{ s.cmds.join(' / ') }}</span></li>
            </ul>
          </details>
        </div>

        <div v-if="notice" class="note" role="status">{{ notice }}</div>
      </div>

      <footer class="foot">
        <button class="btn" type="button" @click="reset">恢复默认</button>
        <span class="foot-note"></span>
        <button class="btn" type="button" @click="emit('close')">关闭</button>
        <button class="btn primary" type="button" @click="save">保存并应用</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.mask { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--bg-overlay); }
.dialog { width: min(620px, 100%); max-height: min(88vh, 760px); display: flex; flex-direction: column; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--r-xl); box-shadow: var(--shadow-4); }
.head { display: flex; align-items: flex-start; gap: 12px; padding: 20px 24px 0; }
.head-icon { width: 36px; height: 36px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 11px; border: 1px solid var(--brand-line); background: var(--brand-soft); color: var(--brand-ink); }
.head-text { flex: 1; min-width: 0; }
.head h2 { margin: 0; font-family: var(--font-serif); font-size: var(--fs-xl); line-height: var(--lh-tight); }
.head p { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-3); }
.icon-btn { width: 30px; height: 30px; flex: none; display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 9px; background: transparent; color: var(--text-3); transition: all var(--dur-2) var(--ease-out); }
.icon-btn:hover { background: var(--bg-inset); color: var(--text-1); }
.body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px 18px; display: flex; flex-direction: column; gap: 14px; }
.switch-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--bg-inset); }
.sw-text { display: flex; flex-direction: column; gap: 2px; }
.sw-text b { font-size: var(--fs-sm); }
.sw-text small { font-size: var(--fs-2xs); color: var(--text-3); }
.switch-row input { width: 18px; height: 18px; }
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: var(--fs-xs); color: var(--text-2); font-weight: 600; }
.input { height: 36px; padding: 0 10px; border: 1px solid var(--border-default); border-radius: 10px; background: var(--bg-surface); font-size: var(--fs-sm); }
.iconrow { display: flex; align-items: center; gap: 8px; }
.icon-preview { width: 32px; height: 32px; border-radius: 8px; object-fit: cover; border: 1px solid var(--border-subtle); }
.icon-placeholder { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--brand); color: var(--text-on-brand); font-size: 14px; }
.file-input { display: none; }
.shortcuts h4 { margin: 0 0 4px; font-size: var(--fs-sm); }
.sc-note { margin: 0 0 8px; font-size: var(--fs-2xs); color: var(--text-3); line-height: 1.6; }
.sc-table { border: 1px solid var(--border-subtle); border-radius: 10px; overflow: hidden; }
.sc-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 6px 10px; border-bottom: 1px solid var(--border-subtle); font-size: var(--fs-xs); color: var(--text-2); }
.sc-row:last-child { border-bottom: 0; }
.sc-head { font-size: 10.5px; color: var(--text-4); background: var(--bg-inset); }
.sc-keys { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
.sc-keys kbd { font: 600 10.5px var(--font-mono); padding: 1px 6px; border: 1px solid var(--border-default); border-radius: 4px; background: var(--bg-surface); color: var(--text-1); }
.sc-advanced { margin-top: 6px; font-size: var(--fs-2xs); color: var(--text-3); }
.sc-advanced summary { cursor: pointer; }
.sc-ids { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.sc-ids li { display: flex; gap: 8px; align-items: center; }
.sc-ids code { font-family: var(--font-mono); font-size: 10.5px; background: var(--bg-inset); border-radius: 4px; padding: 0 5px; color: var(--brand-ink); }
.note { font-size: var(--fs-xs); color: var(--brand-ink); background: var(--brand-soft); border: 1px solid var(--brand-line); border-radius: 10px; padding: 8px 12px; }
.foot { display: flex; align-items: center; gap: 9px; padding: 12px 24px; border-top: 1px solid var(--border-default); background: var(--bg-inset); }
.foot-note { flex: 1; }
</style>
