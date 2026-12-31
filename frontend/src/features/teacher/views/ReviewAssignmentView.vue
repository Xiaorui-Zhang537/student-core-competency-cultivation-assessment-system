<template>
  <div class="min-h-screen p-6">
    <div class="max-w-7xl mx-auto">
    <!-- Header -->
      <div class="mb-3">
      <div class="flex-1">
        <nav class="flex items-center space-x-2 text-sm text-gray-500 dark:text-gray-400 mb-2">
          <span class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="router.push('/teacher/courses')">
            {{ t('teacher.assignments.breadcrumb.courses') }}
          </span>
          <chevron-right-icon class="w-4 h-4" />
          <template v-if="hasCourseContext">
            <span class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="router.push({ name: 'TeacherCourseDetail', params: { id: effectiveCourseId } })">
              {{ currentCourseTitle }}
            </span>
            <chevron-right-icon class="w-4 h-4" />
          </template>
          <span>{{ t('teacher.assignments.breadcrumb.self') }}</span>
        </nav>
        <page-header :title="t('teacher.assignments.title')" :subtitle="t('teacher.assignments.subtitle')">
          <template #actions>
            <Button variant="primary" @click="openCreateModal" :disabled="!courseStore.courses.length">
              <plus-icon class="w-4 h-4 mr-2" />
              {{ t('teacher.assignments.actions.create') }}
            </Button>
            <Button variant="success" class="ml-2" @click="goAiGrading()">
              <inbox-arrow-down-icon class="w-4 h-4 mr-1" />
              {{ t('teacher.aiGrading.entry') }}
            </Button>
          </template>
        </page-header>
      </div>
    </div>

    <!-- Filters: 标题-选择器一排 + 状态选择器 + 右侧搜索器 -->
    <filter-bar tint="info" align="center" :dense="false" class="mb-6 h-19">
      <template #left>
        <div class="flex items-center gap-3 flex-wrap">
          <div class="w-auto flex items-center gap-2">
            <span class="text-sm font-semibold leading-tight text-gray-700 dark:text-gray-300">{{ t('teacher.assignments.filters.byCourse') }}</span>
            <div class="w-60">
            <glass-popover-select
              :model-value="selectedCourseId"
              :options="teacherCourses.map((c: any) => ({ label: c.title, value: String(c.id) }))"
                :placeholder="(t('teacher.assignments.filters.selectCourse') as string)"
                size="sm"
                :fullWidth="false"
                width="14rem"
                @update:modelValue="selectFilter('course', $event)"
              />
            </div>
          </div>

          <div class="w-auto flex items-center gap-2">
            <span class="text-sm font-semibold leading-tight text-gray-700 dark:text-gray-300">{{ t('teacher.assignments.filters.statusLabel') || '状态' }}</span>
            <div class="w-50">
              <glass-popover-select
                :model-value="statusFilter"
                :options="statusOptions"
                :placeholder="(t('teacher.assignments.filters.statusPlaceholder') as string) || '请选择状态'"
                size="sm"
                :fullWidth="false"
                width="10rem"
                @update:modelValue="selectFilter('status', $event)"
            />
            </div>
          </div>
        </div>
      </template>

      <template #right>
        <div class="w-56">
          <glass-search-input v-model="searchText" :placeholder="(t('teacher.assignments.searchPlaceholder') as string) || '搜索作业'" size="sm" />
        </div>
      </template>
    </filter-bar>

    <!-- Assignment List -->
    <div v-if="listBusy" class="text-center py-12">
      <p>{{ t('teacher.assignments.loading') }}</p>
    </div>
      <div v-else class="space-y-4 mt-4">
      <card v-for="assignment in visibleRows" :key="assignment.id" padding="md" tint="secondary" class="relative">
        <div class="min-w-0 pr-[22rem]">
          <div class="flex items-center gap-2">
            <h3 class="font-bold text-base truncate max-w-full">{{ assignment.title }}</h3>
            <badge class="ml-1" size="sm" :variant="statusVariantByDisplay(displayStatusKey(assignment))">{{ renderStatus(assignment) }}</badge>
          </div>
          <div class="text-sm text-gray-600 mt-1 truncate max-w-full" :title="assignment.description">{{ assignment.description }}</div>
          <div class="text-xs text-gray-500 mt-1">
            {{ t('teacher.assignments.list.dueDate') }}:
            <span v-if="String((assignment as any)?.assignmentType || '').toLowerCase()==='course_bound'">
              {{ t('shared.noDeadline') || '无截止' }}
            </span>
            <span v-else>
              {{ formatMinute(assignment.dueDate) }}
            </span>
            <span
              v-if="String((assignment as any)?.assignmentType || '').toLowerCase()!=='course_bound'
                && String(assignment.status).toLowerCase()==='scheduled'
                && ((assignment as any).publishAt || (assignment as any).publish_at)"
              class="ml-2"
            >
              {{ (t('teacher.assignments.modal.publishAt') as string) }}: {{ formatMinute((assignment as any).publishAt || (assignment as any).publish_at) }}
            </span>
          </div>
        </div>
        <div class="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
          <Button size="sm" variant="success" @click="() => viewSubmissions(assignment)">
            <inbox-arrow-down-icon class="w-4 h-4 mr-1" />
            {{ t('teacher.assignments.actions.viewSubmissions') }}
          </Button>
          <Button size="sm" variant="outline" @click="openEditModal(assignment)">
            <pencil-square-icon class="w-4 h-4 mr-1" />
            {{ t('teacher.assignments.actions.edit') }}
          </Button>
          <Button size="sm" variant="danger" @click="handleDeleteAssignment(assignment)">
            <trash-icon class="w-4 h-4 mr-1" />
            {{ t('teacher.assignments.actions.delete') }}
          </Button>
        </div>
      </card>
       <card v-if="!listBusy && visibleRows.length === 0" class="text-center py-12" tint="info">
        <h3 class="text-lg font-medium">{{ t('teacher.assignments.list.emptyTitle') }}</h3>
        <p class="text-gray-500">{{ selectedCourseId ? t('teacher.assignments.list.emptyDescWithCourse') : t('teacher.assignments.list.emptyDescNoCourse') }}</p>
      </card>
      <!-- Pagination（抽离为统一组件） -->
      <pagination-bar
        :page="currentPage"
        :page-size="pageSize"
        :total-pages="totalPages"
        :total-items="visibleTotal"
        :disabled="listBusy"
        :page-size-options="[10, 20, 50]"
        @update:page="(p:number)=>{ currentPage = p; handleCourseFilterChange() }"
        @update:pageSize="(s:number)=>{ pageSize = s }"
      />
    </div>

    <!-- Create/Edit Modal (GlassModal) -->
    <glass-modal v-if="showModal" :title="(isEditing ? t('teacher.assignments.modal.editTitle') : t('teacher.assignments.modal.createTitle')) as string" size="lg" heightVariant="normal" @close="closeModal">
      <div class="mb-3">
        <label class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.typeLabel') || '作业类型' }}</label>
        <div class="flex items-center gap-4 text-sm">
          <segmented-pills :model-value="assignmentType" :options="assignmentTypeOptions" size="sm" @update:modelValue="(v:any)=> assignmentType = v" />
        </div>
        <p class="mt-1 text-xs text-gray-500" v-if="assignmentType==='course_bound'">{{ t('teacher.assignments.modal.typeHintCourseBound') || '课程作业：无截止时间，可绑定到课程节次。' }}</p>
      </div>
      <div class="mb-3" v-if="assignmentType==='normal'">
        <label class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.visibility') || '可见性' }}</label>
        <div class="flex items-center gap-4 text-sm">
          <segmented-pills :model-value="publishMode" :options="publishOptions" size="sm" @update:modelValue="(v:any)=> publishMode = v" />
        </div>
        <p class="mt-1 text-xs text-gray-500">{{ t('teacher.assignments.modal.visibilityHint') || '草稿不会对学生可见；仅发布后学生才能看到并提交。' }}</p>
      </div>
      <form id="assignmentForm" @submit.prevent="handleSubmit" class="space-y-4">
        <div>
          <label for="courseId" class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.course') }}</label>
          <glass-popover-select
            :model-value="form.courseId"
            :options="courseStore.courses.map((c: any) => ({ label: c.title, value: String(c.id) }))"
            :placeholder="(t('teacher.assignments.filters.selectCourse') as string)"
            size="sm"
            tint="info"
            :disabled="isEditing"
            @update:modelValue="(v:any)=> form.courseId = String(v || '')"
          />
        </div>
        <div>
          <label for="title" class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.title') }}</label>
          <glass-input id="title" v-model="form.title" type="text" required />
        </div>
        <div>
          <label for="description" class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.description') }}</label>
          <glass-textarea id="description" v-model="form.description" :rows="3" />
        </div>
        <div class="grid grid-cols-1 gap-3">
          <div v-if="assignmentType==='normal' && publishMode==='scheduled'" class="glass-thin rounded-lg p-3" v-glass="{ strength: 'thin', interactive: true }">
            <glass-date-time-picker :label="(t('teacher.assignments.modal.publishAt') as string) || '发布时间'" v-model="form.publishAt" />
          </div>
          <div class="glass-thin rounded-lg p-3" v-glass="{ strength: 'thin', interactive: true }" v-if="assignmentType!=='course_bound'">
            <glass-date-time-picker :label="(t('teacher.assignments.modal.dueAt') as string) || (t('teacher.assignments.modal.dueDate') as string)" v-model="form.dueDate" />
            <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <span>{{ t('teacher.assignments.modal.quickHint') || '快捷设置：' }}</span>
              <Button type="button" size="xs" variant="outline" @click="quickSetDue(1)">{{ t('teacher.assignments.modal.quickRanges.1d') || '+1 天' }}</Button>
              <Button type="button" size="xs" variant="outline" @click="quickSetDue(7)">{{ t('teacher.assignments.modal.quickRanges.7d') || '+7 天' }}</Button>
              <Button type="button" size="xs" variant="outline" @click="quickSetDue(14)">{{ t('teacher.assignments.modal.quickRanges.14d') || '+14 天' }}</Button>
              <Button type="button" size="xs" variant="outline" @click="quickSetDue(30)">{{ t('teacher.assignments.modal.quickRanges.30d') || '+30 天' }}</Button>
            </div>
          </div>
        </div>
        <div>
          <label class="block text-sm font-medium mb-1">{{ t('teacher.assignments.modal.attachments') }}</label>
          <file-upload
            ref="assignmentUploader"
            :multiple="true"
            :autoUpload="false"
            :accept="'.pdf,.doc,.docx,.ppt,.pptx,.zip,image/*'"
            :upload-url="`${baseURL}/files/upload`"
            :upload-headers="uploadHeaders"
            :upload-data="assignmentUploadData"
            @update:files="onFilesUpdate"
            @upload-error="onAssignmentUploadError"
          />
          <!-- 已关联附件：复用共享 AttachmentList（无卡片模式，自定义删除操作） -->
          <div v-if="editingAssignmentId" class="mt-4">
            <h4 class="text-sm font-medium mb-2">{{ t('teacher.assignments.modal.existing') }}</h4>
            <p v-if="attachmentReadState === 'loading'" class="text-sm text-gray-500" role="status">{{ attachmentText('正在读取附件…', 'Loading attachments…') }}</p>
            <div v-if="attachmentReadState === 'error'" class="flex items-center gap-2 text-sm text-amber-600" role="status">
              <span>{{ deleteUnconfirmed ? attachmentText('未收到删除确认，请先重新读取附件列表。', 'Deletion was not confirmed. Reload the attachments first.') : attachmentText('附件读取失败，尚未确认最新列表。', 'Could not confirm the latest attachments.') }}</span>
              <Button type="button" size="xs" variant="outline" @click="retryAttachments">{{ attachmentText('重试附件', 'Retry attachments') }}</Button>
            </div>
            <attachment-list v-if="attachments.length || attachmentReadState === 'ready'" :files="attachments" :noCard="true" :showDefaultDownload="true" :hideHeader="true">
              <template #actions="{ file }">
                <Button type="button" size="sm" variant="danger" :disabled="attachmentReadState !== 'ready' || deletingAttachment" @click="confirmDeleteAttachment((file as any).id)">{{ t('teacher.assignments.modal.delete') }}</Button>
              </template>
            </attachment-list>
          </div>
        </div>
      </form>
      <template #footer>
        <Button variant="secondary" type="button" @click="closeModal">
          {{ t('teacher.assignments.modal.cancel') }}
        </Button>
        <Button variant="primary" type="submit" form="assignmentForm" :disabled="formBusy || deletingAttachment">
          {{ isEditing ? t('teacher.assignments.actions.save') : t('teacher.assignments.modal.create') }}
        </Button>
      </template>
    </glass-modal>

    <confirm-dialog
      :open="confirmOpen"
      :title="confirmDialog.state.title"
      :message="confirmDialog.state.message"
      :confirm-text="confirmDialog.state.confirmText || ((t('common.confirm') as string) || '确定')"
      :cancel-text="confirmDialog.state.cancelText || ((t('common.cancel') as string) || '取消')"
      :confirm-variant="confirmDialog.state.confirmVariant"
      @confirm="confirmDialog.onConfirm"
      @cancel="confirmDialog.onCancel"
    />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onBeforeUnmount, computed, watch } from 'vue';
