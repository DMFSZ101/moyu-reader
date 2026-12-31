<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from './Icon.vue'
import type { Book } from '../../shared/types'
import { getBookProgress, isLocalBook } from '../bookProgress'
import { bookChapterLabel, bookLastReadAt, coverTitleSize, coverTitleTier, readTimeTitle, relativeReadLabel } from '../shelf'
import { getNewChapterCount, hasBookUpdate, isBookUpdateFollowed, isJustUpdated, updateBadgeText } from '../bookUpdates'

const props = defineProps<{ book: Book; selectable?: boolean; selected?: boolean; view?: 'grid' | 'list' }>()
const emit = defineEmits<{
  (e: 'open', book: Book): void
  (e: 'chapters', book: Book): void
  (e: 'search', book: Book): void
  (e: 'switch-source', book: Book): void
  (e: 'refresh', book: Book): void
  (e: 'toggle-follow', book: Book): void
  (e: 'toggle-select', book: Book): void
  (e: 'new-chapter-brief', book: Book): void
}>()

const isLocal = computed(() => isLocalBook(props.book.type))
const isOnline = computed(() => props.book.type === '在线')
const isList = computed(() => props.view === 'list')

/** 「关注书籍更新 · 规则版」：有未看新章（且关注中）→ 显示「更新 +N 章」徽标。 */
const updateCount = computed(() => (hasBookUpdate(props.book) ? getNewChapterCount(props.book) : 0))
const updateText = computed(() => updateBadgeText(props.book))
const updateTitle = computed(() => {
  const t = Number(props.book.onlineSync?.justUpdatedAt) || 0
  if (!t) return updateText.value
  return `${updateText.value} · ${isJustUpdated(props.book) ? '刚刚更新' : readTimeTitle(t)}`
})
const followed = computed(() => isBookUpdateFollowed(props.book))

const progress = computed(() => getBookProgress(props.book))
const percent = computed(() => progress.value.percent)
/** 书卡小字：有进度显示 `xx%`，未开始显示「未开始」 */
const pctText = computed(() => (percent.value > 0 ? `${percent.value}%` : '未开始'))
const readLabel = computed(() => (percent.value > 0 ? '继续阅读' : '开始阅读'))
/** 列表视图「阅读进度 + 章节」列的章节副标题（本地：章数 / 字数；未知 → —） */
const chapterText = computed(() => bookChapterLabel(props.book))
/** 列表视图「最近阅读」列：刚刚 / 今天 / N 小时前 / N 天前 / 绝对日期 / 未读（P0-4） */
const lastReadTs = computed(() => bookLastReadAt(props.book))
const lastReadText = computed(() => relativeReadLabel(lastReadTs.value))
const lastReadTitle = computed(() => readTimeTitle(lastReadTs.value))

/** 8 套程序化封面配色：全部取自「暖宣 · 松玉 · 墨」令牌（主页重设计稿 v11 · PALETTES）。 */
const COVER_PALETTES = [
  { bg: '#0F7B68', ink: '#F8F6F1', accent: '#ADE2D3', line: 'rgba(248,246,241,.28)' },
  { bg: '#D5F0E7', ink: '#0B6154', accent: '#4CB39B', line: 'rgba(11,97,84,.22)' },
  { bg: '#F2EFE8', ink: '#5A564B', accent: '#C8552F', line: 'rgba(90,86,75,.20)' },
  { bg: '#1C1A15', ink: '#F8F6F1', accent: '#D8D2C3', line: 'rgba(248,246,241,.22)' },
  { bg: '#FCEEE8', ink: '#1C1A15', accent: '#C8552F', line: 'rgba(28,26,21,.16)' },
  { bg: '#5A564B', ink: '#F2EFE8', accent: '#D5F0E7', line: 'rgba(242,239,232,.24)' },
  { bg: '#0C4E45', ink: '#EEF8F4', accent: '#7ECDB8', line: 'rgba(238,248,244,.24)' },
  { bg: '#E8E4D9', ink: '#1C1A15', accent: '#0F7B68', line: 'rgba(28,26,21,.16)' },
]

