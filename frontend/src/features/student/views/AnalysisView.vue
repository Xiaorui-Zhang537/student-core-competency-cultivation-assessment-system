<template>
  <div class="p-6">
    <page-header :title="t('student.analysis.title')" :subtitle="t('student.analysis.subtitle')" />

    <loading-overlay v-if="summaryState === 'loading'" :text="String(t('student.analysis.loading'))" />

    <div v-else class="space-y-8">
      <!-- 只重试汇总，不重新挂载课程筛选、图表和目标。 -->
      <loading-overlay v-if="summaryState === 'retrying'" :text="t('student.analysis.loading')" />
      <error-state
        v-else-if="summaryState === 'failed'"
        :title="t('student.analysis.summaryUnavailable')"
        :retry-label="t('common.retry')"
        @retry="loadSummary"
      />
      <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 perf-section perf-section--small">
        <start-card :label="t('student.analysis.kpiAvgScore')" :value="formatScore(kpi.avgScore)" tone="blue" :icon="StarIcon" />
        <start-card :label="t('student.analysis.kpiCompletion')" :value="formatPercent(kpi.completionRate)" tone="emerald" :icon="CheckCircleIcon" />
        <start-card :label="t('student.analysis.kpiHours')" :value="String(kpi.studyHours)" tone="violet" :icon="ClockIcon" />
        <start-card :label="t('student.analysis.kpiActiveDays')" :value="String(kpi.activeDays)" tone="amber" :icon="BoltIcon" />
      </div>

      <!-- Controls: 课程选择（仅查看本人参与课程）+ 对比开关 同行显示 -->
      <card padding="md" tint="info" class="mt-2 perf-section perf-section--small">
        <div class="flex items-center flex-wrap gap-3">
          <div class="flex items-center gap-2">
            <span class="whitespace-nowrap text-sm text-gray-700 dark:text-gray-300">{{ t('student.ability.course') || t('teacher.analytics.selectCourse') || '请选择课程' }}</span>
            <glass-popover-select
              v-model="selectedCourseId"
              :options="courseSelectOptions"
              :placeholder="(t('student.ability.selectCourse') as string) || (t('teacher.analytics.selectCourse') as string)"
              size="sm"
              width="280px"
              tint="primary"
              @change="onCourseChange"
            />
          </div>
          <div class="flex items-center gap-2">
            <span class="text-sm text-gray-700 dark:text-gray-300">{{ t('student.ability.compare') || '对比模式' }}</span>
            <glass-switch v-model="compareEnabled" size="sm" />
          </div>
          <div class="flex items-center gap-2" v-if="compareEnabled">
            <span class="whitespace-nowrap text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('teacher.analytics.settings.classAvgLabel') || '班级均值' }}</span>
            <glass-popover-select
              v-model="includeClassAvg"
              :options="[
                { label: (t('teacher.analytics.charts.classAvgBoth') as string) || '班级均值: A与B', value: 'both' },
                { label: (t('teacher.analytics.charts.classAvgA') as string) || '班级均值: 仅A', value: 'A' },
                { label: (t('teacher.analytics.charts.classAvgB') as string) || '班级均值: 仅B', value: 'B' },
                { label: (t('teacher.analytics.charts.classAvgNone') as string) || '班级均值: 关闭', value: 'none' }
              ]"
              size="sm"
              width="160px"
              tint="secondary"
              @change="onCompareParamsChange"
            />
          </div>
          <div class="flex items-center gap-2" v-if="compareEnabled">
            <span class="text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('student.ability.compareSetA') || '集合A' }}</span>
            <div class="ms-compact" style="width: 160px">
              <glass-multi-select v-model="assignmentIdsA" :options="assignmentSelectOptions" :placeholder="t('common.pleaseSelect') as string" tint="accent" />
            </div>
          </div>
          <div class="flex items-center gap-2" v-if="compareEnabled">
            <span class="text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('student.ability.compareSetB') || '集合B' }}</span>
            <div class="ms-compact" style="width: 160px">
              <glass-multi-select v-model="assignmentIdsB" :options="assignmentSelectOptions" :placeholder="t('common.pleaseSelect') as string" tint="accent" />
            </div>
          </div>

          <behavior-range-select
            v-model="behaviorRange"
            mode="student"
            size="sm"
            width="160px"
            tint="secondary"
          />
        </div>
      </card>

      <!-- 能力雷达 + 维度评语（学生本人，左右各占一半） -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 perf-section perf-section--large">
        <card padding="md" tint="primary">
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-lg font-semibold">{{ t('teacher.analytics.charts.radar') }}</h3>
            <div class="flex items-center gap-2">
              <Button size="sm" variant="secondary" class="whitespace-nowrap" @click="exportRadarCsv">
                <document-arrow-down-icon class="w-4 h-4 mr-1" />
                {{ t('common.exportCsv') || '导出CSV' }}
              </Button>
              <Button size="sm" variant="secondary" class="whitespace-nowrap" @click="exportRadarPng">
                <arrow-down-tray-icon class="w-4 h-4 mr-1" />
                {{ t('common.exportPng') || '导出PNG' }}
              </Button>
              <Button size="sm" variant="primary" class="whitespace-nowrap" @click="askAiOnRadar">
                <sparkles-icon class="w-4 h-4 mr-1" />
                {{ t('common.askAi') || '询问AI' }}
              </Button>
            </div>
          </div>
          <div v-if="radarIndicators.length" class="w-full">
            <div class="max-w-[1040px] mx-auto mt-10 md:mt-12 lg:mt-14 pb-2">
              <radar-chart ref="radarRef" :indicators="radarIndicators" :series="radarSeries" height="460px" />
            </div>
          </div>
          <div v-else class="text-sm text-gray-500 text-center">{{ t('teacher.analytics.charts.noRadar') }}</div>
        </card>
        <card padding="md" tint="secondary">
          <h3 class="text-lg font-semibold mb-4">{{ t('student.ability.insights.title') || '维度评语' }}</h3>
          <div v-if="insightsItems.length === 0" class="text-sm text-gray-500">{{ t('student.ability.insights.empty') || '暂无评语' }}</div>
          <div v-else class="space-y-2">
            <div
              v-for="(it, idx) in insightsItems"
              :key="idx"
              class="collapse collapse-plus glass-ultraThin border rounded-xl text-[var(--color-base-content)]"
            >
              <input type="radio" name="student-insights" :checked="idx === 0" />
              <div class="collapse-title font-semibold flex items-center justify-between">
                <span class="text-sm text-[var(--color-base-content)]">{{ localizeDimensionName(it.name) }}</span>
                <span class="text-xs text-[color-mix(in_oklab,var(--color-base-content)_70%,transparent)]">
                  {{ t('teacher.analytics.charts.series.student') }}: {{ (it.scoreA ?? it.score ?? 0).toFixed(1) }}
                  <template v-if="it.delta != null">
                    <span :class="(it.delta ?? 0) >= 0 ? 'text-[var(--color-success-content)]' : 'text-[var(--color-error-content)]'" class="ml-2">
                      Δ {{ (it.delta ?? 0).toFixed(1) }}
                    </span>
                  </template>
                </span>
              </div>
              <div class="collapse-content text-sm">
                <div class="text-[color-mix(in_oklab,var(--color-base-content)_82%,transparent)] whitespace-pre-wrap">{{ it.analysisText || it.analysis }}</div>
                <div class="mt-1 text-[color-mix(in_oklab,var(--color-base-content)_82%,transparent)] whitespace-pre-wrap">{{ it.suggestionText || it.suggestion }}</div>
              </div>
            </div>
          </div>
        </card>
      </div>

      <!-- 维度说明（玻璃样式，与雷达同页显示） -->
      <card v-if="rawRadarDimensions.length" padding="md" tint="info" class="perf-section perf-section--small">
        <ability-radar-legend :dimensions="rawRadarDimensions" />
      </card>

      <div ref="goalsSectionRef" class="perf-section perf-section--medium">
        <card padding="md" tint="accent">
          <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div class="text-lg font-semibold text-gray-900 dark:text-gray-100">{{ t('student.ability.goals.title') }}</div>
              <div class="text-sm text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.subtitle') }}</div>
            </div>
            <div class="flex items-center gap-2">
              <badge :variant="goalStats.active > 0 ? 'info' : 'secondary'" size="sm">
                {{ t('student.ability.goals.status.active') }} {{ goalStats.active }}
              </badge>
              <badge :variant="goalStats.overdue > 0 ? 'warning' : 'secondary'" size="sm">
                {{ t('student.ability.goals.status.overdue') }} {{ goalStats.overdue }}
              </badge>
              <badge :variant="goalStats.achieved > 0 ? 'success' : 'secondary'" size="sm">
                {{ t('student.ability.goals.status.achieved') }} {{ goalStats.achieved }}
              </badge>
              <Button size="sm" variant="primary" icon="plus" @click="openCreateGoalModal">
                {{ t('student.ability.goals.create') }}
              </Button>
            </div>
          </div>

          <div v-if="goalsError" class="mt-4 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>{{ goalsError }}</span>
              <Button size="sm" variant="danger" @click="loadGoals">{{ t('student.ability.goals.retry') }}</Button>
            </div>
          </div>

          <div v-else-if="goalsLoading" class="mt-4 text-sm text-gray-500 dark:text-gray-400">
            {{ t('student.analysis.loading') }}
          </div>

          <div v-else-if="goals.length === 0" class="mt-4 rounded-3xl border border-dashed border-gray-300/80 px-5 py-8 text-center text-sm text-gray-500 dark:border-gray-600/60 dark:text-gray-400">
            {{ t('student.ability.goals.empty') }}
          </div>

          <div v-else class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div
              v-for="goal in goals"
              :key="goal.id"
              class="rounded-3xl border border-white/60 bg-white/60 p-5 shadow-sm backdrop-blur-sm dark:border-white/10 dark:bg-white/5"
            >
              <div class="flex items-start gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <div class="truncate text-base font-semibold text-gray-900 dark:text-gray-100">{{ goal.title }}</div>
                    <badge :variant="goalStatusVariant(goal)" size="sm">
                      {{ goalStatusLabel(goal) }}
                    </badge>
                  </div>
                  <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                    <span>{{ goal.dimensionName || ('#' + goal.dimensionId) }}</span>
                    <span>{{ t('student.ability.goals.priority') }}: {{ goalPriorityLabel(goal.priority) }}</span>
                    <span>{{ t('student.ability.goals.due') }} {{ formatGoalDate(goal.targetDate) }}</span>
                    <span
                      v-if="isGoalOverdue(goal)"
                      class="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-200"
                    >
                      {{ t('student.ability.goals.overdueHint') }}
                    </span>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <Button size="sm" variant="secondary" icon="edit" @click="openEditGoalModal(goal)">
                    {{ t('student.ability.goals.edit') }}
                  </Button>
                  <Button size="sm" variant="danger" icon="delete" @click="removeGoal(goal)">
                    {{ t('common.delete') || '删除' }}
                  </Button>
                </div>
              </div>

              <p v-if="goal.description" class="mt-3 text-sm leading-6 text-gray-600 dark:text-gray-300 whitespace-pre-wrap">{{ goal.description }}</p>

              <div class="mt-4 flex items-end justify-between gap-4">
                <div>
                  <div class="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.progress') }}</div>
                  <div class="mt-1 text-sm font-medium text-gray-900 dark:text-gray-100">
                    {{ goalProgressPercent(goal) }}%
                    <span class="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                      {{ t('student.ability.goals.current') }} {{ formatGoalScore(goal.currentScore) }} / {{ formatGoalScore(goal.targetScore) }}
                    </span>
                  </div>
                </div>
                <div class="text-right text-xs text-gray-500 dark:text-gray-400">
                  <div>ID #{{ goal.id }}</div>
                  <div v-if="goal.achievedAt">{{ t('student.ability.goals.status.achieved') }} {{ formatGoalDate(goal.achievedAt) }}</div>
                  <div v-else-if="isGoalOverdue(goal)">{{ t('student.ability.goals.overdueStatusNote') }}</div>
                </div>
              </div>

              <div class="mt-3 h-2 overflow-hidden rounded-full bg-gray-200/80 dark:bg-gray-700/80">
                <div
                  class="h-2 rounded-full transition-all"
                  :class="goalProgressBarClass(goal)"
                  :style="{ width: `${goalProgressPercent(goal)}%` }"
                />
              </div>
            </div>
          </div>
        </card>
      </div>

      <!-- 行为洞察（阶段二：AI解释与建议，不算分；学生7天仅一次） -->
      <div ref="insightSectionRef" class="perf-section perf-section--medium">
        <behavior-insight-section
          v-if="insightSectionMounted"
          :student-id="String(auth?.user?.id || '')"
          :course-id="selectedCourseId || undefined"
          :range="behaviorRange"
          :allow-student-generate="true"
        />
        <card v-else padding="md" tint="secondary" class="min-h-[160px] flex items-center justify-center">
          <span class="text-sm text-gray-500 dark:text-gray-400">{{ t('student.analysis.loading') }}</span>
        </card>
      </div>

      <!-- 行为证据（阶段一：纯代码聚合，不调用AI，不算分） -->
      <div ref="evidenceSectionRef" class="perf-section perf-section--medium">
        <behavior-evidence-section
          v-if="evidenceSectionMounted"
          :student-id="String(auth?.user?.id || '')"
          :course-id="selectedCourseId || undefined"
          :range="behaviorRange"
        />
        <card v-else padding="md" tint="secondary" class="min-h-[160px] flex items-center justify-center">
          <span class="text-sm text-gray-500 dark:text-gray-400">{{ t('student.analysis.loading') }}</span>
        </card>
      </div>

      <!-- Trends 区域：左侧仪表盘，右侧两张趋势图（去掉完成率） -->
      <div ref="trendsSectionRef" class="grid grid-cols-1 lg:grid-cols-3 gap-6 perf-section perf-section--large">
        <template v-if="trendsSectionMounted">
        <!-- 左：课程平均分仪表盘（动画） + 作业列表 -->
        <card padding="md" tint="accent">
          <div class="w-full max-w-[420px] mx-auto">
            <div class="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2 text-center">{{ t('student.analysis.kpiAvgScore') }}</div>
            <gauge-chart :value="Number(courseAvgScore || 0)" :title="(t('student.analysis.kpiAvgScore') as any)" height="260px" />
          </div>
          <div class="mt-4">
            <div class="flex items-center justify-between mb-2">
              <div class="text-sm font-semibold text-gray-700 dark:text-gray-200">{{ t('student.grades.title') || '我的成绩' }}</div>
              <div class="text-xs text-gray-500 dark:text-gray-400 mr-2">{{ t('student.grades.total') }} ({{ courseAssignments.length }})</div>
            </div>
            <div class="divide-y divide-gray-200 dark:divide-gray-700 rounded-lg border border-gray-100 dark:border-gray-700 overflow-hidden max-h-[260px] overflow-y-auto">
              <Button
                v-for="a in courseAssignments"
                :key="String(a.id)"
                variant="menu"
                class="w-full text-left py-2"
                @click="goAssignment(a)"
              >
                <div class="flex items-center gap-3 w-full pl-4 pr-3">
                  <div class="min-w-0">
                    <div class="truncate text-sm text-gray-900 dark:text-gray-100">{{ a.title || ('#' + a.id) }}</div>
                    <div class="text-xs text-gray-500 truncate" v-if="a.courseTitle">{{ a.courseTitle }}</div>
                  </div>
                  <div class="ml-auto shrink-0 flex items-center gap-2">
                    <div class="h-2 w-24 bg-gray-200 dark:bg-gray-700 rounded overflow-hidden">
                      <div class="h-2" :style="{ width: ((typeof a.score === 'number' ? Number(a.score) : 0)) + '%', backgroundColor: assignmentProgressColor }"></div>
                    </div>
                    <span class="text-xs font-medium text-gray-700 dark:text-gray-200">
                      {{ typeof a.score === 'number' ? Math.round(Number(a.score)) : (t('student.grades.ungraded') as string) }}
                    </span>
                  </div>
                </div>
              </Button>
              <div v-if="courseAssignments.length === 0" class="px-3 py-6 text-center text-sm text-gray-500">{{ t('student.grades.emptyTitle') || '暂无已评分的作业' }}</div>
            </div>
          </div>
        </card>
        <!-- 右：成绩趋势图 + 最近一次作业教师评价（上下堆叠） -->
        <div class="lg:col-span-2 grid grid-cols-1 gap-6">
          <card padding="md" tint="success">
            <div class="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">{{ t('student.analysis.trendScore') }}</div>
            <trend-area-chart
              :series="scoreSeriesPoints"
              :xAxisData="scoreXAxis"
              height="420px"
              :grid="{ top: '10%', left: '6%', right: '6%', bottom: '16%' }"
              :legend="{ bottom: 0 }"
              :tooltip="{ confine: true }"
            />
          </card>
          <card padding="md" tint="warning">
            <div class="flex items-center justify-between mb-2">
              <div class="text-sm font-semibold text-gray-700 dark:text-gray-200">{{ t('student.analysis.latestFeedback') || '最近作业评价' }}</div>
              <div v-if="latestFeedback?.gradedAt" class="text-xs text-gray-500">{{ String(latestFeedback?.gradedAt).toString().substring(0,10) }}</div>
            </div>
            <div v-if="!latestFeedback">
              <div class="text-sm text-gray-500">{{ t('common.empty') || '暂无评价' }}</div>
            </div>
            <div v-else>
              <div class="text-sm text-gray-900 dark:text-gray-100 mb-1">{{ latestFeedback.title }}</div>
              <p class="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{{ latestFeedback.feedback }}</p>
            </div>
          </card>
        </div>
        </template>
        <card v-else padding="md" tint="accent" class="lg:col-span-3 min-h-[240px] flex items-center justify-center">
          <span class="text-sm text-gray-500 dark:text-gray-400">{{ t('student.analysis.loading') }}</span>
        </card>
      </div>
      
      <empty-state v-if="empty" :title="String(t('student.analysis.empty'))" tint="info" />
    </div>

    <glass-modal
      v-if="goalModalOpen"
      :title="editingGoalId ? String(t('student.ability.goals.edit')) : String(t('student.ability.goals.create'))"
      size="sm"
      height-variant="compact"
      @close="closeGoalModal"
    >
      <div class="space-y-4">
        <div v-if="goalFormError" class="rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          {{ goalFormError }}
        </div>

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.dimension') }}</div>
            <glass-popover-select
              v-model="goalForm.dimensionId"
              :options="goalDimensionOptions"
              width="100%"
              size="sm"
              tint="primary"
            />
            <div v-if="goalDimensionOptions.length === 0" class="mt-2 text-xs text-amber-600 dark:text-amber-300">
              {{ t('student.ability.goals.dimensionEmpty') || '暂无可用维度，请稍后重试。' }}
            </div>
          </div>
          <div>
            <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.priority') }}</div>
            <glass-popover-select
              v-model="goalForm.priority"
              :options="goalPriorityOptions"
              width="100%"
              size="sm"
              tint="secondary"
            />
          </div>
        </div>

        <div>
          <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.name') }}</div>
          <glass-input v-model="goalForm.title" :placeholder="String(t('student.ability.goals.titlePlaceholder'))" tint="primary" />
        </div>

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.targetScore') }}</div>
            <glass-input v-model="goalForm.targetScore" type="number" step="0.1" min="0.1" max="5" tint="accent" />
          </div>
          <div>
            <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.targetDate') }}</div>
            <glass-date-time-picker v-model="goalForm.targetDate" :date-only="true" size="sm" tint="accent" />
          </div>
        </div>

        <div>
          <div class="mb-2 text-xs font-medium text-gray-500 dark:text-gray-400">{{ t('student.ability.goals.description') }}</div>
          <glass-textarea
            v-model="goalForm.description"
            :rows="4"
            :placeholder="String(t('student.ability.goals.descriptionPlaceholder'))"
            tint="secondary"
          />
        </div>

        <div class="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          {{ t('student.ability.goals.syncHint') }}
        </div>
      </div>

      <template #footer>
        <Button size="sm" variant="ghost" @click="closeGoalModal">{{ t('student.ability.goals.cancel') }}</Button>
        <Button size="sm" variant="primary" :loading="goalSaving" @click="submitGoal">
          {{ goalSaving ? t('student.ability.goals.saving') : t('student.ability.goals.save') }}
        </Button>
      </template>
    </glass-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, computed, watch, onUnmounted, nextTick, defineAsyncComponent } from 'vue'
