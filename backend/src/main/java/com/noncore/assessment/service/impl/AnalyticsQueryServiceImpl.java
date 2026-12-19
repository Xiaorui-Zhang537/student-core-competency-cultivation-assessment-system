package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.AssignmentAnalyticsResponse;
import com.noncore.assessment.dto.response.ClassPerformanceResponse;
import com.noncore.assessment.dto.response.CourseAnalyticsResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.mapper.projection.ReportGradeTotals;
import com.noncore.assessment.mapper.projection.StudentLatestSubmission;
import com.noncore.assessment.mapper.projection.StudentCourseCompletion;
import com.noncore.assessment.mapper.projection.StudentEnrollmentAccess;
import com.noncore.assessment.mapper.projection.StudentLessonActivityGroup;
import com.noncore.assessment.mapper.projection.StudentWeeklyWatchTime;
import com.noncore.assessment.service.AbilityAnalyticsService;
import com.noncore.assessment.service.AnalyticsQueryService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

@Service
@Transactional(readOnly = true)
public class AnalyticsQueryServiceImpl implements AnalyticsQueryService {

    private static final Logger logger = LoggerFactory.getLogger(AnalyticsQueryServiceImpl.class);

    private final UserMapper userMapper;
    private final CourseMapper courseMapper;
    private final AssignmentMapper assignmentMapper;
    private final GradeMapper gradeMapper;
    private final LessonProgressMapper lessonProgressMapper;
    private final LessonMapper lessonMapper;
    private final EnrollmentMapper enrollmentMapper;
    private final SubmissionMapper submissionMapper;
    private final AbilityAnalyticsService abilityAnalyticsService;

    private static final Map<String, String> DIMENSION_NAME_TO_CODE;
    private static final int REPORT_BATCH_SIZE = 500;
    private static final double HIGH_THRESHOLD = 75.0;

    static {
        Map<String, String> map = new HashMap<>();
        map.put("道德认知", "MORAL_COGNITION");
        map.put("学习态度", "LEARNING_ATTITUDE");
        map.put("学习能力", "LEARNING_ABILITY");
        map.put("学习方法", "LEARNING_METHOD");
        map.put("学习成绩", "ACADEMIC_GRADE");
        DIMENSION_NAME_TO_CODE = Collections.unmodifiableMap(map);
    }

    public AnalyticsQueryServiceImpl(UserMapper userMapper, CourseMapper courseMapper, AssignmentMapper assignmentMapper, GradeMapper gradeMapper, LessonProgressMapper lessonProgressMapper, LessonMapper lessonMapper, EnrollmentMapper enrollmentMapper, SubmissionMapper submissionMapper, AbilityAnalyticsService abilityAnalyticsService) {
        this.userMapper = userMapper;
        this.courseMapper = courseMapper;
        this.assignmentMapper = assignmentMapper;
        this.gradeMapper = gradeMapper;
        this.lessonProgressMapper = lessonProgressMapper;
        this.lessonMapper = lessonMapper;
        this.enrollmentMapper = enrollmentMapper;
        this.submissionMapper = submissionMapper;
        this.abilityAnalyticsService = abilityAnalyticsService;
    }

    /**
     * 判断是否为管理员用户。
     *
     * <p>说明：教师分析接口在 Controller 层允许 ADMIN 调用，但原先的 teacherId==course.teacherId 校验会拦截管理员。
     * 这里通过用户角色进行旁路处理，确保管理员能全局审计任意课程数据。</p>
     */
    private boolean isAdminUser(Long userId) {
        if (userId == null) return false;
        try {
            User u = userMapper.selectUserById(userId);
            return u != null && "admin".equalsIgnoreCase(u.getRole());
        } catch (Exception e) {
            return false;
        }
    }

    // Removed legacy single-student progress report implementation

    @Override
    public CourseAnalyticsResponse getCourseAnalytics(Long teacherId, Long courseId, String timeRange) {
        logger.info("获取课程分析数据，教师ID: {}, 课程ID: {}, 时间范围: {}", teacherId, courseId, timeRange);
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }

        List<User> students = userMapper.selectStudentsByCourseId(courseId);
        List<Assignment> assignments = assignmentMapper.selectAssignmentsByCourseId(courseId);
        List<Map<String, Object>> timeSeriesData = generateTimeSeriesData(timeRange);

        // 课程成绩统计（用于平均分与完成率计算）
        Map<String, Object> gradeStats = gradeMapper.getCourseGradeStats(courseId);
        BigDecimal avgScore = BigDecimal.ZERO;
        long totalGrades = 0L;
        if (gradeStats != null) {
            Object avgObj = gradeStats.get("averageScore");
            if (avgObj instanceof BigDecimal) {
                avgScore = (BigDecimal) avgObj;
            } else if (avgObj instanceof Number) {
                avgScore = BigDecimal.valueOf(((Number) avgObj).doubleValue());
            }
            Object tg = gradeStats.get("totalGrades");
            if (tg instanceof Number) {
                totalGrades = ((Number) tg).longValue();
            }
        }

        int totalStudents = students.size();
        int totalAssignments = assignments.size();
        BigDecimal completionRate = BigDecimal.ZERO;
        long denominator = (long) totalStudents * (long) totalAssignments;
        if (denominator > 0) {
            completionRate = BigDecimal.valueOf(totalGrades)
                    .multiply(BigDecimal.valueOf(100))
                    .divide(BigDecimal.valueOf(denominator), 2, java.math.RoundingMode.HALF_UP);
        }