/** 书名 + id 的稳定哈希（不随筛选/排序后的下标变化）。 */
function hashCover(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

const cover = computed(() => {
  const name = props.book.name || ''
  const h = hashCover(`${name}|${props.book.id}`)
  const palette = COVER_PALETTES[h % COVER_PALETTES.length]
  // P1-1：按字数分档（≤5 大 / 6–9 中 / ≥10 小）—— 长书名不再顶满封面
  return { palette, size: coverTitleSize(name), tier: coverTitleTier(name) }
})

const coverStyle = computed(() => ({
  '--cover-bg': cover.value.palette.bg,
  '--cover-ink': cover.value.palette.ink,
  '--cover-accent': cover.value.palette.accent,
  '--cover-line': cover.value.palette.line,
  '--cover-size': `${cover.value.size}px`,
  '--cover-size-mobile': `${Math.max(15, cover.value.size - 4)}px`,
}))

/** 书卡「更多」菜单（章节列表 / 内容搜索 / 换源 / 刷新目录）。 */
const menuOpen = ref(false)
const rootEl = ref<HTMLElement | null>(null)

function toggleMenu(): void {
  menuOpen.value = !menuOpen.value
}

function onDocClick(e: MouseEvent): void {
  if (!menuOpen.value) return
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) menuOpen.value = false
}

onMounted(() => document.addEventListener('click', onDocClick))
onUnmounted(() => document.removeEventListener('click', onDocClick))

function activate(): void {
  if (props.selectable) emit('toggle-select', props.book)
  else emit('open', props.book)
}

function pick(kind: 'chapters' | 'search' | 'switch-source' | 'refresh' | 'toggle-follow' | 'new-chapter-brief'): void {
  menuOpen.value = false
  if (kind === 'chapters') emit('chapters', props.book)
  else if (kind === 'search') emit('search', props.book)
  else if (kind === 'switch-source') emit('switch-source', props.book)
  else if (kind === 'toggle-follow') emit('toggle-follow', props.book)
  else if (kind === 'new-chapter-brief') emit('new-chapter-brief', props.book)
  else emit('refresh', props.book)
}
</script>

