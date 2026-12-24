<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'
import { getStats, type StatsSummary } from '../../stats'

const emit = defineEmits<{ (e: 'close'): void }>()

const range = ref<7 | 30>(7)
const summary = ref<StatsSummary | null>(null)

function load(): void {
  summary.value = getStats(range.value)
}

function setRange(n: 7 | 30): void {
  if (range.value === n) return
  range.value = n
  load()
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => {
  load()
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

function maxMinutes(): number {
  return Math.max(1, ...(summary.value?.series.map((s) => s.minutes) ?? [0]))
}

function barHeight(minutes: number): string {
  if (minutes <= 0) return '0%'
  return `${Math.max(4, Math.round((minutes / maxMinutes()) * 100))}%`
}

function dayLabel(isToday: boolean, weekday: string, date: string): string {
  if (isToday) return '今天'
  return range.value > 7 ? date.slice(5) : weekday
}

function charNum(n: number): string {
  return n >= 10000 ? (n / 10000).toFixed(1) : String(n)
}

function charUnit(n: number): string {
  return n >= 10000 ? '万字' : '字'
}

/** 占比文案：分母为 0（percent === null）时显示「—」，不硬凑 100%。 */
function percentText(percent: number | null): string {
  return percent === null ? '—' : `占 ${percent}%`
}

function percentWidth(percent: number | null): string {
  return `${percent ?? 0}%`
}

/** 图表是否有可画的柱子（有字无时长时显示空状态提示，而不是一片空白）。 */
function chartHasData(): boolean {
  return !!summary.value && summary.value.totalMs > 0
}
</script>

<template>
  <div class="mask" @mousedown.self="emit('close')">
    <section class="dialog" role="dialog" aria-modal="true" aria-label="阅读统计">
      <header class="head">
        <span class="head-icon" aria-hidden="true">
          <Icon name="i-chart" :size="18" />
        </span>
        <div class="head-text">
          <h2>阅读统计</h2>
          <p>每日阅读时长 / 字数 · 连续天数 · 书籍排行</p>
        </div>
        <div class="seg-ctl" role="group" aria-label="统计周期">
          <button type="button" :class="{ active: range === 7 }" :aria-pressed="range === 7" @click="setRange(7)">近 7 天</button>
          <button type="button" :class="{ active: range === 30 }" :aria-pressed="range === 30" @click="setRange(30)">近 30 天</button>
        </div>
        <button class="icon-btn" type="button" aria-label="关闭阅读统计" @click="emit('close')">
          <Icon name="i-close" :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="summary" class="body">
        <template v-if="summary.hasData">
        <div class="statcards">
          <article class="statcard">
            <div class="stat-top">
              <span class="lbl">今日阅读</span>
              <span class="stat-ico" aria-hidden="true"><Icon name="i-clock" :size="16" /></span>
            </div>
            <div class="num">{{ summary.todayMinutes }}<small>分钟</small></div>
          </article>

          <article class="statcard">
            <div class="stat-top">
              <span class="lbl">近 {{ range }} 天</span>
              <span class="stat-ico" aria-hidden="true"><Icon name="i-chart" :size="16" /></span>
            </div>
            <div class="num">{{ summary.weekHours }}<small>小时</small></div>
          </article>

          <article class="statcard">
            <div class="stat-top">
              <span class="lbl">连续天数</span>
              <span class="stat-ico" aria-hidden="true"><Icon name="i-flame" :size="16" /></span>
            </div>
            <div class="num">{{ summary.streakDays }}<small>天</small></div>
          </article>

          <article class="statcard">
            <div class="stat-top">
              <span class="lbl">已读字数</span>
              <span class="stat-ico" aria-hidden="true"><Icon name="i-file" :size="16" /></span>
            </div>
            <div class="num">{{ charNum(summary.totalChars) }}<small>{{ charUnit(summary.totalChars) }}</small></div>
          </article>
        </div>

        <div class="stats-grid">
          <section class="panel-card">
            <div class="pc-head">
              <h4>每日阅读时长</h4>
              <span class="pc-sub">单位：分钟</span>
            </div>
            <div v-if="chartHasData()" class="chart">
              <div class="bars" :class="{ many: summary.series.length > 10 }">
                <div
                  v-for="it in summary.series"
                  :key="it.date"
                  class="barcol"
                  :class="{ today: it.isToday }"
                  :title="`${it.date} · ${it.minutes} 分钟`"
                >
                  <span class="barval">{{ it.minutes > 0 ? it.minutes : '' }}</span>
                  <span class="barwrap"><span class="bar" :style="{ height: barHeight(it.minutes) }"></span></span>
                  <span class="barlab">{{ dayLabel(it.isToday, it.weekday, it.date) }}</span>
                </div>
              </div>
            </div>
            <div v-else class="chart-empty">
              <Icon name="i-chart" :size="22" aria-hidden="true" />
              <p>这段时间还没有时长记录。多读一会儿，这里会按天画出柱状图。</p>
            </div>
          </section>

          <section class="panel-card">
            <div class="pc-head">
              <h4>书籍排行</h4>
              <span class="pc-sub">按阅读时长</span>
            </div>
            <ol v-if="summary.topBooks.length" class="rank-list">
              <li v-for="(b, i) in summary.topBooks" :key="b.id" class="rank-item">
                <span class="rank-no" :class="{ top: i === 0 }">{{ i + 1 }}</span>
                <span class="rank-main">
                  <span class="rank-title" :title="b.name">{{ b.name }}</span>
                  <span class="rank-sub">{{ percentText(b.percent) }}</span>
                  <span class="rank-bar"><i :style="{ width: percentWidth(b.percent) }"></i></span>
                </span>
                <span class="rank-time">{{ b.minutes }} 分钟</span>
              </li>
            </ol>
            <div v-else class="empty">还没有书籍排行，去读一会儿书吧</div>
          </section>
        </div>
        </template>

        <div v-else class="empty-state">
          <span class="es-ico" aria-hidden="true"><Icon name="i-chart" :size="26" /></span>
          <h3>还没有阅读数据</h3>
          <p>去读一本书，这里就有数据了。</p>
          <button class="btn primary" type="button" @click="emit('close')">去书架挑一本书</button>
        </div>
      </div>
      <div v-else class="empty">正在加载…</div>

      <footer class="foot">
        <span class="foot-note">只统计阅读器在前台显示时的阅读时长。</span>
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
  width: min(880px, 100%);
  max-height: min(88vh, 760px);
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
.head h2 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: var(--fs-xl);
  line-height: var(--lh-tight);
}
.head p { margin: 4px 0 0; font-size: var(--fs-xs); color: var(--text-3); }

.seg-ctl {
  display: inline-flex;
  flex: none;
  background: var(--bg-sunken);
  border-radius: 12px;
  padding: 3px;
}
.seg-ctl button {
  border: 0;
  background: transparent;
  border-radius: 9px;
  padding: 5px 12px;
  font-size: var(--fs-xs);
  color: var(--text-3);
  transition: all var(--dur-2) var(--ease-out);
}
.seg-ctl button.active {
  background: var(--bg-surface);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: var(--shadow-1);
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

.body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px 18px;
}

.statcards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 14px;
}
.statcard {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  padding: 14px 16px 13px;
  box-shadow: var(--shadow-1);
  min-width: 0;
}
.stat-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lbl { font-size: var(--fs-xs); color: var(--text-3); font-weight: 500; }
.stat-ico {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: var(--brand-soft);
  color: var(--brand-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.statcard .num {
  font-family: var(--font-serif);
  font-size: var(--fs-3xl);
  font-weight: 700;
  color: var(--text-1);
  line-height: 1.2;
  margin-top: 6px;
  letter-spacing: var(--ls-tight);
  font-variant-numeric: tabular-nums;
}
.statcard .num small {
  font-family: var(--font-sans);
  font-size: var(--fs-xs);
  font-weight: 500;
  margin-left: 4px;
  color: var(--text-3);
}
.statcard .delta { font-size: var(--fs-2xs); color: var(--text-3); margin-top: 4px; }

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 300px;
  padding: 34px 20px;
  text-align: center;
}
.es-ico {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  border: 1px solid var(--brand-line);
  background: var(--brand-soft);
  color: var(--brand-ink);
  margin-bottom: 4px;
}
.empty-state h3 { margin: 0; font-size: var(--fs-lg); color: var(--text-1); }
.empty-state p { margin: 0 0 8px; font-size: var(--fs-sm); color: var(--text-3); }

.chart-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 180px;
  padding: 16px;
  border: 1px dashed var(--border-default);
  border-radius: var(--r-md);
  color: var(--text-3);
  font-size: var(--fs-xs);
}
.chart-empty p { margin: 0; }

