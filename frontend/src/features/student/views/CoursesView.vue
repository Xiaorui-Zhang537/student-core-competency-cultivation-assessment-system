<template>
  <div class="p-6">
    <page-header :title="t('student.courses.title')" :subtitle="t('student.courses.subtitle')">
      <template #actions>
        <Button variant="primary" @click="showCourseStore = true">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" /></svg>
          {{ t('student.courses.browse') }}
        </Button>
      </template>
    </page-header>

    <p v-if="showPager" class="mb-3 text-sm text-muted">{{ t('student.courses.pageScope') }}</p>
    <!-- Stats (StatCard, 复用工作台四卡样式) -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
      <start-card :label="t('student.courses.active') as string" :value="courseStats.active" tone="blue" :icon="AcademicCapIcon" />
      <start-card :label="t('student.courses.completed') as string" :value="courseStats.completed" tone="emerald" :icon="CheckCircleIcon" />
      <start-card :label="t('student.courses.avgProgress') as string" :value="`${courseStats.average.toFixed(1)}%`" tone="violet" :icon="ChartBarIcon" />
    </div>

    <!-- Search and Filter (aligned with Assignments FilterBar) -->
    <div class="mb-8">
      <filter-bar tint="secondary" class="rounded-full">
        <template #left>
          <div class="flex items-center gap-4">
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('student.courses.categoryLabel') || '分类' }}</span>
              <div class="w-56">
                <glass-popover-select
                  v-model="selectedCategory"
                  :options="[{ label: t('student.courses.allCategories') as string, value: '' }, ...categoryOptions]"
                  size="sm"
                  :placeholder="t('student.courses.allCategories') as string"
                  tint="primary"
                />
              </div>
            </div>
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('student.courses.statusFilterLabel') || '状态' }}</span>
              <div class="w-44">
                <glass-popover-select
                  v-model="selectedStatus"
                  :options="statusFilterOptions"
                  size="sm"
                  tint="accent"
                />
              </div>
            </div>
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-gray-700 dark:text-gray-300">{{ t('student.courses.sortDifficultyLabel') || '难度排序' }}</span>
              <div class="w-48">
                <glass-popover-select
                  v-model="difficultyOrder"
                  :options="difficultyOrderOptions"
                  size="sm"
                  tint="secondary"
                />
              </div>
            </div>
          </div>
        </template>
        <template #right>
          <div class="relative w-56 ml-auto">
            <glass-search-input v-model="searchQuery" :placeholder="t('student.courses.searchPlaceholder') as string" size="sm" tint="info" @keyup.enter="applyImmediateSearch()" />
          </div>
        </template>
      </filter-bar>
    </div>
    
    <membership-refresh-notice v-if="!showCourseStore && membershipSync !== 'ready'"
      :reading="membershipSync === 'reading'" @retry="refreshMembership" />
    <div v-if="stalePage" role="alert" class="flex flex-wrap items-center gap-3 mb-3">
      <span>{{ t('student.courses.stalePage', { page: pager?.page }) }}</span>
      <Button variant="secondary" @click="retryMyCourses">{{ t('common.retry') }}</Button>
    </div>
    <!-- Loading or Empty State -->
    <div v-if="!pageLoaded" class="text-center py-12">
      <p>{{ t('student.courses.loading') }}</p>
    </div>
    <error-state
      v-else-if="membershipSync === 'ready' && studentStore.myCoursesReadFailed && coursesSafe.length === 0"
      :title="t('student.courses.loadFailed')"
      :retry-label="t('common.retry')"
      @retry="retryMyCourses"
    />
    <p v-else-if="showPager && filteredCourses.length === 0" role="status" class="text-center py-12">{{ t('student.courses.noPageMatches') }}</p>
    <card v-else-if="filteredCourses.length === 0 && (coursesSafe.length > 0 || membershipSync === 'ready')" class="text-center py-12" tint="info">
      <h3 class="text-lg font-medium">{{ t('student.courses.emptyTitle') }}</h3>
      <p class="text-gray-500 mt-2">{{ t('student.courses.emptyDesc') }}</p>
      <Button class="mt-4" variant="primary" @click="showCourseStore = true">{{ t('student.courses.goStore') }}</Button>
    </card>
    <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      <card
        v-for="course in filteredCourses"
        :key="course.id"
        class="overflow-hidden cursor-pointer group rounded-2xl"
        padding="none"
        :hoverable="true"
        tint="primary"
        @click="enterCourse(course)"
      >
        <div class="relative h-48 rounded-2xl overflow-hidden">
          <img v-if="getCoverSrc(course)"
               :key="coverKey(course)"
               :src="getCoverSrc(course)"
               :alt="course.title || ''"
               class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 rounded-2xl"
               @error="onCoverError(course, $event)"
          />
          <div v-else class="w-full h-full bg-gradient-to-br from-[var(--color-primary)] to-[var(--color-accent)] flex items-center justify-center">
            <span class="text-4xl font-bold text-white">{{ (course.title || '').charAt(0) }}</span>
          </div>
          <div class="absolute bottom-0 left-0 right-0 bg-black bg-opacity-50 p-4">
            <div class="flex items-center justify-between text-white text-sm mb-2">
              <span>{{ t('student.courses.progressLabel') }}</span>
              <span>{{ (Number(course.progress) || 0).toFixed(0) }}%</span>
            </div>
            <Progress
              :value="Number(course.progress || 0)"
              size="sm"
              :color="Number(course.progress || 0) >= 100 ? 'success' : 'primary'"
            />
          </div>
        </div>
        <div class="p-6">
          <h3 class="text-lg font-semibold line-clamp-2 mb-2">{{ course.title }}</h3>
          <p class="text-muted text-sm mb-4 line-clamp-2 whitespace-pre-line">{{ course.description }}</p>
          <div class="flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('student.courses.instructor') }}: {{ course.teacherName }}</span>
            <span class="font-medium" :class="course.progress === 100 ? 'text-[var(--color-success)]' : 'text-[var(--color-primary)]'">
              {{ course.progress === 100 ? t('student.courses.statusCompleted') : t('student.courses.statusOngoing') }}
            </span>
          </div>
        </div>
      </card>
    </div>

    <nav v-if="showPager && pager" :aria-label="t('student.courses.title')" class="flex flex-wrap items-center justify-center gap-3 mt-6">
      <Button variant="secondary" :disabled="membershipLocked || stalePage || pager.page <= 1" @click="turnPage(pager.page - 1)">{{ t('student.courses.previousPage') }}</Button>
      <span role="status">{{ turningPage ? t('student.courses.loading') : t('student.courses.pageNumber', { page: pager.page, pages: pager.pages }) }}</span>
      <Button variant="secondary" :disabled="membershipLocked || stalePage || pager.page >= pager.pages" @click="turnPage(pager.page + 1)">{{ t('student.courses.nextPage') }}</Button>
    </nav>
    <div v-if="failedPage !== null" role="alert" class="flex flex-wrap items-center justify-center gap-3 mt-3">
      <span>{{ t('student.courses.pageFailed', { page: failedPage }) }}</span>
      <Button variant="secondary" :disabled="membershipLocked" @click="turnPage(failedPage)">{{ t('common.retry') }}</Button>
    </div>

    <!-- Course Store Modal (GlassModal) -->
    <glass-modal v-if="showCourseStore" :title="t('student.courses.storeTitle') as string" size="xl" heightVariant="max" @close="showCourseStore=false">
      <div class="overflow-y-auto" style="max-height:74vh;">
        <membership-refresh-notice v-if="membershipSync !== 'ready'"
          :reading="membershipSync === 'reading'" @retry="refreshMembership" />
        <p v-if="catalog.state === 'waiting' || catalog.state === 'loading'" role="status" class="text-center">{{ t('student.courses.catalogLoading') }}</p>
        <error-state v-else-if="catalog.state === 'error'" :title="t('student.courses.catalogLoadFailed')"
          :retry-label="t('common.retry')" @retry="readCatalog" />
        <p v-else-if="catalog.rows.length === 0" role="status" class="text-center text-muted">{{ t('student.courses.catalogEmpty') }}</p>
        <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <card v-for="course in catalog.rows" :key="course.id" class="course-store-card">
            <h4 class="font-medium mb-2">{{ course.title }}</h4>
            <p class="text-sm text-gray-600 mb-3 whitespace-pre-line line-clamp-3">{{ course.description }}</p>
            <div class="flex flex-wrap items-center gap-2 mb-2 text-sm">
              <badge v-if="course.startDate" size="sm" variant="info">
                <span class="inline-flex items-center gap-1">📅 {{ t('student.courses.detail.startDate') }}: {{ formatDateOnly(course.startDate) }}</span>
              </badge>
              <badge v-if="course.endDate" size="sm" variant="info">
                <span class="inline-flex items-center gap-1">⏳ {{ t('student.courses.detail.endDate') }}: {{ formatDateOnly(course.endDate) }}</span>
              </badge>
            </div>
            <div class="flex flex-wrap items-center gap-2 mb-3 text-sm">
              <badge v-if="course.difficulty" size="sm" :variant="getDifficultyVariant(course.difficulty)">
                {{ t('student.courses.detail.difficulty') }}: {{ localizeDifficulty(course.difficulty, t) }}
              </badge>
              <badge v-if="course.category" size="sm" :variant="getCategoryVariant(course.category)">
                {{ t('student.courses.detail.category') }}: {{ localizeCategory(course.category, t) }}
              </badge>
              <template v-for="tag in toTagArray(course.tags)" :key="`${course.id}-${tag}`">
                <badge size="sm" :variant="getTagVariant(tag)">#{{ tag }}</badge>
              </template>
            </div>
            <div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span class="font-medium text-strong">{{ t('student.courses.detail.ratingLabel') }}</span>
              <rive-star-rating
                :value="Number(course.rating ?? 0)"
                :width="104"
                :height="28"
                :readonly="true"
                :use-rive="false"
                active-color="--color-primary"
                inactive-color="rgba(148, 163, 184, 0.28)"
                aria-label="course-store-rating"
              />
              <span class="font-semibold text-strong">{{ Number(course.rating ?? 0).toFixed(1) }}</span>
              <span class="text-xs text-muted">({{ course.reviewCount ?? 0 }} {{ t('student.courses.detail.ratingVotes') }})</span>
            </div>
            <div class="flex justify-between items-center">
              <span class="text-sm text-gray-500">{{ t('student.courses.instructor') }}: {{ course.teacherName }}</span>
              <div class="flex items-center gap-2">
                <badge v-if="isEnrollClosed(course)" size="sm" variant="warning">{{ t('student.courses.enrollClosed') || '报名已截止' }}</badge>
                <Button
                  v-if="isConfirmedMember(String(course.id))"
                  size="sm"
                  variant="danger"
                  :loading="enrollingId === `un-${String(course.id)}`"
                  :disabled="membershipLocked"
                  @click.stop="handleUnenroll(String(course.id))"
                >
                  {{ t('student.courses.unenroll') || '退课' }}
                </Button>
                <Button
                  v-else-if="needsMembershipCheck(String(course.id))"
                  size="sm"
                  variant="secondary"
                  :loading="checkingIds.has(String(course.id))"
                  :disabled="membershipLocked || checkingIds.has(String(course.id))"
                  @click.stop="checkMembership(String(course.id))"
                >
                  {{ t(checkFailed.has(String(course.id)) ? 'student.courses.retryMembershipCheck' : 'student.courses.checkMembership') }}
                </Button>
                <Button
                  v-else
                  size="sm"
                  variant="primary"
                  :loading="enrollingId === String(course.id)"
                  :disabled="isEnrollClosed(course) || membershipLocked"
                  @click.stop="startEnroll(course)"
                >
                  {{ isEnrollClosed(course) ? (t('student.courses.enrollClosed') || '报名已截止') : (t('student.courses.enroll') ) }}
                </Button>
              </div>
            </div>
          </card>
        </div>
      </div>
      <template #footer>
        <Button variant="secondary" @click="showCourseStore=false">{{ t('common.close') || '关闭' }}</Button>
      </template>
    </glass-modal>

    <!-- 入课密钥输入弹窗 -->
    <glass-modal
      v-if="enrollKeyModalVisible"
      :title="(t('student.courses.enterEnrollKey') as string) || '输入入课密钥'"
      size="sm"
      heightVariant="compact"
      @close="closeEnrollKeyModal"
    >
      <div class="space-y-4">
        <div class="text-sm text-muted">{{ t('teacher.students.enrollKey.tip') }}</div>
        <label class="block text-sm mb-1">{{ t('teacher.students.enrollKey.keyLabel') }}</label>
        <glass-input
          v-model="enrollKeyInput"
          type="password"
          :placeholder="t('teacher.students.enrollKey.placeholder') as string"
        />
      </div>
      <template #footer>
        <Button variant="secondary" @click="closeEnrollKeyModal">{{ t('common.cancel') || '取消' }}</Button>
        <Button
          variant="primary"
          :loading="enrollingId === String(enrollKeyCourseId)"
          :disabled="!enrollKeyInput || membershipLocked"
          @click="confirmEnrollWithKey"
        >
          {{ t('student.courses.enroll') }}
        </Button>
      </template>
    </glass-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import ErrorState from '@/components/ui/ErrorState.vue';