<template>
  <article
    ref="rootEl"
    class="book-card"
    :class="{ 'is-selected': !!props.selected, 'is-list': isList }"
    role="button"
    tabindex="0"
    :aria-label="props.selectable ? `选择《${book.name}》` : `阅读《${book.name}》`"
    :aria-pressed="props.selectable ? !!props.selected : undefined"
    @click="activate"
    @keydown.enter.prevent="activate"
    @keydown.space.prevent="activate"
  >
    <div class="cover" :style="coverStyle" :data-cover-tier="cover.tier">
      <span class="spine" aria-hidden="true"></span>
      <div class="cover-inner">
        <div class="cover-title-box">
          <div class="cover-title">{{ book.name }}</div>
        </div>
        <div class="cover-foot" aria-hidden="true">
          <span>墨 玉 书 架</span>
          <span class="cover-seal">{{ (book.name || '').slice(0, 1) }}</span>
        </div>
      </div>
      <span v-if="isOnline" class="badge-online">在线</span>
      <button
        v-if="updateCount > 0 && !props.selectable"
        type="button"
        class="update-badge"
        :title="`${updateTitle} · 点击看新章速览`"
        :aria-label="`新章速览：《${book.name}》`"
        @click.stop="emit('new-chapter-brief', book)"
        @keydown.stop
      >{{ updateText }}</button>
      <button
        v-if="isOnline && !props.selectable"
        type="button"
        class="cover-refresh"
        title="刷新目录"
        aria-label="刷新目录"
        @click.stop="emit('refresh', book)"
      >
        <Icon name="i-sync" :size="13" aria-hidden="true" />
      </button>
      <label v-if="props.selectable" class="select-box" title="选择这本书" @click.stop>
        <input
          type="checkbox"
          :checked="!!props.selected"
          :aria-label="`选择《${book.name}》`"
          @change="emit('toggle-select', book)"
        />
        <Icon name="i-check" :size="13" aria-hidden="true" />
      </label>
      <div v-if="!props.selectable" class="hover-actions" @click.stop>
        <button class="read-btn" type="button" @click.stop="emit('open', book)">{{ readLabel }}</button>
        <button
          class="hover-more"
          type="button"
          title="更多操作"
          aria-label="更多操作"
          :aria-expanded="menuOpen"
          @click.stop="toggleMenu"
        >
          <Icon name="i-more" :size="15" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div class="card-meta">
      <h3 class="book-title" :title="book.name">{{ book.name }}</h3>
      <div class="book-sub">
        <span v-if="book.author" class="author">{{ book.author }}</span>
        <span v-if="book.author" class="sep" aria-hidden="true">·</span>
        <span class="pct">{{ pctText }}</span>
        <button
          v-if="updateCount > 0"
          type="button"
          class="update-chip"
          :title="`${updateTitle} · 点击看新章速览`"
          @click.stop="emit('new-chapter-brief', book)"
          @keydown.stop
        >{{ updateText }}</button>
        <span v-if="book.kind" class="cat-pill">{{ book.kind }}</span>
      </div>
      <div
        class="progress-track"
        role="progressbar"
        :aria-valuenow="percent"
        aria-valuemin="0"
        aria-valuemax="100"
      ><i :style="{ width: percent + '%' }"></i></div>
    </div>

    <!-- v11 列表视图专属列：阅读进度 + 章节 / 最近阅读 / 常驻「继续阅读」+「更多」 -->
    <div class="list-progress">
      <div class="lp-top"><b>{{ percent }}%</b><span>{{ chapterText }}</span></div>
      <div class="progress-track"><i :style="{ width: percent + '%' }"></i></div>
    </div>
    <div class="list-last">
      <span class="ll-label">最近阅读</span>
      <span class="ll-value" :title="lastReadTitle">{{ lastReadText }}</span>
    </div>
    <div class="row-actions">
      <button class="row-action" type="button" @click.stop="emit('open', book)">
        <Icon name="i-book" :size="14" aria-hidden="true" />{{ readLabel }}
      </button>
      <button
        class="row-more"
        type="button"
        title="更多操作"
        aria-label="更多操作"
        :aria-expanded="menuOpen"
        @click.stop="toggleMenu"
      >
        <Icon name="i-more" :size="14" aria-hidden="true" />
      </button>
    </div>

    <div v-if="menuOpen" class="card-menu" role="menu" @click.stop>
      <button v-if="updateCount > 0" type="button" role="menuitem" @click="pick('new-chapter-brief')">
        <Icon name="i-sparkle" :size="14" aria-hidden="true" />新章速览
      </button>
      <button v-if="isLocal" type="button" role="menuitem" @click="pick('chapters')">
        <Icon name="i-chapters" :size="14" aria-hidden="true" />章节列表
      </button>
      <button v-if="isLocal" type="button" role="menuitem" @click="pick('search')">
        <Icon name="i-search" :size="14" aria-hidden="true" />内容搜索
      </button>
      <button v-if="isOnline" type="button" role="menuitem" @click="pick('switch-source')">
        <Icon name="i-sync" :size="14" aria-hidden="true" />换源
      </button>
      <button v-if="isOnline" type="button" role="menuitem" @click="pick('refresh')">
        <Icon name="i-sync" :size="14" aria-hidden="true" />刷新目录
      </button>
      <button v-if="isOnline" type="button" role="menuitem" @click="pick('toggle-follow')">
        <Icon name="i-flag" :size="14" aria-hidden="true" />{{ followed ? '取消关注更新' : '关注更新' }}
      </button>
    </div>
  </article>
</template>

<style scoped>
.book-card {
  cursor: pointer;
  position: relative;
  min-width: 0;
  outline: 0;
  border-radius: 14px;
  transition: transform .38s var(--spring, cubic-bezier(.22, 1.28, .36, 1));
  display: flex;
  flex-direction: column;
  -webkit-tap-highlight-color: transparent;
}
.book-card:hover { transform: translateY(-3px); }
.book-card:focus-visible .cover { outline: 2px solid var(--brand); outline-offset: 3px; }
.book-card.is-selected .cover { outline: 2px solid var(--brand); outline-offset: 2px; }

