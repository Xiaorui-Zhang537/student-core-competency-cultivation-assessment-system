<template>
  <div class="p-8" data-export-root="1">
    <PageHeader :title="courseTitle" :subtitle="`#${courseId}`">
      <template #actions>
        <div class="flex items-center gap-2">
          <Button variant="info" @click="router.push('/admin/courses')">
            <template #icon>
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 19.5 7.5 12 15 4.5" />
              </svg>
            </template>
            {{ t('common.back') || '返回' }}
          </Button>
          <Button variant="warning" :disabled="!confirmedCourse || exporting" @click="onExportCourseZip">
            <template #icon>
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 3v12m0 0 4-4m-4 4-4-4M4 17.5v1A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-1" />
              </svg>
            </template>
            {{ t('admin.courses.exportAllCourseData') || '导出课程ZIP' }}
          </Button>
        </div>
      </template>
    </PageHeader>

    <loading-overlay v-if="courseLoading" class="mt-4" :text="String(t('common.loading') || '加载中…')" />
    <error-state
      v-else-if="courseError"
      class="mt-4"
      :title="String(t('common.error') || '加载失败')"
      :message="courseError"
      :retry-label="String(t('common.retry') || '重试')"
      @retry="reloadCourse"
    />

    <div v-else-if="confirmedCourse" class="mt-4 space-y-6">
      <!-- 概览（管理员增强版，只读） -->
      <card padding="md" tint="info">
          <div class="flex items-start gap-6">
            <div class="min-w-0 flex-1">
              <div class="text-xs text-subtle mb-2">{{ t('admin.courses.overview') || '概览' }}</div>
              <div class="text-2xl font-semibold">{{ courseTitle }}</div>
              <div class="text-sm text-subtle mt-1 line-clamp-3">{{ course?.description || '-' }}</div>

              <div class="mt-4 flex flex-wrap gap-2">
                <badge v-if="course?.status" size="sm" :variant="statusVariant(course?.status)">
                  {{ t('admin.courses.statusLabel') || '状态' }} · {{ statusLabel(course?.status) }}
                </badge>
                <badge v-if="(course as any)?.category" size="sm" :variant="getCategoryVariant(String((course as any)?.category))">
                  {{ t('shared.course.fields.category') || '类别' }} · {{ localizeCategory((course as any)?.category, t) }}
                </badge>
                <badge v-if="(course as any)?.difficulty" size="sm" :variant="getDifficultyVariant(String((course as any)?.difficulty))">
                  {{ t('shared.course.fields.difficulty') || '难度' }} · {{ localizeDifficulty((course as any)?.difficulty, t) }}
                </badge>
                <badge v-if="(course as any)?.requireEnrollKey != null" size="sm" :variant="(course as any)?.requireEnrollKey ? 'warning' : 'secondary'">
                  {{ t('admin.courses.enrollKey') || '入课密钥' }} · {{ (course as any)?.requireEnrollKey ? (t('common.enabled') || '开启') : (t('common.disabled') || '关闭') }}
                </badge>
              </div>

              <div class="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-primary shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.teacher') || '教师' }}</div>
                  <div class="font-medium mt-1 truncate">{{ teacherName }}</div>
                </div>
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-info shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.students') || '在读' }}</div>
                  <div class="font-medium mt-1 truncate">{{ activeEnrollments ?? '-' }}</div>
                </div>
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-warning shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.createdAt') || '创建' }}</div>
                  <div class="font-medium mt-1 truncate">{{ createdAtText }}</div>
                </div>
              </div>

              <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-success shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.dateRange') || '起止' }}</div>
                  <div class="font-medium mt-1 truncate">{{ courseDateRange }}</div>
                </div>
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-secondary shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.cover') || '封面' }}</div>
                  <div class="font-medium mt-1 truncate">{{ (course as any)?.coverImage ? '#' + String((course as any)?.coverImage) : '-' }}</div>
                </div>
              </div>
            </div>

            <div class="shrink-0 w-56">
              <div class="rounded-2xl overflow-hidden border border-white/10 bg-white/5">
                <div v-if="(course as any)?.coverImage && coverSrc" class="w-full h-36 bg-gray-200 dark:bg-gray-700">
                  <img :src="coverSrc" class="w-full h-full object-cover" :alt="String(courseTitle)" @error="clearCoverSrc()" />
                </div>
                <div v-else class="w-full h-36 flex items-center justify-center text-xs text-subtle">
                  {{ coverLoading ? t('common.loading') : (t('admin.courses.noCover') || '无封面') }}
                </div>
              </div>
              <div class="mt-3 grid grid-cols-2 gap-2">
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-accent shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.kpi.lessons') || '节次' }}</div>
                  <div class="font-semibold mt-1 truncate">{{ lessonsCountText }}</div>
                </div>
                <div class="rounded-xl border border-white/20 dark:border-white/10 bg-white/5 glass-ultraThin glass-tint-warning shadow-sm px-3 py-2 min-w-0">
                  <div class="text-xs text-subtle">{{ t('admin.courses.kpi.reports') || '报告' }}</div>
                  <div class="font-semibold mt-1 truncate">{{ reportsCountText }}</div>
                </div>
              </div>
            </div>
          </div>
      </card>

      <card padding="md" tint="secondary">
        <div class="text-xs text-subtle mb-2">{{ t('admin.courses.navigation') || '导航' }}</div>
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <StartCard
            v-for="opt in tabOptions"
            :key="String(opt.value)"
            :label="String(opt.label)"
            :value="opt.count ?? '--'"
            :tone="opt.tone || 'blue'"
            :icon="opt.icon"
            :clickable="true"
            :active="activeTab === opt.value"
            :dense="true"
            @click="onPickTab(String(opt.value))"
          />
        </div>
      </card>

      <!-- Content -->
      <ContentPanel
        v-if="activeTab === 'content'"
        :course-id="courseId"
        :active="activeTab === 'content'"
        @counts="onContentCounts"
      />

      <!-- Students -->
      <StudentsPanel v-if="activeTab === 'students'" :course-id="courseId" :active="activeTab === 'students'" @stats="onStudentStats" />

      <!-- Grades -->
      <GradesPanel v-if="activeTab === 'grades'" :course-id="courseId" :active="activeTab === 'grades'" @counts="onGradesCounts" />

      <!-- Reports -->
      <ReportsPanel v-if="activeTab === 'reports'" :course-id="courseId" :active="activeTab === 'reports'" @counts="onReportsCounts" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Card from '@/components/ui/Card.vue'
