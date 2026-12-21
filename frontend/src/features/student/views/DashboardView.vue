<template>
  <div class="p-6">
    <page-header :title="t('student.dashboard.title')" :subtitle="t('student.dashboard.subtitle')" />

    <!-- Loading State -->
    <loading-overlay v-if="studentStore.loading" :text="String(t('student.dashboard.loading'))" />

    <error-state
      v-else-if="studentStore.dashboardReadFailed"
      :title="String(t('student.dashboard.errorTitle'))"
      :message="String(t(studentStore.hasDashboardSnapshot ? 'student.dashboard.staleDesc' : 'student.dashboard.errorDesc'))"
      :retry-label="String(t('teacher.submissions.retry') || '重试')"
      @retry="loadDashboard"
    />

    <!-- Main Content -->
    <div v-if="!studentStore.loading && (!studentStore.dashboardReadFailed || studentStore.hasDashboardSnapshot)" class="grid grid-cols-1 lg:grid-cols-3 gap-8">
      <!-- Top KPI Cards (full width) -->
      <div class="lg:col-span-3">
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-2">
          <start-card :label="t('student.dashboard.cards.activeCourses') as string" :value="stats.activeCourses" tone="blue" :icon="AcademicCapIcon" />
          <start-card :label="t('student.dashboard.cards.pendingAssignments') as string" :value="stats.pendingAssignments" tone="amber" :icon="ClipboardDocumentListIcon" />
          <start-card :label="t('student.dashboard.cards.averageScore') as string" :value="Number(stats.averageScore || 0).toFixed(1)" tone="violet" :icon="StarIcon" />
          <start-card :label="t('student.dashboard.cards.weeklyStudyHours') as string" :value="weeklyStudyHours" tone="emerald" :icon="ClockIcon" />
          <start-card v-if="abilityOverallScore>0" :label="t('student.ability.radar') as string" :value="abilityOverallScore.toFixed(1)" tone="indigo" :icon="StarIcon" />
        </div>
      </div>
      <!-- Left Column: Assignments and Courses -->
      <div class="lg:col-span-2 space-y-8">
        <!-- Upcoming Assignments -->
        <card padding="md" tint="warning">
          <h2 class="text-xl font-semibold mb-4">{{ t('student.dashboard.upcomingAssignments') }}</h2>
          <div v-if="upcomingAssignments.length > 0" class="space-y-3">
            <div v-for="assignment in upcomingAssignments" :key="assignment.id" class="p-3 glass-thin rounded flex justify-between items-center" v-glass="{ strength: 'thin', interactive: false }">
              <div>
                <h4 class="font-medium">{{ assignment.title }}</h4>
                <p class="text-sm text-gray-500">{{ new Date(assignment.dueDate).toLocaleDateString() }}</p>
              </div>
              <Button size="sm" variant="outline" @click="router.push(`/student/assignments/${assignment.id}/submit`)">{{ t('student.dashboard.goDo') }}</Button>
            </div>
          </div>
          <p v-else class="text-gray-500">{{ t('student.dashboard.noUpcoming') }}</p>
        </card>

        <!-- Active Courses -->
        <card padding="md" tint="secondary">
          <h2 class="text-xl font-semibold mb-4">{{ t('student.dashboard.activeCourses') }}</h2>
          <div v-if="activeCourses.length > 0" class="space-y-3">
            <div v-for="course in activeCourses" :key="course.id" class="p-3 glass-thin rounded flex justify-between items-center" v-glass="{ strength: 'thin', interactive: false }">
              <div>
                <h4 class="font-medium">{{ course.title }}</h4>
                <p class="text-sm text-gray-500">{{ course.teacherName }}</p>
              </div>
              <Button size="sm" variant="outline" @click="router.push(`/student/courses/${course.id}`)">{{ t('student.dashboard.continue') }}</Button>
            </div>
          </div>
          <p v-else class="text-gray-500">{{ t('student.dashboard.noCourses') }}</p>
        </card>
      </div>

      <!-- Right Column: Calendar, Grades and Progress -->
      <div class="space-y-8">
        <!-- Spring Calendar -->
        <card padding="md" tint="secondary">
          <h2 class="text-xl font-semibold mb-4">{{ t('student.dashboard.calendar') || '学习日历' }}</h2>
          <spring-calendar :calendar-data="calendarData" :initial-index="0" />
        </card>
        <!-- Overall Progress -->
        <card padding="md" tint="accent" class="text-center">
          <h2 class="text-xl font-semibold mb-4">{{ t('student.dashboard.overallProgress') }}</h2>
          <div class="text-4xl font-bold" :style="{ color: 'var(--color-netural)' }">{{ overallProgress.toFixed(2) }}%</div>
          <div class="mt-3">
            <Progress :value="overallProgress" size="lg" color="primary" />

          </div>
        </card>

        <!-- Recent Grades -->
        <card padding="md" tint="info">
          <h2 class="text-xl font-semibold mb-4">{{ t('student.dashboard.recentGrades') }}</h2>
          <div v-if="recentGrades.length > 0" class="space-y-3">
            <div
              v-for="(grade, index) in recentGrades"
              :key="index"
              class="p-3 glass-thin rounded flex justify-between items-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700"
              v-glass="{ strength: 'thin', interactive: false }"
              @click="grade.assignmentId ? router.push(`/student/assignments/${grade.assignmentId}/submit`) : null"
            >
              <div>
                <h4 class="font-medium">{{ grade.assignmentTitle }}</h4>
                <p class="text-sm text-gray-500">{{ grade.courseTitle }}</p>
              </div>
              <div class="text-lg font-bold" :class="getScoreColor(grade.score)">{{ grade.score }}</div>
            </div>
          </div>
          <p v-else class="text-gray-500">{{ t('student.dashboard.noRecentGrades') }}</p>
        </card>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useUIStore } from '@/stores/ui'
