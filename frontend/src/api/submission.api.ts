import { api } from './config';
import type { PaginatedResponse } from '@/types/api';
import type { Submission, SubmissionRequest, DraftRequest } from '@/types/submission';
// Grade type will be needed later
// import type { Grade } from '@/types/grade';

export const submissionApi = {
  // Teacher fetches a submission by id
  getSubmissionById: (submissionId: string): Promise<Submission> => {
    return api.get(`/submissions/${submissionId}`);
  },
  getSubmissionForAssignment: async (assignmentId: string): Promise<Submission | null> => {
    // Jackson NON_NULL omits data for a missing row; the shared interceptor leaves that envelope intact.
    const result = await api.get<Submission | null | { code: number; message?: string }>(`/assignments/${assignmentId}/submission`);
    if (result === null) return null;
    if (result && typeof result === 'object' && 'code' in result) {
      if (result.code === 200 && !('data' in result)) return null;
      throw new Error(result.message || '获取提交记录失败');
    }
    if (!result || typeof result.status !== 'string') throw new Error('获取提交记录失败');
    return result;
  },

  // Teacher fetch submissions of an assignment (paginated)
  getSubmissionsByAssignment: (assignmentId: string, params?: { page?: number; size?: number }): Promise<PaginatedResponse<Submission>> => {
    return api.get(`/assignments/${assignmentId}/submissions`, { params });
  },

  submitAssignment: (assignmentId: string, data: SubmissionRequest): Promise<Submission> => {
    const payload = {
      ...data,
      fileIds: Array.isArray(data?.fileIds)
        ? (data.fileIds as any[]).map((v) => {
            const n = Number(v as any);
            return Number.isFinite(n) ? n : undefined;
          }).filter((v) => typeof v === 'number')
        : undefined,
    } as any;
    return api.post(`/assignments/${assignmentId}/submit`, payload);
  },

  saveDraft: (assignmentId: string, data: DraftRequest): Promise<void> => {
    // 优先使用 x-www-form-urlencoded 作为 POST body 传参，兼容部分后端仅从 request body 取 @RequestParam 的实现
    const body = new URLSearchParams();
    body.set('content', String(data?.content ?? ''));
    return api.post(`/assignments/${assignmentId}/draft`, body, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  },

  // Get grade summary for a submission (map with grade_id etc.)
  getSubmissionGrade: (submissionId: string): Promise<any> => {
    return api.get(`/submissions/${submissionId}/grade`);
  },

  // Export submission as ZIP (authorized blob)
  exportSubmission: (submissionId: string): Promise<Blob> => {
    // 注意：本项目 axios response interceptor 会“解包”response.data 并直接返回，
    // 对于文件流（blob）这里拿到的就是 Blob 本身，不要再取 response.data
    return import('./config').then(({ default: apiClient }: any) =>
      apiClient.get(`/submissions/${submissionId}/export`, { responseType: 'blob', suppressLog: true }) as unknown as Blob
    ) as unknown as Promise<Blob>;
  },

  // NOTE: These endpoints are related to grades, and will be used when Grade module is refactored.
  /*
  getMyGradedSubmissions: (): Promise<any[]> => {
    return api.get('/submissions/my/grades');
  },

  getGradeForSubmission: (submissionId: string): Promise<Grade> => {
    return api.get(`/submissions/${submissionId}/grade`);
  },
  */
};