/* 程序化封面：aspect-ratio 锁死 3:4，绝不被 grid 行高压扁；书脊 + 光泽渐变 + 柔和落地投影 */
.cover {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4;
  height: auto;
  flex: none;
  border-radius: 12px;
  background-color: var(--cover-bg);
  background-image: linear-gradient(158deg, rgba(255, 255, 255, .20), rgba(255, 255, 255, 0) 44%, rgba(0, 0, 0, .10));
  color: var(--cover-ink);
  overflow: hidden;
  border: 1px solid var(--hairline);
  box-shadow:
    0 1px 2px rgba(28, 26, 21, .10),
    0 16px 26px -16px rgba(28, 26, 21, .42);
  transition: box-shadow .38s var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.book-card:hover .cover {
  box-shadow:
    0 2px 4px rgba(28, 26, 21, .10),
    0 30px 40px -20px rgba(28, 26, 21, .50);
}
.cover .spine {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 12px;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(90deg, rgba(0, 0, 0, .24), rgba(0, 0, 0, .08) 55%, rgba(255, 255, 255, .10));
  border-right: 1px solid rgba(255, 255, 255, .14);
}
.cover::before {
  content: "";
  position: absolute;
  inset: 11px 11px 11px 20px;
  border: 1px solid var(--cover-line);
  border-radius: 4px;
  pointer-events: none;
}
.cover::after {
  content: "";
  position: absolute;
  top: 19px;
  left: 28px;
  width: 34px;
  height: 34px;
  border-top: 1px solid var(--cover-accent);
  border-left: 1px solid var(--cover-accent);
  opacity: .7;
  pointer-events: none;
}
.cover-inner {
  position: absolute;
  inset: 0;
  padding: calc(34px * var(--book-scale, 1)) calc(22px * var(--book-scale, 1)) calc(22px * var(--book-scale, 1)) calc(32px * var(--book-scale, 1));
  display: flex;
  flex-direction: column;
}
/* P1-1：书名区垂直居中（封面脚注留在底部），长书名不再顶住上边框 */
.cover-title-box {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
}
/* 统一横排 + 三行截断（不再有竖排）；P1-1 字号按字数分档（--cover-size） */
.cover-title {
  font-family: var(--font-serif);
  font-weight: 600;
  line-height: 1.36;
  letter-spacing: .04em;
  max-width: 100%;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  text-overflow: ellipsis;
  font-size: calc(var(--cover-size, 25px) * var(--book-scale, 1));
  word-break: break-word;
  overflow-wrap: anywhere;
}
.cover-foot {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  font-size: calc(9.5px * var(--book-scale, 1));
  letter-spacing: .12em;
  opacity: .72;
}
.cover-seal {
  width: calc(22px * var(--book-scale, 1));
  height: calc(22px * var(--book-scale, 1));
  border: 1px solid var(--cover-accent);
  border-radius: 3px;
  display: grid;
  place-items: center;
  font-family: var(--font-serif);
  font-size: calc(12px * var(--book-scale, 1));
  color: var(--cover-accent);
  letter-spacing: 0;
  opacity: .95;
}
.badge-online {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  padding: calc(2px * var(--book-scale, 1)) calc(7px * var(--book-scale, 1));
  border-radius: var(--r-full);
  background: var(--bg-surface);
  border: 1px solid var(--hairline);
  color: var(--text-2);
  font-size: calc(9.5px * var(--book-scale, 1));
  letter-spacing: .05em;
  line-height: 1.5;
  opacity: .94;
  transition: opacity var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
/* 「关注更新 · 规则版」徽标：网格视图盖在封面左上角（暖砂色，不喧宾夺主，hover 时保持可见） */
.update-badge {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 2;
  padding: calc(3px * var(--book-scale, 1)) calc(7px * var(--book-scale, 1));
  border-radius: var(--r-full);
  /* 与主题无关的浅底深字：盖在固定配色的程序化封面上（浅/深主题封面不变），实测 #8A4A1E on #FBEFE4 = 6.03:1
     （原 --accent-soft/--accent-600 暗色下变近透明底+浅橙字，叠在浅色/绿色封面上仅 ~1.5–3.2:1） */
  background: #FBEFE4;
  border: 1px solid #E6C3A4;
  color: #8A4A1E;
  font-size: calc(9.5px * var(--book-scale, 1));
  font-weight: 600;
  letter-spacing: .02em;
  line-height: 1.4;
  white-space: nowrap;
}
.cover-refresh {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 3;
  width: 24px;
  height: 24px;
  border-radius: var(--r-full);
  border: 0;
  padding: 0;
  background: var(--bg-surface);
  color: var(--text-2);
  box-shadow: var(--shadow-1);
  display: grid;
  place-items: center;
  opacity: 0;
  transform: translateY(-2px);
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.book-card:hover .cover-refresh,
.cover-refresh:focus-visible { opacity: 1; transform: none; }
.book-card:hover .badge-online { opacity: 0; }

/* hover 底部操作条：渐变遮罩上浮出「继续阅读 / ⋯」（复用既有类名 read-btn / hover-more） */
.hover-actions {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 34px 8px 9px;
  border-radius: 0 0 12px 12px;
  background: linear-gradient(180deg, rgba(10, 16, 14, 0), rgba(10, 16, 14, .68));
  opacity: 0;
  transform: translateY(8px);
  pointer-events: none;
  transition: opacity .28s var(--ease-out, cubic-bezier(.22, .7, .2, 1)), transform .38s var(--spring, cubic-bezier(.22, 1.28, .36, 1));
}
.book-card:hover .hover-actions,
.book-card:focus-within .hover-actions { opacity: 1; transform: none; pointer-events: auto; }
.read-btn {
  height: 27px;
  padding: 0 12px;
  border: 0;
  border-radius: 99px;
  background: rgba(255, 255, 255, .94);
  color: #0b5a4d;
  font-size: 11.5px;
  font-weight: 650;
  white-space: nowrap;
  box-shadow: 0 4px 10px rgba(0, 0, 0, .25);
  cursor: pointer;
  transition: transform .2s var(--spring, cubic-bezier(.22, 1.28, .36, 1)), background .2s;
}
.read-btn:hover { background: #fff; }
.read-btn:active { transform: scale(.94); }
.hover-more {
  width: 27px;
  height: 27px;
  flex: none;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, .22);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  color: #fff;
  display: grid;
  place-items: center;
  padding: 0;
  cursor: pointer;
  transition: background .2s;
}
.hover-more:hover { background: rgba(255, 255, 255, .34); }

.select-box {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 5;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  display: grid;
  place-items: center;
  cursor: pointer;
}
.select-box input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.select-box :deep(.moyu-icon) { color: var(--brand); opacity: 0; }
.select-box:has(input:checked) { background: var(--brand); border-color: var(--brand); }
.select-box:has(input:checked) :deep(.moyu-icon) { opacity: 1; color: var(--text-on-brand); }

/* 书卡信息：一行书名 + 一行小字，无重复 */
.card-meta { padding: calc(10px * var(--book-scale, 1)) 3px 0; min-width: 0; }
.book-title {
  margin: 0 0 3px;
  font-family: var(--font-serif);
  font-size: calc(14px * var(--book-scale, 1));
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: .01em;
  color: var(--text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-sub {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--book-scale, 1));
  font-size: calc(11px * var(--book-scale, 1));
  color: var(--text-3);
  min-width: 0;
}
.book-sub .author { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.book-sub .sep { color: var(--text-4); }
.book-sub .pct { font-family: var(--font-mono); font-size: calc(10px * var(--book-scale, 1)); color: var(--text-3); flex: none; }
/* 网格视图的「更新 +N 章」只在封面徽标显示；列表视图改用 book-sub 里的 update-chip */
.book-sub .update-chip { display: none; }
.progress-track { height: 3px; border-radius: 99px; background: var(--paper-200); margin-top: calc(8px * var(--book-scale, 1)); overflow: hidden; }
.progress-track i { display: block; height: 100%; background: linear-gradient(90deg, var(--jade-400), var(--jade-600)); border-radius: 99px; }

/* 列表视图专属列（grid 显示时隐藏） */
.cat-pill { display: none; }
.list-progress,
.list-last,
.row-actions { display: none; }

/* ---------- 列表视图：右侧填满（保持既有 5 列行布局不变） ---------- */
.book-card.is-list {
  display: grid;
  grid-template-columns: 50px minmax(150px, 1fr) minmax(140px, .75fr) minmax(92px, .45fr) auto;
  gap: 16px;
  align-items: center;
  padding: 10px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-md);
  transition: border-color var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1)), box-shadow var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.book-card.is-list:hover { transform: none; border-color: var(--brand-line); box-shadow: var(--shadow-1); }
.book-card.is-list .cover { width: 50px; border-radius: 7px; box-shadow: none; }
.book-card.is-list .cover::before { inset: 5px; border-radius: 3px; }
.book-card.is-list .cover::after { display: none; }
.book-card.is-list .cover-inner { padding: 9px 6px; }
.book-card.is-list .cover-title { font-size: 8px; letter-spacing: 0; line-height: 1.2; }
.book-card.is-list .cover-foot,
.book-card.is-list .cover-seal,
.book-card.is-list .badge-online,
.book-card.is-list .update-badge,
.book-card.is-list .cover-refresh { display: none; }
.book-card.is-list .hover-actions { display: none; }
.book-card.is-list .card-meta { padding: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-width: 0; }
.book-card.is-list .book-title { margin: 0; max-width: 100%; font-size: 14px; }
.book-card.is-list .book-sub { flex: none; max-width: 100%; }
.book-card.is-list .book-sub .pct { display: none; }
.book-card.is-list .book-sub .update-chip {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
}
.book-card.is-list .card-meta .progress-track { display: none; }
.book-card.is-list .cat-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 5px;
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: 10px;
  flex: none;
}
.book-card.is-list .list-progress { display: block; min-width: 0; }
.lp-top { display: flex; align-items: baseline; gap: 7px; font-size: 11px; color: var(--text-3); min-width: 0; }
.lp-top b { font: 600 12px var(--font-mono); color: var(--text-1); flex: none; }
.lp-top span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.list-progress .progress-track { width: 100%; margin-top: 7px; }
.book-card.is-list .list-last { display: block; padding-left: 14px; border-left: 1px solid var(--border-subtle); min-width: 0; }
.ll-label { display: block; font-size: 10px; color: var(--text-4); margin-bottom: 3px; }
.ll-value { display: block; font-size: 11.5px; color: var(--text-2); white-space: nowrap; }
.book-card.is-list .row-actions { display: flex; align-items: center; gap: 7px; }
.row-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid var(--brand-line);
  border-radius: 9px;
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
  transition: all var(--dur-2, 180ms) var(--ease-out, cubic-bezier(.22, .7, .2, 1));
}
.row-action:hover { border-color: var(--brand); background: var(--jade-100); }
.row-more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--border-default);
  border-radius: 9px;
  background: var(--bg-surface);
  color: var(--text-3);
  cursor: pointer;
}
.row-more:hover { border-color: var(--brand-line); background: var(--brand-soft); color: var(--brand-ink); }
.book-card.is-list .select-box { top: 8px; left: 8px; width: 18px; height: 18px; }

