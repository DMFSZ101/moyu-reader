<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 图标 id：完整 id（i-search / logo-fish）或短名（search） */
    name: string
    /** 宽高（px） */
    size?: number | string
    /** 传入时作为 aria-label 并取消 aria-hidden */
    ariaLabel?: string
  }>(),
  { size: 18 },
)

const iconId = computed(() => {
  const n = (props.name || '').trim()
  if (n === 'logo-fish' || n.startsWith('i-')) return n
  return n ? `i-${n}` : n
})

const viewBox = computed(() => (iconId.value === 'logo-fish' ? '0 0 48 48' : '0 0 24 24'))
</script>

<template>
  <svg
    class="moyu-icon"
    :width="size"
    :height="size"
    :viewBox="viewBox"
    :aria-hidden="ariaLabel ? undefined : 'true'"
    :aria-label="ariaLabel"
    :role="ariaLabel ? 'img' : undefined"
    focusable="false"
  >
    <use :href="`#${iconId}`" />
  </svg>
</template>

<style scoped>
.moyu-icon {
  display: inline-block;
  flex: none;
  vertical-align: -0.15em;
}
</style>
