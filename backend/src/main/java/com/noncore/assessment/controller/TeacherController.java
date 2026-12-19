package com.noncore.assessment.controller;

import com.noncore.assessment.dto.response.*;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import com.noncore.assessment.service.AnalyticsQueryService;
import com.noncore.assessment.service.EnrollmentService;
import com.noncore.assessment.service.UserService;
import com.noncore.assessment.service.CourseService;
import com.noncore.assessment.service.TeacherContactsService;
import com.noncore.assessment.dto.response.TeacherContactsResponse;
import com.noncore.assessment.util.ApiResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/teachers")
@Tag(name = "Teacher Management", description = "Endpoints for teachers to manage courses, students, and analytics.")
@PreAuthorize("hasRole('TEACHER') or hasRole('ADMIN')")
public class TeacherController extends BaseController {

    private final AnalyticsQueryService analyticsQueryService;
    private final EnrollmentService enrollmentService;
    private final CourseService courseService;
    private final TeacherContactsService teacherContactsService;

    public TeacherController(AnalyticsQueryService analyticsQueryService, UserService userService, EnrollmentService enrollmentService, CourseService courseService, TeacherContactsService teacherContactsService) {
        super(userService);
        this.analyticsQueryService = analyticsQueryService;
        this.enrollmentService = enrollmentService;
        this.courseService = courseService;
        this.teacherContactsService = teacherContactsService;
    }

    // Removed legacy single-student progress endpoint; analytics now uses course-scoped student performance APIs

    @GetMapping("/analytics/course/{courseId}")
    @Operation(summary = "获取课程分析数据")
    public ResponseEntity<ApiResponse<CourseAnalyticsResponse>> getCourseAnalytics(
            @Parameter(description = "课程ID") @PathVariable Long courseId,
            @Parameter(description = "时间范围") @RequestParam(required = false) String timeRange) {
        Long teacherId = getCurrentUserId();
        CourseAnalyticsResponse analytics = analyticsQueryService.getCourseAnalytics(teacherId, courseId, timeRange);
        return ResponseEntity.ok(ApiResponse.success(analytics));
    }
    
    @GetMapping("/analytics/assignment/{assignmentId}")
    @Operation(summary = "获取作业分析数据")
    public ResponseEntity<ApiResponse<AssignmentAnalyticsResponse>> getAssignmentAnalytics(
            @Parameter(description = "作业ID") @PathVariable Long assignmentId) {
        Long teacherId = getCurrentUserId();
        AssignmentAnalyticsResponse analytics = analyticsQueryService.getAssignmentAnalytics(teacherId, assignmentId);
        return ResponseEntity.ok(ApiResponse.success(analytics));
    }

    @GetMapping("/analytics/class-performance/{courseId}")
    @Operation(summary = "获取班级整体表现数据")
    public ResponseEntity<ApiResponse<ClassPerformanceResponse>> getClassPerformance(
            @Parameter(description = "课程ID") @PathVariable Long courseId,
            @Parameter(description = "时间范围") @RequestParam(required = false, defaultValue = "last_30_days") String timeRange) {
        Long teacherId = getCurrentUserId();
        ClassPerformanceResponse performance = analyticsQueryService.getClassPerformance(teacherId, courseId, timeRange);
        return ResponseEntity.ok(ApiResponse.success(performance));
    }