import MembershipRefreshNotice from '../components/MembershipRefreshNotice.vue';
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router';
import { useStudentStore } from '@/stores/student';
import { useUIStore } from '@/stores/ui';
import { useAuthStore } from '@/stores/auth';
import type { StudentCourse } from '@/types/student';
import type { Course as BaseCourse } from '@/types/course';
import { studentCourseMembershipApi } from '../utils/studentCourseMembershipApi';
import type { PaginatedResponse } from '@/types/api';
import { courseApi } from '@/api/course.api';
import { useI18n } from 'vue-i18n'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import StartCard from '@/components/ui/StartCard.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import PageHeader from '@/components/ui/PageHeader.vue'
import FilterBar from '@/components/ui/filters/FilterBar.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import Progress from '@/components/ui/Progress.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import Badge from '@/components/ui/Badge.vue'
import RiveStarRating from '@/components/ui/RiveStarRating.vue'
import { getDifficultyVariant, getCategoryVariant, getTagVariant } from '@/shared/utils/badgeColor'
import { localizeDifficulty, localizeCategory } from '@/shared/utils/localize'
import { api } from '@/api/config'
import { AcademicCapIcon, CheckCircleIcon, ChartBarIcon } from '@heroicons/vue/24/outline'

const router = useRouter();
const { t, locale } = useI18n()
const studentStore = useStudentStore();
const uiStore = useUIStore();
const authStore = useAuthStore();
const coverOwner = authStore.user?.id;