import Button from '@/components/ui/Button.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Badge from '@/components/ui/Badge.vue'
import StartCard from '@/components/ui/StartCard.vue'
import ContentPanel from '@/features/admin/components/course/ContentPanel.vue'
import StudentsPanel from '@/features/admin/components/course/StudentsPanel.vue'
import GradesPanel from '@/features/admin/components/course/GradesPanel.vue'
import ReportsPanel from '@/features/admin/components/course/ReportsPanel.vue'
import { adminApi } from '@/api/admin.api'
import { teacherApi } from '@/api/teacher.api'
import { lessonApi } from '@/api/lesson.api'
import apiClient, { baseURL } from '@/api/config'
import { downloadBlobAsFile } from '@/utils/download'
import { parseAdminCount } from '@/features/admin/composables/useAdminCounts'
import { sameAdminResourceId } from '@/features/admin/composables/adminResourceIdentity'
import { getCategoryVariant, getDifficultyVariant } from '@/shared/utils/badgeColor'
import { localizeCategory, localizeDifficulty } from '@/shared/utils/localize'
import { BookOpenIcon, ChartBarIcon, DocumentTextIcon, UsersIcon } from '@heroicons/vue/24/outline'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const courseId = String(route.params.id || '')
const sameCourseScope = () => route.name === 'AdminCourseDetail' && String(route.params.id || '') === courseId