import { studentApi } from '@/api/student.api'
import { useI18n } from 'vue-i18n'
import { i18n, loadLocaleMessages } from '@/i18n'
import StartCard from '@/components/ui/StartCard.vue'
import PageHeader from '@/components/ui/PageHeader.vue'
import Card from '@/components/ui/Card.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import GlassMultiSelect from '@/components/ui/filters/GlassMultiSelect.vue'
import BehaviorRangeSelect from '@/components/ui/filters/BehaviorRangeSelect.vue'
import { useCourseStore } from '@/stores/course'
import { abilityApi } from '@/api/ability.api'
import { useRoute, useRouter } from 'vue-router'
import { useAIStore } from '@/stores/ai'
import Button from '@/components/ui/Button.vue'
import { DocumentArrowDownIcon, ArrowDownTrayIcon, SparklesIcon } from '@heroicons/vue/24/outline'
import { StarIcon, CheckCircleIcon, ClockIcon, BoltIcon } from '@heroicons/vue/24/outline'
import { gradeApi } from '@/api/grade.api'
import { useAuthStore } from '@/stores/auth'
import { api as http } from '@/api/config'
import GlassSwitch from '@/components/ui/inputs/GlassSwitch.vue'
import AbilityRadarLegend from '@/shared/views/AbilityRadarLegend.vue'
import { getThemeCoreColors, rgba } from '@/utils/theme'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import LoadingOverlay from '@/components/ui/LoadingOverlay.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import GlassDateTimePicker from '@/components/ui/inputs/GlassDateTimePicker.vue'
import GlassTextarea from '@/components/ui/inputs/GlassTextarea.vue'
import Badge from '@/components/ui/Badge.vue'
import type { AbilityDimension, AbilityGoal, AbilityGoalPayload, AbilityGoalPriority } from '@/types/ability'

