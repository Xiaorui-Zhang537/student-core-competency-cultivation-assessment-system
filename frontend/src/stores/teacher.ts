import { defineStore } from 'pinia';
import { computed, reactive, ref } from 'vue';
import { teacherApi } from '@/api/teacher.api';
import type { CourseAnalyticsData, ClassPerformanceData } from '@/types/teacher';
import { useUIStore } from './ui';
import { handleApiCall } from '@/utils/api-handler';

// --- default placeholders to avoid undefined errors on first render ---
const defaultCourseAnalytics: CourseAnalyticsData = {
  courseId: 0,
  courseTitle: '',
  enrollmentCount: 0,
  averageCompletionRate: 0,
  averageScore: 0,
  assignmentCount: 0,
  totalStudents: 0,
  activeStudents: 0,
  totalAssignments: 0,
  completionRate: 0,
  timeSeriesData: [],
};

const defaultClassPerformance: ClassPerformanceData = {
  courseId: 0,
  courseTitle: '',
  totalStudents: 0,
  gradeStats: null,
  activityStats: null,
  gradeDistribution: [],
};
// ----------------------------------------------------------------------

// ◇ Utility to handle possible AxiosResponse wrappers
function unwrap<T>(res: any): T {
  return res && res.data !== undefined ? res.data : res;
}

type Section = 'analytics' | 'performance';
type SectionStatus = 'loading' | 'ready' | 'error';

export const useTeacherStore = defineStore('teacher', () => {
  const uiStore = useUIStore();

  // State
  const courseAnalytics = ref<CourseAnalyticsData>({ ...defaultCourseAnalytics });
  const classPerformance = ref<ClassPerformanceData>({ ...defaultClassPerformance });
  const loading = ref(false);
  const sectionStatus = reactive<Record<Section, SectionStatus>>({ analytics: 'loading', performance: 'loading' });
  const overviewReady = computed(() => sectionStatus.analytics === 'ready');
  let overviewCourseId: string | null = null;
  let overviewSequence = 0;

  const loadAnalytics = (id: string) =>
    handleApiCall(() => teacherApi.getCourseAnalytics(id), uiStore, '获取课程分析数据失败');
  const loadPerformance = (id: string) =>
    handleApiCall(() => teacherApi.getClassPerformance(id), uiStore, '获取班级表现数据失败');

  function setAnalytics(result: CourseAnalyticsData | null) {
    sectionStatus.analytics = result ? 'ready' : 'error';
    if (result) courseAnalytics.value = { ...defaultCourseAnalytics, ...unwrap<CourseAnalyticsData>(result) };
  }

  function setPerformance(result: ClassPerformanceData | null) {
    sectionStatus.performance = result ? 'ready' : 'error';
    if (result) classPerformance.value = { ...defaultClassPerformance, ...unwrap<ClassPerformanceData>(result) };
  }

  const fetchCourseOverview = async (courseId: string) => {
    const sequence = ++overviewSequence;
    loading.value = true;
    overviewCourseId = courseId;
    sectionStatus.analytics = sectionStatus.performance = 'loading';
    courseAnalytics.value = { ...defaultCourseAnalytics };
    classPerformance.value = { ...defaultClassPerformance };

    // 指标卡和图表作为一组，只接受最后一次切课的结果。
    try {
      const [analytics, performance] = await Promise.all([loadAnalytics(courseId), loadPerformance(courseId)]);
      if (sequence !== overviewSequence) return false;
      setAnalytics(analytics);
      setPerformance(performance);
      return true;
    } finally {
      if (sequence === overviewSequence) loading.value = false;
    }
  };

  // 只重试失败的面板；切课、离开工作台后不提交旧结果。
  const retryOverviewSection = async (courseId: string, section: Section, isCurrent: () => boolean) => {
    if (courseId !== overviewCourseId || sectionStatus[section] !== 'error' || !isCurrent()) return;
    const sequence = overviewSequence;
    sectionStatus[section] = 'loading';
    const canCommit = () => sequence === overviewSequence && isCurrent();
    if (section === 'analytics') {
      const result = await loadAnalytics(courseId);
      if (canCommit()) setAnalytics(result);
    } else {
      const result = await loadPerformance(courseId);
      if (canCommit()) setPerformance(result);
    }
  };

  return {
    sectionStatus,
    retryOverviewSection,
    courseAnalytics,
    classPerformance,
    loading,
    overviewReady,
    fetchCourseOverview,
  };
});