// The course catalogue exposes this optional field without changing shared Course types.
type Course = BaseCourse & { requireEnrollKey?: boolean | null }

// State
const showCourseStore = ref(false);
type CatalogState = { state: 'waiting' } | { state: 'loading' } | { state: 'error' } | { state: 'ready'; rows: Course[] }
const catalog = ref<CatalogState>({ state: 'waiting' })

function catalogItems(response: PaginatedResponse<Course> | { data: PaginatedResponse<Course> | null } | null) {
  if (!response || typeof response !== 'object') return null
  return ('data' in response ? response.data : response)?.items
}

async function readCatalog() {
  if (!pageActive || catalog.value.state === 'loading') return
  catalog.value = { state: 'loading' }
  try {
    const rows = catalogItems(await courseApi.getCourses({ page: 1, size: 20 }))
    if (!pageActive) return
    catalog.value = Array.isArray(rows) && rows.every(row => row && row.id != null && typeof row.title === 'string')
      ? { state: 'ready', rows }
      : { state: 'error' }
  } catch {
    if (pageActive) catalog.value = { state: 'error' }
  }
}

const enrollingId = ref<string | null>(null);
const membershipSync = ref<'ready' | 'reading' | 'failed'>('ready')
const turningPage = ref(false)
const failedPage = ref<number | null>(null)
const pager = computed(() => studentStore.myCoursesPage)
const showPager = computed(() => pageLoaded.value && (pager.value?.pages ?? 0) > 1)
// A failed first read on a return visit may leave a previous page in Pinia.
const stalePage = computed(() => showPager.value && studentStore.myCoursesReadFailed && membershipSync.value === 'ready')
const membershipLocked = computed(() => turningPage.value || enrollingId.value !== null || membershipSync.value !== 'ready')
const enrollKeyModalVisible = ref(false)
const enrollKeyCourseId = ref<string | null>(null)
const enrollKeyInput = ref('')
const searchQuery = ref('');
const debouncedQuery = ref('');
const pageLoaded = ref(false);
const debounced = (fn: Function, wait = 300) => {
  let timer: number | undefined
  return (...args: any[]) => {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => fn(...args), wait)
  }
}