const TrendAreaChart = defineAsyncComponent(() => import('@/components/charts/TrendAreaChart.vue'))
const RadarChart = defineAsyncComponent(() => import('@/components/charts/RadarChart.vue'))
const GaugeChart = defineAsyncComponent(() => import('@/components/charts/GaugeChart.vue'))
const BehaviorEvidenceSection = defineAsyncComponent(() => import('@/features/shared/views/BehaviorEvidenceSection.vue'))
const BehaviorInsightSection = defineAsyncComponent(() => import('@/features/shared/views/BehaviorInsightSection.vue'))

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const ai = useAIStore()
const auth = useAuthStore()

// 行为证据/洞察时间窗（学生端仅近7/30天）
const behaviorRange = ref<'7d' | '30d'>('30d')

type Point = { x: string; y: number }
// 首次作业请求由挂载流程负责；后续选择（包括切回原课程）交给 watcher。
let initialCourseVersion: number | null = null
let viewActive = true

type EnrolledCourseItem = { id: string; title: string }

const summaryState = ref<'idle' | 'loading' | 'failed' | 'retrying'>('idle')
const kpi = ref<{ avgScore: number; completionRate: number; studyHours: number; activeDays: number }>({ avgScore: 0, completionRate: 0, studyHours: 0, activeDays: 0 })
const trends = ref<{ score: Point[]; completion: Point[]; hours: Point[] }>({ score: [], completion: [], hours: [] })

// 课程选择（仅本人已报名） + 雷达与维度评语
const courseStore = useCourseStore()
const enrolledCourses = ref<EnrolledCourseItem[]>([])
const selectedCourseId = ref<string | null>(null)
const radarIndicators = ref<{ name: string; max: number }[]>([])
const radarSeries = ref<{ name: string; values: number[] }[]>([])
// 保留后端原始维度名称以便在语言切换时重新本地化
const rawRadarDimensions = ref<string[]>([])
const insightsItems = ref<any[]>([])
let radarRefreshScheduled = false
const radarRef = ref<any>(null)
const latestFeedback = ref<{ title: string; feedback: string; gradedAt?: string } | null>(null)
// 两种反馈来源共享同一张卡片；快速切回原课程也不能接受上一轮响应。
let courseSelectionVersion = 0
watch(selectedCourseId, () => {
  courseSelectionVersion++
  latestFeedback.value = null
  trends.value.score = []
}, { flush: 'sync' })
const themeVersion = ref(0)
let themeListenerBound = false
let themeChangedHandler: (() => void) | null = null

