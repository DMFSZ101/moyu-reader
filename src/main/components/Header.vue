<script setup lang="ts">
import type { MaskSettings } from '../mask'

const props = defineProps<{ mask?: MaskSettings }>()
</script>

<template>
  <!-- v11 顶栏只留品牌：搜索 / 更多 / 导入等全部下移到工具行（Bookshelf 的 tool-panel） -->
  <header class="app-header">
    <div class="brand">
      <span v-if="!(props.mask?.enabled && props.mask?.hideIcon)" class="brand-mark" aria-hidden="true">
        <img v-if="props.mask?.enabled && props.mask?.icon" class="brand-mark-img" :src="props.mask.icon" alt="" />
        <svg v-else class="brand-logo" viewBox="0 0 48 48" aria-hidden="true"><use href="#logo-fish" /></svg>
      </span>
      <span class="brand-name">{{ props.mask?.enabled ? props.mask.brandName : '墨玉' }}</span>
      <small v-if="!props.mask?.enabled" class="brand-tag">工位上的隐秘书房</small>
    </div>
  </header>
</template>

<style scoped>
.app-header {
  flex: none;
  min-height: 56px;
  padding: 0 36px;
  display: flex;
  align-items: center;
  gap: 24px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-head);
  position: relative;
  z-index: 20;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: var(--font-serif);
  font-weight: 600;
  font-size: 19px;
  letter-spacing: .06em;
  white-space: nowrap;
  color: var(--text-1);
  min-width: 0;
}

.brand-mark {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: var(--brand);
  color: var(--text-on-brand);
  font-size: 15px;
  box-shadow: var(--shadow-brand);
}

.brand-mark-img { width: 100%; height: 100%; object-fit: cover; border-radius: 8px; }
.brand-logo { width: 30px; height: 30px; display: block; }
.brand-mark:has(.brand-logo) { background: none; box-shadow: none; }

.brand-name { font-family: var(--font-serif); }

.brand-tag {
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: .02em;
  color: var(--text-3);
  border: 1px solid var(--border-default);
  background: var(--bg-inset);
  border-radius: var(--r-full);
  padding: 3px 7px;
}

@media (max-width: 1000px) {
  .app-header { padding: 0 28px; }
}
@media (max-width: 760px) {
  .app-header { padding: 0 18px; gap: 12px; }
  .brand { font-size: 17px; }
  .brand-mark { width: 32px; height: 32px; border-radius: 9px; }
  .brand-tag { display: none; }
}
@media (max-width: 460px) {
  .app-header { padding: 0 14px; }
}
</style>
