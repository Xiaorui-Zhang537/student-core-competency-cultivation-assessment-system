package com.noncore.assessment.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/**
 * 管理员-学生/教师数据中心聚合 Mapper。
 *
 * @author System
 * @since 2026-02-14
 */
@Mapper
public interface AdminPeopleMapper {

    record StudentMetrics(long enrolledCourses, Double completionRate, Double avgGradePercentage,
                          String lastActiveAt, long abilityReports) {}

    StudentMetrics getStudentMetrics(@Param("studentId") Long studentId);

    java.util.List<com.noncore.assessment.dto.response.admin.AdminStudentCourseItemResponse> listStudentCourses(@Param("studentId") Long studentId);

    java.util.List<com.noncore.assessment.dto.response.admin.AdminStudentRecentEventResponse> listStudentRecentEvents(@Param("studentId") Long studentId,
                                                                                                                      @Param("courseId") Long courseId,
                                                                                                                      @Param("limit") Integer limit);

    record TeacherCounts(long courses, long assignments, long activeEnrollments) {}

    TeacherCounts getTeacherCounts(@Param("teacherId") Long teacherId);
}