.stats-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  gap: 14px;
}
.panel-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-xl);
  padding: 16px 18px 14px;
  box-shadow: var(--shadow-1);
  min-width: 0;
}
.pc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.pc-head h4 {
  margin: 0;
  font-size: var(--fs-base);
  font-weight: 700;
  font-family: var(--font-serif);
  color: var(--text-1);
}
.pc-sub { font-size: var(--fs-2xs); color: var(--text-3); }

.chart { position: relative; }
.bars {
  display: flex;
  align-items: stretch;
  gap: 12px;
  height: 180px;
  padding: 0 2px;
}
.bars.many { gap: 3px; }
.barcol { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; height: 100%; }
.barval {
  height: 18px;
  line-height: 18px;
  font-size: var(--fs-2xs);
  color: var(--text-3);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.barwrap { flex: 1; width: 100%; display: flex; align-items: flex-end; justify-content: center; min-height: 0; }
.bar {
  width: 54%;
  max-width: 38px;
  min-height: 0;
  border-radius: 8px 8px 3px 3px;
  background: linear-gradient(180deg, var(--jade-400), var(--brand));
  transition: height var(--dur-3) var(--ease-out);
}
.bar:hover { filter: brightness(1.08); }
.barcol.today .bar { background: linear-gradient(180deg, var(--jade-800), var(--jade-900)); }
.barlab {
  height: 24px;
  line-height: 24px;
  font-size: var(--fs-2xs);
  color: var(--text-3);
  white-space: nowrap;
}
.bars.many .barlab { font-size: 9px; }
.barcol.today .barlab { color: var(--brand-ink); font-weight: 700; }

.rank-list { list-style: none; display: flex; flex-direction: column; gap: 14px; margin: 0; padding: 4px 0 0; }
.rank-item { display: flex; align-items: center; gap: 11px; }
.rank-no {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  background: var(--bg-sunken);
  color: var(--text-3);
  font-family: var(--font-mono);
  font-size: var(--fs-2xs);
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.rank-no.top { background: var(--brand); color: #fff; }
.rank-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.rank-title {
  font-size: var(--fs-sm);
  font-weight: 700;
  font-family: var(--font-serif);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-1);
}
.rank-sub { font-size: var(--fs-2xs); color: var(--text-3); margin: 2px 0 4px; }
.rank-bar { height: 4px; border-radius: var(--r-full); background: var(--bg-sunken); overflow: hidden; }
.rank-bar i { display: block; height: 100%; border-radius: var(--r-full); background: var(--brand); }
.rank-time {
  flex: none;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--brand-ink);
  font-variant-numeric: tabular-nums;
}

.empty { padding: 26px 12px; text-align: center; font-size: var(--fs-xs); color: var(--text-3); }

.foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-inset);
}
.foot-note { flex: 1; font-size: var(--fs-2xs); color: var(--text-4); }

@media (max-width: 760px) {
  .statcards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stats-grid { grid-template-columns: 1fr; }
}
</style>
