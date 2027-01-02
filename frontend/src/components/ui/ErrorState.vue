<template>
  <div class="rounded-2xl border glass-ultraThin glass-tint-warning p-8 text-center" role="alert">
    <h3 class="text-lg font-semibold leading-snug break-words [text-wrap:balance] text-[var(--color-base-content)]">
      <slot name="title">{{ title }}</slot>
    </h3>
    <p class="mx-auto mt-2 max-w-prose text-sm leading-relaxed break-words [text-wrap:pretty] text-muted">
      <slot name="message">{{ message }}</slot>
    </p>
    <div v-if="$slots.actions || retryLabel" class="mt-4 flex flex-wrap items-center justify-center gap-2">
      <slot name="actions">
        <Button
          v-if="retryLabel"
          type="button"
          variant="primary"
          size="sm"
          @click="$emit('retry')"
        >
          {{ retryLabel }}
        </Button>
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@/components/ui/Button.vue'
withDefaults(defineProps<{
  title?: string
  message?: string
  retryLabel?: string
}>(), {
  title: '',
  message: '',
  retryLabel: ''
})

defineEmits<{
  (e: 'retry'): void
}>()
</script>
