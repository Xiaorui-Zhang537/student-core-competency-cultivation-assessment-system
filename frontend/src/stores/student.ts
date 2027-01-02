import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { i18n } from '@/i18n';
import { studentApi } from '@/api/student.api';
import type { StudentDashboardData, StudentCourse } from '@/types/student';
import { useUIStore } from './ui';
import { handleApiCall } from '@/utils/api-handler';

// Validate only the wire fields consumed by the dashboard. The stats object
// identifies an aggregate; older responses can omit counters and nullable lists.
type DashboardRow = Record<string, unknown>;
const isRow = (value: unknown): value is DashboardRow =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = (value: unknown) =>
  (typeof value === 'string' && value.trim() !== '') ||
  (typeof value === 'number' && Number.isFinite(value));
const numeric = (value: unknown) =>
  value == null || (isId(value) && Number.isFinite(Number(value)));
const strings = (row: DashboardRow, keys: string[]) =>
  keys.every(key => row[key] == null || typeof row[key] === 'string');
const courseRow = (row: unknown) =>
  isRow(row) && isId(row.id) && numeric(row.progress) &&
  strings(row, ['title', 'teacherName', 'coverImage', 'coverImageUrl']);
const nullableRows = (rows: unknown, valid: (row: unknown) => boolean) =>
  rows == null || (Array.isArray(rows) && rows.every(valid));
function validDashboardAggregate(value: unknown): boolean {
  if (!isRow(value) || !isRow(value.stats)) return false;
  const stats = value.stats;
  const counters = ['overallProgress', 'activeCourses', 'pendingAssignments', 'averageScore',
    'totalStudyTime', 'weeklyStudyTime', 'unreadNotifications'];
  // Empty stats alone (or only unknown keys) are not an actual empty dashboard.
  const hasData = counters.some(key => stats[key] != null) ||
    [value.recentCourses, value.pendingAssignments, value.recentGrades].some(Array.isArray);
  return hasData && counters.every(key => numeric(stats[key])) &&
    nullableRows(value.recentCourses, courseRow) &&
    nullableRows(value.pendingAssignments, row => isRow(row) && isId(row.id) &&
      strings(row, ['title', 'courseTitle', 'dueDate'])) &&
    nullableRows(value.recentGrades, row => isRow(row) && (row.assignmentId == null || isId(row.assignmentId)) &&
      numeric(row.score) && strings(row, ['assignmentTitle', 'courseTitle', 'gradedAt']));
}

