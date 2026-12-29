<template>
  <div v-if="data?.profileVersion === 'competencies-v2'" class="my-3 space-y-3 text-sm">
    <section v-for="{ label, profile } in panels" :key="label" class="rounded-xl border border-slate-400/25 p-3">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <strong>{{ label }} {{ tr('能力评价','Competencies') }}</strong>
        <span v-if="!classOnly" class="text-xs">{{ tr('学业成绩（单列）','Academic grade (separate)') }} {{ value(profile.academicGrade) }}</span>
      </div>
      <div v-if="!classOnly" class="my-2 flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
        <span>{{ tr('正式五维分','Official') }} <b>{{ value(profile.studentComposite) }}</b></span>
        <span v-if="profile.studentComposite == null">{{ tr('阶段均分','Provisional') }} {{ value(profile.provisionalComposite) }}</span>
        <span>{{ tr('权重覆盖','Weight coverage') }} {{ profile.coverage ?? 0 }}%</span>
      </div>
      <div class="grid grid-cols-2 gap-2 md:grid-cols-5">
        <div v-for="(code,i) in data.dimensionCodes" :key="code" class="rounded-lg bg-slate-400/10 p-2">
          <div class="text-xs">{{ t('shared.radarLegend.dimensions.' + code + '.title') }}</div>
          <div v-if="!classOnly" class="text-base font-medium tabular-nums">{{ value(profile.studentScores?.[i]) }}</div>
          <div v-if="profile.classAvgScores" class="text-xs">
            {{ tr('班均','Class') }} {{ value(profile.classAvgScores[i]) }} · n={{ profile.dimensionCounts?.[i] ?? 0 }}
          </div>
        </div>
      </div>
      <p v-if="!classOnly && profile.studentScores?.[4] == null" class="mt-2 text-xs leading-5">
        {{ tr('AI 素养未测，不扣分。需至少两次作业覆盖全部五个子项。','AI literacy is unassessed. All five items across two or more tasks are required. Missing scores carry no penalty.') }}
        {{ tr('已确认作业','Reviewed tasks') }} {{ profile.literacy?.tasks ?? 0 }} ·
        {{ tr('子项','Items') }} {{ profile.literacy?.covered?.join(', ') || '—' }}
      </p>
      <p v-if="profile.enrolledStudents != null" class="mt-1 text-xs">
        {{ tr('班级正式均分','Class official mean') }} {{ value(profile.classComposite) }}
        ({{ profile.assessedStudents }}/{{ profile.enrolledStudents }}) ·
        {{ tr('班级学业均分','Class academic mean') }} {{ value(profile.classAcademicGrade) }}
      </p>
    </section>
    <p v-if="incomplete" class="text-xs">{{ tr('缺项用“未测”表示。仅为数据完整的系列绘制雷达图。','Incomplete series are shown as values only.') }}</p>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
const props = defineProps<{ data: any; classOnly?: boolean }>()
const { t, locale } = useI18n()
const tr = (zh: string, en: string) => locale.value.startsWith('zh') ? zh : en
const value = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? String(n) : tr('未测','N/A')
const panels = computed(() => props.data?.seriesA
  ? [{ label: 'A', profile: props.data.seriesA }, { label: 'B', profile: props.data.seriesB }]
  : [{ label: '', profile: props.data }])
const incomplete = computed(() => panels.value.some(({profile}) =>
  [props.classOnly ? null : profile?.studentScores, profile?.classAvgScores].some(arr => arr?.some((v: unknown) => v == null))))
</script>
