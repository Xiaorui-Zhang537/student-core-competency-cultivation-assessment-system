<template>
  <card padding="sm" tint="secondary">
    <h4 class="font-semibold mb-2">{{ t('teacher.aiGrading.render.overall') }}</h4>
    <div>
      <div class="text-sm mb-2 flex items-center gap-3" v-if="overall?.final_score != null">
        <span>{{ t('teacher.aiGrading.render.final_score') }}: {{ score }}</span>
          <div class="h-2 w-64 rounded-md overflow-hidden border border-gray-300/70 dark:border-white/10 bg-gray-200/60 dark:bg-white/10 shadow-inner">
            <div class="h-full" data-gradient="overall" :style="{ width: ((Number(score)*20) || 0) + '%' }"></div>
          </div>
      </div>
      <div class="space-y-2 mb-2" v-if="bars">
        <div class="text-sm font-medium">{{ t('teacher.aiGrading.render.dimension_averages') }}</div>
        <div v-for="row in bars" :key="row.key" class="flex items-center gap-3">
          <div class="w-40 text-xs text-gray-700 dark:text-gray-300">{{ row.label }}: {{ row.value }}</div>
         <div class="h-2 flex-1 rounded-md overflow-hidden border border-gray-300/70 dark:border-white/10 bg-gray-200/60 dark:bg-white/10 shadow-inner">
           <div class="h-full" :data-gradient="dimGradient(row.key)" :style="{ width: ((row.value*20) || 0) + '%' }"></div>
         </div>
        </div>
      </div>
      <div class="text-sm whitespace-pre-wrap">{{ t('teacher.aiGrading.render.holistic_feedback') }}: {{ overall?.holistic_feedback || (t('common.empty') || '无内容') }}</div>
    </div>
  </card>
  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
    <card padding="sm" tint="warning" v-if="report?.moral_reasoning">
    <h4 class="font-semibold mb-2">{{ t('teacher.aiGrading.render.moral_reasoning') }}</h4>
     <div v-html="renderCriterion(report.moral_reasoning, 'dimension_moral')"></div>
    </card>
    <card padding="sm" tint="accent" v-if="report?.attitude_development">
    <h4 class="font-semibold mb-2">{{ t('teacher.aiGrading.render.attitude_development') }}</h4>
     <div v-html="renderCriterion(report.attitude_development, 'dimension_attitude')"></div>
    </card>
    <card padding="sm" tint="info" v-if="report?.ability_growth">
    <h4 class="font-semibold mb-2">{{ t('teacher.aiGrading.render.ability_growth') }}</h4>
     <div v-html="renderCriterion(report.ability_growth, 'dimension_ability')"></div>
    </card>
    <card padding="sm" tint="success" v-if="report?.strategy_optimization">
    <h4 class="font-semibold mb-2">{{ t('teacher.aiGrading.render.strategy_optimization') }}</h4>
     <div v-html="renderCriterion(report.strategy_optimization, 'dimension_strategy')"></div>
    </card>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Card from '@/components/ui/Card.vue'
import { useLocale } from '@/i18n/useLocale'

const props = defineProps<{ report: any; overall: any }>()
const { t } = useLocale()
const score = computed(() => {
  const n = Number(props.overall?.final_score)
  return Number.isFinite(n) ? n : 0
})
const bars = computed(() => {
  try {
    const dm = props.overall?.dimension_averages
    if (!dm) return null
    return [
      { key: 'moral_reasoning', label: t('teacher.aiGrading.render.moral_reasoning') as string, value: Number(dm.moral_reasoning ?? 0) },
      { key: 'attitude', label: t('teacher.aiGrading.render.attitude_development') as string, value: Number(dm.attitude ?? 0) },
      { key: 'ability', label: t('teacher.aiGrading.render.ability_growth') as string, value: Number(dm.ability ?? 0) },
      { key: 'strategy', label: t('teacher.aiGrading.render.strategy_optimization') as string, value: Number(dm.strategy ?? 0) }
    ]
  } catch { return null }
})