        return CourseAnalyticsResponse.builder()
                .course(course)
                .totalStudents(totalStudents)
                .activeStudents((int) Math.round(totalStudents * 0.85)) // 可后续用真实活跃度替换
                .totalAssignments(totalAssignments)
                .completionRate(completionRate)
                .averageScore(avgScore)
                .timeSeriesData(timeSeriesData)
                .build();
    }

    @Override
    public AssignmentAnalyticsResponse getAssignmentAnalytics(Long teacherId, Long assignmentId) {
        logger.info("获取作业分析数据，教师ID: {}, 作业ID: {}", teacherId, assignmentId);
        Assignment assignment = assignmentMapper.selectAssignmentById(assignmentId);
        if (assignment == null) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
        }
        Course course = courseMapper.selectCourseById(assignment.getCourseId());
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_ACCESS_DENIED);
        }
        
        List<Map<String, Object>> gradeDistribution = gradeMapper.getGradeDistribution(assignmentId);
        BigDecimal averageScore = gradeMapper.calculateAssignmentAverageScore(assignmentId);
        
        AssignmentAnalyticsResponse.SubmissionStats submissionStats = AssignmentAnalyticsResponse.SubmissionStats.builder()
            .totalSubmissions(35) // Simplified
            .pendingGrading(8) // Simplified
            .graded(27) // Simplified
            .submissionRate(new BigDecimal("87.5")) // Simplified
            .build();

        return AssignmentAnalyticsResponse.builder()
            .assignment(assignment)
            .submissionStats(submissionStats)
            .gradeDistribution(gradeDistribution)
            .averageScore(averageScore != null ? averageScore : BigDecimal.ZERO)
            .build();
    }

    @Override
    public ClassPerformanceResponse getClassPerformance(Long teacherId, Long courseId, String timeRange) {
        logger.info("获取班级表现数据，教师ID: {}, 课程ID: {}, 时间范围: {}", teacherId, courseId, timeRange);
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        
        List<User> students = userMapper.selectStudentsByCourseId(courseId);
        Map<String, Object> gradeStats = gradeMapper.getCourseGradeStats(courseId);
        List<Map<String, Object>> gradeDistribution = gradeMapper.getCourseGradeDistribution(courseId);
        Map<String, Object> activityStats = generateActivityStats(courseId, timeRange);
        
        return ClassPerformanceResponse.builder()
            .course(course)
            .totalStudents(students.size())
            .gradeStats(gradeStats)
            .activityStats(activityStats)
            .gradeDistribution(gradeDistribution)
            .build();
    }

    private record ReportCourseAccess(Course course, boolean admin) {}

    private ReportCourseAccess requireReportCourseAccess(Long teacherId, Long courseId) {
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        return new ReportCourseAccess(course, isAdmin);
    }

    @Override
    public Optional<CourseStudentPerformanceItem> findRadarExportStudent(Long teacherId, Long courseId, Long studentId) {
        requireReportCourseAccess(teacherId, courseId);
        if (studentId == null) return Optional.empty();

        // Use the report's original roster, including completed enrollments.
        List<User> students = userMapper.selectStudentsByCourseId(courseId);
        if (students.size() > RADAR_EXPORT_MAX_ROWS) {
            // Preserve the old cutoff by radar rank if the roster exceeds the CSV limit.
            var report = getCourseStudentPerformance(
                    teacherId, courseId, 1, RADAR_EXPORT_MAX_ROWS, null, "radar", null, null, null);
            List<CourseStudentPerformanceItem> items = report == null || report.getItems() == null
                    ? List.of() : report.getItems();
            return items.stream().filter(Objects::nonNull)
                    .filter(item -> studentId.equals(item.getStudentId()))
                    .map(item -> radarExportIdentity(item.getStudentId(), item.getStudentName(), item.getStudentNo()))
                    .findFirst();
        }
        return students.stream().filter(student -> studentId.equals(student.getId())).findFirst()
                .map(student -> radarExportIdentity(studentId, resolveDisplayName(student), resolveStudentIdentifier(student)));
    }

    private static CourseStudentPerformanceItem radarExportIdentity(Long studentId, String name, String number) {
        return CourseStudentPerformanceItem.builder()
                .studentId(studentId).studentName(name).studentNo(number).build();
    }

    // Removed unused teaching analytics/report methods

    @Override
    public CourseStudentPerformanceResponse getCourseStudentPerformance(Long teacherId, Long courseId, Integer page, Integer size,
                                                                        String search, String sortBy, String activityFilter, String gradeFilter, String progressFilter,
                                                                        boolean includeStudentOptions) {
        logger.info("获取课程学生表现列表，教师ID: {}, 课程ID: {}, page: {}, size: {}", teacherId, courseId, page, size);
        ReportCourseAccess access = requireReportCourseAccess(teacherId, courseId);
        Course course = access.course();
        boolean isAdmin = access.admin();

        List<User> students = userMapper.selectStudentsByCourseId(courseId);
        // 仅按展示姓名和学号预筛选，保留原顺序及匹配语义。
        if (search != null && !search.isBlank()) {
            String query = search.toLowerCase();
            students = students.stream()
                    .filter(student -> matchesReportSearch(resolveDisplayName(student), query)
                            || matchesReportSearch(resolveStudentIdentifier(student), query))
                    .toList();
        }
        Map<Long, Long> weeklyWatchTime = collectWeeklyWatchTime(students);
        Map<Long, Integer> completionRates = collectCompletionRates(courseId, students);
        // 活跃度与进度不依赖雷达或成绩，可在构建报表前筛选。
        if (activityFilter != null && !activityFilter.isBlank()) {
            String activity = activityFilter.toLowerCase();
            students = students.stream()
                    .filter(student -> activity.equals(reportActivity(
                            weeklyWatchTime.getOrDefault(student.getId(), 0L).intValue())))
                    .toList();
        }
        if (progressFilter != null && !progressFilter.isBlank()) {
            String progress = progressFilter.toLowerCase();
            students = students.stream()
                    .filter(student -> matchesReportProgress(completionRates.getOrDefault(student.getId(), 0), progress))
                    .toList();
        }

        List<Assignment> assignments = assignmentMapper.selectAssignmentsByCourseId(courseId);
        final Set<Long> courseAssignmentIds = assignments.stream().map(Assignment::getId).collect(Collectors.toSet());
        Map<Long, LocalDateTime> lastSubmissions = latestSubmissions(students, courseAssignmentIds);
        Map<Long, ReportLessonActivity> lessonActivity = collectLessonActivity(courseId, students);
        Map<Long, LocalDateTime> accessTimes = collectEnrollmentAccess(courseId, students);
        Map<Long, ReportGradeTotals> fallbackTotals = collectFallbackGrades(students, courseAssignmentIds);

        // 课时总数属于课程，非空报表只查一次。
        Integer totalLessons = students.isEmpty() ? null : lessonMapper.countLessonsByCourse(courseId);

        // 构建条目并计算平均分（基于该课程的作业）
        List<CourseStudentPerformanceItem> items = new ArrayList<>();
        for (User s : students) {
            ReportGradeTotals totals = fallbackTotals.get(s.getId());
            double averageScore = totals == null ? 0.0 : totals.scoreSum()
                    .divide(BigDecimal.valueOf(totals.rowCount()), 2, RoundingMode.HALF_UP).doubleValue();

            // 进度与活跃度（简化聚合示例）
            int weekly = weeklyWatchTime.getOrDefault(s.getId(), 0L).intValue();
            String activity = reportActivity(weekly);

            ReportLessonActivity activityRow = lessonActivity.getOrDefault(s.getId(), EMPTY_LESSON_ACTIVITY);
            int completedLessons = activityRow.completedCount();
            LocalDateTime lpLastStudiedAt = activityRow.lastStudiedAt();

            LocalDateTime lastSubmissionAt = lastSubmissions.get(s.getId());

            // enrollment 回退（进入课程/访问行为）
            LocalDateTime enrollmentLastAccess = accessTimes.get(s.getId());

            // 统一 lastActiveAt：取三者最大
            java.time.LocalDateTime lastActiveAt = null;
            if (lpLastStudiedAt != null) lastActiveAt = lpLastStudiedAt;
            if (lastSubmissionAt != null && (lastActiveAt == null || lastSubmissionAt.isAfter(lastActiveAt))) {
                lastActiveAt = lastSubmissionAt;
            }
            if (enrollmentLastAccess != null && (lastActiveAt == null || enrollmentLastAccess.isAfter(lastActiveAt))) {
                lastActiveAt = enrollmentLastAccess;
            }
            Map<String, Double> dimensionScores = Collections.emptyMap();
            double radarArea = 0.0;
            String radarClassification = "D";

            try {
                AbilityRadarQuery radarQuery = new AbilityRadarQuery();
                radarQuery.setCourseId(courseId);
                radarQuery.setStudentId(s.getId());
                AbilityRadarResponse radarResponse = isAdmin
                        ? abilityAnalyticsService.getRadarForStudent(radarQuery, s.getId())
                        : abilityAnalyticsService.getRadar(radarQuery, teacherId);
                dimensionScores = buildDimensionScoreMap(radarResponse);
                if (!dimensionScores.isEmpty()) {
                    List<Double> radarValues = new ArrayList<>(dimensionScores.values());
                    radarArea = calculateRadarAreaPercent(radarValues);
                    radarClassification = classifyRadar(radarValues);
                    Double radarGrade = dimensionScores.get("ACADEMIC_GRADE");
                    if (radarGrade != null) {
                        averageScore = radarGrade;
                    }
                }
            } catch (Exception e) {
                logger.warn("生成学生雷达评分失败 studentId={}, courseId={}", s.getId(), courseId, e);
            }

            CourseStudentPerformanceItem item = CourseStudentPerformanceItem.builder()
                    .studentId(s.getId())
                    .studentName(resolveDisplayName(s))
                    .studentNo(resolveStudentIdentifier(s))
                    .avatar(s.getAvatar())
                    .progress(completionRates.getOrDefault(s.getId(), 0))
                    .completedLessons(completedLessons)
                    .totalLessons(totalLessons)
                    .averageGrade(averageScore)
                    .activityLevel(activity)
                    .studyTimePerWeek(weekly / 60)
                    .lastActiveAt(lastActiveAt != null ? lastActiveAt.toString() : null)
                    .dimensionScores(dimensionScores)
                    .radarArea(radarArea)
                    .radarClassification(radarClassification)
                    .build();
            items.add(item);
        }

        // 成绩筛选保留在雷达成绩确定之后。
        if (gradeFilter != null && !gradeFilter.isBlank()) {
            String gf = gradeFilter.toLowerCase();
            items = items.stream().filter(i -> {
                double g = i.getAverageGrade() == null ? 0.0 : i.getAverageGrade();
                return switch (gf) {
                    case "excellent" -> g >= 90.0;
                    case "good" -> g >= 80.0 && g < 90.0;
                    case "average" -> g >= 70.0 && g < 80.0;
                    case "below" -> g < 70.0;
                    default -> true;
                };
            }).toList();
        }

        String effectiveSort = (sortBy == null || sortBy.isBlank()) ? "radar" : sortBy;

        if ("radar".equalsIgnoreCase(effectiveSort)) {
            items = items.stream().sorted((a, b) -> Double.compare(
                    b.getRadarArea() == null ? 0.0 : b.getRadarArea(),
                    a.getRadarArea() == null ? 0.0 : a.getRadarArea())).toList();
        } else if ("grade".equalsIgnoreCase(effectiveSort)) {
            items = items.stream().sorted((a, b) -> Double.compare(b.getAverageGrade() == null ? 0 : b.getAverageGrade(), a.getAverageGrade() == null ? 0 : a.getAverageGrade())).toList();
        } else if ("progress".equalsIgnoreCase(effectiveSort)) {
            items = items.stream().sorted((a, b) -> Integer.compare(b.getProgress() == null ? 0 : b.getProgress(), a.getProgress() == null ? 0 : a.getProgress())).toList();
        } else if ("lastActive".equalsIgnoreCase(effectiveSort)) {
            java.util.function.Function<String, Long> toEpoch = (s) -> {
                if (s == null || s.isBlank()) return 0L;
                try { return java.time.LocalDateTime.parse(s).atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli(); } catch (Exception e) { return 0L; }
            };
            items = items.stream().sorted((a, b) -> Long.compare(toEpoch.apply(b.getLastActiveAt()), toEpoch.apply(a.getLastActiveAt()))).toList();
        } else if ("activity".equalsIgnoreCase(effectiveSort)) {
            java.util.Map<String, Integer> rank = new java.util.HashMap<>();
            rank.put("high", 4); rank.put("medium", 3); rank.put("low", 2); rank.put("inactive", 1);
            java.util.function.Function<String, Integer> score = (lv) -> rank.getOrDefault(lv == null ? "inactive" : lv.toLowerCase(), 1);
            items = items.stream().sorted((a, b) -> Integer.compare(score.apply(b.getActivityLevel()), score.apply(a.getActivityLevel()))).toList();
        } else if ("name".equalsIgnoreCase(effectiveSort)) {
            items = items.stream().sorted((a, b) -> {
                String an = a.getStudentName() == null ? "" : a.getStudentName();
                String bn = b.getStudentName() == null ? "" : b.getStudentName();
                return an.compareToIgnoreCase(bn);
            }).toList();
        } else {
            items = items.stream().sorted((a, b) -> Double.compare(
                    b.getRadarArea() == null ? 0.0 : b.getRadarArea(),
                    a.getRadarArea() == null ? 0.0 : a.getRadarArea())).toList();
        }

        // 分页
        int p = (page == null || page < 1) ? 1 : page;
        int sz = (size == null || size < 1) ? 20 : size;
        int from = Math.min((p - 1) * sz, items.size());
        int to = Math.min(from + sz, items.size());
        List<CourseStudentPerformanceItem> pageItems = items.subList(from, to);

        // 汇总统计（基于过滤后的全集）
        int avgProgress = 0;
        double avgGrade = 0.0;
        int activeCount = 0;
        double passRate = 0.0;
        if (!items.isEmpty()) {
            int sumProgress = items.stream().map(i -> i.getProgress() == null ? 0 : i.getProgress()).reduce(0, Integer::sum);
            avgProgress = Math.round(sumProgress / (float) items.size());
            double sumGrade = items.stream().map(i -> i.getAverageGrade() == null ? 0.0 : i.getAverageGrade()).reduce(0.0, Double::sum);
            avgGrade = Math.round((sumGrade / items.size()) * 10.0) / 10.0;
            activeCount = (int) items.stream().filter(i -> i.getActivityLevel() != null && !"inactive".equalsIgnoreCase(i.getActivityLevel())).count();
            int passCount = (int) items.stream().filter(i -> (i.getAverageGrade() != null ? i.getAverageGrade() : 0.0) >= 60.0).count();
            passRate = Math.round((passCount * 100.0 / items.size()) * 10.0) / 10.0;
        }

        return CourseStudentPerformanceResponse.builder()
                .courseId(course.getId())
                .courseTitle(course.getTitle())
                .total(items.size())
                .page(p)
                .size(sz)
                .items(pageItems)
                .studentOptions(includeStudentOptions ? items.stream().limit(1000)
                        .map(item -> new CourseStudentPerformanceResponse.StudentOption(item.getStudentId(), item.getStudentName()))
                        .toList() : null)
                .averageProgress(avgProgress)
                .averageGrade(avgGrade)
                .activeStudents(activeCount)
                .passRate(passRate)
                .build();
    }

    private static boolean matchesReportSearch(String text, String query) {
        return text != null && text.toLowerCase().contains(query);
    }

    private static String reportActivity(int weekly) {
        return weekly >= 300 ? "high" : (weekly >= 120 ? "medium" : (weekly > 0 ? "low" : "inactive"));
    }

    private static boolean matchesReportProgress(int progress, String filter) {
        return switch (filter) {
            case "not-started" -> progress == 0;
            case "in-progress" -> progress > 0 && progress < 100;
            case "completed" -> progress >= 100;
            default -> true;
        };
    }

    private static final ReportLessonActivity EMPTY_LESSON_ACTIVITY = new ReportLessonActivity(0, null);

    private record ReportLessonActivity(int completedCount, LocalDateTime lastStudiedAt) {
        ReportLessonActivity merge(ReportLessonActivity other) {
            LocalDateTime latest = lastStudiedAt == null
                    || (other.lastStudiedAt != null && other.lastStudiedAt.isAfter(lastStudiedAt))
                    ? other.lastStudiedAt : lastStudiedAt;
            return new ReportLessonActivity(completedCount + other.completedCount, latest);
        }
    }

    private Map<Long, ReportLessonActivity> collectLessonActivity(Long courseId, List<User> students) {
        List<Long> ids = students.stream().map(User::getId).distinct().toList();
        Map<Long, ReportLessonActivity> activity = new HashMap<>();
        for (int i = 0; i < ids.size(); i += REPORT_BATCH_SIZE) {
            List<Long> batch = ids.subList(i, Math.min(i + REPORT_BATCH_SIZE, ids.size()));
            for (StudentLessonActivityGroup group : lessonProgressMapper.selectLessonActivityGroups(batch, courseId)) {
                int completed = Boolean.TRUE.equals(group.completed()) ? group.rowCount().intValue() : 0;
                activity.merge(group.studentId(), new ReportLessonActivity(completed, group.lastStudiedAt()),
                        ReportLessonActivity::merge);
            }
        }
        return activity;
    }

    private Map<Long, ReportGradeTotals> collectFallbackGrades(List<User> students, Set<Long> assignmentIds) {
        if (students.isEmpty() || assignmentIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<Long> ids = students.stream().map(User::getId).distinct().toList();
        List<Long> assignments = new ArrayList<>(assignmentIds);
        Map<Long, ReportGradeTotals> totals = new HashMap<>();
        for (int i = 0; i < ids.size(); i += REPORT_BATCH_SIZE) {
            List<Long> studentBatch = ids.subList(i, Math.min(i + REPORT_BATCH_SIZE, ids.size()));
            for (int j = 0; j < assignments.size(); j += REPORT_BATCH_SIZE) {
                List<Long> assignmentBatch = assignments.subList(j, Math.min(j + REPORT_BATCH_SIZE, assignments.size()));
                for (ReportGradeTotals row : gradeMapper.selectReportGradeTotals(studentBatch, assignmentBatch)) {
                    totals.merge(row.studentId(), row, (left, right) -> new ReportGradeTotals(left.studentId(),
                            left.scoreSum().add(right.scoreSum()), left.rowCount() + right.rowCount()));
                }
            }
        }
        return totals;
    }

    private Map<Long, LocalDateTime> collectEnrollmentAccess(Long courseId, List<User> students) {
        List<Long> ids = students.stream().map(User::getId).distinct().toList();
        Map<Long, LocalDateTime> accessTimes = new HashMap<>();
        for (int i = 0; i < ids.size(); i += REPORT_BATCH_SIZE) {
            List<Long> batch = ids.subList(i, Math.min(i + REPORT_BATCH_SIZE, ids.size()));
            for (StudentEnrollmentAccess row : enrollmentMapper.selectRosterAccessTimes(courseId, batch)) {
                accessTimes.put(row.studentId(), row.lastAccessAt());
            }
        }
        return accessTimes;
    }

    private Map<Long, Integer> collectCompletionRates(Long courseId, List<User> students) {
        List<Long> ids = students.stream().map(User::getId).distinct().toList();
        Map<Long, Integer> rates = new HashMap<>();
        for (int i = 0; i < ids.size(); i += REPORT_BATCH_SIZE) {
            List<Long> batch = ids.subList(i, Math.min(i + REPORT_BATCH_SIZE, ids.size()));
            for (StudentCourseCompletion row : lessonProgressMapper.selectCourseCompletionRates(batch, courseId)) {
                rates.put(row.studentId(), row.completionRate().intValue());
            }
        }
        return rates;
    }

    private Map<Long, Long> collectWeeklyWatchTime(List<User> students) {
        List<Long> ids = students.stream().map(User::getId).distinct().toList();
        Map<Long, Long> watchTime = new HashMap<>();
        for (int i = 0; i < ids.size(); i += REPORT_BATCH_SIZE) {
            List<Long> batch = ids.subList(i, Math.min(i + REPORT_BATCH_SIZE, ids.size()));
            for (StudentWeeklyWatchTime row : lessonProgressMapper.selectWeeklyWatchTime(batch)) {
                watchTime.put(row.studentId(), row.watchTime());
            }
        }
        return watchTime;
    }

    private Map<Long, LocalDateTime> latestSubmissions(List<User> students, Set<Long> assignmentIds) {
        if (students.isEmpty() || assignmentIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<Long> studentIds = students.stream().map(User::getId).distinct().toList();
        List<Long> assignments = new ArrayList<>(assignmentIds);
        Map<Long, LocalDateTime> latest = new HashMap<>();
        for (int i = 0; i < studentIds.size(); i += REPORT_BATCH_SIZE) {
            List<Long> studentBatch = studentIds.subList(i, Math.min(i + REPORT_BATCH_SIZE, studentIds.size()));
            for (int j = 0; j < assignments.size(); j += REPORT_BATCH_SIZE) {
                List<Long> assignmentBatch = assignments.subList(j, Math.min(j + REPORT_BATCH_SIZE, assignments.size()));
                for (StudentLatestSubmission row : submissionMapper.selectLatestSubmittedAt(studentBatch, assignmentBatch)) {
                    latest.merge(row.studentId(), row.submittedAt(), (a, b) -> a.isAfter(b) ? a : b);
                }
            }
        }
        return latest;
    }

    private String resolveDisplayName(User user) {
        if (user == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        if (hasText(user.getLastName())) {
            sb.append(user.getLastName());
        }
        if (hasText(user.getFirstName())) {
            sb.append(user.getFirstName());
        }
        if (sb.length() > 0) {
            return sb.toString();
        }
        if (hasText(user.getNickname())) {
            return user.getNickname();
        }
        if (hasText(user.getUsername())) {
            return user.getUsername();
        }
        if (user.getId() != null) {
            return "#" + user.getId();
        }
        return "";
    }

    private String resolveStudentIdentifier(User user) {
        if (user == null) {
            return "";
        }
        if (hasText(user.getStudentNo())) {
            return user.getStudentNo();
        }
        if (hasText(user.getUsername())) {
            return user.getUsername();
        }
        if (user.getId() != null) {
            return String.valueOf(user.getId());
        }
        return "";
    }

    private Map<String, Double> buildDimensionScoreMap(AbilityRadarResponse radarResponse) {
        if (radarResponse == null || radarResponse.getDimensions() == null) {
            return Collections.emptyMap();
        }
        List<String> dimensions = radarResponse.getDimensions();
        List<Double> scores = radarResponse.getStudentScores();
        Map<String, Double> map = new LinkedHashMap<>();
        for (int i = 0; i < dimensions.size(); i++) {
            String name = dimensions.get(i);
            String code = DIMENSION_NAME_TO_CODE.getOrDefault(name, name);
            Double raw = (scores != null && i < scores.size()) ? scores.get(i) : null;
            map.put(code, Math.round(safeScore(raw) * 10.0) / 10.0);
        }
        return map;
    }

    private double calculateRadarAreaPercent(List<Double> scores) {
        if (scores == null || scores.size() < 3) {
            return 0.0;
        }
        int n = scores.size();
        double angle = (2 * Math.PI) / n;
        double sum = 0.0;
        for (int i = 0; i < n; i++) {
            double r1 = safeScore(scores.get(i)) / 100.0;
            double r2 = safeScore(scores.get((i + 1) % n)) / 100.0;
            sum += r1 * r2 * Math.sin(angle);
        }
        double area = 0.5 * sum;
        double maxArea = 0.5 * n * Math.sin(angle);
        if (maxArea <= 0) {
            return 0.0;
        }
        double percent = (area / maxArea) * 100.0;
        if (percent < 0) percent = 0;
        if (percent > 100) percent = 100;
        return Math.round(percent * 10.0) / 10.0;
    }

    private String classifyRadar(List<Double> scores) {
        if (scores == null || scores.isEmpty()) {
            return "D";
        }
        int n = scores.size();
        if (n == 0) {
            return "D";
        }
        double gradeScore = safeScore(scores.get(n - 1));
        double nonGradeSum = 0.0;
        int count = 0;
        for (int i = 0; i < n - 1; i++) {
            nonGradeSum += safeScore(scores.get(i));
            count++;
        }
        double nonGradeAvg = count == 0 ? 0.0 : nonGradeSum / count;
        boolean abilityHigh = nonGradeAvg >= HIGH_THRESHOLD;
        boolean gradeHigh = gradeScore >= HIGH_THRESHOLD;
        if (abilityHigh && gradeHigh) return "A";
        if (abilityHigh) return "B";
        if (gradeHigh) return "C";
        return "D";
    }

    private double safeScore(Double value) {
        return value == null ? 0.0 : value;
    }

    private boolean shouldReplace(ScoreEntry existing, LocalDateTime assessedAt) {
        if (existing == null) {
            return true;
        }
        if (assessedAt == null) {
            return existing.assessedAt == null;
        }
        if (existing.assessedAt == null) {
            return true;
        }
        return !assessedAt.isBefore(existing.assessedAt);
    }

    private LocalDateTime toDateTime(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof LocalDateTime dt) {
            return dt;
        }
        if (value instanceof java.sql.Timestamp ts) {
            return ts.toLocalDateTime();
        }
        if (value instanceof java.util.Date date) {
            return LocalDateTime.ofInstant(date.toInstant(), ZoneId.systemDefault());
        }
        return null;
    }

    private static final class ScoreEntry {
        final double value;
        final LocalDateTime assessedAt;

        ScoreEntry(double value, LocalDateTime assessedAt) {
            this.value = value;
            this.assessedAt = assessedAt;
        }
    }

    private List<Map<String, Object>> generateTimeSeriesData(String timeRange) {
        List<Map<String, Object>> data = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            Map<String, Object> point = new HashMap<>();
            point.put("date", "2024-12-" + (22 + i));
            point.put("value", 80 + i * 2);
            data.add(point);
        }
        return data;
    }

    private Map<String, Object> generateActivityStats(Long courseId, String timeRange) {
        Map<String, Object> stats = new HashMap<>();
        stats.put("loginCount", 156);
        stats.put("lessonsViewed", 89);
        stats.put("assignmentsSubmitted", 45);
        stats.put("averageSessionTime", 25); // minutes
        return stats;
    }

    private boolean hasText(String value) {
        return value != null && !value.trim().isEmpty();
    }
} 