<template>
  <div class="min-h-screen p-6">
    <div class="max-w-7xl mx-auto">
      <div class="mb-6">
        <nav class="flex items-center space-x-2 text-sm text-gray-500 dark:text-gray-400 mb-2">
          <!-- 新增: 课程管理 -->
          <span class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="router.push('/teacher/courses')">{{ t('teacher.courses.breadcrumb') }}</span>
          <chevron-right-icon class="w-4 h-4" />
          <!-- 新增: 对应课程ID，可点击返回课程页 -->
          <span v-if="courseId" class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="goCourse()">{{ courseTitle || `#${courseId}` }}</span>
          <chevron-right-icon v-if="courseId" class="w-4 h-4" />
          <!-- 原有: 作业管理 -> 提交列表 -->
          <span class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="router.push('/teacher/assignments')">{{ t('teacher.submissions.breadcrumb.assignments') }}</span>
          <chevron-right-icon class="w-4 h-4" />
          <span>{{ t('teacher.submissions.breadcrumb.self') }}</span>
        </nav>
        <page-header :title="t('teacher.submissions.title')" :subtitle="t('teacher.submissions.subtitle')">
          <template #actions>
            <Button
              variant="primary"
              @click="remindUnsubmitted"
              :loading="reminding"
              :disabled="metadataUnavailable || reminding || !stats || stats.unsubmittedCount === 0 || isPastDue"
            >
              {{ t('teacher.submissions.actions.remindUnsubmitted') }}
            </Button>
          </template>
        </page-header>
      </div>

      <!-- Filters（与作业管理页一致：容器放在标题下方） -->
      <filter-bar tint="info" align="center" :dense="false" class="mb-6 h-19">
        <template #left>
          <div class="flex items-center gap-3 flex-wrap">
            <div class="w-auto flex items-center gap-2">
              <span class="text-sm font-semibold leading-tight text-gray-700 dark:text-gray-300">
                {{ t('teacher.submissions.filters.statusLabel') || '提交状态' }}
              </span>
              <div class="w-50">
                <glass-popover-select
                  v-model="statusFilter"
                  :options="statusOptions"
                  size="sm"
                  :fullWidth="false"
                  width="10rem"
                  tint="primary"
                />
              </div>
            </div>

            <!-- 统计摘要 -->
            <div class="hidden md:flex items-center gap-4 text-sm text-gray-600 dark:text-gray-300">
              <div>{{ t('teacher.submissions.stats.totalEnrolled') }}: <span class="font-semibold">{{ stats?.totalEnrolled ?? '—' }}</span></div>
              <div>{{ t('teacher.submissions.stats.submitted') }}: <span class="font-semibold">{{ stats?.submittedCount ?? '—' }}</span></div>
              <div>{{ t('teacher.submissions.stats.unsubmitted') }}: <span class="font-semibold">{{ stats?.unsubmittedCount ?? '—' }}</span></div>
            </div>
          </div>
        </template>

        <template #right>
          <div class="flex items-center gap-3 flex-wrap justify-end">
            <div class="w-56">
              <glass-search-input
                v-model="searchText"
                :placeholder="(t('teacher.submissions.searchPlaceholder') as string) || '搜索学生姓名'"
                size="sm"
                tint="primary"
              />
            </div>
          </div>
        </template>
      </filter-bar>

    <div v-if="loading" class="text-center py-12">{{ t('teacher.submissions.loading') }}</div>
    <div v-else>
      <card v-if="errorMessage" padding="md" tint="danger" class="text-center">
        <p class="mb-3">{{ errorMessage }}</p>
         <Button variant="info" @click="fetch(metadataUnavailable)">
           <arrow-path-icon class="w-4 h-4 mr-2" />
           {{ t('teacher.submissions.retry') }}
         </Button>
      </card>
      <card v-if="rosterUnavailable && !errorMessage" padding="md" tint="warning" class="mb-3">
        <div role="status">{{ metadataUnavailable ? metadataWarning : t('teacher.submissions.rosterUnavailable') }}</div>
        <Button size="sm" variant="info" :disabled="rosterRetrying" @click="retryRoster">{{ t('teacher.submissions.retry') }}</Button>
      </card>
      <card v-if="!errorMessage && !rosterUnavailable && displayRows.length === 0" padding="md" tint="info" class="text-center text-gray-500">{{ t('teacher.submissions.empty') }}</card>
      <div v-else-if="!errorMessage && displayRows.length" class="space-y-3">
        <card v-for="row in displayRows" :key="row.key" padding="md" tint="secondary" class="relative">
          <div class="flex items-center gap-3 pr-40 min-w-0">
            <div class="w-9 h-9">
              <user-avatar :avatar="row.avatar" :size="36">
                <div class="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
                  <user-icon class="w-4 h-4 text-gray-500" />
                </div>
              </user-avatar>
            </div>
            <div class="min-w-0">
              <div class="font-medium truncate max-w-[60vw]">{{ row.displayName || row.studentName || row.studentId }}</div>
              <div class="text-sm text-gray-500 mt-0.5">
                <template v-if="row.status && row.status !== 'unsubmitted'">
                  {{ t('teacher.submissions.submittedAt', { time: formatDate(row.submittedAt) }) }}
                  <span v-if="row.isLate" class="ml-2 text-red-600">({{ t('teacher.submissions.late') }})</span>
                </template>
                <template v-else>
                  {{ t('teacher.submissions.status.unsubmitted') }}
                </template>
              </div>
              <div class="text-xs mt-1">
                <span :class="badgeClass(row.status)">{{ statusText(row.status) }}</span>
              </div>
            </div>
          </div>
          <div class="absolute right-4 top-1/2 -translate-y-1/2">
            <Button size="sm" variant="purple" :disabled="loading" @click="goGrade(row)">
              <check-badge-icon class="w-4 h-4 mr-1" />
              {{ t('teacher.submissions.actions.grade') }}
            </Button>
          </div>
        </card>
      </div>

      <pagination-bar
        :page="currentPage"
        :page-size="pageSize"
        :total-pages="totalPages"
        :total-items="totalRows"
        :disabled="loading"
        :page-size-options="[10, 20, 50]"
        @update:page="(p:number)=> currentPage = p"
        @update:pageSize="(s:number)=>{ pageSize = s; changePageSize() }"
      />
    </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { submissionApi } from '@/api/submission.api';
