<script setup lang="ts">
import type { MaskSettings } from '../mask'

const props = defineProps<{ mask?: MaskSettings }>()
</script>

<template>
  <!-- 浮玉 rail 顶部品牌块：图标 + 墨玉 + 小字（搜索 / 更多 / 导入等均不在此处） -->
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
/* 浮玉：品牌区从横贯顶栏改为左侧玻璃 rail 的顶部品牌块（图标 / 墨玉 / 小字纵向叠放） */
.app-header {
  flex: none;
  width: 100%;
  padding: 0 4px;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  z-index: 1;
}

.brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 100%;
  min-width: 0;
  font-family: var(--font-serif);
  font-weight: 600;
  font-size: 13px;
  letter-spacing: .12em;
  color: var(--text-1);
  text-align: center;
}

.brand-mark {
  width: 38px;
  height: 38px;
  border-radius: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: linear-gradient(150deg, #1c9a83, #0a5c50);
  color: #fff;
  font-size: 16px;
  box-shadow: 0 10px 18px -8px rgba(15, 123, 104, .7), inset 0 1px 0 rgba(255, 255, 255, .4);
}
html[data-theme="dark"] .brand-mark {
  background: linear-gradient(150deg, #2fb39a, #12655a);
  box-shadow: 0 10px 18px -8px rgba(0, 0, 0, .7), inset 0 1px 0 rgba(255, 255, 255, .2);
}

.brand-mark-img { width: 100%; height: 100%; object-fit: cover; border-radius: 11px; }
.brand-logo { width: 30px; height: 30px; display: block; }
.brand-mark:has(.brand-logo) { background: none; box-shadow: none; }
html[data-theme="dark"] .brand-mark:has(.brand-logo) { background: none; box-shadow: none; }

.brand-name {
  font-family: var(--font-serif);
  font-size: 13px;
  line-height: 1.15;
  letter-spacing: .12em;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 浮玉 rail 宽 78px（窄窗 58px）放不下 8 字小标签：隐藏该 tag，只留「图标 + 墨玉」保持干净；
   模板里仍保留 .brand-tag 节点与 mask 逻辑，不破坏既有测试声明。 */
.brand-tag { display: none; }

/* 窄窗 rail 收成图标宽度：品牌只留标记 + 短名，小字标签隐藏 */
@media (max-width: 860px) {
  .brand-mark { width: 34px; height: 34px; border-radius: 11px; }
  .brand-logo { width: 27px; height: 27px; }
  .brand-name { font-size: 11.5px; letter-spacing: .06em; }
}
</style>