import { useAssignmentStore } from '@/stores/assignment';
import { useCourseStore } from '@/stores/course';
import { useAuthStore } from '@/stores/auth';
import type { Assignment, AssignmentCreationRequest, AssignmentUpdateRequest } from '@/types/assignment';
import { useRoute, useRouter } from 'vue-router';
import Button from '@/components/ui/Button.vue'
import { ChevronRightIcon, PlusIcon, InboxArrowDownIcon, PencilSquareIcon, TrashIcon } from '@heroicons/vue/24/outline';
import FileUpload from '@/components/forms/FileUpload.vue';
import { baseURL } from '@/api/config';
import { fileApi } from '@/api/file.api';
// @ts-ignore shim for vue-i18n types in this project
import { useI18n } from 'vue-i18n'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import PageHeader from '@/components/ui/PageHeader.vue'
import GlassDateTimePicker from '@/components/ui/inputs/GlassDateTimePicker.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import Badge from '@/components/ui/Badge.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import GlassTextarea from '@/components/ui/inputs/GlassTextarea.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import SegmentedPills from '@/components/ui/SegmentedPills.vue'
import { assignmentApi } from '@/api/assignment.api'
import AttachmentList from '@/features/shared/AttachmentList.vue'
import FilterBar from '@/components/ui/filters/FilterBar.vue'
import Card from '@/components/ui/Card.vue'
import PaginationBar from '@/components/ui/PaginationBar.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { useConfirmDialog } from '@/shared/composables/useConfirmDialog'
import { useUIStore } from '@/stores/ui'