export const useStudentStore = defineStore('student', () => {
  const uiStore = useUIStore();

  // 默认仪表盘结构，避免模板首次渲染时报 undefined
  const defaultDashboardData: StudentDashboardData = {
    upcomingAssignments: [],
    activeCourses: [],
    recentGrades: [],
    overallProgress: 0,
    stats: {
      activeCourses: 0,
      pendingAssignments: 0,
      averageScore: 0,
      totalStudyTime: 0,
      weeklyStudyTime: 0,
      unreadNotifications: 0,
    },
  };

  const dashboardData = ref<StudentDashboardData>(defaultDashboardData);
  // The raw aggregate stays intact for other store consumers. Only the dashboard uses these verified rows.
  const dashboardUpcomingAssignments = ref<StudentDashboardData['upcomingAssignments']>([]);
  const hasDashboardSnapshot = ref(false);
  const dashboardReadFailed = ref(false);
  const myCourses = ref<StudentCourse[]>([]);
  const myCoursesComplete = ref(false);
  const myCoursesPage = ref<{ page: number; pages: number } | null>(null);
  const myCoursesReadFailed = ref(false);
  const loading = computed(() => uiStore.loading);
  let dashboardLoadVersion = 0;
  let myCoursesLoadVersion = 0;

  // Actions
  const fetchDashboardData = async (
    isActive: () => boolean = () => true,
    confirmAssignments?: (
      rows: StudentDashboardData['upcomingAssignments']
    ) => Promise<StudentDashboardData['upcomingAssignments']>,
  ) => {
    const loadVersion = ++dashboardLoadVersion;
    const current = () => loadVersion === dashboardLoadVersion && (!confirmAssignments || isActive());
    // The dashboard owns its spinner and inline retry. A late completion must not
    // finish another screen's global loading or leave a toast on the new screen.
    const read = async <T>(request: () => Promise<T>, fallbackMessage: string) => {
      if (!confirmAssignments) return handleApiCall(request, uiStore, fallbackMessage);
      try {
        return await request();
      } catch (error) {
        if (current()) {
          const message = (error as { message?: string } | null)?.message || fallbackMessage;
          uiStore.showNotification({ type: 'error', title: i18n.global.t('app.notifications.error.title'), message });
        }
        return null;
      }
    };
    const response = await read(() => studentApi.getDashboardData(), '获取仪表盘数据失败');
    if (!current()) return;
    if (response === null || (confirmAssignments && !validDashboardAggregate(response))) {
      dashboardReadFailed.value = true;
      return;
    }
    if (response) {
      // 适配后端 StudentDashboardResponse 到前端期望结构
      const stats = (response as any)?.stats || {};
      const recentCourses = (response as any)?.recentCourses || [];
      const pendingAssignments = (response as any)?.pendingAssignments || [];
      const recentNotifications = (response as any)?.recentNotifications || [];

      let mapped: StudentDashboardData = {
        overallProgress: Number(stats.overallProgress || 0),
        activeCourses: recentCourses.map((c: any) => ({
          id: String(c.id),
          title: c.title,
          teacherName: c.teacherName,
          progress: Number(c.progress || 0),
          coverImage: c.coverImage || c.coverImageUrl,
        })),
        upcomingAssignments: pendingAssignments.map((a: any) => ({
          id: String(a.id),
          title: a.title,
          courseTitle: a.courseTitle,
          dueDate: a.dueDate,
        })),
        recentGrades: ((response as any)?.recentGrades || []).map((g: any) => ({
          assignmentId: String(g.assignmentId || ''),
          assignmentTitle: g.assignmentTitle,
          courseTitle: g.courseTitle,
          score: Number(g.score || 0),
          gradedAt: g.gradedAt,
        })),
        stats: {
          activeCourses: Number(stats.activeCourses || 0),
          pendingAssignments: Number(stats.pendingAssignments || 0),
          averageScore: Number(stats.averageScore || 0),
          totalStudyTime: Number(stats.totalStudyTime || 0),
          weeklyStudyTime: Number(stats.weeklyStudyTime || 0),
          unreadNotifications: Number(stats.unreadNotifications || 0),
        },
      } as StudentDashboardData;

      // Fallback：若后端 recentCourses 为空，则回退到分页我的课程接口
      if (!mapped.activeCourses || mapped.activeCourses.length === 0) {
        // 页面已离开：保留上一次完整快照，不为旧页面新发补查。
        if (!isActive()) return;
        const paged = await read(
          () => studentApi.getMyCourses({ page: 1, size: 5 }),
          '获取我的课程失败'
        );
        if (!current()) return;
        if (paged) {
          const items = (paged as any)?.items ?? (Array.isArray(paged) ? paged : []);
          // An optional malformed course page is no more authoritative than a failed
          // course read. Keep the valid primary aggregate, including its assignments.
          const safeItems = confirmAssignments && !(Array.isArray(items) && items.every(courseRow)) ? [] : items;
          const fallbackCourses = (safeItems || []).slice(0, 5).map((c: any) => ({
            id: String(c.id),
            title: c.title,
            teacherName: c.teacherName,
            progress: Number(c.progress || 0),
            coverImage: c.coverImage || c.coverImageUrl,
          }));
          if (fallbackCourses.length > 0) {
            mapped = { ...mapped, activeCourses: fallbackCourses };
          }
        }
      }

      // Publish one complete dashboard: the last successful snapshot stays available on failure.
      let verified = mapped.upcomingAssignments;
      if (confirmAssignments) {
        try {
          verified = await confirmAssignments(mapped.upcomingAssignments);
        } catch {
          if (current()) dashboardReadFailed.value = true;
          return;
        }
        if (!current()) return;
      }
      dashboardData.value = { ...defaultDashboardData, ...mapped };
      dashboardUpcomingAssignments.value = verified;
      hasDashboardSnapshot.value = true;
      dashboardReadFailed.value = false;
    }
  };

  const fetchMyCourses = async (params?: { page?: number; size?: number; q?: string }, isActive?: () => boolean, requirePage = false) => {
    const loadVersion = ++myCoursesLoadVersion;
    // 仅在 q 为非空字符串时传递，避免后端将空串当作过滤条件
    const p: { page?: number; size?: number; q?: string } = { page: params?.page, size: params?.size }
    if (params?.q && params.q.trim().length > 0) p.q = params.q.trim()

    const read = () => studentApi.getMyCourses(p);
    // Membership refresh has its own inline recovery. Don't emit a global error
    // or replace a different view's snapshot when its response arrives late.
    const response = isActive
      ? await read().catch(() => null)
      : await handleApiCall(read, uiStore, '获取我的课程失败');
    if (loadVersion !== myCoursesLoadVersion || (isActive && !isActive())) return false;
    const items = Array.isArray(response) ? response : response?.items;
    if (!Array.isArray(items) || !items.every(c => c && c.id != null)) {
      // Post-write reads lock until confirmed. A failed page turn does not
      // invalidate known membership on the still-displayed, previously accepted page.
      if (!requirePage) myCoursesReadFailed.value = true;
      return false;
    }
    // Older responses without pagination metadata are displayable on initial load,
    // but must never be installed as the result of a specific page turn.
    const size = p.size ?? 12;
    const requested = p.page ?? 1;
    const page = response && !Array.isArray(response) ? response : null;
    const pages = page && Number.isSafeInteger(page.total) && page.total >= 0
      ? Math.max(1, Math.ceil(page.total / size)) : 0;
    const meta = page && !p.q && pages && page.size === size &&
      page.page === Math.min(requested, pages) &&
      items.length === Math.min(size, Math.max(0, page.total - (page.page - 1) * size))
      ? { page: page.page, pages } : null;
    if (requirePage && !meta) return false;
    myCoursesPage.value = meta;
    // Absence is evidence only for an unfiltered, complete first page.
    myCoursesComplete.value = !!meta && !!page && requested === 1 &&
      meta.page === 1 && page.total === items.length;
    myCoursesReadFailed.value = false;
    myCourses.value = items.map((c: any) => ({
      id: String(c.id),
      title: c.title || '',
      description: c.description || '',
      teacherName: c.teacherName || '',
      category: c.category || '',
      difficulty: c.difficulty ?? null,
      // 优先教师端上传封面（coverImage 为文件ID），否则退到外链/后台提供的 URL
      coverImageUrl: c.coverImage || c.coverImageUrl || '',
      progress: Number(c.progress ?? 0),
      enrolledAt: c.enrolledAt || ''
    })) as any;
    return true;
  };

  return {
    dashboardData,
    dashboardUpcomingAssignments,
    hasDashboardSnapshot,
    dashboardReadFailed,
    myCourses,
    myCoursesReadFailed,
    myCoursesComplete,
    myCoursesPage,
    loading,
    fetchDashboardData,
    fetchMyCourses,
  };
});