import { gradeApi } from '@/api/grade.api';
import { courseApi } from '@/api/course.api';
import { assignmentApi } from '@/api/assignment.api';
import { useUIStore } from '@/stores/ui';
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { ArrowPathIcon, CheckBadgeIcon, UserIcon } from '@heroicons/vue/24/outline'
import { ChevronRightIcon } from '@heroicons/vue/24/outline';
// @ts-ignore shim for vue-i18n types in this project
import { useI18n } from 'vue-i18n'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import PageHeader from '@/components/ui/PageHeader.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import FilterBar from '@/components/ui/filters/FilterBar.vue'
import { resolveUserDisplayName } from '@/shared/utils/user'
import PaginationBar from '@/components/ui/PaginationBar.vue'
import { debounce } from '@/shared/utils/debounce'

const route = useRoute();
const router = useRouter();
const ui = useUIStore();
const { t, locale } = useI18n()

const assignmentId = route.params.assignmentId as string;
// 三份快照只在整批读取完成后替换；不要原地修改其中的记录。
const submissions = shallowRef<any[]>([]);
const students = shallowRef<any[]>([]);
const gradesByStudent = shallowRef<Record<string, any>>({});
// 作业元数据返回前，同样尚未取得提交名单。
const loading = ref(true);
const errorMessage = ref('');
let activeView = true
let loadVersion = 0
const metadataUnavailable = ref(false)
// Local text keeps the user's shared locale files untouched.
const metadataWarning = computed(() => String(locale.value).startsWith('zh')
  ? '作业信息加载失败，学生名单可能不完整。请重试，确认截止时间后才能发送提醒。'
  : 'Assignment details could not be loaded. The student list may be incomplete. Retry to check the due date before sending a reminder.')