const applyImmediateSearch = () => {
  // 这里实际只影响本地 computed 过滤，无需额外动作；预留 hooks 便于后续接入后端搜索
}

// 当输入变化时，延迟更新用于过滤的关键字，提升性能与体验
const updateDebounced = debounced((val: string) => { debouncedQuery.value = val }, 250)
watch(searchQuery, (val) => updateDebounced(String(val || '')))
// 初始化
debouncedQuery.value = ''

const selectedCategory = ref('');
const selectedStatus = ref<'all'|'active'|'completed'>('all')
const statusFilterOptions = computed(() => ([
  { label: (t('student.courses.statusAll') as string) || '全部', value: 'all' },
  { label: (t('student.courses.statusOngoing') as string) || '进行中', value: 'active' },
  { label: (t('student.courses.statusCompleted') as string) || '已完成', value: 'completed' }
]))
const difficultyOrder = ref<'none'|'asc'|'desc'>('none')
const difficultyOrderOptions = computed(() => ([
  { label: (t('student.courses.sortNone') as string) || '默认', value: 'none' },
  { label: (t('student.courses.sortDifficultyAsc') as string) || '难度从低到高', value: 'asc' },
  { label: (t('student.courses.sortDifficultyDesc') as string) || '难度从高到低', value: 'desc' }
]))