type TabKey = 'content' | 'students' | 'grades' | 'reports'
type TabOption = {
  value: TabKey
  label: string
  description?: string
  icon?: any
  count?: number | string | null
  tone?: 'blue' | 'emerald' | 'violet' | 'amber' | 'indigo'
  disabled?: boolean
}
const activeTab = ref<TabKey>('students')

const overviewStudentTotal = ref(0)
const rosterStudentTotal = ref<number | null>(null)
function onStudentStats(v: { total: number }) {
  rosterStudentTotal.value = v.total
}

const gradesCounts = ref<{ totalAssignments: number; totalStudents: number }>({ totalAssignments: 0, totalStudents: 0 })
function onGradesCounts(v: { totalAssignments: number; totalStudents: number }) {
  gradesCounts.value = { ...gradesCounts.value, ...(v || {}) }
}

const reportsCounts = ref<{ totalReports: number | null }>({ totalReports: null })
let reportsReported = false
function onReportsCounts(v: { totalReports: number }) {
  const total = parseAdminCount(v?.totalReports)
  if (total === undefined) return
  reportsReported = true
  reportsCounts.value.totalReports = total
}

const tabOptions = computed<TabOption[]>(() => {
  return [
    {
      value: 'content',
      label: String(t('admin.courses.tabs.content') || '内容'),
      description: String(t('admin.courses.tabs.contentDesc') || '章节与资源'),
      icon: BookOpenIcon,
      count: contentCounts.value.lessonCount,
      tone: 'violet',
    },
    {
      value: 'students',
      label: String(t('admin.courses.tabs.students') || '学生'),
      description: String(t('admin.courses.tabs.studentsDesc') || '表现与画像'),
      icon: UsersIcon,
      count: (rosterStudentTotal.value ?? overviewStudentTotal.value) || null,
      tone: 'blue',
    },
    {
      value: 'grades',
      label: String(t('admin.courses.tabs.grades') || '成绩'),
      description: String(t('admin.courses.tabs.gradesDesc') || '分析与导出'),
      icon: ChartBarIcon,
      count: gradesCounts.value.totalAssignments || null,
      tone: 'amber',
    },
    {
      value: 'reports',
      label: String(t('admin.courses.tabs.reports') || '报告'),
      description: String(t('admin.courses.tabs.reportsDesc') || '能力与历史'),
      icon: DocumentTextIcon,
      count: reportsCounts.value.totalReports,
      tone: 'emerald',
    },
  ]
})

function onPickTab(v: string) {
  if (v !== 'content' && v !== 'students' && v !== 'grades' && v !== 'reports') return
  if (activeTab.value === v) return
  const selected = tabOptions.value.find((opt) => String(opt.value) === String(v))
  if (selected?.disabled) return
  activeTab.value = v
}

const courseLoading = ref(true)
const courseError = ref<string | null>(null)
const course = ref<any>(null)
const activeEnrollments = ref<number | null>(null)
const exporting = ref(false)
const confirmedCourse = computed(() => !courseLoading.value && !courseError.value && course.value !== null
  && sameCourseScope())

const courseTitle = computed(() => course.value?.title || (t('admin.sidebar.courses') || '课程'))
const teacherName = computed(() => (course.value as any)?.teacherName || (course.value as any)?.teacher?.nickname || (course.value as any)?.teacher?.username || '-')

const courseDateRange = computed(() => {
  const s = (course.value as any)?.startDate
  const e = (course.value as any)?.endDate
  if (s && e) return `${s} ~ ${e}`
  if (s) return `${s} ~ -`
  if (e) return `- ~ ${e}`
  return '-'
})

const createdAtText = computed(() => {
  const raw = String((course.value as any)?.createdAt || '').trim()
  if (!raw) return '-'
  // Prefer a common readable format: YYYY-MM-DD HH:mm
  return raw.replace('T', ' ').slice(0, 16)
})