const rosterUnavailable = ref(false)
const rosterRetrying = ref(false)
const currentPage = ref(1);
const pageSize = ref(10);
const courseId = ref<string | null>(null)
const courseTitle = ref<string | null>(null)
const stats = ref<{ totalEnrolled: number; submittedCount: number; unsubmittedCount: number } | null>(null)
const reminding = ref(false)
const isPastDue = ref(false)
const searchText = ref('')
// 搜索防抖：避免每次按键都触发全量过滤
const debouncedSearchText = ref('')
const statusFilter = ref<'all' | 'submitted' | 'graded' | 'unsubmitted'>('all')

const statusOptions = computed(() => ([
  { label: (t('teacher.submissions.filters.all') as string) || '全部', value: 'all' },
  { label: (t('teacher.submissions.filters.submitted') as string) || '已提交', value: 'submitted' },
  { label: (t('teacher.submissions.filters.graded') as string) || '已评分', value: 'graded' },
  { label: (t('teacher.submissions.filters.unsubmitted') as string) || '未提交', value: 'unsubmitted' }
]))

function parseDateLoose(v: any): number {
  if (!v) return NaN
  if (typeof v === 'number') return v
  const s = String(v)
  // support 'yyyy-MM-dd HH:mm:ss' or ISO
  const d = new Date(s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s)
  return d.getTime()
}

function formatDate(d?: string) {
  return d ? new Date(d).toLocaleString('zh-CN') : '-';
}
// removed duplicate locale hook to avoid redeclare of t
// 按行只翻译实际展示的标签；不缓存译文，切换语言和更新词条立即生效。
const submissionStatusKeys = new Map([
  ['submitted', 'teacher.submissions.status.submitted'],
  ['graded', 'teacher.submissions.status.graded'],
  ['returned', 'teacher.submissions.status.returned'],
  ['draft', 'teacher.submissions.status.draft'],
  ['late', 'teacher.submissions.status.late'],
  ['unsubmitted', 'teacher.submissions.status.unsubmitted'],
])
function statusText(s?: string) {
  const key = submissionStatusKeys.get((s || '').toLowerCase())
  return (key && t(key)) || s || '-'
}
function badgeClass(s?: string) {
  const t = (s||'').toLowerCase();
  const base = 'inline-flex items-center text-xs px-2 py-0.5 rounded-full glass-ultraThin'
  if (t==='submitted') return `${base} bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300`;
  if (t==='graded') return `${base} bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300`;
  if (t==='returned') return `${base} bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300`;
  if (t==='late') return `${base} bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300`;
  if (t==='unsubmitted') return `${base} bg-gray-100 text-gray-800 dark:bg-gray-800/60 dark:text-gray-200`;
  return `${base} bg-gray-100 text-gray-800 dark:bg-gray-800/60 dark:text-gray-200`;
}

// 读取结果先不写页面；主要提交列表失败时，保留原先统一的重试入口。
async function loadSubmissionStats() {
  try {
    const st = await assignmentApi.getAssignmentSubmissionStats(assignmentId)
    const d: any = (st as any)?.data || st
    const totalEnrolled = Number(d?.totalEnrolled || 0)
    const submittedCount = Number(d?.submittedCount || 0)
    const unsubmittedCount = Number(d?.unsubmittedCount || Math.max(0, totalEnrolled - submittedCount))
    return { totalEnrolled, submittedCount, unsubmittedCount }
  } catch {
    return undefined
  }
}