// 对比模式
const compareEnabled = ref<boolean>(false)
const includeClassAvg = ref<'none'|'A'|'B'|'both'>('both')
const assignmentOptions = ref<{ id: string; title: string }[]>([])
// 对比作业列表只依赖课程和开关；切换集合或班级均值不应作废正在加载的选项。
let assignmentOptionsVersion = 0
watch([selectedCourseId, compareEnabled], () => {
  assignmentOptionsVersion++
  assignmentOptions.value = []
}, { flush: 'sync' })
const assignmentIdsA = ref<string[]>([])
const assignmentIdsB = ref<string[]>([])
// 参数改变时立即作废旧请求（也包括切回同一组参数），刷新仍由原有调度合并。
let radarSelectionVersion = 0
watch([selectedCourseId, compareEnabled, includeClassAvg, assignmentIdsA, assignmentIdsB], () => {
  radarSelectionVersion++
  rawRadarDimensions.value = []
  radarIndicators.value = []
  radarSeries.value = []
  insightsItems.value = []
}, { deep: true, flush: 'sync' })

type GoalFormState = {
  dimensionId: number | null
  title: string
  description: string
  targetScore: number | null
  targetDate: string
  priority: AbilityGoalPriority
}

const abilityDimensions = ref<AbilityDimension[]>([])
const goals = ref<AbilityGoal[]>([])
const goalsLoading = ref(false)
const goalsError = ref('')
const goalModalOpen = ref(false)
const goalSaving = ref(false)
const goalFormError = ref('')
const editingGoalId = ref<number | null>(null)
const goalsSectionRef = ref<HTMLElement | null>(null)
const insightSectionRef = ref<HTMLElement | null>(null)
const evidenceSectionRef = ref<HTMLElement | null>(null)
const trendsSectionRef = ref<HTMLElement | null>(null)
const insightSectionMounted = ref(false)
const evidenceSectionMounted = ref(false)
const trendsSectionMounted = ref(false)
let lazySectionObserver: IntersectionObserver | null = null

function createGoalFormState(): GoalFormState {
  return {
    dimensionId: abilityDimensions.value[0]?.id ?? null,
    title: '',
    description: '',
    targetScore: null,
    targetDate: '',
    priority: 'medium'
  }
}

const goalForm = ref<GoalFormState>(createGoalFormState())

const goalStats = computed(() => {
  const counts = { active: 0, overdue: 0, achieved: 0 }
  for (const goal of goals.value) {
    if (goal.status === 'active') {
      if (isGoalOverdue(goal)) counts.overdue++
      else counts.active++
    } else if (goal.status === 'achieved') {
      counts.achieved++
    }
  }
  return counts
})

const goalDimensionOptions = computed(() => abilityDimensions.value.map(dim => ({
  label: dim.name,
  value: dim.id
})))

const goalPriorityOptions = computed(() => ([
  { label: String(t('student.ability.goals.priorityMap.high')), value: 'high' },
  { label: String(t('student.ability.goals.priorityMap.medium')), value: 'medium' },
  { label: String(t('student.ability.goals.priorityMap.low')), value: 'low' }
]))

// 课程作业及课程平均分
const courseAssignments = ref<Array<{ id: string|number; title: string; score?: number; courseTitle?: string }>>([])
const courseAvgScore = computed(() => {
  const list = courseAssignments.value
  const nums = list
    .map(a => a.score)
    .filter((v): v is number => typeof v === 'number' && !isNaN(v))
  if (!nums.length) return 0
  const sum = nums.reduce((a,b)=>a+b,0)
  return Math.max(0, Math.min(100, sum / nums.length))
})

async function fetchCourseAssignments() {
  courseAssignments.value = []
  if (!selectedCourseId.value) return
  const version = courseSelectionVersion
  try {
    const courseIdStr = String(selectedCourseId.value)
    // 成绩返回后再取作业，避免展示较早的作业快照。
    const [{ assignmentApi }, gradesResp] = await Promise.all([
      import('@/api/assignment.api'),
      auth.user?.id ? gradeApi.getGradesByStudent(String(auth.user.id), { page: 1, size: 500, courseId: courseIdStr }) : Promise.resolve(null as any)
    ])

    if (version !== courseSelectionVersion) return
    const assignRes = await assignmentApi.getAssignmentsByCourse(courseIdStr, { page: 1, size: 1000 } as any)
    const gradeRes = gradesResp
    if (version !== courseSelectionVersion) return

    const unwrapItems = (res: any) => res?.data?.items?.items ?? res?.data?.items ?? res?.items ?? (Array.isArray(res) ? res : [])

    const assignments = unwrapItems(assignRes) as any[]
    const gradeList = unwrapItems(gradeRes) as any[]

    const gradeMap = new Map<string, number>()
    // 同时提取最近一次带教师评语的作业
    let latest: { title: string; feedback: string; gradedAt?: string } | null = null
    for (const g of gradeList || []) {
      const aid = String(g.assignmentId || g.assignment?.id || g.submissionId || '')
      const raw = g.score ?? g.percentage
      const fb = (g as any)?.feedback || (g as any)?.teacherFeedback || ''
      const gradedAt = String((g as any)?.gradedAt || (g as any)?.updatedAt || (g as any)?.updated_at || '')
      if (aid && raw !== null && raw !== undefined) {
        const sc = Number(raw)
        if (!isNaN(sc)) gradeMap.set(aid, sc)
      }
      if (typeof fb === 'string' && fb.trim() !== '') {
        if (!latest || new Date(gradedAt).getTime() > new Date(latest.gradedAt || 0).getTime()) {
          latest = { title: String(g.assignment?.title || `#${aid}`), feedback: String(fb), gradedAt }
        }
      }
    }

    courseAssignments.value = (assignments || []).map((it: any) => {
      const idStr = String(it.id)
      const has = gradeMap.has(idStr)
      return {
        id: idStr,
        title: it.title || ('#' + it.id),
        score: has ? (gradeMap.get(idStr) as number) : undefined,
        courseTitle: ''
      }
    })
    latestFeedback.value = latest
  } catch {
    if (version !== courseSelectionVersion) return
    courseAssignments.value = []
    latestFeedback.value = null
  }
}

function goAssignment(a: { id: string|number }) {
  router.push({ name: 'StudentAssignmentSubmit', params: { id: String(a.id) } })
}

// 后端固定中文维度名 → 映射代码并本地化显示
const NAME_ZH_TO_CODE: Record<string, string> = {
  '道德认知': 'MORAL_COGNITION',
  '学习态度': 'LEARNING_ATTITUDE',
  '学习能力': 'LEARNING_ABILITY',
  '学习方法': 'LEARNING_METHOD',
  '学习成绩': 'ACADEMIC_GRADE'
}
function localizeDimensionName(serverName: string): string {
  const code = NAME_ZH_TO_CODE[serverName]
  // 使用共享维度说明的标题键，支持中英文
  // @ts-ignore
  return code ? ((t(`shared.radarLegend.dimensions.${code}.title`) as any) || serverName) : serverName
}

function isGoalOverdue(goal: AbilityGoal): boolean {
  if (!goal) return false
  if (goal.status !== 'active') return false
  if (goal.achievedAt) return false
  if (goal.overdue === true) return true
  if (!goal.targetDate) return false
  const due = new Date(String(goal.targetDate).slice(0, 10))
  if (Number.isNaN(due.getTime())) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return due.getTime() < today.getTime()
}

function goalStatusVariant(goal: AbilityGoal): 'secondary' | 'info' | 'success' | 'warning' | 'danger' {
  if (isGoalOverdue(goal)) return 'warning'
  switch (goal.status) {
    case 'achieved': return 'success'
    case 'paused': return 'warning'
    case 'cancelled': return 'danger'
    default: return 'info'
  }
}

