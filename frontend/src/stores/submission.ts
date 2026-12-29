import { defineStore } from 'pinia';
import { ref, computed, triggerRef } from 'vue';
import { submissionApi } from '@/api/submission.api';
import type { Submission, SubmissionRequest, DraftRequest } from '@/types/submission';
import { useUIStore } from './ui';
import { handleApiCall } from '@/utils/api-handler';

export const useSubmissionStore = defineStore('submission', () => {
  const uiStore = useUIStore();

  // State
  const submissions = ref<Map<string, Submission>>(new Map()); // Key is assignmentId
  const loading = computed(() => uiStore.loading);

  // Map.set 已能更新按作业 ID 读取的组件；保留整表通知，让依赖截止时间的筛选也能重新计算。
  function rememberSubmission(assignmentId: string, submission: Submission) {
    submissions.value.set(assignmentId, submission);
    triggerRef(submissions);
  }

  // Actions
  const readSubmissionForAssignment = async (assignmentId: string) => {
    const result = await handleApiCall(
      async () => ({ submission: await submissionApi.getSubmissionForAssignment(assignmentId) }),
      uiStore,
      '获取提交记录失败'
    );
    if (result?.submission) {
      rememberSubmission(assignmentId, result.submission);
    }
    // 编辑器需要这次响应的快照，而不是列表之前缓存的记录。
    return result;
  };

  const fetchSubmissionForAssignment = async (assignmentId: string) => {
    return (await readSubmissionForAssignment(assignmentId)) !== null;
  };

  const submitAssignment = async (assignmentId: string, data: SubmissionRequest) => {
    const response = await handleApiCall(
      () => submissionApi.submitAssignment(assignmentId, data),
      uiStore,
      '提交作业失败',
      { successMessage: (window as any).$i18n?.t?.('student.assignments.submit.success') || '作业已成功提交' }
    );
    if (response) {
      rememberSubmission(assignmentId, response);
      return response;
    }
    return null;
  };

  const saveDraft = async (assignmentId: string, data: DraftRequest) => {
    await handleApiCall(
      () => submissionApi.saveDraft(assignmentId, data),
      uiStore,
      '保存草稿失败',
      { successMessage: '草稿已保存' }
    );
  };
  
  const getSubmissionByAssignmentId = (assignmentId: string) => {
      return computed(() => submissions.value.get(assignmentId));
  }


  return {
    submissions,
    loading,
    readSubmissionForAssignment,
    fetchSubmissionForAssignment,
    submitAssignment,
    saveDraft,
    getSubmissionByAssignmentId,
  };
});