// Computed Properties
// 使用 storeToRefs 保证解构后仍保留响应性
const { myCourses } = storeToRefs(studentStore);
// 兜底：确保所有计算均基于数组
const coursesSafe = computed(() => Array.isArray(myCourses.value) ? myCourses.value : []);

const courseStats = computed(() => {
  const courses = coursesSafe.value
  let active = 0, completed = 0, total = 0
  for (const course of courses) {
    const progress = Number(course.progress || 0)
    if (progress < 100) active++
    else if (progress === 100) completed++
    total += progress
  }
  return { active, completed, average: courses.length ? total / courses.length : 0 }
})

const categories = computed(() => {
  const cats = new Set(coursesSafe.value.map((c: StudentCourse) => c.category).filter(Boolean));
  // Keep the active choice visible even when the next page has no courses in it.
  if (selectedCategory.value) cats.add(selectedCategory.value)
  return Array.from(cats).sort();
});

const categoryOptions = computed(() => (categories.value as string[]).map((name) => ({ label: name, value: name })))

const filteredCourses = computed(() => {
  const list = Array.isArray(coursesSafe.value) ? coursesSafe.value : []
  const q = (debouncedQuery.value || '').toLowerCase();
  const cat = selectedCategory.value || '';
  const filtered = list.filter((course: StudentCourse) => {
    const title = (course.title || '').toLowerCase();
    const searchMatch = q === '' || title.includes(q);
    const categoryMatch = cat === '' || course.category === cat;
    const statusMatch = selectedStatus.value === 'all'
      ? true
      : selectedStatus.value === 'completed'
        ? Number(course.progress || 0) >= 100
        : Number(course.progress || 0) < 100
    return searchMatch && categoryMatch && statusMatch;
  });
  const order = difficultyOrder.value
  if (order === 'none' || filtered.length < 2) return filtered
  const rank = (d?: string) => {
    const v = String(d || '').toLowerCase()
    if (v.startsWith('beginner') || v.includes('入门') || v.includes('初级')) return 1
    if (v.startsWith('intermediate') || v.includes('中级')) return 2
    if (v.startsWith('advanced') || v.includes('高级')) return 3
    return 0
  }
  // 只对筛选后的当前页分组；反转分组而不反转组内课程，保留同级顺序。
  const groups: (typeof filtered)[] = [[], [], [], []]
  for (const course of filtered) {
    groups[rank(course.difficulty || (course as { level?: string }).level)].push(course)
  }
  return (order === 'asc' ? groups : groups.reverse()).flat()
});