function goalStatusLabel(goal: AbilityGoal): string {
  return String(t(`student.ability.goals.status.${isGoalOverdue(goal) ? 'overdue' : goal.status}`))
}

function goalProgressBarClass(goal: AbilityGoal): string {
  if (goal.status === 'achieved') return 'bg-emerald-500'
  if (isGoalOverdue(goal)) return 'bg-amber-500'
  return 'bg-sky-500'
}

function goalPriorityLabel(priority: AbilityGoalPriority): string {
  return String(t(`student.ability.goals.priorityMap.${priority}`))
}

function goalProgressPercent(goal: AbilityGoal): number {
  const raw = Number(goal.progress)
  if (Number.isFinite(raw)) {
    return Math.max(0, Math.min(100, Math.round(raw)))
  }
  const current = Number(goal.currentScore || 0)
  const target = Number(goal.targetScore || 0)
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((current / target) * 100)))
}

function formatGoalScore(value: number | string | null | undefined): string {
  const num = Number(value)
  if (!Number.isFinite(num)) return '0.00'
  return num.toFixed(2)
}

function formatGoalDate(value: string | null | undefined): string {
  if (!value) return '--'
  return String(value).slice(0, 10)
}

async function loadGoalDimensions() {
  try {
    const list = await abilityApi.getAbilityDimensions()
    const rows = normalizeDimensionList(list)
    abilityDimensions.value = rows
    if (!goalForm.value.dimensionId && abilityDimensions.value.length) {
      goalForm.value.dimensionId = abilityDimensions.value[0].id
    }
  } catch {
    abilityDimensions.value = []
  }
}

function normalizeDimensionList(raw: any): AbilityDimension[] {
  if (Array.isArray(raw)) return raw as AbilityDimension[]
  if (Array.isArray(raw?.items)) return raw.items as AbilityDimension[]
  if (Array.isArray(raw?.data)) return raw.data as AbilityDimension[]
  if (Array.isArray(raw?.data?.items)) return raw.data.items as AbilityDimension[]
  return []
}

async function loadGoals() {
  goalsLoading.value = true
  goalsError.value = ''
  try {
    const list = await abilityApi.getStudentGoals()
    const rows = Array.isArray(list) ? list.slice() : []
    rows.sort((a, b) => {
      const statusRank = (status: AbilityGoal['status']) => {
        if (status === 'active') return 0
        if (status === 'paused') return 1
        if (status === 'achieved') return 2
        return 3
      }
      const rankDiff = statusRank(a.status) - statusRank(b.status)
      if (rankDiff !== 0) return rankDiff
      const aDate = new Date(a.targetDate || 0).getTime()
      const bDate = new Date(b.targetDate || 0).getTime()
      if (aDate !== bDate) return aDate - bDate
      return Number(b.id || 0) - Number(a.id || 0)
    })
    goals.value = rows
  } catch (e: any) {
    goals.value = []
    goalsError.value = String(e?.message || t('student.ability.goals.loadFailed'))
  } finally {
    goalsLoading.value = false
  }
}

function closeGoalModal() {
  goalModalOpen.value = false
  goalSaving.value = false
  goalFormError.value = ''
  editingGoalId.value = null
  goalForm.value = createGoalFormState()
}

async function openCreateGoalModal() {
  goalFormError.value = ''
  editingGoalId.value = null
  if (!abilityDimensions.value.length) {
    await loadGoalDimensions()
  }
  if (!abilityDimensions.value.length) {
    goalFormError.value = String(t('student.ability.goals.dimensionEmpty'))
  }
  goalForm.value = createGoalFormState()
  goalModalOpen.value = true
}

async function openEditGoalModal(goal: AbilityGoal) {
  goalFormError.value = ''
  editingGoalId.value = Number(goal.id)
  if (!abilityDimensions.value.length) {
    await loadGoalDimensions()
  }
  if (!abilityDimensions.value.length) {
    goalFormError.value = String(t('student.ability.goals.dimensionEmpty'))
  }
  goalForm.value = {
    dimensionId: Number(goal.dimensionId),
    title: String(goal.title || ''),
    description: String(goal.description || ''),
    targetScore: Number(goal.targetScore || 0),
    targetDate: formatGoalDate(goal.targetDate),
    priority: goal.priority || 'medium'
  }
  goalModalOpen.value = true
}

function shouldFocusGoalsSection() {
  return String(route.query.section || '').toLowerCase() === 'goals'
}

async function scrollToGoalsSection(smooth = true) {
  await nextTick()
  if (!shouldFocusGoalsSection()) return
  goalsSectionRef.value?.scrollIntoView({
    behavior: smooth ? 'smooth' : 'auto',
    block: 'start'
  })
}

async function submitGoal() {
  const payloadTitle = String(goalForm.value.title || '').trim()
  const payloadDescription = String(goalForm.value.description || '').trim()
  const targetScore = Number(goalForm.value.targetScore)
  if (!goalForm.value.dimensionId && goalDimensionOptions.value.length === 0) {
    goalFormError.value = String(t('student.ability.goals.dimensionEmpty'))
    return
  }
  if (!goalForm.value.dimensionId || !payloadTitle || !goalForm.value.targetDate || !Number.isFinite(targetScore) || targetScore <= 0) {
    goalFormError.value = String(t('student.ability.goals.saveFailed'))
    return
  }

  const payload: AbilityGoalPayload = {
    dimensionId: Number(goalForm.value.dimensionId),
    title: payloadTitle,
    description: payloadDescription || null,
    targetScore,
    targetDate: goalForm.value.targetDate,
    priority: goalForm.value.priority
  }

  goalSaving.value = true
  goalFormError.value = ''
  try {
    if (editingGoalId.value) {
      await abilityApi.updateStudentGoal(editingGoalId.value, payload)
    } else {
      await abilityApi.createStudentGoal(payload)
    }
    await loadGoals()
    closeGoalModal()
  } catch (e: any) {
    goalFormError.value = String(e?.message || t('student.ability.goals.saveFailed'))
  } finally {
    goalSaving.value = false
  }
}

async function removeGoal(goal: AbilityGoal) {
  const ok = window.confirm(String(t('student.ability.goals.deleteConfirm')))
  if (!ok) return
  try {
    await abilityApi.deleteStudentGoal(goal.id)
    await loadGoals()
  } catch (e: any) {
    goalsError.value = String(e?.message || t('student.ability.goals.saveFailed'))
  }
}

function normalizeScores(raw: any): number[] {
  if (!Array.isArray(raw)) return []
  return raw.map((v: any) => {
    const num = Number(v)
    if (!Number.isFinite(num)) return 0
    return Math.round(num * 10) / 10
  })
}

function getInsightTexts(it: any): { analysis: string; suggestion: string } {
  try {
    const serverName = String(it?.name || '')
    const code = NAME_ZH_TO_CODE[serverName]
    const scoreNum = Number(it?.scoreA ?? it?.score ?? 0)
    const deltaNum = (it?.delta != null) ? Number(it?.delta) : NaN
    let deltaText = ''
    if (!Number.isNaN(deltaNum)) {
      const abs = Math.abs(deltaNum).toFixed(1)
      if (deltaNum > 0) deltaText = (t('shared.radarLegend.insights.delta.up', { value: abs }) as any)
      else if (deltaNum < 0) deltaText = (t('shared.radarLegend.insights.delta.down', { value: abs }) as any)
      else deltaText = (t('shared.radarLegend.insights.delta.equal') as any)
    }
    if (code) {
      const base = `shared.radarLegend.insights.${code}`
      const baseline = compareEnabled.value ? (t('shared.radarLegend.insights.baseline.setB') as any) : (t('shared.radarLegend.insights.baseline.classAvg') as any)
      const analysis = t(`${base}.analysis`, { scoreA: scoreNum.toFixed(1), scoreB: (Number.isFinite(Number(it?.scoreB)) ? Number(it?.scoreB).toFixed(1) : (t('shared.radarLegend.insights.na') as any)), delta: deltaText, baseline }) as any
      const suggestion = t(`${base}.suggestion`, { scoreA: scoreNum.toFixed(1), scoreB: (Number.isFinite(Number(it?.scoreB)) ? Number(it?.scoreB).toFixed(1) : (t('shared.radarLegend.insights.na') as any)), baseline }) as any
      if (analysis || suggestion) return { analysis, suggestion }
    }
    return { analysis: String(it?.analysis || ''), suggestion: String(it?.suggestion || '') }
  } catch {
    return { analysis: String(it?.analysis || ''), suggestion: String(it?.suggestion || '') }
  }
}