const assignmentStore = useAssignmentStore();
const courseStore = useCourseStore();
const authStore = useAuthStore();
const uiStore = useUIStore()
const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n()
const attachmentText = (zh: string, en: string) => String(locale.value).startsWith('zh') ? zh : en

const confirmDialog = useConfirmDialog({
  confirmText: (t('common.confirm') as string) || '确定',
  cancelText: (t('common.cancel') as string) || '取消',
  confirmVariant: 'danger',
})
const confirmOpen = computed(() => confirmDialog.open.value)

const showModal = ref(false);
const isEditing = ref(false);
const editingAssignmentId = ref<string | null>(null);
const publishMode = ref<'draft' | 'publish' | 'scheduled'>('draft')
const publishOptions = computed(() => ([
  { label: (t('teacher.assignments.modal.draft') as string) || '保存为草稿', value: 'draft' },
  { label: (t('teacher.assignments.modal.publishNow') as string) || '立即发布', value: 'publish' },
  { label: (t('teacher.assignments.modal.schedule') as string) || '定时发布', value: 'scheduled' },
]))
const assignmentType = ref<'normal'|'course_bound'>('normal')
const assignmentTypeOptions = computed(() => ([
  { label: (t('teacher.assignments.modal.typeNormal') as string) || '普通作业', value: 'normal' },
  { label: (t('teacher.assignments.modal.typeCourseBound') as string) || '课程作业', value: 'course_bound' },
]))
const originalStatus = ref<string>('draft')
const selectedCourseId = ref<string | null>(null);
const searchText = ref('')
const statusFilter = ref('')
const statusOptions = computed(() => ([
  { label: (t('teacher.assignments.filters.all') as string) || '全部', value: '' },
  { label: (t('teacher.courses.status.draft') as string) || '草稿', value: 'draft' },
  { label: (t('teacher.courses.status.published') as string) || '已发布', value: 'published' },
  { label: (t('teacher.assignments.status.pendingReview') as string) || '待批改', value: 'pending_review' },
  { label: (t('teacher.assignments.status.ended') as string) || '已结束', value: 'ended' },
  { label: (t('teacher.courses.status.archived') as string) || '已关闭', value: 'closed' },
  { label: (t('teacher.assignments.modal.schedule') as string) || '定时发布', value: 'scheduled' },
]))
const currentPage = ref(1);
const pageSize = ref(10);
const noInitialCourses = ref(false)
const visibleRows = computed(() => noInitialCourses.value ? [] : assignmentStore.assignments)
const visibleTotal = computed(() => noInitialCourses.value ? 0 : assignmentStore.totalAssignments || 0)
const preparingInitialList = ref(true)
// Keep this page's existing write controls busy without letting an unrelated
// breadcrumb request hide a list whose own read has already finished.
const pendingWrites = ref(0)
async function trackAssignmentWrite<T>(operation: Promise<T>) {
  ++pendingWrites.value
  try { return await operation } finally { --pendingWrites.value }
}
const listBusy = computed(() => preparingInitialList.value || assignmentStore.listPending || pendingWrites.value > 0)
const formBusy = computed(() => assignmentStore.loading || assignmentStore.listPending || pendingWrites.value > 0)
const totalPages = computed(() => {
  const total = Number(visibleTotal.value)
  const size = Number(pageSize.value || 10)
  return Math.max(1, Math.ceil(total / (size || 1)))
})

