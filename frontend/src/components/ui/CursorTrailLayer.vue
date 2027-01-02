<template>
  <div class="pointer-events-none fixed inset-0 z-50">
    <component
      :is="current"
    />
  </div>
</template>

<script lang="ts">
import { defineAsyncComponent } from 'vue'

const FluidCursor = defineAsyncComponent(() => import('./FluidCursor.vue'))
const SmoothCursor = defineAsyncComponent(() => import('./SmoothCursor.vue'))
const TailedCursor = defineAsyncComponent(() => import('./TailedCursor.vue'))
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { useUIStore } from '@/stores/ui'

const ui = useUIStore()

const current = computed(() => {
  if (ui.cursorTrailMode === 'fluid') return FluidCursor
  if (ui.cursorTrailMode === 'smooth') return SmoothCursor
  if (ui.cursorTrailMode === 'tailed') return TailedCursor
  return null
})
</script>

<style scoped>
</style>


