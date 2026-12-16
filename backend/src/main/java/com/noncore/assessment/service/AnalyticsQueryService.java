package com.noncore.assessment.service;

import com.noncore.assessment.dto.response.AssignmentAnalyticsResponse;
import com.noncore.assessment.dto.response.ClassPerformanceResponse;
import com.noncore.assessment.dto.response.CourseAnalyticsResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;

import java.util.Optional;

public interface AnalyticsQueryService {

    int RADAR_EXPORT_MAX_ROWS = 100_000;

    /**
     * Resolve just one authorized radar export identity, without computing the class report.
     * Only studentId, studentName, and studentNo are populated.
     */
    Optional<CourseStudentPerformanceItem> findRadarExportStudent(Long teacherId, Long courseId, Long studentId);

    // Removed legacy single-student progress report method

    CourseAnalyticsResponse getCourseAnalytics(Long teacherId, Long courseId, String timeRange);

    AssignmentAnalyticsResponse getAssignmentAnalytics(Long teacherId, Long assignmentId);

    ClassPerformanceResponse getClassPerformance(Long teacherId, Long courseId, String timeRange);

    // Removed unused analytics placeholders to simplify API surface

    default CourseStudentPerformanceResponse getCourseStudentPerformance(Long teacherId, Long courseId, Integer page, Integer size,
                                                                        String search, String sortBy, String activityFilter, String gradeFilter, String progressFilter) {
        return getCourseStudentPerformance(teacherId, courseId, page, size, search, sortBy, activityFilter, gradeFilter, progressFilter, false);
    }

    CourseStudentPerformanceResponse getCourseStudentPerformance(Long teacherId, Long courseId, Integer page, Integer size,
                                                                String search, String sortBy, String activityFilter, String gradeFilter, String progressFilter,
                                                                boolean includeStudentOptions);
} 