// 表单字段保持 string，避免与组件 v-model（string）类型冲突
type AssignmentFormModel = Omit<AssignmentCreationRequest, 'dueDate' | 'publishAt' | 'assignmentType'> & {
  id?: string
  dueDate: string
  publishAt: string
  assignmentType: 'normal' | 'course_bound'
}
const form = reactive<AssignmentFormModel>({
  courseId: '',
  title: '',
  description: '',
  dueDate: '',
  publishAt: '',
  assignmentType: 'normal',
});
const assignmentUploader = ref();
const assignmentUploadData = reactive<{ purpose: string; relatedId?: string | number }>({ purpose: 'assignment_attachment' });
const uploadHeaders = {
  Authorization: localStorage.getItem('token') ? `Bearer ${localStorage.getItem('token')}` : ''
};
const attachments = ref<any[]>([]);
const attachmentReadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const deletingAttachment = ref(false)
const deleteUnconfirmed = ref(false)
let attachmentVersion = 0
let attachmentVisit = 0
let deletedAttachmentIds = new Set<string>()
const resetAttachmentVisit = () => {
  ++attachmentVersion
  ++attachmentVisit
  attachments.value = []
  attachmentReadState.value = 'idle'
  deletingAttachment.value = false
  deleteUnconfirmed.value = false
  deletedAttachmentIds = new Set()
}
onBeforeUnmount(resetAttachmentVisit)

const refreshAttachments = async (assignmentId: string | number) => {
  const version = ++attachmentVersion
  const isCurrent = () => version === attachmentVersion && showModal.value && isEditing.value
    && String(editingAssignmentId.value) === String(assignmentId)
  attachmentReadState.value = 'loading'
  try {
    const res: any = await fileApi.getRelatedFiles('assignment_attachment', assignmentId)
    if (!isCurrent()) return
    if (res && typeof res === 'object' && 'code' in res && res.code !== 200) throw new Error('Unconfirmed attachment list')
    const rows = Array.isArray(res) ? res : res?.data
    if (!Array.isArray(rows) || rows.some(row => !row || row.id == null || String(row.id).trim() === '')) {
      throw new Error('Unconfirmed attachment list')
    }
    if (rows.some(row => deletedAttachmentIds.has(String(row.id)))) {
      throw new Error('Attachment list predates confirmed deletion')
    }
    attachments.value = rows
    deleteUnconfirmed.value = false
    attachmentReadState.value = 'ready'
  } catch {
    if (isCurrent()) attachmentReadState.value = 'error'
  }
}
const retryAttachments = () => {
  if (editingAssignmentId.value == null || attachmentReadState.value !== 'error' || deletingAttachment.value) return
  void refreshAttachments(editingAssignmentId.value)
}