// Methods
const enterCourse = (course: StudentCourse) => {
  router.push(`/student/courses/${course.id}`);
};


function startEnroll(course: Course) {
  const id = String(course?.id || '')
  if (!id || membershipLocked.value || !pageActive) return
  if (course.requireEnrollKey) {
    enrollKeyCourseId.value = id
    enrollKeyInput.value = ''
    enrollKeyModalVisible.value = true
  } else {
    void mutateMembership(id, 'enroll')
  }
}

async function refreshMembership() {
  if (!pageActive || membershipSync.value === 'reading') return
  failedPage.value = null
  membershipSync.value = 'reading'
  // Preserve the original unfiltered post-write read. A retry here never sends a write.
  let confirmed = false
  try {
    confirmed = await studentStore.fetchMyCourses(undefined, () => pageActive)
  } catch {
    // A failed read never changes the outcome of the acknowledged write.
  } finally {
    if (pageActive) membershipSync.value = confirmed ? 'ready' : 'failed'
  }
}

async function mutateMembership(id: string, action: 'enroll' | 'unenroll', key?: string) {
  if (!pageActive || membershipLocked.value) return
  enrollingId.value = action === 'enroll' ? id : `un-${id}`
  try {
    try {
      if (action === 'enroll') await studentCourseMembershipApi.enroll(id, key)
      else await studentCourseMembershipApi.unenroll(id)
    } catch (error) {
      if (!pageActive) return
      const detail = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : ''
      uiStore.showNotification({ type: 'error', title: t('app.notifications.error.title'),
        message: detail || t(action === 'enroll' ? 'student.courses.enrollFailed' : 'student.courses.unenrollFailed') })
      return
    }
    if (!pageActive) return
    if (key !== undefined && enrollKeyCourseId.value === id) closeEnrollKeyModal()
    uiStore.showNotification({ type: 'success', title: t('app.notifications.success.title'),
      message: t(action === 'enroll' ? 'student.courses.enrolledNotice' : 'student.courses.unenrolledNotice') })
    clearChecks()
    await refreshMembership()
  } finally {
    if (pageActive) enrollingId.value = null
  }
}

function closeEnrollKeyModal() {
  enrollKeyModalVisible.value = false
  enrollKeyInput.value = ''
  enrollKeyCourseId.value = null
}

const confirmEnrollWithKey = () => {
  const id = enrollKeyCourseId.value
  if (id && enrollKeyInput.value) void mutateMembership(id, 'enroll', enrollKeyInput.value)
}

const enrolledCourseIds = computed(() => new Set(coursesSafe.value.map(course => String(course.id))));

// Keep explicit checks local to this page and invalidate them on a new list.
const checkedMembership = reactive(new Map<string, boolean>())
const checkingIds = reactive(new Map<string, symbol>())
const checkFailed = reactive(new Set<string>())
function clearChecks() {
  checkedMembership.clear()
  checkingIds.clear()
  checkFailed.clear()
}
watch([myCourses, () => authStore.user?.id], clearChecks, { flush: 'sync' })
const canDisplayPage = computed(() => pageLoaded.value &&
  (!studentStore.myCoursesReadFailed || membershipSync.value !== 'ready'))
