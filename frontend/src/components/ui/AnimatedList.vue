<template>
  <div class="animated-list-container">
    <transition-group
      name="animated-list"
      tag="div"
      class="animated-list"
    >
      <div
        v-for="item in displayItems"
        :key="item.id"
        class="animated-list-item"
      >
        <slot name="item" :item="item" />
      </div>
    </transition-group>
  </div>
  
</template>

<script setup lang="ts" generic="T extends { id: string | number }">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  items: T[]
  delay?: number
  reverse?: boolean
}>(), { delay: 120, reverse: true })

type Id = string | number
const shown = ref(new Set<Id>())
let pending: Id[] = []
let timer: number | undefined

const displayItems = computed(() => {
  const items = props.items.filter(item => shown.value.has(item.id))
  return props.reverse ? items.reverse() : items
})

function stopTimer() {
  if (timer !== undefined) window.clearInterval(timer)
  timer = undefined
}

watch(() => props.items.map(item => item.id), ids => {
  const live = new Set(ids)
  for (const id of shown.value) {
    if (!live.has(id)) shown.value.delete(id)
  }
  // 保留已入场项；只让仍在列表中的新 ID 按原顺序依次入场。
  pending = ids.filter(id => !shown.value.has(id)).reverse()
  if (!pending.length) { stopTimer(); return }
  if (timer !== undefined) return
  timer = window.setInterval(() => {
    const id = pending.pop()
    if (id !== undefined) shown.value.add(id)
    if (!pending.length) stopTimer()
  }, Math.max(16, props.delay))
}, { immediate: true })

onBeforeUnmount(stopTimer)
</script>

<style scoped>
.animated-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.animated-list-item {
  will-change: transform, opacity;
}

/* 进入动画（从右侧滑入并带有轻微弹性） */
.animated-list-enter-active {
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 260ms ease-out;
}
.animated-list-leave-active {
  transition: transform 220ms ease-in, opacity 200ms ease-in;
}
.animated-list-enter-from {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}
.animated-list-enter-to {
  opacity: 1;
  transform: translateY(0) scale(1);
}
.animated-list-leave-from {
  opacity: 1;
  transform: translateY(0) scale(1);
}
.animated-list-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}

/* 移动过渡（顺序变化） */
.animated-list-move {
  transition: transform 260ms ease;
}
</style>