// 拉取课程学生（用于展示未提交者）
async function loadCourseRoster() {
  if (!courseId.value) return undefined
  const id = courseId.value
  try {
    const res: any = await courseApi.getCourseStudents(id, { page: 1, size: 1000 })
    const list: any[] = (res?.data?.items || res?.items || res || []) as any[]
    return list.map((u: any) => ({ id: String(u?.id || ''), name: resolveUserDisplayName(u) || u?.nickname || u?.username || String(u?.id || ''), avatar: u?.avatar || '' }))
  } catch {
    return undefined
  }
}

// 拉取该作业的成绩（用于无提交但已评分的场景）
async function loadAssignmentGrades() {
  try {
    const gres: any = await gradeApi.getGradesByAssignment(String(assignmentId), { page: 1, size: 1000 })
    const items: any[] = Array.isArray(gres?.data) ? gres.data : (Array.isArray(gres) ? gres : (Array.isArray(gres?.items) ? gres.items : (Array.isArray(gres?.data?.items) ? gres.data.items : [])))
    const map: Record<string, any> = {}
    for (const g of (items || [])) {
      const sid = String((g as any)?.studentId || (g as any)?.student_id || '')
      if (sid) map[sid] = g
    }
    return map
  } catch {
    return undefined
  }
}

// 只重试缺失的课程名单；较新的整页读取优先。
async function retryRoster() {
  if (!activeView || loading.value || !rosterUnavailable.value || rosterRetrying.value) return
  const version = loadVersion
  rosterRetrying.value = true
  try {
    // 元数据失败不同于作业确实没有课程；仅补读缺失的依赖。
    if (metadataUnavailable.value) {
      const ok = await readAssignmentMetadata(version)
      if (!ok || version !== loadVersion) return
      if (!courseId.value) {
        rosterUnavailable.value = false
        return
      }
    }
    const roster = await loadCourseRoster()
    if (version === loadVersion && roster !== undefined) {
      students.value = roster
      rosterUnavailable.value = false
    }
  } finally {
    if (version === loadVersion) rosterRetrying.value = false
  }
}