function isConfirmedMember(id: string) {
  return checkedMembership.get(id) ?? (canDisplayPage.value && enrolledCourseIds.value.has(id))
}
function needsMembershipCheck(id: string) {
  return !checkedMembership.has(id) && (!canDisplayPage.value || !studentStore.myCoursesComplete)
}
async function checkMembership(id: string) {
  if (!pageActive || membershipLocked.value || checkingIds.has(id)) return
  const token = Symbol()
  checkingIds.set(id, token)
  checkFailed.delete(id)
  try {
    const enrolled = await studentCourseMembershipApi.status(id)
    if (pageActive && checkingIds.get(id) === token) checkedMembership.set(id, enrolled)
  } catch {
    if (pageActive && checkingIds.get(id) === token) checkFailed.add(id)
  } finally {
    if (checkingIds.get(id) === token) checkingIds.delete(id)
  }
}

function isEnrollClosed(course: any): boolean {
  try {
    const end = course?.endDate
    if (!end) return false
    const d = new Date(end)
    if (Number.isNaN(d.getTime())) return false
    const today = new Date()
    // 比较日期部分
    const endDateOnly = new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    return todayOnly.getTime() > endDateOnly.getTime()
  } catch { return false }
}

const handleUnenroll = (id: string) => {
  if (!pageActive || membershipLocked.value) return
  if (window.confirm(String(t('student.courses.confirmUnenroll') || '确定要退课吗？'))) {
    void mutateMembership(id, 'unenroll')
  }
}

const coverUrls = reactive(new Map<string, string>())
const coverFailures = reactive(new Set<string>())
const coverLoads = new Map<string, AbortController>()
const isDirectCover = (source: string) => /^https?:\/\//i.test(source)
const coverSource = (course: StudentCourse) => String(course.coverImageUrl || '')
const coverKey = (course: StudentCourse) => JSON.stringify([course.id, coverSource(course)])
const courseCoverKeys = computed(() => new Set(coursesSafe.value.map(coverKey)))
const ownsCovers = () => !!coverOwner && authStore.user?.id === coverOwner

function getCoverSrc(course: StudentCourse): string {
  const key = coverKey(course)
  if (!ownsCovers() || coverFailures.has(key)) return ''
  const source = coverSource(course)
  return isDirectCover(source) ? source : coverUrls.get(key) || ''
}

function onCoverError(course: StudentCourse, event: Event) {
  const img = event.currentTarget as HTMLImageElement
  if (img.isConnected && img.getAttribute('src') === getCoverSrc(course)) {
    coverFailures.add(coverKey(course))
  }
}

function releaseCover(key: string) {
  const pending = coverLoads.get(key)
  coverLoads.delete(key)
  pending?.abort()
  const url = coverUrls.get(key)
  if (url) URL.revokeObjectURL(url)
  coverUrls.delete(key)
  coverFailures.delete(key)
}

function pruneCovers(keep: ReadonlySet<string>) {
  const keys = new Set([...coverLoads.keys(), ...coverUrls.keys(), ...coverFailures])
  for (const key of keys) if (!keep.has(key)) releaseCover(key)
}