    @GetMapping("/analytics/course/{courseId}/students")
    @Operation(summary = "获取课程学生表现列表（分页）")
    public ResponseEntity<ApiResponse<CourseStudentPerformanceResponse>> getCourseStudentPerformance(
            @Parameter(description = "课程ID") @PathVariable Long courseId,
            @Parameter(description = "页码") @RequestParam(defaultValue = "1") Integer page,
            @Parameter(description = "每页大小") @RequestParam(defaultValue = "20") Integer size,
            @Parameter(description = "搜索关键词") @RequestParam(required = false) String search,
            @Parameter(description = "排序字段(name|grade|progress|lastActive|activity)") @RequestParam(required = false, defaultValue = "name") String sortBy,
            @Parameter(description = "活跃度筛选") @RequestParam(required = false) String activity,
            @Parameter(description = "成绩筛选") @RequestParam(required = false) String grade,
            @Parameter(description = "进度筛选") @RequestParam(required = false) String progress,
            @Parameter(description = "是否返回最多 1000 条学生下拉选项") @RequestParam(defaultValue = "false") boolean includeStudentOptions
    ) {
        Long teacherId = getCurrentUserId();
        CourseStudentPerformanceResponse resp = analyticsQueryService.getCourseStudentPerformance(teacherId, courseId, page, size, search, sortBy, activity, grade, progress, includeStudentOptions);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    @GetMapping("/analytics/course/{courseId}/students/export")
    @Operation(summary = "导出课程学生表现（CSV）")
    public ResponseEntity<byte[]> exportCourseStudentPerformanceCsv(
            @Parameter(description = "课程ID") @PathVariable Long courseId,
            @Parameter(description = "搜索关键词") @RequestParam(required = false) String search,
            @Parameter(description = "排序字段(name|grade|progress|lastActive|activity)") @RequestParam(required = false, defaultValue = "name") String sortBy,
            @Parameter(description = "活跃度筛选") @RequestParam(required = false) String activity,
            @Parameter(description = "成绩筛选") @RequestParam(required = false) String grade,
            @Parameter(description = "进度筛选") @RequestParam(required = false) String progress
    ) {
        Long teacherId = getCurrentUserId();
        // 取全部数据（设置大尺寸）
        CourseStudentPerformanceResponse resp = analyticsQueryService.getCourseStudentPerformance(teacherId, courseId, 1, 100000, search, sortBy, activity, grade, progress);
        StringBuilder sb = new StringBuilder();
        // 维度列（分数 + ABCD 评级） + 雷达面积/总评级
        final java.util.List<String> dimCodes = java.util.List.of(
                "MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE"
        );
        sb.append("studentId,studentName,studentNo,progress,averageGrade,activityLevel,studyTimePerWeek,completedLessons,totalLessons,lastActiveAt,radarArea,radarClassification");
        for (String code : dimCodes) {
            sb.append(',').append(code).append("_score");
            sb.append(',').append(code).append("_rating");
        }
        sb.append('\n');
        if (resp.getItems() != null) {
            for (CourseStudentPerformanceItem i : resp.getItems()) {
                java.util.Map<String, Double> ds = i.getDimensionScores() == null ? java.util.Collections.emptyMap() : i.getDimensionScores();
                sb.append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getStudentId()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.escape(i.getStudentName()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.escape(i.getStudentNo()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getProgress()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getAverageGrade()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.escape(String.valueOf(i.getActivityLevel())))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getStudyTimePerWeek()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getCompletedLessons()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getTotalLessons()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.escape(i.getLastActiveAt()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(i.getRadarArea()))
                  .append(',').append(com.noncore.assessment.util.CsvUtils.escape(i.getRadarClassification()))
                  ;
                for (String code : dimCodes) {
                    Double v = ds.get(code);
                    sb.append(',').append(com.noncore.assessment.util.CsvUtils.nullToEmpty(v));
                    sb.append(',').append(com.noncore.assessment.util.CsvUtils.escape(dimensionRating(v)));
                }
                sb.append('\n');
            }
        }
        byte[] bytes = sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=course_" + courseId + "_students.csv");
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    /**
     * 维度分数评级（ABCD）。用于导出报表字段，便于筛选/透视。
     * A: >=85, B: >=70, C: >=60, D: <60
     */
    private String dimensionRating(Double score) {
        if (score == null) return "";
        double s = score;
        if (s >= 85.0) return "A";
        if (s >= 70.0) return "B";
        if (s >= 60.0) return "C";
        return "D";
    }

    // CSV helpers moved to CsvUtils

    @PostMapping("/courses/{courseId}/students/{studentId}/progress/reset")
    @Operation(summary = "重置学生课程进度")
    @PreAuthorize("hasRole('TEACHER') or hasRole('ADMIN')")
    public ResponseEntity<ApiResponse<Void>> resetStudentCourseProgress(
            @PathVariable Long courseId,
            @PathVariable Long studentId
    ) {
        Long teacherId = getCurrentUserId();
        enrollmentService.resetStudentCourseProgress(teacherId, courseId, studentId);
        return ResponseEntity.ok(ApiResponse.success());
    }

    @GetMapping("/my-courses")
    @Operation(summary = "获取我的课程（教师）")
    public ResponseEntity<ApiResponse<java.util.List<com.noncore.assessment.entity.Course>>> getMyCourses() {
        Long teacherId = getCurrentUserId();
        java.util.List<com.noncore.assessment.entity.Course> list = courseService.getCoursesByTeacher(teacherId);
        return ResponseEntity.ok(ApiResponse.success(list));
    }

    @GetMapping("/contacts")
    @Operation(summary = "教师联系人聚合：按课程返回学生（username, avatar）")
    public ResponseEntity<ApiResponse<TeacherContactsResponse>> getContacts(
            @io.swagger.v3.oas.annotations.Parameter(description = "搜索关键字") @RequestParam(value = "keyword", required = false) String keyword
    ) {
        Long teacherId = getCurrentUserId();
        TeacherContactsResponse resp = teacherContactsService.listContactsByCourses(teacherId, keyword);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }
}