function recomputeInsightTexts() {
  try {
    insightsItems.value = (insightsItems.value || []).map((it: any) => {
      const texts = getInsightTexts(it)
      return { ...it, analysisText: texts.analysis || it.analysis, suggestionText: texts.suggestion || it.suggestion }
    })
  } catch { /* ignore */ }
}

const empty = computed(() =>
  (trends.value.score.length + trends.value.completion.length + trends.value.hours.length) === 0
)

// 为保证与主题色一致，这里为成绩趋势指定主题主色
// 主题刷新由布局层统一处理
const toSeriesPoints = (name: string, arr: Point[]) => {
  const primary = getThemeCoreColors().primary
  return [{ name, data: Array.isArray(arr) ? arr.map(p => ({ x: String(p?.x ?? ''), y: Number(p?.y) || 0 })) : [], color: primary }]
}
const toXAxis = (arr: Point[]) => (Array.isArray(arr) ? arr.map(p => String(p?.x ?? '')) : [])

const assignmentProgressColor = computed(() => {
  // 依赖 themeVersion，确保主题切换后列表条颜色同步更新
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  themeVersion.value
  return getThemeCoreColors().primary
})

const scoreSeriesPoints = computed(() => {
  // 依赖 themeVersion 以在主题切换时重算颜色
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  themeVersion.value
  return toSeriesPoints(t('student.analysis.series.score') as string, trends.value.score)
})
const scoreXAxis = computed(() => toXAxis(trends.value.score))
const completionSeriesPoints = computed(() => {
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  themeVersion.value
  return toSeriesPoints(t('student.analysis.series.completion') as string, trends.value.completion)
})
const completionXAxis = computed(() => toXAxis(trends.value.completion))
const hoursSeriesPoints = computed(() => {
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  themeVersion.value
  return toSeriesPoints(t('student.analysis.series.hours') as string, trends.value.hours)
})
const hoursXAxis = computed(() => toXAxis(trends.value.hours))

async function loadSummary() {
  if (!viewActive || summaryState.value === 'loading' || summaryState.value === 'retrying') return
  summaryState.value = summaryState.value === 'failed' ? 'retrying' : 'loading'
  try {
    const data = await studentApi.getAnalysis()
    if (!viewActive) return
    if (data?.kpi) kpi.value = data.kpi
    summaryState.value = 'idle'
  } catch {
    if (viewActive) summaryState.value = 'failed'
  }
}

const formatScore = (v: number) => `${Math.round(Number(v || 0))}`
const formatPercent = (v: number) => `${Math.round(Number(v || 0))}%`

// 仅展示已报名课程
const courseSelectOptions = computed(() => enrolledCourses.value.map(c => ({ label: c.title, value: c.id })))

async function fetchEnrolledCourses() {
  try {
    const resp: any = await studentApi.getMyCourses({ page: 1, size: 1000 })
    const items = resp?.data?.items?.items || resp?.data?.items || resp?.items || []
    enrolledCourses.value = (items || []).map((it: any) => ({ id: String(it.id), title: it.title || `#${it.id}` }))
  } catch {
    enrolledCourses.value = []
  }
}

function onCourseChange() {
  // 清理对比参数与结果，避免切换课程造成权限错误
  assignmentIdsA.value = []
  assignmentIdsB.value = []
  // 若当前处于对比模式，刷新可选作业集合
  if (compareEnabled.value) fetchAssignmentsForCourse()
  // 合并雷达与评语刷新，避免重复触发
  scheduleRadarRefresh()
}

function scheduleRadarRefresh() {
  if (radarRefreshScheduled) return
  radarRefreshScheduled = true
  requestAnimationFrame(async () => {
    radarRefreshScheduled = false
    await Promise.allSettled([loadRadar(), loadInsights()])
  })
}

function toggleCompare() {
  compareEnabled.value = !compareEnabled.value
  if (compareEnabled.value) {
    fetchAssignmentsForCourse()
  }
  loadRadar()
  loadInsights()
}

// 解析松散 JSON（复用学生提交页的宽容解析）
function safeJsonParseLoose(raw: any): any {
  try {
    if (!raw) return null
    if (typeof raw === 'object') return raw
    let s = String(raw || '')
    s = s.replace(/^\uFEFF/, '').trim()
    const fence = /```(?:json)?\s*([\s\S]*?)```/i
    const m = s.match(fence)
    if (m && m[1]) s = m[1].trim()
    const first = s.indexOf('{')
    const last = s.lastIndexOf('}')
    if (first >= 0 && last > first) s = s.substring(first, last + 1)
    s = s.replace(/,\s*}/g, '}').replace(/,\s*]/g, ']')
    return JSON.parse(s)
  } catch { return null }
}

function getOverall(obj: any): any {
  if (!obj || typeof obj !== 'object') return null
  if ((obj as any).overall) return (obj as any).overall
  if ((obj as any).final_score || (obj as any).holistic_feedback || (obj as any).dimension_averages) return obj
  return null
}

async function fetchLatestAiFeedback(version: number) {
  try {
    if (version !== courseSelectionVersion || !selectedCourseId.value) return
    const selectedId = String(selectedCourseId.value)
    const ctx: any = { courseId: selectedId }
    const rep: any = await abilityApi.getStudentLatestReportByContext(ctx)
    if (version !== courseSelectionVersion) return
    const data: any = (rep && rep.data !== undefined) ? rep.data : rep
    if (!data) { return }
    // 若后端返回了 courseId 且与当前选择不一致，则不展示
    const dataCourseId = String(
      (data as any)?.courseId || (data as any)?.course_id || (data as any)?.context?.courseId || (data as any)?.course?.id || ''
    )
    if (dataCourseId && dataCourseId !== selectedId) { return }
    const raw = data.trendsAnalysis || data.trends_analysis || data.normalizedJson || data.rawJson || data.raw_json || null
    const obj = safeJsonParseLoose(raw)
    let feedback = ''
    if (obj) {
      const ov = getOverall(obj)
      feedback = String(ov?.holistic_feedback || '')
    }
    if (!feedback) feedback = String(data.recommendations || '')
    if (feedback) {
      latestFeedback.value = { title: String(data.title || 'AI 能力报告'), feedback, gradedAt: String(data.createdAt || data.updatedAt || '') }
    }
  } catch { /* ignore */ }
}

function onCompareParamsChange() { scheduleRadarRefresh() }

async function fetchAssignmentsForCourse() {
  const courseId = selectedCourseId.value
  if (!courseId || !compareEnabled.value || !viewActive) return
  const version = assignmentOptionsVersion
  const isCurrent = () => viewActive && version === assignmentOptionsVersion
  try {
    // 学生端应使用本人可见的作业列表或“我的提交”，避免权限导致取不到
    const res: any = await studentApi.getAssignments({ courseId: String(courseId), page: 1, size: 1000 } as any)
    if (!isCurrent()) return
    const unwrap = (r: any) => r?.data?.items?.items ?? r?.data?.items ?? r?.items ?? (Array.isArray(r) ? r : [])
    let items: any[] = unwrap(res)
    // 兜底：若接口未返回或权限受限，回退到“我的提交”列表提取 assignmentId
    if (!items || items.length === 0) {
      try {
        const ms: any = await studentApi.getMySubmissions({ courseId: String(courseId) })
        if (!isCurrent()) return
        const subs = unwrap(ms)
        const map = new Map<string, { id: string; title: string }>()
        for (const s of subs || []) {
          const aid = String(s.assignmentId || s.assignment?.id || '')
          if (!aid) continue
          const title = String(s.assignment?.title || `#${aid}`)
          if (!map.has(aid)) map.set(aid, { id: aid, title })
        }
        items = Array.from(map.values())
      } catch { /* ignore */ }
    }
    if (!isCurrent()) return
    assignmentOptions.value = (items || []).map((it: any) => ({ id: String(it.id), title: it.title || (`#${it.id}`) }))
  } catch {
    if (isCurrent()) assignmentOptions.value = []
  }
}