// 仅合并同一轮列表读取中路径相同的预览请求；每张卡片仍独立持有和释放自己的对象 URL。
type CoverRead = { controller: AbortController; result: Promise<Blob>; consumers: Set<AbortSignal> }
async function readCoverPreview(reads: Map<string, CoverRead>, path: string, signal: AbortSignal): Promise<Blob> {
  let pending = reads.get(path)
  if (!pending) {
    const controller = new AbortController()
    const result = api.get<Blob>(path, { responseType: 'blob', signal: controller.signal })
    pending = { controller, result, consumers: new Set() }
    reads.set(path, pending)
  }
  const read = pending
  read.consumers.add(signal)
  function release() {
    if (!read.consumers.delete(signal) || read.consumers.size || reads.get(path) !== read) return
    reads.delete(path)
    if (signal.aborted) read.controller.abort()
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    return await read.result
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}

async function loadCover(course: StudentCourse, reads: Map<string, CoverRead>) {
  const source = coverSource(course)
  const key = coverKey(course)
  if (!source || isDirectCover(source) || coverUrls.has(key) || coverLoads.has(key) || coverFailures.has(key)) return

  const controller = new AbortController()
  coverLoads.set(key, controller)
  const isCurrent = () => ownsCovers() && coverLoads.get(key) === controller && courseCoverKeys.value.has(key)
  const base = `/files/${encodeURIComponent(source)}`
  async function fetchCover(type: 'preview' | 'download') {
    const path = `${base}/${type}`
    // 下载兜底可能稍后才发起，仍然按卡片独立请求。
    const blob = type === 'preview'
      ? await readCoverPreview(reads, path, controller.signal)
      : await api.get<Blob>(path, { responseType: 'blob', signal: controller.signal })
    if (isCurrent()) coverUrls.set(key, URL.createObjectURL(blob))
  }

  try {
    try {
      await fetchCover('preview')
    } catch {
      if (isCurrent()) await fetchCover('download')
    }
  } catch {
    if (isCurrent()) coverFailures.add(key)
  } finally {
    if (coverLoads.get(key) === controller) coverLoads.delete(key)
  }
}

// 只加载可见课程的封面；筛选时保留缓存，换封面或离开页面时释放。
watch([pageLoaded, courseCoverKeys, filteredCourses, () => authStore.user?.id], ([ready, keys, visible]) => {
  const own = ownsCovers()
  pruneCovers(own ? keys : new Set())
  if (ready && own) {
    // 不跨刷新、翻页或筛选轮次复用请求。
    const reads = new Map<string, CoverRead>()
    for (const course of visible) void loadCover(course, reads)
  }
}, { flush: 'post' })

let pageActive = true
onBeforeUnmount(() => {
  pageActive = false
  pruneCovers(new Set())
})

// 同一次课程列表渲染共用英文格式器；下一次渲染重新读取设备时区。
let englishCatalogDate: Intl.DateTimeFormat | undefined
function formatDateOnly(v: any): string {
  try {
    const d = new Date(v)
    if (Number.isNaN(d.getTime())) return String(v)
    const lang = String(locale.value || 'zh-CN').toLowerCase()
    const isZh = lang.startsWith('zh')
    if (isZh) {
      const y = d.getFullYear(); const m = d.getMonth() + 1; const day = d.getDate()
      return `${y}年${m}月${day}日`
    }
    if (!englishCatalogDate) {
      englishCatalogDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
      queueMicrotask(() => { englishCatalogDate = undefined })
    }
    return englishCatalogDate.format(d)
  } catch { return String(v) }
}

function toTagArray(raw: any): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw.filter(Boolean).map((x: any) => String(x))
  if (typeof raw === 'string') return raw.split(',').map(s => s.trim()).filter(Boolean)
  return []
}

async function turnPage(page: number) {
  if (!pageActive || membershipLocked.value || stalePage.value || !pager.value || page < 1 || page > pager.value.pages) return
  turningPage.value = true
  failedPage.value = null
  try {
    const ok = await studentStore.fetchMyCourses({ page, size: 12 }, () => pageActive, true)
    if (pageActive && !ok) failedPage.value = page
  } finally {
    if (pageActive) turningPage.value = false
  }
}

const readMyCoursesPage = () => studentStore.fetchMyCourses({ page: 1, size: 12, q: '' }, () => pageActive)
async function retryMyCourses() {
  if (!pageLoaded.value) return
  pageLoaded.value = false
  try {
    await readMyCoursesPage()
  } finally {
    if (pageActive) pageLoaded.value = true
  }
}

// Lifecycle Hooks
onMounted(async () => {
  await readMyCoursesPage();
  if (!pageActive) return;
  pageLoaded.value = true;
  // 课程商店数据异步加载，不影响我的课程首屏
  void readCatalog();
});
</script>

<style scoped>
.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.line-clamp-3 {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.course-store-card {
  min-height: 21rem;
}
</style>