function renderCriterion(block: any, barKind?: 'dimension' | 'dimension_moral' | 'dimension_attitude' | 'dimension_ability' | 'dimension_strategy') {
  try {
    const sections: string[] = []
    for (const [k, v] of Object.entries(block || {})) {
      const sec = v as any
      const score = sec?.score
      const ev = Array.isArray(sec?.evidence) ? sec.evidence : []
      const sug = Array.isArray(sec?.suggestions) ? sec.suggestions : []
      const which = barKind || 'dimension'
      const labelInline = (txt: string) =>
        `<span class="inline-flex items-center gap-2 font-semibold mr-1">
          <span class="inline-block w-2 h-2 rounded-full" data-gradient="${which}"></span>
          <span>${escapeHtml(txt)}:</span>
        </span>`
      const labelBlock = (txt: string) =>
        `<div class="mt-2 mb-1 inline-flex items-center gap-2 text-xs font-semibold">
          <span class="inline-block w-2 h-2 rounded-full" data-gradient="${which}"></span>
          <span>${escapeHtml(txt)}</span>
        </div>`
      const bar = typeof score === 'number' ? `<div class=\"h-2 w-40 rounded-md overflow-hidden border border-gray-300/70 dark:border-white/10 bg-gray-200/60 dark:bg-white/10 shadow-inner\"><div class=\"h-full\" data-gradient=\"${which}\" style=\"width:${score*20}%\"></div></div>` : ''
      const firstReasoning = (ev.find((e: any) => e && String(e.reasoning || '').trim()) || {}).reasoning || ''
      const firstConclusion = (ev.find((e: any) => e && String(e.conclusion || '').trim()) || {}).conclusion || ''
      const groupReasoning = String(firstReasoning || (sec?.reasoning || ((sec && !Array.isArray(sec?.evidence) && (sec as any).evidence?.reasoning) || '')) || '')
      const groupConclusion = String(firstConclusion || (sec?.conclusion || ((sec && !Array.isArray(sec?.evidence) && (sec as any).evidence?.conclusion) || '')) || '')
      const evid = ev
        .filter((e: any) => (e && (e.quote || e.explanation)))
        .map((e: any) => `<li class=\"mb-1\">\n            <div class=\"text-xs text-gray-600 dark:text-gray-300\">${e.quote ? '\"'+escapeHtml(e.quote)+'\"' : ''}</div>\n            ${e.explanation?`<div class=\\\"text-[11px] text-gray-500\\\">${escapeHtml(e.explanation)}</div>`:''}\n          </li>`)
        .join('')
      const reasoningBlock = groupReasoning ? `<div class="text-xs mt-1">${labelInline('Reasoning')} ${escapeHtml(groupReasoning)}</div>` : ''
      const conclusionBlock = groupConclusion ? `<div class="text-xs italic text-gray-600 dark:text-gray-300 mt-1"><span class="not-italic">${labelInline('Conclusion')}</span> ${escapeHtml(groupConclusion)}</div>` : ''
      const sugg = sug.map((s: any) => `<li class=\"mb-1 text-xs\">${escapeHtml(String(s))}</li>`).join('')
      sections.push(`<div class="space-y-2"><div class="text-sm font-medium">${escapeHtml(String(k))} ${score!=null?`(${escapeHtml(String(score))}/5)`:''}</div>${bar}<div>${labelBlock('Evidence')}<ul>${evid}</ul>${reasoningBlock}${conclusionBlock}</div><div>${labelBlock('Suggestions')}<ul>${sugg}</ul></div></div>`)
    }
    return sections.join('')
  } catch { return `<pre class=\"text-xs\">${escapeHtml(JSON.stringify(block, null, 2))}</pre>` }
}
// 维度条显示用主题映射（仅显示，不影响导出模板固定皮肤）
function dimGradient(key: string): 'dimension' | 'overall' | 'dimension_moral' | 'dimension_attitude' | 'dimension_ability' | 'dimension_strategy' {
  const k = String(key || '').toLowerCase()
  if (k.includes('moral') || k.includes('stage') || k.includes('argument') || k.includes('foundation')) return 'dimension_moral'
  if (k.includes('attitude') || k.includes('emotion') || k.includes('resilience') || k.includes('flow')) return 'dimension_attitude'
  if (k.includes('ability') || k.includes('bloom') || k.includes('metacognition') || k.includes('transfer')) return 'dimension_ability'
  if (k.includes('strategy') || k.includes('diversity') || k.includes('depth') || k.includes('regulation')) return 'dimension_strategy'
  return 'dimension'
}
function escapeHtml(s: string) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;') }
</script>
