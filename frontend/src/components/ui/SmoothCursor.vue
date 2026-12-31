<template>
  <div class="pointer-events-none fixed inset-0 z-50">
    <div ref="wrapRef" class="smooth-cursor-wrap">
      <component :is="cursorComponent" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch, shallowRef } from 'vue'
import DefaultCursor from '@/components/ui/DefaultCursor.vue'

type SpringConfig = {
  damping: number
  stiffness: number
  mass: number
  restDelta: number
}

const props = withDefaults(defineProps<{
  cursor?: any
  springConfig?: SpringConfig
}>(), {
  cursor: undefined,
  springConfig: () => ({ damping: 45, stiffness: 400, mass: 1, restDelta: 0.001 }),
})

const wrapRef = ref<HTMLDivElement | null>(null)
const cursorComponent = shallowRef<any>(props.cursor || DefaultCursor)

const maxStepSeconds = 0.032
let rafId: number | null = null
let painted = false
let targetX = 0
let targetY = 0

let x = 0
let y = 0
let vx = 0
let vy = 0

let lastTs = 0

function wake() {
  if (rafId !== null || !wrapRef.value) return
  // Resume from this rendering interval, not the full time spent asleep.
  const t = document.timeline?.currentTime
  lastTs = typeof t === 'number' ? t : performance.now()
  rafId = requestAnimationFrame(step)
}

function onMove(e: MouseEvent) {
  if (targetX === e.clientX && targetY === e.clientY) return
  targetX = e.clientX
  targetY = e.clientY
  wake()
}

// If the longest allowed step rounds back to the same number, every shorter
// positive step does too. A small nonzero velocity alone is not enough:
// its angle can still change after the position looks stationary.
function fixedForMaxStep(value: number, rate: number) {
  return Object.is(value + rate * maxStepSeconds, value)
}

function step(ts: number) {
  const dt = Math.min(maxStepSeconds, (ts - lastTs) / 1000 || 0.016)
  lastTs = ts
  const { damping, stiffness, mass, restDelta } = props.springConfig!

  const k = stiffness
  const c = damping
  const m = mass

  const dx = x - targetX
  const dy = y - targetY

  const ax = (-k * dx - c * vx) / m
  const ay = (-k * dy - c * vy) / m

  const x0 = x, y0 = y, vx0 = vx, vy0 = vy
  vx += ax * dt
  vy += ay * dt
  x += vx * dt
  y += vy * dt

  const unchanged = Object.is(x, x0) && Object.is(y, y0) && Object.is(vx, vx0) && Object.is(vy, vy0)
  if (wrapRef.value && (!painted || !unchanged)) {
    const angle = Math.atan2(vy, vx)
    wrapRef.value.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${angle}rad)`
    painted = true
  }

  const atRest = Math.abs(dx) < restDelta && Math.abs(dy) < restDelta && Math.abs(vx) < restDelta && Math.abs(vy) < restDelta
  if (unchanged && atRest && fixedForMaxStep(x, vx) && fixedForMaxStep(y, vy)
      && fixedForMaxStep(vx, ax) && fixedForMaxStep(vy, ay)) {
    rafId = null
  } else {
    rafId = requestAnimationFrame(step)
  }
}

watch(() => props.springConfig, wake, { deep: true })

onMounted(() => {
  document.documentElement.classList.add('cursor-none')
  window.addEventListener('mousemove', onMove, { passive: true })
  rafId = requestAnimationFrame((t) => { lastTs = t; step(t) })
})

onUnmounted(() => {
  document.documentElement.classList.remove('cursor-none')
  window.removeEventListener('mousemove', onMove)
  if (rafId !== null) cancelAnimationFrame(rafId)
})

watch(() => props.cursor, (c) => {
  cursorComponent.value = c || DefaultCursor
})

// always use default if not provided
watch(() => props.cursor, (c) => { cursorComponent.value = c || DefaultCursor }, { immediate: true })
</script>

<style scoped>
.smooth-cursor-wrap { position: fixed; left: 0; top: 0; will-change: transform; transform-origin: 0 0; }
</style>


