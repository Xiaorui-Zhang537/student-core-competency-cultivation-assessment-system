<template>
  <div class="p-6">
    <div class="mb-4">
      <PageHeader :title="t('admin.sidebar.courses')" :subtitle="t('admin.title')" />
    </div>

    <div class="mt-4 space-y-6">
      <loading-overlay v-if="stats?.initialLoading" :text="String(t('common.loading'))" />
      <admin-kpi-row v-else-if="stats" :items="statsKpis" />
      <div v-if="stats && !stats.initialLoading && failedKeys.length" role="status" class="flex items-center gap-2 text-sm">
        <span>{{ t('admin.courses.statsUnavailable') }}</span>
        <Button size="sm" variant="outline" @click="retryStats">{{ t('common.retry') }}</Button>
      </div>
      <!-- filters (under KPI cards) -->
      <filter-bar tint="secondary" align="center" :dense="false" class="rounded-full h-19">
        <template #left>
          <div class="flex items-center gap-3 flex-wrap">
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-subtle">{{ t('admin.courses.statusLabel') || '状态' }}</span>
              <div class="w-44">
                <glass-popover-select v-model="status" :options="statusOptions" size="sm" tint="secondary" />
              </div>
            </div>

            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-subtle">{{ t('shared.course.fields.difficulty') || '难度' }}</span>
              <div class="w-44">
                <glass-popover-select v-model="difficulty" :options="difficultyOptions" size="sm" tint="secondary" />
              </div>
            </div>
          </div>
        </template>
        <template #right>
          <div class="w-72">
            <glass-search-input
              v-model="query"
              :placeholder="String(t('common.search') || '搜索课程标题/教师')"
              size="sm"
              tint="info"
            />
          </div>
        </template>
      </filter-bar>

      <loading-overlay v-if="loading" :text="String(t('common.loading') || '加载中…')" />
      <error-state
        v-else-if="error"
        :title="String(t('common.error') || '加载失败')"
        :message="error"
        :retry-label="String(t('common.retry') || '重试')"
        @retry="reload"
      />

      <card v-else padding="md" tint="secondary">
        <glass-table>
          <template #head>
            <tr>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap">
                {{ t('common.columns.id') || 'ID' }}
              </th>
              <th class="px-6 py-3 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide">
                {{ t('admin.sidebar.courses') }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap min-w-[100px]">
                {{ t('common.columns.teacher') || 'Teacher' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap min-w-[110px]">
                {{ t('common.columns.status') || 'Status' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap hidden xl:table-cell min-w-[120px]">
                {{ t('shared.course.fields.category') || '类别' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap hidden xl:table-cell min-w-[110px]">
                {{ t('shared.course.fields.difficulty') || '难度' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap hidden xl:table-cell">
                {{ t('common.columns.createdAt') || '创建时间' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap">
                {{ t('common.columns.student') || 'Students' }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap min-w-[120px]">
                {{ t('common.columns.actions') || '操作' }}
              </th>
            </tr>
          </template>

          <template #body>
            <tr v-for="c in items" :key="c.id" class="hover:bg-white/10 transition-colors duration-150">
              <td class="px-6 py-3 text-center font-mono text-xs align-middle">{{ c.id }}</td>
              <td class="px-6 py-3 align-middle">
                <div class="font-medium">{{ c.title }}</div>
                <div class="text-xs text-subtle line-clamp-1">{{ c.description }}</div>
              </td>
              <td class="px-6 py-3 text-sm text-center align-middle whitespace-nowrap">
                <span class="inline-block max-w-[9rem] truncate align-middle">
                  {{ (c as any).teacherName || (c as any).teacher?.nickname || (c as any).teacher?.username || '-' }}
                </span>
              </td>
              <td class="px-6 py-3 text-sm text-center align-middle whitespace-nowrap">
                <badge size="sm" class="whitespace-nowrap" :variant="statusVariant(c.status)">{{ statusLabel(c.status) }}</badge>
              </td>
              <td class="px-6 py-3 text-sm text-center hidden xl:table-cell align-middle whitespace-nowrap">
                <badge v-if="(c as any).category" size="sm" class="whitespace-nowrap" :variant="getCategoryVariant(String((c as any).category))">
                  {{ localizeCategory((c as any).category, t) }}
                </badge>
                <span v-else class="text-subtle">-</span>
              </td>
              <td class="px-6 py-3 text-sm text-center hidden xl:table-cell align-middle whitespace-nowrap">
                <badge v-if="(c as any).difficulty" size="sm" class="whitespace-nowrap" :variant="getDifficultyVariant(String((c as any).difficulty))">
                  {{ localizeDifficulty((c as any).difficulty, t) }}
                </badge>
                <span v-else class="text-subtle">-</span>
              </td>
              <td class="px-6 py-3 text-xs text-subtle text-center hidden xl:table-cell align-middle">
                {{ formatDateTime((c as any).createdAt) }}
              </td>
              <td class="px-6 py-3 text-sm text-center align-middle">
                {{ (c as any).enrollmentCount ?? (c as any).studentCount ?? '-' }}
              </td>
              <td class="px-6 py-3 text-center align-middle whitespace-nowrap">
                <Button size="sm" variant="primary" class="whitespace-nowrap" @click="router.push(`/admin/courses/${c.id}`)">
                  <EyeIcon class="w-4 h-4 mr-2" />
                  {{ t('common.view') || '查看' }}
                </Button>
              </td>
            </tr>

            <tr v-if="items.length === 0">
              <td colspan="9" class="px-6 py-6">
                <empty-state :title="String(t('common.empty') || '暂无数据')" />
              </td>
            </tr>
          </template>
        </glass-table>

        <pagination-bar
          :page="page"
          :page-size="pageSize"
          :total-items="total"
          :total-pages="totalPages"
          :disabled="loading"
          @update:page="(v: number) => { page = v; reload() }"
          @update:pageSize="(v: number) => { pageSize = v; page = 1; reload() }"
        />
      </card>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Card from '@/components/ui/Card.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import PaginationBar from '@/components/ui/PaginationBar.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import GlassTable from '@/components/ui/tables/GlassTable.vue'
import { adminApi } from '@/api/admin.api'
import type { Course } from '@/types/course'
import AdminKpiRow from '@/features/admin/components/AdminKpiRow.vue'
import { parseAdminCount, useAdminCounts } from '@/features/admin/composables/useAdminCounts'
import { AcademicCapIcon, EyeIcon, PencilSquareIcon, CheckBadgeIcon, ArchiveBoxIcon } from '@heroicons/vue/24/outline'
import FilterBar from '@/components/ui/filters/FilterBar.vue'
import { useRouter } from 'vue-router'
import { getCategoryVariant, getDifficultyVariant } from '@/shared/utils/badgeColor'
import { localizeCategory, localizeDifficulty } from '@/shared/utils/localize'

const { t } = useI18n()
const counts = useAdminCounts()
const router = useRouter()

const loading = ref(false)
const error = ref<string | null>(null)
const items = ref<Course[]>([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const totalPages = ref(1)

const query = ref<string>('')
const status = ref<string>('') // '' 表示全部
const difficulty = ref<string>('') // '' 表示全部

const statusOptions = [
  { label: String(t('common.all') || 'All'), value: '' },
  { label: String(t('admin.courseStatus.draft') || 'draft'), value: 'draft' },
  { label: String(t('admin.courseStatus.published') || 'published'), value: 'published' },
  { label: String(t('admin.courseStatus.archived') || 'archived'), value: 'archived' },
]

const difficultyOptions = computed(() => ([
  { label: String(t('common.all') || 'All'), value: '' },
  { label: String(t('shared.course.difficultyMap.beginner') || 'beginner'), value: 'beginner' },
  { label: String(t('shared.course.difficultyMap.intermediate') || 'intermediate'), value: 'intermediate' },
  { label: String(t('shared.course.difficultyMap.advanced') || 'advanced'), value: 'advanced' },
]))

const statKeys = ['total', 'draft', 'published', 'archived'] as const
type StatKey = typeof statKeys[number]
type StatScope = {
  initialLoading: boolean
  query?: string
  difficulty?: string
  totals: Partial<Record<StatKey, number>>
  failed: Set<StatKey>
}
const stats = ref<StatScope | null>(null)
const failedKeys = computed(() => [...(stats.value?.failed || [])])
const statsKpis = computed(() => [
  { label: t('admin.kpi.totalCourses'), value: stats.value?.totals.total ?? '-', tint: 'info' as const, icon: AcademicCapIcon },
  { label: t('admin.courseStatus.draft'), value: stats.value?.totals.draft ?? '-', tint: 'secondary' as const, icon: PencilSquareIcon },
  { label: t('admin.courseStatus.published'), value: stats.value?.totals.published ?? '-', tint: 'success' as const, icon: CheckBadgeIcon },
  { label: t('admin.courseStatus.archived'), value: stats.value?.totals.archived ?? '-', tint: 'warning' as const, icon: ArchiveBoxIcon },
])

let loadVersion = 0
let debounceTimer: ReturnType<typeof setTimeout> | undefined

async function loadStat(scope: StatScope, key: StatKey) {
  scope.failed.delete(key)
  try {
    const count = await counts.countCourses({
      query: scope.query, difficulty: scope.difficulty, status: key === 'total' ? undefined : key,
    })
    if (scope === stats.value) scope.totals[key] = count
  } catch {
    if (scope === stats.value) scope.failed.add(key)
  }
}

function reloadStats(query: string | undefined, difficulty: string | undefined, listStatus: string | undefined, listTotal: unknown) {
  // 列表和统计使用同一分页数据源；当前筛选口径完全一致时，复用已经确认的 total。
  const count = parseAdminCount(listTotal)
  const matchingKey = !listStatus ? 'total' : statKeys.find(key => key !== 'total' && key === listStatus)
  const confirmedKey = count !== undefined ? matchingKey : undefined
  const totals: Partial<Record<StatKey, number>> = {}
  if (confirmedKey !== undefined && count !== undefined) totals[confirmedKey] = count
  stats.value = { query, difficulty, initialLoading: true, totals, failed: new Set() }
  const scope = stats.value
  void Promise.all(statKeys.filter(key => key !== confirmedKey).map(key => loadStat(scope, key))).then(() => {
    if (scope === stats.value) scope.initialLoading = false
  })
}

function retryStats() {
  const scope = stats.value
  if (scope) failedKeys.value.forEach(key => { void loadStat(scope, key) })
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

function formatDateTime(v?: string) {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v)
  return d.toLocaleDateString()
}

async function reload() {
  clearTimeout(debounceTimer)
  const version = ++loadVersion
  const q = query.value || undefined
  const diff = difficulty.value || undefined
  const listStatus = status.value || undefined
  loading.value = true
  error.value = null
  try {
    const res: any = await adminApi.pageCourses({
      page: page.value,
      size: pageSize.value,
      query: q,
      status: listStatus,
      difficulty: diff,
    })
    if (version !== loadVersion) return
    items.value = (res?.items || []) as Course[]
    total.value = Number(res?.total || 0)
    totalPages.value = Number(res?.totalPages || 1)
    // 课程概览卡片：按当前 query 维度统计（不受 status filter 影响）
    reloadStats(q, diff, listStatus, res?.total)
  } catch (e: any) {
    if (version !== loadVersion) return
    error.value = e?.message || 'Failed to load'
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

watch([query, status, difficulty], ([q, , diff], [oldQ, , oldDiff]) => {
  // 在防抖期间就使旧请求失效，状态筛选不改变统计口径。
  loadVersion++
  loading.value = true
  if (q !== oldQ || diff !== oldDiff) {
    stats.value = null
  }
  page.value = 1
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(reload, 250)
}, { flush: 'sync' })

onBeforeUnmount(() => {
  stats.value = null
  loadVersion++
  clearTimeout(debounceTimer)
})

onMounted(() => {
  reload()
})
</script>
