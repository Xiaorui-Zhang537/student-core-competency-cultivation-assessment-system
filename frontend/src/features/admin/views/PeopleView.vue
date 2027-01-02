<template>
  <div class="p-6">
    <page-header :title="t('admin.sidebar.people')" :subtitle="t('admin.title')" />

    <div class="mt-4 space-y-6">
      <admin-kpi-row :items="kpis" />
      <div v-if="pendingKeys.size" role="status" class="text-sm text-subtle">{{ t('common.loading') }}</div>
      <error-state
        v-if="kpiError"
        :title="String(t('common.error'))"
        :message="kpiError"
        :retry-label="String(t('common.retry'))"
        @retry="retryFailedKpis"
      />
      <filter-bar tint="secondary" align="center" :dense="false" class="rounded-full h-19">
        <template #left>
          <div class="flex items-center gap-3 flex-wrap">
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-subtle">{{ t('admin.people.tabSelectorLabel') || '人员类型' }}</span>
              <segmented-pills :model-value="tab" :options="tabOptions" size="sm" variant="info" @update:modelValue="onPickTab" />
            </div>
            <div class="w-auto flex items-center gap-2">
              <span class="text-xs font-medium leading-tight text-subtle">{{ t('admin.people.statusLabel') || '状态' }}</span>
              <div class="w-40">
                <glass-popover-select v-model="status" :options="statusOptions" size="sm" tint="secondary" />
              </div>
            </div>
          </div>
        </template>
        <template #right>
          <div class="flex items-center gap-2 flex-wrap justify-end">
            <div class="w-72">
              <glass-search-input
                v-model="keyword"
                :placeholder="String(t('common.search') || '搜索用户名/邮箱/学号/工号')"
                size="sm"
                tint="info"
              />
            </div>
            <Button size="sm" variant="primary" :disabled="exporting" @click="exportCsv">
              <ArrowDownTrayIcon class="w-4 h-4 mr-2" />
              {{ t('common.exportCsv') || '导出CSV' }}
            </Button>
            <Button v-if="tab === 'students'" size="sm" variant="primary" @click="router.push('/admin/courses')">
              <AcademicCapIcon class="w-4 h-4 mr-2" />
              {{ t('admin.people.gotoCourseGrades') || '按课程查看成绩' }}
            </Button>
          </div>
        </template>
      </filter-bar>

      <div v-if="tableFilters.users" v-show="tab === 'users'">
        <admin-user-table
          mode="users"
          :keyword="tableFilters.users.keyword"
          :status="tableFilters.users.status"
          roleFixed=""
          :allowCreate="true"
          :allowRoleEdit="true"
        />
      </div>
      <div v-if="tableFilters.students" v-show="tab === 'students'">
        <admin-user-table
          mode="students"
          :keyword="tableFilters.students.keyword"
          :status="tableFilters.students.status"
          roleFixed="student"
          :allowCreate="false"
          :allowRoleEdit="false"
        />
      </div>
      <div v-if="tableFilters.teachers" v-show="tab === 'teachers'">
        <admin-user-table
          mode="teachers"
          :keyword="tableFilters.teachers.keyword"
          :status="tableFilters.teachers.status"
          roleFixed="teacher"
          :allowCreate="false"
          :allowRoleEdit="false"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/ui/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import SegmentedPills from '@/components/ui/SegmentedPills.vue'
import FilterBar from '@/components/ui/filters/FilterBar.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import AdminKpiRow from '@/features/admin/components/AdminKpiRow.vue'
import AdminUserTable from '@/features/admin/components/AdminUserTable.vue'
import { InvalidAdminCountError, useAdminCounts } from '@/features/admin/composables/useAdminCounts'
import { AcademicCapIcon, ArrowDownTrayIcon, ShieldCheckIcon, UserIcon, UsersIcon } from '@heroicons/vue/24/outline'
import { adminApi } from '@/api/admin.api'
import { downloadCsv } from '@/utils/download'
import { useUIStore } from '@/stores/ui'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const counts = useAdminCounts()
const ui = useUIStore()

type PeopleTab = 'users' | 'students' | 'teachers'
function readTab(value: unknown): PeopleTab {
  return value === 'teachers' || value === 'students' ? value : 'users'
}
function readFilters() {
  return { tab: readTab(route.query.tab), keyword: String(route.query.q || ''), status: String(route.query.status || '') }
}
const initial = readFilters()
const keyword = ref(initial.keyword)
const status = ref(initial.status)
const tab = ref(initial.tab)

// 只给当前表格应用筛选。隐藏的表格保留分页，重新打开时再同步。
const tableFilters = ref<Partial<Record<PeopleTab, { keyword: string; status: string }>>>({})
watch([tab, keyword, status], ([key, keyword, status]) => {
  tableFilters.value[key] = { keyword, status }
}, { immediate: true })

