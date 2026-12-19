import { defineStore } from 'pinia';
import { ref } from 'vue';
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

export const useTeacherStore = defineStore('teacher', () => {
  const uiStore = useUIStore();

  // State
  const courseAnalytics = ref<CourseAnalyticsData>({ ...defaultCourseAnalytics });
  const classPerformance = ref<ClassPerformanceData>({ ...defaultClassPerformance });
  const loading = ref(false);
  const overviewReady = ref(false);
  let overviewSequence = 0;

  const fetchCourseOverview = async (courseId: string) => {
    const sequence = ++overviewSequence;
    loading.value = true;
    overviewReady.value = false;
    courseAnalytics.value = { ...defaultCourseAnalytics };
    classPerformance.value = { ...defaultClassPerformance };

    // 指标卡和图表作为一组，只接受最后一次切课的结果。
    try {
      const [analytics, performance] = await Promise.all([
        handleApiCall(() => teacherApi.getCourseAnalytics(courseId), uiStore, '获取课程分析数据失败'),
        handleApiCall(() => teacherApi.getClassPerformance(courseId), uiStore, '获取班级表现数据失败'),
      ]);
      if (sequence !== overviewSequence) return false;
      overviewReady.value = Boolean(analytics);
      if (analytics) courseAnalytics.value = { ...defaultCourseAnalytics, ...unwrap<CourseAnalyticsData>(analytics) };
      if (performance) classPerformance.value = { ...defaultClassPerformance, ...unwrap<ClassPerformanceData>(performance) };
      return true;
    } finally {
      if (sequence === overviewSequence) loading.value = false;
    }
  };

  return {
    courseAnalytics,
    classPerformance,
    loading,
    overviewReady,
    fetchCourseOverview,
  };
});