async function fetch(loadMetadata = false) {
  if (!activeView) return
  const version = ++loadVersion
  rosterRetrying.value = false
  loading.value = true
  errorMessage.value = ''
  // 只有课程名单依赖作业元数据；提交、统计和成绩可以同时开始读取。
  const metadata = loadMetadata ? readAssignmentMetadata(version) : undefined
  try {
    const [res, newStats, roster, grades] = await Promise.all([
      submissionApi.getSubmissionsByAssignment(assignmentId, { page: 1, size: 1000 }),
      loadSubmissionStats(),
      metadata ? metadata.then(() => activeView && version === loadVersion ? loadCourseRoster() : undefined) : loadCourseRoster(),
      loadAssignmentGrades(),
    ])
    if (version !== loadVersion) return
    const payload: any = (res as any)?.data ?? res
    const items = payload?.items ?? payload?.data ?? payload?.list ?? payload ?? []
    submissions.value = Array.isArray(items) ? items : []
    rosterUnavailable.value = metadataUnavailable.value || (!!courseId.value && roster === undefined)
    if (roster !== undefined) students.value = roster
    if (grades !== undefined) gradesByStudent.value = grades
    if (newStats !== undefined) stats.value = newStats
    else ui.showNotification({ type: 'error', title: t('teacher.submissions.notify.statsLoadFailed'), message: t('teacher.submissions.notify.statsLoadFailedMsg') })
  } catch (e: any) {
    // 保留原时序：先确定元数据是否需要重试，再显示该次读取的错误。
    await metadata
    if (version === loadVersion) errorMessage.value = e?.message || (t('teacher.submissions.errors.fetch') as string)
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

// 合并“所有学生”与“已提交”生成显示行
const allRows = computed(() => {
  const nowMs = Date.now()
  const submissionByStudent: Record<string, any> = {}
  for (const s of (submissions.value || [])) {
    const sid = String(s.studentId || s.student_id || '')
    if (!sid) continue
    let status = String(s.status || 'submitted').toLowerCase()
    // 若有成绩态覆盖（returned/graded 优先于提交态）
    const g = gradesByStudent.value[sid]
    const gStatusRaw = String((g as any)?.status || (g as any)?.gradeStatus || '').toLowerCase()
    if (gStatusRaw === 'returned') {
      // 若重交截止已过，且未在打回之后重新提交，则视为未提交；
      // 若已在打回之后重新提交，则显示为已提交；否则显示已退回
      const untilMs = parseDateLoose((g as any)?.resubmitUntil || (g as any)?.resubmit_until)
      const updatedMs = parseDateLoose((g as any)?.updatedAt || (g as any)?.updated_at)
      const submittedMs = parseDateLoose(s.submittedAt)
      const resubmittedAfterReturn = Number.isFinite(submittedMs) && Number.isFinite(updatedMs) && submittedMs > updatedMs
      if (resubmittedAfterReturn) {
        status = 'submitted'
      } else if (Number.isFinite(untilMs) && nowMs > untilMs) {
        status = 'unsubmitted'
      } else {
        status = 'returned'
      }
    } else if (gStatusRaw === 'published') {
      status = 'graded'
    }
    submissionByStudent[sid] = {
      key: `sub_${s.id}`,
      submissionId: s.id,
      studentId: sid,
      studentName: s.studentName || s.student_name || sid,
      avatar: s.avatar,
      submittedAt: s.submittedAt,
      isLate: !!s.isLate,
      status
    }
  }
  const rows: any[] = []
  const seenStudentIds = new Set<string>()
  for (const u of (students.value || [])) {
    const sid = String(u.id || '')
    if (!sid) continue
    seenStudentIds.add(sid)
    const existed = submissionByStudent[sid]
    if (existed) {
      const displayName = u.name
      rows.push({ ...existed, displayName, _searchKey: String(displayName || existed.studentName || existed.studentId || '').toLowerCase() })
    } else {
      const g = gradesByStudent.value[sid]
      const gStatusRaw = String((g as any)?.status || (g as any)?.gradeStatus || '').toLowerCase()
      let derivedStatus = 'unsubmitted'
      if (gStatusRaw === 'returned') {
        const untilMs = parseDateLoose((g as any)?.resubmitUntil || (g as any)?.resubmit_until)
        derivedStatus = (Number.isFinite(untilMs) && nowMs > untilMs) ? 'unsubmitted' : 'returned'
      } else if (gStatusRaw) {
        derivedStatus = 'graded'
      }
      rows.push({
        key: `stu_${sid}`,
        submissionId: null,
        studentId: sid,
        studentName: u.name || sid,
        displayName: u.name || sid,
        _searchKey: String(u.name || sid).toLowerCase(),
        avatar: u.avatar || '',
        submittedAt: null,
        isLate: false,
        status: derivedStatus
      })
    }
  }
  // 确保提交列表中的学生即使未出现在课程学生列表中也能展示
  for (const sid of Object.keys(submissionByStudent)) {
    if (seenStudentIds.has(sid)) continue
    const displayName = submissionByStudent[sid].studentName
    rows.push({ ...submissionByStudent[sid], displayName, _searchKey: String(displayName || sid).toLowerCase() })
  }
  return rows
})

const filteredRows = computed(() => {
  const keyword = debouncedSearchText.value
  if (!keyword && statusFilter.value === 'all') return allRows.value
  return allRows.value.filter(r => {
    const matchesName = !keyword || String((r as any)._searchKey || '').includes(keyword)
    const st = String(r.status || '').toLowerCase()
    const matchesStatus =
      statusFilter.value === 'all'
        ? true
        : statusFilter.value === 'unsubmitted'
          ? st === 'unsubmitted'
          : statusFilter.value === 'graded'
            ? st === 'graded'
            // “已提交”不包含“已评分”（避免混在一起）
            : (st !== 'unsubmitted' && st !== 'graded')
    return matchesName && matchesStatus
  })
})

const totalRows = computed(() => filteredRows.value.length)
const totalPages = computed(() => Math.max(1, Math.ceil(totalRows.value / pageSize.value)))
const displayRows = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  const end = start + pageSize.value
  return filteredRows.value.slice(start, end)
})