const confirmDeleteAttachment = async (fileId: string | number) => {
  const assignmentId = editingAssignmentId.value
  const visit = attachmentVisit
  const isCurrent = () => visit === attachmentVisit && showModal.value && isEditing.value
    && String(editingAssignmentId.value) === String(assignmentId)
  if (!assignmentId || attachmentReadState.value !== 'ready' || deletingAttachment.value
    || !attachments.value.some(row => String(row.id) === String(fileId))) return
  deletingAttachment.value = true
  try {
    const ok = await confirmDialog.confirm({
      title: (t('common.confirm') as string) || '确定',
      message: (t('teacher.assignments.confirm.deleteAttachment') as string) || '确认删除该附件？'
    })
    if (!ok || !isCurrent()) return
    const receipt: unknown = await fileApi.deleteFile(String(fileId))
    if (receipt !== null && !(receipt && typeof receipt === 'object' && 'code' in receipt && receipt.code === 200 && !('data' in receipt))) throw new Error('Unconfirmed attachment deletion')
    if (!isCurrent()) return
    deletedAttachmentIds.add(String(fileId))
    attachments.value = attachments.value.filter(row => String(row.id) !== String(fileId))
    await refreshAttachments(assignmentId)
  } catch {
    if (isCurrent()) {
      ++attachmentVersion
      deleteUnconfirmed.value = true
      attachmentReadState.value = 'error'
    }
  } finally {
    if (isCurrent()) deletingAttachment.value = false
  }
}

const formatSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return (t('common.unknown') as string) || '未知';
  const units = ['B','KB','MB','GB'];
  let i = 0; let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${units[i]}`;
};
const teacherCourses = computed(() => {
  if (!authStore.user?.id) return []
  return courseStore.courses.filter(c => String(c.teacherId) === String(authStore.user?.id))
});

const currentCourseTitle = computed(() => {
  const idToUse = (route.params.id as string | undefined) || selectedCourseId.value || ''
  if (!idToUse) return ''
  const found = courseStore.courses.find(c => String(c.id) === String(idToUse)) || courseStore.currentCourse
  return found?.title || ''
})

const effectiveCourseId = computed(() => {
  const cid = route.params.id as string | undefined
  if (cid) return cid
  if (selectedCourseId.value) return selectedCourseId.value
  return ''
})

const hasCourseContext = computed(() => effectiveCourseId.value !== '')


const statusClass = (status: string) => {
  const base = 'glass-ultraThin rounded-full'
  if (status === 'success') return `${base} bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300`
  if (status === 'warning') return `${base} bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300`
  if (status === 'secondary') return `${base} bg-gray-100 text-gray-800 dark:bg-gray-800/60 dark:text-gray-200`
  if (status === 'info') return `${base} bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300`
  return `${base} bg-gray-100 text-gray-800 dark:bg-gray-800/60 dark:text-gray-200`
}

const statusVariantByDisplay = (key: string) => {
  const k = String(key || '').toLowerCase()
  if (k === 'persistent') return 'info'
  if (k === 'published') return 'success'
  if (k === 'draft' || k === 'scheduled' || k === 'pending_review') return 'warning'
  if (k === 'ended' || k === 'closed') return 'secondary'
  return 'secondary'
}

function renderStatus(a: any) {
  const k = displayStatusKey(a)
  if (k === 'persistent') return (t('teacher.assignments.status.persistent') as string) || '长期'
  if (k === 'scheduled') return (t('teacher.assignments.modal.schedule') as string) || '定时发布'
  if (k === 'draft') return (t('teacher.courses.status.draft') as string) || '草稿'
  if (k === 'published') return (t('teacher.courses.status.published') as string) || '已发布'
  if (k === 'pending_review') return (t('teacher.assignments.status.pendingReview') as string) || '待批改'
  if (k === 'ended' || k === 'closed') return (t('teacher.assignments.status.ended') as string) || '已结束'
  return k
}

const statsCache = reactive<Record<string, { readSequence: number; gradedCount?: number; ungradedCount?: number; submittedCount?: number }>>({})

function isPastDue(a: any): boolean {
  const dv = a?.dueDate || a?.dueAt
  if (!dv) return false
  const d = new Date(dv)
  if (isNaN(d.getTime())) return false
  return Date.now() > d.getTime()
}

// 仅合并同一行渲染时的并发读取；列表重载后，即使 ID 相同也允许新行请求。
const pendingStats = new WeakSet<object>()
// 只用更新的成功读取替换同一作业的统计；失败不丢弃已有结果。
let nextStatsRead = 0

async function ensureStats(a: any) {
  const id = String(a?.id || '')
  if (!id || statsCache[id] || pendingStats.has(a)) return
  pendingStats.add(a)
  const readSequence = ++nextStatsRead
  try {
    const res: any = await assignmentApi.getAssignmentSubmissionStats(id)
    if ((statsCache[id]?.readSequence ?? 0) > readSequence) return
    const d: any = res?.data || res || {}
    statsCache[id] = {
      readSequence,
      gradedCount: Number(d?.gradedCount || 0),
      ungradedCount: Number(d?.ungradedCount || Math.max(0, Number(d?.submittedCount || 0) - Number(d?.gradedCount || 0))),
      submittedCount: Number(d?.submittedCount || 0),
    }
  } catch { /* ignore */ }
  finally {
    pendingStats.delete(a)
  }
}

function displayStatusKey(a: any): 'persistent'|'draft'|'published'|'scheduled'|'closed'|'pending_review'|'ended' {
  const at = String((a as any)?.assignmentType || '').toLowerCase()
  // 课程作业：无截止/无发布时间，语义上应显示“长期”（而不是草稿/定时）
  if (at === 'course_bound') return 'persistent'
  const raw = String(a?.status || '').toLowerCase()
  if (raw === 'draft' || raw === 'scheduled' || raw === 'closed') return raw as any
  if (raw === 'published') {
    if (isPastDue(a)) {
      const id = String(a?.id || '')
      const st = statsCache[id]
      if (!st) {
        // 异步加载，先返回待批改占位
        ensureStats(a)
        return 'pending_review'
      }
      return (Number(st?.ungradedCount || 0) > 0) ? 'pending_review' : 'ended'
    }
    return 'published'
  }
  return 'draft'
}

const displayAssignments = computed(() => {
  const list = assignmentStore.assignments || []
  const filter = String(statusFilter.value || '')
  if (!filter) return list
  if (filter === 'pending_review' || filter === 'ended') {
    return list.filter((a: any) => displayStatusKey(a) === filter)
  }
  return list.filter((a: any) => String(a?.status || '').toLowerCase() === filter)
})

function formatMinute(v: any) {
  try { const d = new Date(v); if (isNaN(d.getTime())) return ''; return d.toLocaleString() } catch { return '' }
}

const resetForm = () => {
    Object.assign(form, { courseId: selectedCourseId.value || '', title: '', description: '', dueDate: '', publishAt: '', assignmentType: 'normal' });
    assignmentType.value = 'normal'
};

const openCreateModal = () => {
  if (!courseStore.courses.length) {
    uiStore.showNotification({
      type: 'warning',
      title: (t('app.notifications.warning.title') as string) || (t('common.warning') as string) || '提示',
      message: (t('teacher.assignments.alerts.createCourseFirst') as string) || '请先创建一门课程。'
    })
    return
  }
  resetAttachmentVisit()
  isEditing.value = false;
  editingAssignmentId.value = null;
  resetForm();
  if (!form.courseId && courseStore.courses.length > 0) {
      form.courseId = String(courseStore.courses[0].id);
  }
  // 创建时默认“立即发布”
  publishMode.value = 'publish'
  assignmentType.value = 'normal'
  showModal.value = true;
};

const openEditModal = (assignment: Assignment) => {
  resetAttachmentVisit()
  isEditing.value = true;
  editingAssignmentId.value = assignment.id;
  const toLocalInput = (d: any) => {
    if (!d) return ''
    try {
      const s = String(d)
      // 后端通常返回 "YYYY-MM-DD HH:mm:ss" -> 直接转为 datetime-local
      if (s.includes(' ')) {
        const [date, time] = s.split(' ')
        const [hh='00', mm='00'] = (time || '').split(':')
        return `${date}T${hh}:${mm}`
      }
      // 兜底：Date 可解析时，用本地时间格式化
      const dt = new Date(s)
      if (isNaN(dt.getTime())) return ''
      const pad = (n:number)=>String(n).padStart(2,'0')
      return `${dt.getFullYear()}-${pad(dt.getMonth()+1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`
    } catch { return '' }
  }
  Object.assign(form, {
    courseId: String(assignment.courseId),
    title: assignment.title,
    description: (assignment as any).description || '',
    dueDate: toLocalInput((assignment as any).dueDate),
    publishAt: toLocalInput((assignment as any).publishAt),
    assignmentType: (assignment as any).assignmentType || 'normal'
  });
  assignmentType.value = (form.assignmentType as any) || 'normal'
  originalStatus.value = String((assignment as any)?.status || 'draft').toLowerCase()
  showModal.value = true;
  // 加载已有附件
  refreshAttachments(assignment.id);
  const stLower = originalStatus.value
  if (assignmentType.value === 'course_bound') {
    // 课程作业不走“草稿/定时”，语义上应为长期可用
    publishMode.value = 'publish'
    form.publishAt = ''
    form.dueDate = ''
  } else {
    if (stLower === 'published') publishMode.value = 'publish'
    else if (stLower === 'scheduled') publishMode.value = 'scheduled'
    else publishMode.value = 'draft'
  }
};

const closeModal = () => {
  resetAttachmentVisit()
  showModal.value = false;
};

const handleSubmit = async () => {
  if (deletingAttachment.value) return
  const toServerTime = (v?: string | null) => {
    if (!v) return ''
    // datetime-local: YYYY-MM-DDTHH:mm → YYYY-MM-DD HH:mm:00
    return String(v).replace('T', ' ') + ':00'
  }
  // 校验：截止必须晚于发布时间/当前时间
  const baseTime = publishMode.value === 'scheduled' && form.publishAt ? new Date(form.publishAt).getTime() : Date.now()
  const due = form.dueDate ? new Date(form.dueDate).getTime() : 0
  if (assignmentType.value !== 'course_bound') {
    if (!due || due <= baseTime) {
      uiStore.showNotification({
        type: 'error',
        title: (t('teacher.assignments.modal.validation.title') as string) || (t('common.error') as string) || '错误',
        message: String(t('teacher.assignments.modal.validation.publishBeforeDue') || '截止时间必须晚于发布时间/当前时间')
      })
      return
    }
  } else {
    // 课程作业：无截止，强制清空
    form.dueDate = ''
    form.publishAt = ''
  }
  if (isEditing.value && editingAssignmentId.value) {
    const { title, description, dueDate, publishAt } = form;
    const updateData: AssignmentUpdateRequest = { title, description, dueDate: assignmentType.value==='course_bound' ? '' : toServerTime(dueDate) } as any;
    // 确保 courseId 传回后端，避免“课程ID不能为空”
    (updateData as any).courseId = form.courseId;
    // 提供默认满分，避免后端校验失败（若后端允许不更新可移除）
    (updateData as any).maxScore = (updateData as any).maxScore || 100;
    (updateData as any).assignmentType = assignmentType.value
    if (assignmentType.value === 'course_bound') {
      // 课程作业：不支持草稿/定时发布，保持长期可用
      ;(updateData as any).status = 'published'
      ;(updateData as any).publishAt = ''
    } else {
      if (publishMode.value === 'scheduled') {
        (updateData as any).status = 'scheduled'
        ;(updateData as any).publishAt = toServerTime(publishAt)
      } else if (publishMode.value === 'draft') {
        (updateData as any).status = 'draft'
      } else if (publishMode.value === 'publish') {
        (updateData as any).status = 'published'
      }
    }
    const updated = await trackAssignmentWrite(assignmentStore.updateAssignment(editingAssignmentId.value, updateData, { deferListPatch: true }));
    if (!updated) return
    // 编辑时，如有新文件被选择，则上传
    if (assignmentUploader.value) {
      assignmentUploadData.relatedId = editingAssignmentId.value;
      await assignmentUploader.value.uploadFiles?.();
      await refreshAttachments(editingAssignmentId.value);
    }
    // 若选择立即发布且之前不是已发布，则调用发布接口
    if (assignmentType.value === 'normal' && publishMode.value === 'publish' && originalStatus.value !== 'published') {
      try { await trackAssignmentWrite(assignmentStore.publishAssignment(String(editingAssignmentId.value), { deferListPatch: true })) } catch {}
    }
    // 强制刷新列表以获取后端归一化后的时间
    try {
      await handleCourseFilterChange()
    } catch {}
  } else {
    const createData: AssignmentCreationRequest = { ...form, dueDate: assignmentType.value==='course_bound' ? '' : toServerTime(form.dueDate) } as any;
    // 默认满分 100 分
    (createData as any).maxScore = 100;
    (createData as any).assignmentType = assignmentType.value
    if (assignmentType.value === 'course_bound') {
      // 课程作业默认长期可用：直接创建为已发布（无发布时间/截止时间）
      ;(createData as any).status = 'published'
      ;(createData as any).publishAt = ''
    } else if (publishMode.value === 'scheduled') {
      (createData as any).status = 'scheduled'
      ;(createData as any).publishAt = toServerTime(form.publishAt)
    } else {
      (createData as any).status = 'draft'
    }
    // 先创建作业，但不立即弹出成功提示，待附件上传完成后再关闭弹窗
    const created = await trackAssignmentWrite(assignmentStore.createAssignment(createData, { suppressNotify: true, refreshList: handleCourseFilterChange }));
    if (created) {
      const assignmentId = (created as any)?.id || (created as any)?.data?.id;
      if (assignmentId && assignmentUploader.value) {
        assignmentUploadData.relatedId = assignmentId;
        try {
          await assignmentUploader.value.uploadFiles?.();
        } catch (_) {
          // FileUpload 内部已处理错误提示，这里不打断流程
        }
      }
      // 若选择立即发布，则在附件上传完成后发布
      if (assignmentId && assignmentType.value === 'normal' && publishMode.value === 'publish') {
        try { await trackAssignmentWrite(assignmentStore.publishAssignment(String(assignmentId), { deferListPatch: true })) } catch {}
        // 发布后刷新列表，避免仍显示为草稿
        try {
          await handleCourseFilterChange()
        } catch {}
      }
    }
  }
  if (!formBusy.value) {
    // 直接关闭，无弹窗
    closeModal();
  }
};

function quickSetDue(days: number) {
  const base = (publishMode.value === 'scheduled' && form.publishAt) ? new Date(form.publishAt) : new Date()
  const dt = new Date(base.getTime() + days * 24 * 60 * 60 * 1000)
  dt.setSeconds(0, 0)
  const iso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0,16)
  form.dueDate = iso
}

const uploadFailed = ref(false);
const onAssignmentUploadError = (msg: string) => {
  uploadFailed.value = true;
  console.error('作业附件上传失败:', msg);
};

// 本地缓存当前选择的附件，用于“有附件才允许创建”的约束
const selectedFiles = ref<any[]>([]);
const onFilesUpdate = (files: any[]) => {
  selectedFiles.value = files || [];
};

const handleDeleteAssignment = async (assignment: Assignment) => {
  const ok = await confirmDialog.confirm({
    title: (t('common.confirm') as string) || '确定',
    message: (t('teacher.assignments.confirm.deleteAssignment') as string) || '确认删除该作业？'
  })
  if (!ok) return
  await trackAssignmentWrite(assignmentStore.deleteAssignment(assignment.id, String(assignment.courseId), handleCourseFilterChange));
};

  const viewSubmissions = (assignment: Assignment) => {
    // 跳转到提交列表页
    router.push(`/teacher/assignments/${assignment.id}/submissions`);
  };

let listViewActive = true
let listScope: AbortController | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined
function cancelQueuedSearch() {
  if (searchTimer !== undefined) clearTimeout(searchTimer)
  searchTimer = undefined
}
onBeforeUnmount(() => {
  listViewActive = false
  listScope?.abort()
  cancelQueuedSearch()
})
const handleCourseFilterChange = async () => {
  if (!listViewActive) return
  cancelQueuedSearch()
  listScope?.abort()
  listScope = new AbortController()
  preparingInitialList.value = false
  noInitialCourses.value = false
  const base: Parameters<typeof assignmentApi.getAssignments>[0] = { page: currentPage.value, size: pageSize.value }
  if (selectedCourseId.value) base.courseId = selectedCourseId.value
  if (searchText.value) base.keyword = searchText.value
  if (statusFilter.value) base.status = statusFilter.value
  await assignmentStore.fetchAssignments(base, listScope.signal, result => {
    // The accepted result owns both the visible rows and their page. No new GET:
    // PageHelper clamps a nonempty result, but echoes the request when total=0.
    if (result.size !== base.size || !Number.isSafeInteger(result.page) || result.page < 1 ||
        result.totalPages !== Math.ceil(result.total / result.size)) return
    if (result.total === 0 && result.items.length === 0) currentPage.value = 1
    else if (result.items.length > 0 && result.page <= result.totalPages) currentPage.value = result.page
  })
};

// 改选由下方 watch 重置页码后统一请求；重选当前项仍可刷新本页。
function selectFilter(kind: 'course' | 'status', value: unknown) {
  const filter = kind === 'course' ? selectedCourseId : statusFilter
  if (value === filter.value) {
    handleCourseFilterChange()
    return
  }
  filter.value = String(value ?? '')
}

function goAiGrading() {
  const cid = effectiveCourseId.value
  if (cid) {
    router.push({ name: 'TeacherAIGrading', query: { courseId: String(cid) } })
  } else {
    router.push({ name: 'TeacherAIGrading' })
  }
}

onMounted(async () => {
  if (!authStore.user) {
    await authStore.fetchUser();
    if (!listViewActive) return
  }
  const courses = await courseStore.fetchCourses({ page: 1, size: 100 });
  if (!listViewActive) return
  // No initial assignment read follows a confirmed empty course list. Do not show another visit’s cached rows.
  noInitialCourses.value = Array.isArray(courses) && courses.length === 0 && !listScope
  // 若带课程ID则确保 currentCourse 可用于面包屑
  const cid = route.params.id as string | undefined
  if (cid) {
    await courseStore.fetchCourseById(cid)
    if (!listViewActive) return
  }
  // 读取查询参数：courseId 用于筛选，openCreate=1 用于自动弹出创建
  const qCourseId = (route.query.courseId as string | undefined) || undefined
  const qOpenCreate = String(route.query.openCreate || '')
  if (teacherCourses.value.length > 0) {
    // 如果 URL 中没有课程ID，但需要默认上下文，选取第一门课程
    if (!cid) {
      // A changed course triggers the filter watcher; a same-value selection refreshes directly.
      selectFilter('course', qCourseId || String(teacherCourses.value[0].id))
      // 填充 currentCourse 以便面包屑能立即显示课程名
      await courseStore.fetchCourseById(selectedCourseId.value!)
      if (!listViewActive) return
    } else {
      handleCourseFilterChange()
    }
  } else {
    preparingInitialList.value = false
  }
  // 若要求自动创建作业
  if (qOpenCreate === '1') {
    if (qCourseId) {
      form.courseId = qCourseId
    } else if (!form.courseId && courseStore.courses.length > 0) {
      form.courseId = String(courseStore.courses[0].id)
    }
    openCreateModal()
  }
});

// 监听筛选与搜索（含防抖）
watch([selectedCourseId, statusFilter, pageSize], () => {
  currentPage.value = 1
  handleCourseFilterChange()
})

// 切换作业类型时，避免普通作业的“定时发布/发布时间”残留到课程作业
watch(assignmentType, (nv, ov) => {
  if (nv === ov) return
  if (nv === 'course_bound') {
    // 课程作业：长期可用，不显示/不提交发布时间与截止时间
    publishMode.value = 'publish'
    form.publishAt = ''
    form.dueDate = ''
  } else if (nv === 'normal') {
    // 从课程作业切回普通作业：给一个安全默认值
    if (!isEditing.value) publishMode.value = 'draft'
  }
})

watch(searchText, () => {
  // Invalidate the previous response now, not only when the debounce fires.
  listScope?.abort()
  currentPage.value = 1
  cancelQueuedSearch()
  searchTimer = setTimeout(handleCourseFilterChange, 300)
}, { flush: 'sync' })
</script>
