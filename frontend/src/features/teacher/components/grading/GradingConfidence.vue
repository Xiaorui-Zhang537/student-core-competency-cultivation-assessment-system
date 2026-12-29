<template>
  <section v-if="review" class="my-3 rounded-xl border p-3 text-sm" :class="tone" aria-live="polite">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h4 class="font-medium">{{ label('title') }} <strong class="text-xl tabular-nums">{{ review.confidencePercent }}%</strong></h4>
      <span class="font-semibold">{{ label(review.reviewAction) }}</span>
    </div>
    <p class="mt-1 text-xs leading-5">
      {{ label('evidence') }} {{ review.evidenceCount }}/{{ review.itemCount }}
      · {{ label('agreement') }}
      {{ review.agreementCount == null ? label('pending') : review.agreementCount + '/' + review.itemCount }}
    </p>
    <ul v-if="review.reviewReasons.length" class="mt-2 list-disc space-y-1 pl-4 text-xs">
      <li v-for="reason in review.reviewReasons" :key="reason">
        {{ label(reason) }}
        <span v-if="issues(reason).length"> ({{ issues(reason).map(itemCode).join(', ') }})</span>
      </li>
    </ul>
    <details class="mt-2 text-xs leading-5">
      <summary class="cursor-pointer">{{ label('hint') }}</summary>
      <p>{{ label('formula') }}</p>
      <p v-for="run in review.runs" :key="run.index">
        {{ label('sample') }} {{ run.index }} · {{ run.finalScore }}/5 ·
        {{ label('evidence') }} {{ run.evidenceCount }}/{{ review.itemCount }} ·
        {{ label('singleIndex') }} {{ run.confidencePercent }}%
      </p>
    </details>
    <details v-if="usage && Array.isArray(usage.runs)" class="mt-2 text-xs leading-5">
      <summary class="cursor-pointer">
        {{ usage.snapshot }} · {{ label(usage.thinkingRequested ? 'thinking' : 'standard') }} ·
        {{ usage.complete && typeof usage.estimatedCny === 'number'
          ? label('cost') + ' ¥' + usage.estimatedCny.toFixed(6) : label('unknownCost') }}
      </summary>
      <p>{{ label('costHint') }}</p>
      <p v-for="run in usage.runs" :key="run.index">
        {{ label('sample') }} {{ run.index }} · {{ run.elapsedMs }} ms ·
        {{ label('tokens') }} {{ run.inputTokens ?? '—' }} / {{ run.outputTokens ?? '—' }}
        · {{ label('reasoning') }} {{ run.reasoningTokens ?? '—' }}
      </p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

interface Review {
  version: string
  confidencePercent: number
  itemCount: number
  evidenceCount: number
  agreementCount: number | null
  reviewAction: 'MANUAL' | 'RESCORE' | 'ROUTINE'
  reviewReasons: string[]
  missingItems: string[]
  conflictingItems: string[]
  unmatchedItems: string[]
  runs: { index: number; finalScore: number; evidenceCount: number; confidencePercent: number }[]
}
interface Usage {
  snapshot: string
  thinkingRequested: boolean
  estimatedCny?: number
  complete: boolean
  runs: { index: number; inputTokens?: number; outputTokens?: number; reasoningTokens?: number; elapsedMs: number }[]
}
const props = defineProps<{ ensemble?: Review | null; usage?: Usage | null }>()
const { t } = useI18n()
const label = (key: string) => t('teacher.aiGrading.review.' + key)
const review = computed(() => {
  const value = props.ensemble
  return value?.version === 'evidence-agreement-v2' && Number.isFinite(value.confidencePercent)
    && Array.isArray(value.reviewReasons) && Array.isArray(value.runs) ? value : null
})
const tone = computed(() => ({
  MANUAL: 'border-rose-400/50 bg-rose-400/10 text-rose-900 dark:text-rose-100',
  RESCORE: 'border-amber-400/50 bg-amber-400/10 text-amber-950 dark:text-amber-100',
  ROUTINE: 'border-teal-400/50 bg-teal-400/10 text-teal-900 dark:text-teal-100'
})[review.value?.reviewAction ?? 'ROUTINE'])
const codes: Record<string, string> = {
  stage_level: '1A', foundations_balance: '1B', argument_chain: '1C',
  emotional_engagement: '2A', resilience: '2B', focus_flow: '2C',
  blooms_level: '3A', metacognition: '3B', transfer: '3C',
  diversity: '4A', depth: '4B', self_regulation: '4C'
}
const itemCode = (key: string) => codes[key] ?? key
function issues(reason: string): string[] {
  const result = review.value
  if (!result) return []
  return ({ QUOTE: result.unmatchedItems, MISSING: result.missingItems,
    CONFLICT: result.conflictingItems } as Record<string, string[]>)[reason] ?? []
}
</script>