watch([pageSize, totalPages], () => {
  if (currentPage.value > totalPages.value) {
    currentPage.value = totalPages.value
  }
})

const syncDebouncedSearch = debounce(() => {
  debouncedSearchText.value = String(searchText.value || '').trim().toLowerCase()
}, 250)

watch(statusFilter, () => {
  currentPage.value = 1
})

watch(searchText, () => {
  currentPage.value = 1
  syncDebouncedSearch()
})

function goGrade(row: any) {
  if (row.submissionId) {
    router.push(`/teacher/assignments/${assignmentId}/submissions/${row.submissionId}/grade`)
  } else if (row.studentId) {
    router.push(`/teacher/assignments/${assignmentId}/students/${row.studentId}/grade`)
  }
}

function goCourse() {
  if (!courseId.value) return
  router.push(`/teacher/courses/${courseId.value}`)
}

function changePageSize() {
  currentPage.value = 1;
}

async function readAssignmentMetadata(version: number) {
  try {
    const a: any = await assignmentApi.getAssignmentById(assignmentId)
    if (!activeView || version !== loadVersion) return false
    // A successful HTTP response with missing/wrong data is not confirmed metadata.
    if (!a || typeof a !== 'object' || String(a.id) !== String(assignmentId)) {
      metadataUnavailable.value = true
      return false
    }
    const dv = a.dueDate || a.dueAt
    const dueTime = dv ? parseDateLoose(dv) : null
    if (dueTime !== null && !Number.isFinite(dueTime)) {
      metadataUnavailable.value = true
      return false
    }
    courseId.value = a.courseId ? String(a.courseId) : null
    courseTitle.value = a.courseName || null
    isPastDue.value = dueTime !== null && Date.now() > dueTime
    metadataUnavailable.value = false
    return true
  } catch {
    if (activeView && version === loadVersion) metadataUnavailable.value = true
    return false
  }
}

onMounted(async () => {
  debouncedSearchText.value = String(searchText.value || '').trim().toLowerCase()
  await fetch(true)
});

onUnmounted(() => {
  activeView = false
  ++loadVersion
  syncDebouncedSearch.cancel()
})

async function remindUnsubmitted() {
  if (reminding.value || metadataUnavailable.value) return
  reminding.value = true
  try {
    const res = await assignmentApi.remindUnsubmitted(assignmentId)
    const d: any = (res as any)?.data || res
    const sent = Number(
      d?.sent ?? d?.successCount ?? d?.success ?? d?.count ?? 0
    )
    ui.showNotification({ type: 'success', title: t('teacher.submissions.notify.remindSuccess'), message: t('teacher.submissions.notify.remindSuccessMsg', { count: sent }) as string })
    // 发送后可选择刷新统计
    await fetch()
  } catch (e) {
    ui.showNotification({ type: 'error', title: t('teacher.submissions.notify.remindFailed'), message: t('teacher.submissions.notify.remindFailedMsg') })
  } finally {
    reminding.value = false
  }
}
</script>

<style scoped>
.badge { @apply inline-block px-2 py-0.5 rounded text-xs; }
.card { @apply bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded; }
.btn { @apply inline-flex items-center justify-center px-3 py-1.5 rounded border; }
.btn-outline { @apply border-gray-300 text-gray-700 hover:bg-gray-50; }
.btn-primary { @apply bg-blue-600 text-white border-blue-600 hover:opacity-90; }
.btn-sm { @apply text-sm; }
</style>

