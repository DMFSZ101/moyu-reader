<script setup lang="ts">
import Icon from './Icon.vue'
import ImportButton from './ImportButton.vue'

defineEmits<{
  (e: 'imported'): void
  (e: 'search'): void
}>()
</script>

<template>
  <section class="empty-state" aria-label="书架还是空的">
    <div class="empty-art" aria-hidden="true">
      <Icon name="i-book" :size="44" />
    </div>
    <h2>书架还是空的</h2>
    <p>点击「导入书籍」或「在线搜书」添加第一本书。</p>
    <div class="empty-actions">
      <ImportButton class="btn primary" @imported="$emit('imported')">
        <Icon name="i-plus" :size="16" aria-hidden="true" />导入书籍
      </ImportButton>
      <button class="btn" type="button" @click="$emit('search')">
        <Icon name="i-globe" :size="16" aria-hidden="true" />在线搜书
      </button>
    </div>
  </section>
</template>

<style scoped>
/* 浮玉外壳：空态在 .view-shelf（rail + topbar 之下）里垂直居中，外层留白随视口高度收敛 */
.empty-state {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: clamp(32px, 8vh, 80px) 16px;
  color: var(--text-3);
  font-size: 13px;
  text-align: center;
}

.empty-art {
  width: 76px;
  height: 76px;
  border-radius: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--brand-soft);
  border: 1px solid var(--brand-line);
  color: var(--brand-ink);
  margin-bottom: 6px;
}

.empty-state h2 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: var(--fs-2xl);
  font-weight: 700;
  letter-spacing: .01em;
  color: var(--text-1);
}

.empty-state p { margin: 0; line-height: 1.7; }

.empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
}
</style>