const assignmentSelectOptions = computed(() => assignmentOptions.value.map(a => ({ label: a.title, value: a.id })))

async function loadRadar() {
  const version = radarSelectionVersion
  if (!selectedCourseId.value) { radarIndicators.value = []; radarSeries.value = []; return }
  try {
    if (!compareEnabled.value) {
      // 与教师端口径保持一致：默认不带日期过滤，避免把历史 assessed_at 为空/较早的数据过滤掉
      const r: any = await abilityApi.getStudentRadar({ courseId: selectedCourseId.value })
      if (version !== radarSelectionVersion || !viewActive) return
      const data: any = r?.data ?? r
      const dims: string[] = data?.dimensions || []
      const nextDims = [...dims]
      const nextIndicators = nextDims.map(n => ({ name: localizeDimensionName(n), max: 100 }))
      const student = normalizeScores(data?.studentScores)
      const clazz = normalizeScores(data?.classAvgScores)
      const nextSeries = [
        { name: t('teacher.analytics.charts.series.student') as string, values: student },
        { name: t('teacher.analytics.charts.series.class') as string, values: clazz },
      ]
      const sameDims = JSON.stringify(rawRadarDimensions.value) === JSON.stringify(nextDims)
      const sameInd = JSON.stringify(radarIndicators.value) === JSON.stringify(nextIndicators)
      const sameSeries = JSON.stringify(radarSeries.value) === JSON.stringify(nextSeries)
      if (!sameDims) rawRadarDimensions.value = nextDims
      if (!sameInd) radarIndicators.value = nextIndicators
      if (!sameSeries) radarSeries.value = nextSeries
    } else {
      const body: any = { courseId: String(selectedCourseId.value), includeClassAvg: includeClassAvg.value }
      if (assignmentIdsA.value?.length) body.assignmentIdsA = assignmentIdsA.value.map(id => Number(id))
      if (assignmentIdsB.value?.length) body.assignmentIdsB = assignmentIdsB.value.map(id => Number(id))
      const rCmp: any = await abilityApi.postStudentRadarCompare(body)
      if (version !== radarSelectionVersion || !viewActive) return
      const dCmp = rCmp?.data ?? rCmp
      const dims: string[] = dCmp?.dimensions || []
      const nextDims = [...dims]
      const nextIndicators = nextDims.map(n => ({ name: localizeDimensionName(n), max: 100 }))
      const series: { name: string; values: number[] }[] = []
      const aStu = normalizeScores(dCmp?.seriesA?.studentScores)
      const aCls = normalizeScores(dCmp?.seriesA?.classAvgScores)
      const bStu = normalizeScores(dCmp?.seriesB?.studentScores)
      const bCls = normalizeScores(dCmp?.seriesB?.classAvgScores)
      series.push({ name: 'A - ' + (t('teacher.analytics.charts.series.student') || '学生'), values: aStu })
      if (Array.isArray(aCls) && aCls.length) series.push({ name: 'A - ' + (t('teacher.analytics.charts.series.class') || '班级'), values: aCls })
      series.push({ name: 'B - ' + (t('teacher.analytics.charts.series.student') || '学生'), values: bStu })
      if (Array.isArray(bCls) && bCls.length) series.push({ name: 'B - ' + (t('teacher.analytics.charts.series.class') || '班级'), values: bCls })
      const sameDims = JSON.stringify(rawRadarDimensions.value) === JSON.stringify(nextDims)
      const sameInd = JSON.stringify(radarIndicators.value) === JSON.stringify(nextIndicators)
      const sameSeries = JSON.stringify(radarSeries.value) === JSON.stringify(series)
      if (!sameDims) rawRadarDimensions.value = nextDims
      if (!sameInd) radarIndicators.value = nextIndicators
      if (!sameSeries) radarSeries.value = series
    }
  } catch {
    if (version !== radarSelectionVersion || !viewActive) return
    radarIndicators.value = []
    radarSeries.value = []
  }
}

async function loadInsights() {
  const version = radarSelectionVersion
  if (!selectedCourseId.value) { insightsItems.value = []; return }
  try {
    const body: any = { courseId: selectedCourseId.value, includeClassAvg: includeClassAvg.value }
    if (compareEnabled.value) {
      if (assignmentIdsA.value?.length) body.assignmentIdsA = assignmentIdsA.value
      if (assignmentIdsB.value?.length) body.assignmentIdsB = assignmentIdsB.value
    } else {
      if (assignmentIdsA.value?.length) body.assignmentIdsA = assignmentIdsA.value
      body.assignmentIdsB = assignmentIdsA.value && assignmentIdsA.value.length ? assignmentIdsA.value : undefined
    }
    const r: any = await abilityApi.postStudentDimensionInsights(body)
    if (version !== radarSelectionVersion || !viewActive) return
    const list = (r?.data?.data?.items ?? r?.data?.items ?? r?.items ?? []) as any[]
    insightsItems.value = (list || []).map((it: any) => {
      const texts = getInsightTexts(it)
      return { ...it, analysisText: texts.analysis || it.analysis, suggestionText: texts.suggestion || it.suggestion }
    })
  } catch (e: any) {
    if (version !== radarSelectionVersion || !viewActive) return
    // 对 400 权限错误静默处理（仅本人课程）
    insightsItems.value = []
  }
}

async function exportRadarPng() {
  try {
    const dataUrl = radarRef.value?.getDataURL('png')
    if (!dataUrl) return
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `student_radar_${selectedCourseId.value || 'all'}.png`
    a.click()
  } catch {}
}