import { useStudentStore } from '@/stores/student'
import { useI18n } from 'vue-i18n'
import StartCard from '@/components/ui/StartCard.vue'
import { AcademicCapIcon, ClipboardDocumentListIcon, StarIcon, ClockIcon } from '@heroicons/vue/24/outline'
import PageHeader from '@/components/ui/PageHeader.vue'
import Card from '@/components/ui/Card.vue'
import Progress from '@/components/ui/Progress.vue'
import SpringCalendar from '@/components/ui/SpringCalendar.vue'
import { useSubmissionStore } from '@/stores/submission'
import { createDashboardSubmissionChecks } from '../utils/dashboardSubmissionChecks'
import Button from '@/components/ui/Button.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import LoadingOverlay from '@/components/ui/LoadingOverlay.vue'

const uiStore = useUIStore()
const studentStore = useStudentStore()
const submissionStore = useSubmissionStore()
const { t } = useI18n()
const router = useRouter()

// 工具函数：是否已过期（截至时间已到或已过）
const isOverdue = (dueDate?: string) => {
  if (!dueDate) return false
  const d = new Date(dueDate)
  if (isNaN(d.getTime())) return false
  return Date.now() >= d.getTime()
}

// 工具函数：是否已提交或已评分
const isSubmittedOrGraded = (assignmentId: string) => {
  try {
    const sub = submissionStore.submissions.get(String(assignmentId)) as any
    if (!sub) return false
    const status = String(sub.status || '').toUpperCase()
    const hasContent = !!String(sub.content || '').trim()
    const hasFiles = Array.isArray(sub.fileIds) && sub.fileIds.length > 0
    const hasSubmittedAt = !!sub.submittedAt
    // 认为有任何有效提交内容即为已提交；评分状态直接排除
    if (status === 'GRADED') return true
    if (status === 'SUBMITTED' || status === 'LATE') return true
    return hasContent || hasFiles || hasSubmittedAt
  } catch {
    return false
  }
}

// 过滤：仅显示未提交且未过期的作业
const upcomingAssignments = computed(() => {
  const base = (studentStore.dashboardData?.upcomingAssignments) || []
  return base.filter((a: any) => {
    const due = a?.dueDate
    if (isOverdue(due)) return false
    if (isSubmittedOrGraded(String(a?.id))) return false
    return true
  })
})
const activeCourses = computed(() => (studentStore.dashboardData?.activeCourses) || [])
const recentGrades = computed(() => (studentStore.dashboardData?.recentGrades) || [])
const overallProgress = computed(() => Number(studentStore.dashboardData?.overallProgress || 0))
const stats = computed(() => (studentStore.dashboardData as any)?.stats || { activeCourses: 0, pendingAssignments: 0, averageScore: 0, weeklyStudyTime: 0 })
const abilityOverallScore = computed(() => Number((studentStore.dashboardData as any)?.abilityOverallScore || 0))
const weeklyStudyHours = computed(() => {
  const minutes = Number((stats.value as any)?.weeklyStudyTime || 0)
  const hours = minutes / 60
  return Math.round(hours * 10) / 10
})

// 从“即将到期作业”生成未来 7 天窗口的日历数据（遵循主题色显示）
const calendarData = computed(() => {
  const list = upcomingAssignments.value || []
  type CalendarEvent = { title: string; day: string; time: string }
  type CalendarDay = { month: string; date: number; day: string; events?: CalendarEvent[] }
  const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  const byDate = new Map<string, CalendarDay>()
  const out: CalendarDay[] = []
  const now = new Date()
  const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC']
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
  for (let i = 0; i < 7; i++) {
    const d = new Date(now)
    d.setDate(now.getDate() + i)
    const key = keyOf(d)
    const slot = byDate.get(key) ?? { month: months[d.getMonth()], date: d.getDate(), day: days[d.getDay()] }
    byDate.set(key, slot)
    out.push(slot)
  }
  // 只给窗口内的日期添加事件；分组和显示时间共用同一次解析。
  for (const a of list) {
    const d = new Date(a?.dueDate)
    if (isNaN(d.getTime())) continue
    const slot = byDate.get(keyOf(d))
    if (!slot) continue
    const hh = String(d.getHours()).padStart(2,'0')
    const mm = String(d.getMinutes()).padStart(2,'0')
    const events = slot.events ?? (slot.events = [])
    events.push({ title: a?.title || 'Assignment', day: days[d.getDay()], time: `${hh}:${mm}` })
  }
  return out
})

const getScoreColor = (score: number) => {
  const s = Number(score || 0)
  if (s >= 85) return 'text-green-600'
  if (s >= 70) return 'text-yellow-600'
  return 'text-red-600'
}

let dashboardActive = true
let dashboardInFlight = false
const loadDashboard = async () => {
  if (!dashboardActive || dashboardInFlight) return
  dashboardInFlight = true
  try {
    await studentStore.fetchDashboardData(() => dashboardActive)
  } finally {
    dashboardInFlight = false
  }
}
onMounted(loadDashboard)
onBeforeUnmount(() => { dashboardActive = false })

// 拉取即将到期作业对应的提交记录，便于准确过滤（避免显示已提交或已评分）
const checkDashboardSubmissions = createDashboardSubmissionChecks(submissionStore.fetchSubmissionForAssignment)
watch(
  () => studentStore.dashboardData?.upcomingAssignments,
  checkDashboardSubmissions,
  { immediate: true }
)
</script>