const statusOptions = [
  { label: String(t('admin.people.allStatus') || t('common.all') || '全部'), value: '' },
  { label: String(t('admin.people.userStatus.active') || 'active'), value: 'active' },
  { label: String(t('admin.people.userStatus.disabled') || 'disabled'), value: 'disabled' },
]

const tabOptions = computed(() => ([
  { label: t('admin.tabs.users') || '用户', value: 'users' },
  { label: t('admin.tabs.students') || '学生', value: 'students' },
  { label: t('admin.tabs.teachers') || '教师', value: 'teachers' },
]))

const kpiQueries = { users: {}, students: { role: 'student' }, teachers: { role: 'teacher' }, disabled: { status: 'disabled' } } as const
type KpiKey = keyof typeof kpiQueries
const kpiKeys = Object.keys(kpiQueries) as KpiKey[]
const totals = ref<Partial<Record<KpiKey, number>>>({})
const pendingKeys = ref(new Set<KpiKey>())
const errors = ref<Partial<Record<KpiKey, string>>>({})
const failedKeys = computed(() => kpiKeys.filter(key => errors.value[key] !== undefined))
const kpiError = computed(() => errors.value[failedKeys.value[0]])
let active = true
const exporting = ref(false)
let exportVersion = 0
function invalidateExport() { ++exportVersion; exporting.value = false }
watch([tab, keyword, status], invalidateExport, { flush: 'sync' })

const kpis = computed(() => ([
  { label: t('admin.kpi.totalUsers') || '用户总数', value: totals.value.users ?? '—', tint: 'info' as const, icon: UsersIcon },
  { label: t('admin.kpi.students') || '学生', value: totals.value.students ?? '—', tint: 'success' as const, icon: ShieldCheckIcon },
  { label: t('admin.kpi.teachers') || '教师', value: totals.value.teachers ?? '—', tint: 'accent' as const, icon: UserIcon },
  { label: t('admin.kpi.disabledUsers') || '禁用账号', value: totals.value.disabled ?? '—', tint: 'warning' as const, icon: UsersIcon },
]))

function syncQuery() {
  if (route.name !== 'AdminPeople') return
  const current = readFilters()
  if (current.tab === tab.value && current.keyword === keyword.value && current.status === status.value) return
  void router.replace({
    path: '/admin/people',
    query: {
      ...route.query,
      tab: tab.value,
      q: keyword.value || undefined,
      status: status.value || undefined,
    }
  })
}

function onPickTab(value: unknown) {
  tab.value = readTab(value)
}

watch([tab, keyword, status], syncQuery)
watch(() => route.query, () => {
  if (route.name !== 'AdminPeople') return
  const next = readFilters()
  tab.value = next.tab
  keyword.value = next.keyword
  status.value = next.status
})

async function loadKpi(key: KpiKey) {
  if (!active || pendingKeys.value.has(key)) return
  pendingKeys.value.add(key)
  delete errors.value[key]
  try {
    const value = await counts.countUsers(kpiQueries[key])
    if (active) totals.value[key] = value
  } catch (err) {
    if (!active) return
    const message = err && typeof err === 'object' && 'message' in err ? err.message : null
    errors.value[key] = !(err instanceof InvalidAdminCountError) && typeof message === 'string' && message
      ? message : String(t('admin.people.kpiUnavailable'))
  } finally {
    if (active) pendingKeys.value.delete(key)
  }
}

function retryFailedKpis() {
  failedKeys.value.forEach(key => { void loadKpi(key) })
}

onMounted(() => { kpiKeys.forEach(key => { void loadKpi(key) }) })
onBeforeUnmount(() => { active = false; invalidateExport() })

async function exportCsv() {
  if (!active || exporting.value) return
  const version = ++exportVersion
  const currentTab = tab.value
  const isCurrent = () => active && exportVersion === version
  exporting.value = true
  try {
    const role = currentTab === 'students' ? 'student' : (currentTab === 'teachers' ? 'teacher' : undefined)
    const blob = await adminApi.exportUsersCsv({
      keyword: keyword.value.trim() || undefined,
      status: status.value.trim() || undefined,
      role,
    })
    if (!isCurrent()) return
    downloadCsv(blob, `people_${currentTab}.csv`)
    ui.showNotification({ type: 'success', title: 'OK', message: String(t('admin.tools.download') || '已下载') })
  } catch (e: any) {
    if (!isCurrent()) return
    ui.showNotification({ type: 'error', title: String(t('common.error') || '错误'), message: e?.message || 'Failed' })
  } finally {
    if (isCurrent()) exporting.value = false
  }
}
</script>