function exportRadarCsv() {
  if (!radarIndicators.value.length || !radarSeries.value.length) return
  const studentSeries = radarSeries.value.find(s => /学生|Student/i.test(s.name)) || radarSeries.value[0]
  const classSeries = radarSeries.value.find(s => /班级|Class/i.test(s.name))
  const header = ['dimension','student','class']
  const lines: string[] = []
  lines.push(header.join(','))
  for (let i = 0; i < radarIndicators.value.length; i++) {
    const dim = `"${radarIndicators.value[i].name.replace(/"/g,'""')}"`
    const s = studentSeries?.values?.[i] ?? ''
    const c = classSeries?.values?.[i] ?? ''
    lines.push([dim, s, c].join(','))
  }
  const csv = lines.join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `student_radar_${selectedCourseId.value || 'all'}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

async function askAiOnRadar() {
  if (!radarIndicators.value.length) return
  const payload = {
    courseId: selectedCourseId.value ? Number(selectedCourseId.value) : undefined,
    radar: {
      indicators: radarIndicators.value.map(i => i.name),
      series: radarSeries.value
    },
    insights: insightsItems.value,
    compare: compareEnabled.value ? { includeClassAvg: includeClassAvg.value, assignmentIdsA: assignmentIdsA.value, assignmentIdsB: assignmentIdsB.value } : undefined
  }
  const header = (t('teacher.analytics.messages.aiPromptHeader') as any) || '请基于以下我的个人能力雷达与维度解析，给出学习建议：'
  const prompt = header + "\n" + JSON.stringify(payload, null, 2)
  try {
    const conv = await ai.ensureDraftConversation('Radar analysis')
    if (conv?.id) {
      ai.activeConversationId = conv.id
      ai.saveDraft(conv.id, prompt)
    }
  } catch {}
  router.push({ path: '/student/assistant' })
}

// 使用封装的 GaugeChart 组件，不再手动管理实例

function runIdle(task: () => void) {
  try {
    const ric: any = (window as any).requestIdleCallback
    if (typeof ric === 'function') ric(() => task(), { timeout: 800 })
    else setTimeout(task, 50)
  } catch { setTimeout(task, 50) }
}

// 课程切换：刷新作业与趋势（仪表盘交由 GaugeChart 自身监听大小/可见性）
watch(() => selectedCourseId.value, async () => {
  const version = courseSelectionVersion
  if (initialCourseVersion === null || initialCourseVersion === version) return
  await fetchCourseAssignments()
  if (version !== courseSelectionVersion) return
  loadScoreTrend(version)
  runIdle(() => { loadHoursTrend() })
  runIdle(() => { fetchLatestAiFeedback(version) })
})

async function loadScoreTrend(version: number) {
  if (version !== courseSelectionVersion) return
  try {
    const studentId = auth.user?.id
    if (!studentId || !selectedCourseId.value) { trends.value.score = []; return }
    const resp: any = await gradeApi.getGradesByStudent(String(studentId), { page: 1, size: 1000, courseId: selectedCourseId.value })
    if (version !== courseSelectionVersion) return
    const unwrap = (r: any) => r?.data?.items?.items ?? r?.data?.items ?? r?.items ?? (Array.isArray(r) ? r : [])
    const list = unwrap(resp) as any[]

    // 仅取已发布或有评分时间的记录
    const filtered = (list || []).filter(g => g?.isPublished === true || g?.status === 'published' || !!g?.gradedAt)

    // 每个作业仅保留最新一条成绩
    const latestByAssignment = new Map<string, any>()
    for (const g of filtered) {
      const aid = String(g.assignmentId || g.assignment?.id || g.submissionId || '')
      if (!aid) continue
      const cur = latestByAssignment.get(aid)
      const timeOf = (x: any) => new Date(x?.gradedAt || x?.updatedAt || x?.updated_at || x?.createdAt || 0).getTime()
      if (!cur || timeOf(g) >= timeOf(cur)) latestByAssignment.set(aid, g)
    }

    const finals = Array.from(latestByAssignment.values())
      .sort((a, b) => new Date(a?.gradedAt || a?.updatedAt || a?.updated_at || 0).getTime() - new Date(b?.gradedAt || b?.updatedAt || b?.updated_at || 0).getTime())

    trends.value.score = finals.map(g => ({
      x: String((g?.gradedAt || g?.updatedAt || g?.updated_at || '').toString().substring(0, 10)),
      y: Number(g?.score ?? g?.percentage ?? 0) || 0
    }))
  } catch {
    if (version === courseSelectionVersion) trends.value.score = []
  }
}

async function loadHoursTrend() {
  try {
    // 目前后端未实现基于课程的学习时长趋势，这里先复用 students/analysis 返回的 hours 或置空
    // 若有 /students/analysis?courseId=... 可切换为按课程获取
    // 占位：清空后由 load() 聚合填充
    trends.value.hours = []
  } catch {
    trends.value.hours = []
  }
}

function mountAllLazySections() {
  insightSectionMounted.value = true
  evidenceSectionMounted.value = true
  trendsSectionMounted.value = true
}

function observeLazySections() {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    mountAllLazySections()
    return
  }
  if (lazySectionObserver) {
    try { lazySectionObserver.disconnect() } catch {}
    lazySectionObserver = null
  }
  lazySectionObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const target = entry.target
      if (target === insightSectionRef.value) insightSectionMounted.value = true
      if (target === evidenceSectionRef.value) evidenceSectionMounted.value = true
      if (target === trendsSectionRef.value) trendsSectionMounted.value = true
      try { lazySectionObserver?.unobserve(target) } catch {}
    }
    if (insightSectionMounted.value && evidenceSectionMounted.value && trendsSectionMounted.value) {
      try { lazySectionObserver?.disconnect() } catch {}
      lazySectionObserver = null
    }
  }, {
    root: null,
    rootMargin: '260px 0px 340px 0px',
    threshold: 0.01
  })

  if (insightSectionRef.value && !insightSectionMounted.value) lazySectionObserver.observe(insightSectionRef.value)
  if (!insightSectionRef.value) insightSectionMounted.value = true
  if (evidenceSectionRef.value && !evidenceSectionMounted.value) lazySectionObserver.observe(evidenceSectionRef.value)
  if (!evidenceSectionRef.value) evidenceSectionMounted.value = true
  if (trendsSectionRef.value && !trendsSectionMounted.value) lazySectionObserver.observe(trendsSectionRef.value)
  if (!trendsSectionRef.value) trendsSectionMounted.value = true
}

onMounted(async () => {
  // 防御：确保当前 locale 的 student 命名空间已加载
  const locRaw = String(i18n.global.locale.value)
  const loc = (locRaw === 'zh' ? 'zh-CN' : (locRaw === 'en' ? 'en-US' : (locRaw as 'zh-CN' | 'en-US')))
  await loadLocaleMessages(loc, ['student'])
  if (!viewActive) return
  // 仅加载学生自己报名课程，同时预载能力目标所需字典和目标列表
  await Promise.all([fetchEnrolledCourses(), loadGoalDimensions(), loadGoals()])
  if (!viewActive) return
  if (!selectedCourseId.value) {
    selectedCourseId.value = enrolledCourses.value[0] ? String(enrolledCourses.value[0].id) : null
  }
  // 仍可加载课程 store 的趋势配套数据
  if (!courseStore.courses.length) {
    try { await courseStore.fetchCourses({ page: 1, size: 100 }) } catch {}
  }
  if (!viewActive) return
  const version = courseSelectionVersion
  initialCourseVersion = version
  await fetchCourseAssignments()
  if (!viewActive) return
  // 先不急于渲染，等待一次 tick 确保容器挂载
  await nextTick()
  if (!viewActive) return
  await Promise.all([loadSummary(), loadRadar(), loadInsights()])
  // 数据入位后再次稳态渲染（避免首次 loading 切换造成实例被销毁）
  await nextTick()
  if (!viewActive) return
  observeLazySections()
  await scrollToGoalsSection(false)
  if (!viewActive) return
  await loadScoreTrend(version)
  if (!viewActive) return
  if (version === courseSelectionVersion) {
    runIdle(() => { loadHoursTrend() })
    runIdle(() => { fetchLatestAiFeedback(version) })
  }
  // 监听全局主题事件：切换中隐藏可能的 tooltip；切换完成后重绘仪表并重算颜色
  if (!themeListenerBound) {
    themeChangedHandler = () => { themeVersion.value++ }
    window.addEventListener('theme:changed', themeChangedHandler as any)
    themeListenerBound = true
  }
  // 兜底：延时再次渲染一次，规避异步布局导致的初始化失败
  // GaugeChart 内部已包含兜底刷新，无需这里重复
})

watch(assignmentIdsA, () => { if (compareEnabled.value) scheduleRadarRefresh() }, { deep: true })
watch(assignmentIdsB, () => { if (compareEnabled.value) scheduleRadarRefresh() }, { deep: true })

// 监听对比模式开关：开启时加载可选作业集合，并刷新雷达与评语
watch(() => compareEnabled.value, (v) => {
  if (v) fetchAssignmentsForCourse()
  scheduleRadarRefresh()
})

function refreshRadarLocalization() {
  if (rawRadarDimensions.value.length) {
    radarIndicators.value = rawRadarDimensions.value.map(n => ({ name: localizeDimensionName(n), max: 100 }))
  }
  const studentLabel = t('teacher.analytics.charts.series.student') as string
  const classLabel = t('teacher.analytics.charts.series.class') as string
  radarSeries.value = radarSeries.value.map(s => {
    let newName = s.name
    newName = newName.replace(/学生|Student/gi, studentLabel)
    newName = newName.replace(/班级|Class/gi, classLabel)
    return { name: newName, values: s.values }
  })
}

watch(() => i18n.global.locale.value, () => {
  nextTick(() => {
    refreshRadarLocalization()
    recomputeInsightTexts()
  })
})

watch(
  () => [route.query.section, route.query.goalId],
  () => {
    if (shouldFocusGoalsSection()) {
      scrollToGoalsSection()
    }
  }
)

onUnmounted(() => {
  viewActive = false
  courseSelectionVersion++
  if (lazySectionObserver) {
    try { lazySectionObserver.disconnect() } catch {}
    lazySectionObserver = null
  }
  if (themeListenerBound && themeChangedHandler) { try { window.removeEventListener('theme:changed', themeChangedHandler as any) } catch {}; themeListenerBound = false; themeChangedHandler = null }
})
</script>

<style scoped>
.ms-compact :deep(.input) { min-height: 2rem; padding-top: 0.25rem; padding-bottom: 0.25rem; }

.perf-section {
  contain: layout paint;
}

.perf-section--medium {
  contain: layout paint;
}

.perf-section--small {
  contain: layout paint;
}

.perf-section--large {
  contain: layout paint;
}
</style>