/* 书卡「更多」浮层菜单 */
.card-menu {
  position: absolute;
  right: 8px;
  top: 44px;
  z-index: 20;
  min-width: 150px;
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-fuyu-md, 14px);
  box-shadow: var(--shadow-3);
}
.book-card.is-list .card-menu { top: calc(100% - 4px); }
.card-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  border-radius: var(--r-sm);
  padding: 8px 9px;
  background: transparent;
  font-size: 12px;
  text-align: left;
  color: var(--text-2);
  cursor: pointer;
}
.card-menu button:hover { background: var(--brand-soft); color: var(--brand-ink); }

@media (max-width: 760px) {
  .cover-inner { padding: 26px 16px 18px 24px; }
  .cover .spine { width: 10px; }
  .cover::before { inset: 8px 8px 8px 16px; }
  .cover::after { top: 14px; left: 22px; width: 28px; height: 28px; }
}
@media (max-width: 460px) {
  .cover-inner { padding: 21px 14px 14px; }
  .cover-title { font-size: var(--cover-size-mobile, var(--cover-size, 25px)); }
  .cover-foot { font-size: 8px; }
  .cover-seal { width: 18px; height: 18px; font-size: 10px; }
  .book-title { font-size: 13.5px; }
  .book-sub { font-size: 10px; }
  .hover-actions { padding: 28px 7px 7px; }
  .read-btn { height: 25px; font-size: 10.5px; }
  .hover-more { width: 25px; height: 25px; }
  .book-card.is-list { grid-template-columns: 42px minmax(0, 1fr) minmax(84px, .6fr) auto; gap: 10px; padding: 9px 10px; }
  .book-card.is-list .cover { width: 42px; }
  .book-card.is-list .list-last { display: none; }
  .book-card.is-list .list-progress .progress-track { margin-top: 5px; }
  .book-card.is-list .row-more { display: none; }
  .book-card.is-list .row-action { padding: 0 9px; font-size: 11px; }
}
@media (hover: none) {
  .hover-actions { opacity: 1; transform: none; pointer-events: auto; }
  .cover-refresh { opacity: 1; transform: none; }
}
</style>
