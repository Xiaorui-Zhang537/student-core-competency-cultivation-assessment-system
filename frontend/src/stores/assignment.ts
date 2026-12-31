import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { assignmentApi } from '@/api/assignment.api';
import type { PaginatedResponse } from '@/types/api';
import type { Assignment, AssignmentCreationRequest, AssignmentUpdateRequest } from '@/types/assignment';
import { useUIStore } from './ui';
import { i18n } from '@/i18n'
import { handleApiCall } from '@/utils/api-handler';

type ScopedListRefresh = () => Promise<void>;
type WriteOptions = { suppressNotify?: boolean };

export const useAssignmentStore = defineStore('assignment', () => {
  const uiStore = useUIStore();

  // State
  const assignments = ref<Assignment[]>([]);
  const selectedAssignment = ref<Assignment | null>(null);
  const totalAssignments = ref(0);
  const loading = computed(() => uiStore.loading);

  const listPending = ref(false);
  let listVersion = 0;

  // Actions
  const fetchAssignments = async (
    params: Parameters<typeof assignmentApi.getAssignments>[0] = {},
    listScope?: AbortSignal,
    onAcceptedList?: (list: PaginatedResponse<Assignment>) => void,
  ) => {
    if (listScope?.aborted) return;
    const version = ++listVersion;
    listPending.value = true;
    const apiCall = params.courseId 
      ? () => assignmentApi.getAssignmentsByCourse(params.courseId!, params)
      : () => assignmentApi.getAssignments(params);

    const retire = () => { if (version === listVersion) listPending.value = false; };
    listScope?.addEventListener('abort', retire, { once: true });
    const accept = () => version === listVersion && !listScope?.aborted;
    const read = () => apiCall().catch(error => {
      if (!accept()) return null;
      if (!listScope) throw error;
      uiStore.showNotification({
        type: 'error', title: i18n.global.t('app.notifications.error.title') as string,
        message: error?.response?.data?.message || error?.message || '获取作业列表失败',
      });
      return null;
    });
    try {
      // Scoped list reads have their own pending flag. A late response must not
      // switch off global loading for a different page or operation.
      const response = listScope ? await read() : await handleApiCall(read, uiStore, '获取作业列表失败');
      if (response && accept()) {
        if (listScope && (!Array.isArray(response.items) || !Number.isSafeInteger(response.total) || response.total < 0)) {
          uiStore.showNotification({ type: 'error', title: i18n.global.t('app.notifications.error.title') as string, message: '获取作业列表失败' });
          return;
        }
        assignments.value = response.items;
        totalAssignments.value = response.total;
        onAcceptedList?.(response);
      }
    } finally {
      listScope?.removeEventListener('abort', retire);
      retire();
    }
  };
  
  const fetchAssignmentById = async (id: string, isCurrent: () => boolean = () => true) => {
    const response = await handleApiCall(
      () => assignmentApi.getAssignmentById(id),
      uiStore,
      '获取作业详情失败'
    );
    if (response && isCurrent()) {
      selectedAssignment.value = response;
    }
  };

  // A scoped readback is not the write receipt: a view that cannot refresh
  // must not turn a successful create/delete into a failed mutation or retry a write.
  const refreshAfterWrite = async (courseId: string, refreshList?: ScopedListRefresh) => {
    if (!refreshList) { await fetchAssignments({ courseId }); return; }
    try { await refreshList(); } catch { /* scoped read owns any current-view error */ }
  };

  const createAssignment = async (data: AssignmentCreationRequest, opts?: WriteOptions & { refreshList?: ScopedListRefresh }) => {
    const response = await handleApiCall(
      () => assignmentApi.createAssignment(data),
      uiStore,
      '创建作业失败'
    );
    if (response) {
      if (!opts?.suppressNotify) {
        uiStore.showNotification({ type: 'success', title: i18n.global.t('teacher.assignments.notify.createdTitle') as string, message: i18n.global.t('teacher.assignments.notify.createdMsg') as string });
      }
      await refreshAfterWrite(data.courseId, opts?.refreshList);
      return response;
    }
    return null;
  };
  
  const updateAssignment = async (id: string, data: AssignmentUpdateRequest, opts?: WriteOptions & { deferListPatch?: boolean }) => {
    const response = await handleApiCall(
      () => assignmentApi.updateAssignment(id, data),
      uiStore,
      '更新作业失败'
    );
    if (response) {
      if (!opts?.suppressNotify) {
        uiStore.showNotification({ type: 'success', title: i18n.global.t('teacher.assignments.notify.updatedTitle') as string, message: i18n.global.t('teacher.assignments.notify.updatedMsg') as string });
      }
      if (selectedAssignment.value && selectedAssignment.value.id === id) {
        selectedAssignment.value = { ...selectedAssignment.value, ...response };
      }
      if (!opts?.deferListPatch) {
        const index = assignments.value.findIndex(a => a.id === id);
        if (index !== -1) assignments.value[index] = { ...assignments.value[index], ...response };
      }
      return response;
    }
    return null;
  };

  const deleteAssignment = async (id: string, courseId: string, refreshList?: ScopedListRefresh) => {
    const response = await handleApiCall(
      () => assignmentApi.deleteAssignment(id),
      uiStore,
      '删除作业失败'
    );
    if (response) {
      uiStore.showNotification({ type: 'success', title: i18n.global.t('teacher.assignments.notify.deletedTitle') as string, message: i18n.global.t('teacher.assignments.notify.deletedMsg') as string });
      await refreshAfterWrite(courseId, refreshList);
    }
  };

  const publishAssignment = async (id: string, opts?: { deferListPatch?: boolean }) => {
      const response = await handleApiCall(() => assignmentApi.publishAssignment(id), uiStore, '发布作业失败');
      if (response) {
          uiStore.showNotification({ type: 'success', title: i18n.global.t('teacher.assignments.notify.publishedTitle') as string, message: i18n.global.t('teacher.assignments.notify.publishedMsg') as string });
          if (!opts?.deferListPatch) {
            const assignment = assignments.value.find(a => a.id === id);
            if (assignment) assignment.status = 'PUBLISHED';
          }
      }
  };

  return {
    assignments,
    selectedAssignment,
    totalAssignments,
    listPending,
    loading,
    fetchAssignments,
    fetchAssignmentById,
    createAssignment,
    updateAssignment,
    deleteAssignment,
    publishAssignment,
  };
});