const reportsCountText = computed(() => reportsCounts.value.totalReports ?? '--')

const contentCounts = ref<{ lessonCount: number | null; chapterCount: number; materialCount: number | null; assignmentCount: number | null }>({
  lessonCount: null,
  chapterCount: 0,
  materialCount: null,
  assignmentCount: null,
})

let contentReported = false
function onContentCounts(v: { lessonCount: number; chapterCount: number; materialCount: number | null; assignmentCount: number | null }) {
  const lessonCount = parseAdminCount(v?.lessonCount)
  if (lessonCount === undefined) return
  contentReported = true
  contentCounts.value = { ...contentCounts.value, ...(v || {}), lessonCount }
}

async function preloadLessonCount() {
  try {
    const page = await lessonApi.getLessonsByCoursePage(courseId, 1, 1)
    if (disposed || contentReported) return
    const total = parseAdminCount(page?.total)
    if (Array.isArray(page?.items) && total !== undefined && page.items.length <= total) {
      contentCounts.value.lessonCount = total
      return
    }
  } catch (error: unknown) {
    // 旧服务可能未提供分页路由或映射；限流、网络和权限错误不重试完整列表。
    const code = (error as { code?: number } | null)?.code
    if (code == null || ![400, 404, 405, 500, 501].includes(code)) return
  }
  if (disposed || contentReported) return
  const raw: unknown = await lessonApi.getLessonsByCourse(courseId)
  const lessons = Array.isArray(raw) ? raw : (raw as { data?: unknown } | null)?.data
  if (!disposed && !contentReported && Array.isArray(lessons) && lessons.every(lesson => lesson && lesson.id != null)) {
    contentCounts.value.lessonCount = lessons.length
  }
}

async function preloadGradeCounts() {
  const raw: any = await teacherApi.getCourseAnalytics(courseId)
  if (disposed) return
  const data = raw?.data ?? raw
  // 课程分析与未筛选的学生表现列表共用同一批选课学生。
  const totalStudents = Number(data?.totalStudents ?? 0)
  if (Number.isFinite(totalStudents)) overviewStudentTotal.value = totalStudents
  const totalAssignments = Number(data?.totalAssignments ?? data?.assignmentCount ?? 0)
  if (Number.isFinite(totalAssignments)) gradesCounts.value.totalAssignments = totalAssignments
}

async function preloadReportCount() {
  const raw: any = await adminApi.pageAbilityReports({ page: 1, size: 1, courseId: Number(courseId) })
  // 报告页列表已确认总数时，初始摘要的旧响应不能覆盖它。
  if (disposed || reportsReported) return
  const total = parseAdminCount(raw?.total)
  if (total !== undefined) reportsCounts.value.totalReports = total
}

async function preloadTabCounts() {
  // 三个摘要彼此独立，慢章节/失败请求不阻塞已完成的统计展示。
  await Promise.allSettled([preloadLessonCount(), preloadGradeCounts(), preloadReportCount()])
}

function normalizeStatus(v: any): string {
  const s = String(v || '').trim()
  return s.toLowerCase()
}

function statusLabel(v: any): string {
  const s = normalizeStatus(v)
  if (s === 'draft') return String(t('admin.courseStatus.draft') || 'draft')
  if (s === 'published') return String(t('admin.courseStatus.published') || 'published')
  if (s === 'archived') return String(t('admin.courseStatus.archived') || 'archived')
  return String(v || '-')
}

function statusVariant(v: any) {
  const s = normalizeStatus(v)
  if (s === 'published') return 'success'
  if (s === 'draft') return 'secondary'
  if (s === 'archived') return 'warning'
  return 'info'
}

let disposed = false
let courseReadVersion = 0

async function reloadCourse() {
  if (disposed || (courseLoading.value && courseReadVersion > 0)) return
  const version = ++courseReadVersion
  const isCurrent = () => !disposed && version === courseReadVersion && sameCourseScope()
  clearCoverSrc()
  coverLoading.value = false
  courseLoading.value = true
  courseError.value = null
  course.value = null
  activeEnrollments.value = null
  exporting.value = false
  try {
    const res: any = await adminApi.getCourse(courseId)
    if (!isCurrent()) return
    const metadata = res && typeof res === 'object' && 'course' in res ? res.course : res
    if (!metadata || typeof metadata !== 'object' || !sameAdminResourceId(metadata.id, courseId)) {
      throw new Error(String(t('common.error') || '加载失败'))
    }
    course.value = metadata
    // 旧版扁平响应可以没有在读总数；只有明确有效的统计才显示 0。
    activeEnrollments.value = parseAdminCount(res?.activeEnrollments) ?? null
    // 封面是非关键资源：课程资料和页签无需等待图片请求完成。
    void loadCover(version)
  } catch (e: any) {
    if (isCurrent()) courseError.value = e?.message || 'Failed to load'
  } finally {
    if (isCurrent()) courseLoading.value = false
  }
}

async function onExportCourseZip() {
  if (!confirmedCourse.value || exporting.value || disposed) return
  const version = courseReadVersion
  const isCurrent = () => !disposed && version === courseReadVersion && sameCourseScope()
  exporting.value = true
  try {
    const blob = await adminApi.exportCourseDataZip({ courseId })
    if (isCurrent()) downloadBlobAsFile(blob as any, `course_${courseId}_all_data.zip`)
  } catch (e: any) {
    if (isCurrent()) courseError.value = e?.message || 'Export failed'
  } finally {
    if (isCurrent()) exporting.value = false
  }
}

const coverSrc = ref('')
const coverLoading = ref(false)
let coverObjectUrl: string | null = null

function isHttpUrl(v?: string) {
  return !!v && /^(http|https):\/\//i.test(String(v))
}

function clearCoverSrc() {
  try {
    if (coverObjectUrl) URL.revokeObjectURL(coverObjectUrl)
  } catch {}
  coverObjectUrl = null
  coverSrc.value = ''
}

async function loadCover(version: number) {
  const isCurrent = () => !disposed && version === courseReadVersion && sameCourseScope()
  if (!isCurrent()) return
  const v: any = (course.value as any)?.coverImage
  if (!v) {
    clearCoverSrc()
    return
  }
  if (isHttpUrl(v)) {
    clearCoverSrc()
    coverSrc.value = String(v)
    return
  }
  coverLoading.value = true
  try {
    const blob: any = await apiClient.get(`/files/${encodeURIComponent(String(v))}/preview`, { responseType: 'blob' })
    if (!isCurrent()) return
    clearCoverSrc()
    coverObjectUrl = URL.createObjectURL(blob)
    coverSrc.value = coverObjectUrl
  } catch {
    if (!isCurrent()) return
    clearCoverSrc()
    coverSrc.value = `${String(baseURL || '/api').replace(/\/+$/, '')}/files/${encodeURIComponent(String(v))}/preview`
  } finally {
    if (isCurrent()) coverLoading.value = false
  }
}

onUnmounted(() => {
  disposed = true
  clearCoverSrc()
})

const lessonsCountText = computed(() => contentCounts.value.lessonCount ?? '--')

watch(activeTab, (tab) => {
  router.replace({ path: route.path, query: { ...route.query, tab } })
})

watch(() => route.query.tab, (v) => {
  const next = String(v || '')
  if (next === 'content' || next === 'students' || next === 'grades' || next === 'reports') {
    if (activeTab.value !== next) activeTab.value = next
  }
})

onMounted(async () => {
  const initial = String(route.query.tab || '')
  if (initial === 'content' || initial === 'students' || initial === 'grades' || initial === 'reports') {
    activeTab.value = initial
  }
  await Promise.allSettled([reloadCourse(), preloadTabCounts()])
})
</script>

