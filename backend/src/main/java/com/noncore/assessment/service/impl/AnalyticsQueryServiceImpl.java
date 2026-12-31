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
import com.noncore.assessment.mapper.projection.StudentLatestSubmission;
import com.noncore.assessment.mapper.projection.StudentCourseCompletion;
import com.noncore.assessment.mapper.projection.StudentEnrollmentAccess;
import com.noncore.assessment.mapper.projection.StudentLessonActivityGroup;
import com.noncore.assessment.mapper.projection.StudentWeeklyWatchTime;
import com.noncore.assessment.service.CompetencyAnalyticsService;
import com.noncore.assessment.service.AnalyticsQueryService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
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
    private final CompetencyAnalyticsService abilityAnalyticsService;

    private static final Map<String, String> DIMENSION_NAME_TO_CODE;
    private static final int REPORT_BATCH_SIZE = 500;

    static {
        Map<String, String> map = new HashMap<>();
        map.put("道德认知", "MORAL_COGNITION");
        map.put("学习态度", "LEARNING_ATTITUDE");
        map.put("学习能力", "LEARNING_ABILITY");
        map.put("学习方法", "LEARNING_METHOD");
        map.put("AI 素养", "AI_LITERACY");
        DIMENSION_NAME_TO_CODE = Collections.unmodifiableMap(map);
    }

    public AnalyticsQueryServiceImpl(UserMapper userMapper, CourseMapper courseMapper, AssignmentMapper assignmentMapper, GradeMapper gradeMapper, LessonProgressMapper lessonProgressMapper, LessonMapper lessonMapper, EnrollmentMapper enrollmentMapper, SubmissionMapper submissionMapper, CompetencyAnalyticsService abilityAnalyticsService) {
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
        if (teacherId == null || teacherId <= 0) throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        logger.info("获取课程分析数据，教师ID: {}, 课程ID: {}, 时间范围: {}", teacherId, courseId, timeRange);
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }

        int days = switch (timeRange == null ? "" : timeRange.trim().toLowerCase(java.util.Locale.ROOT)) {
            case "month", "last_30_days", "30d" -> 30;
            case "last_90_days", "90d" -> 90;
            default -> 7;
        };
        // 活跃人数按近 N 天滚动统计，趋势按含今天的 N 个服务端自然日统计。
        LocalDateTime until = LocalDateTime.now();
        LocalDate firstDay = until.toLocalDate().minusDays(days - 1L);
        var rows = gradeMapper.selectCourseSnapshot(courseId, teacherId, isAdmin,
                until.minusDays(days), firstDay.atStartOfDay(), until);
        if (rows.isEmpty()) throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        var coverage = rows.get(0);
        int totalStudents = Math.toIntExact(((Number) coverage.get("rosterSize")).longValue());
        int totalAssignments = Math.toIntExact(((Number) coverage.get("totalAssignments")).longValue());
        long completedPairs = ((Number) coverage.get("completedPairs")).longValue();
        BigDecimal avgScore = new BigDecimal(coverage.get("averageScore").toString());
        List<Map<String, Object>> timeSeriesData = submissionSeries(rows, firstDay, days);

        BigDecimal completionRate = BigDecimal.ZERO;
        long denominator = (long) totalStudents * (long) totalAssignments;
        if (denominator > 0) {
            completionRate = BigDecimal.valueOf(completedPairs)
                    .multiply(BigDecimal.valueOf(100))
                    .divide(BigDecimal.valueOf(denominator), 2, java.math.RoundingMode.HALF_UP);
        }

        return CourseAnalyticsResponse.builder()
                .course(course)
                .totalStudents(totalStudents)
                .activeStudents(Math.toIntExact(((Number) coverage.get("activeStudents")).longValue()))
                .totalAssignments(totalAssignments)
                .completionRate(completionRate)
                .averageScore(avgScore)
                .timeSeriesData(timeSeriesData)
                .build();
    }

    @Override
    public AssignmentAnalyticsResponse getAssignmentAnalytics(Long teacherId, Long assignmentId) {
        if (teacherId == null || teacherId <= 0) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_ACCESS_DENIED);
        }
        Assignment assignment = assignmentMapper.selectAssignmentById(assignmentId);
        if (assignment == null) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
        }
        // 课程归属、作业归属和账号状态由同一条统计语句核验。
        var rows = gradeMapper.selectAssignmentSnapshot(assignmentId, assignment.getCourseId(),
                teacherId, isAdminUser(teacherId));
        if (rows.isEmpty()) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_ACCESS_DENIED);
        }
        var totals = rows.get(0);
        int enrolled = Math.toIntExact(((Number) totals.get("rosterSize")).longValue());
        int submitted = Math.toIntExact(((Number) totals.get("submitted")).longValue());
        int graded = Math.toIntExact(((Number) totals.get("graded")).longValue());
        BigDecimal rate = enrolled == 0 ? BigDecimal.ZERO : BigDecimal.valueOf(submitted * 100L)
                .divide(BigDecimal.valueOf(enrolled), 2, RoundingMode.HALF_UP);
        var stats = AssignmentAnalyticsResponse.SubmissionStats.builder()
                .totalSubmissions(submitted)
                .pendingGrading(submitted - graded)
                .graded(graded)
                .submissionRate(rate)
                .build();

        List<Map<String, Object>> distribution = new ArrayList<>();
        for (var row : rows) {
            if (row.get("gradeLevel") != null) {
                distribution.add(Map.of("grade_level", row.get("gradeLevel"),
                        "count", row.get("gradeCount"), "percentage", row.get("percentage")));
            }
        }
        assignment.setSubmissionCount(submitted);
        return AssignmentAnalyticsResponse.builder()
                .assignment(assignment)
                .submissionStats(stats)
                .gradeDistribution(distribution)
                .averageScore(new BigDecimal(totals.get("averageScore").toString()))
                .build();
    }

    @Override
    public ClassPerformanceResponse getClassPerformance(Long teacherId, Long courseId, String timeRange) {
        if (teacherId == null || teacherId <= 0) throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        logger.info("获取班级表现数据，教师ID: {}, 课程ID: {}, 时间范围: {}", teacherId, courseId, timeRange);
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !teacherId.equals(course.getTeacherId()))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        
        int days = switch (timeRange == null ? "" : timeRange.trim().toLowerCase(java.util.Locale.ROOT)) {
            case "week", "last_7_days", "7d" -> 7;
            case "last_90_days", "90d" -> 90;
            default -> 30;
        };
        // 观看按滚动窗口，交稿按含今天的自然日。起止时刻来自同一次取时。
        LocalDateTime until = LocalDateTime.now();
        LocalDateTime watchSince = until.minusDays(days);
        LocalDateTime eventSince = until.toLocalDate().minusDays(days - 1L).atStartOfDay();
        var snapshot = gradeMapper.selectClassGradeSnapshot(courseId, teacherId, isAdmin,
                watchSince, eventSince, until);
        if (snapshot == null) throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        int totalStudents = Math.toIntExact(((Number) snapshot.get("rosterSize")).longValue());
        Map<String, Object> gradeStats = new LinkedHashMap<>();
        for (String key : List.of("totalGrades", "averageScore", "highestScore", "lowestScore",
                "totalStudents", "totalAssignments")) {
            gradeStats.put(key, snapshot.get(key));
        }
        long total = ((Number) snapshot.get("totalGrades")).longValue();
        List<Map<String, Object>> gradeDistribution = new ArrayList<>();
        for (String level : List.of("A", "B", "C", "D", "F")) {
            long count = ((Number) snapshot.get("count" + level)).longValue();
            if (count == 0) continue;
            BigDecimal percentage = BigDecimal.valueOf(count).movePointRight(2)
                    .divide(BigDecimal.valueOf(total), 2, RoundingMode.HALF_UP);
            gradeDistribution.add(Map.of("gradeLevel", level, "count", count, "percentage", percentage));
        }
        Map<String, Object> activityStats = classActivityStats(snapshot, watchSince, eventSince, until);
        
        return ClassPerformanceResponse.builder()
            .course(course)
            .totalStudents(totalStudents)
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
        Map<Long, AbilityRadarResponse> profiles = students.isEmpty() ? Map.of() : abilityAnalyticsService.getCourseRadars(courseId, teacherId);

        // 课时总数属于课程，非空报表只查一次。
        Integer totalLessons = students.isEmpty() ? null : lessonMapper.countLessonsByCourse(courseId);

        // 构建条目并计算平均分（基于该课程的作业）
        List<CourseStudentPerformanceItem> items = new ArrayList<>();
        for (User s : students) {
            var profile = profiles.get(s.getId());
            Double averageScore = profile == null ? null : profile.getAcademicGrade();
            Double competency = profile == null ? null : profile.getStudentComposite();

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
            Map<String, Double> dimensionScores = buildDimensionScoreMap(profile);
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
                    .competencyScore(competency)
                    .coverage(profile == null ? null : profile.getCoverage())
                    .build();
            items.add(item);
        }

        // 成绩筛选保留在雷达成绩确定之后。
        if (gradeFilter != null && !gradeFilter.isBlank()) {
            String gf = gradeFilter.toLowerCase();
            items = items.stream().filter(i -> {
                if (i.getAverageGrade() == null) return false;
                double g = i.getAverageGrade();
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
            items = items.stream().sorted(java.util.Comparator.comparing(CourseStudentPerformanceItem::getCompetencyScore,
                    java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder()))).toList();
        } else if ("grade".equalsIgnoreCase(effectiveSort)) {
            items = items.stream().sorted(java.util.Comparator.comparing(CourseStudentPerformanceItem::getAverageGrade,
                    java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder()))).toList();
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
            items = items.stream().sorted(java.util.Comparator.comparing(CourseStudentPerformanceItem::getCompetencyScore,
                    java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder()))).toList();
        }

        // 分页
        int p = (page == null || page < 1) ? 1 : page;
        int sz = (size == null || size < 1) ? 20 : size;
        int from = Math.min((p - 1) * sz, items.size());
        int to = Math.min(from + sz, items.size());
        List<CourseStudentPerformanceItem> pageItems = items.subList(from, to);

        // 汇总统计（基于过滤后的全集）
        int avgProgress = 0;
        Double avgGrade = null;
        int activeCount = 0;
        Double passRate = null;
        if (!items.isEmpty()) {
            int sumProgress = items.stream().map(i -> i.getProgress() == null ? 0 : i.getProgress()).reduce(0, Integer::sum);
            avgProgress = Math.round(sumProgress / (float) items.size());
            double sumGrade = items.stream().map(i -> i.getAverageGrade() == null ? 0.0 : i.getAverageGrade()).reduce(0.0, Double::sum);
            long graded = items.stream().filter(i -> i.getAverageGrade() != null).count();
            if (graded > 0) avgGrade = Math.round((sumGrade / graded) * 10.0) / 10.0;
            activeCount = (int) items.stream().filter(i -> i.getActivityLevel() != null && !"inactive".equalsIgnoreCase(i.getActivityLevel())).count();
            int passCount = (int) items.stream().filter(i -> (i.getAverageGrade() != null ? i.getAverageGrade() : 0.0) >= 60.0).count();
            if (graded > 0) passRate = Math.round((passCount * 100.0 / graded) * 10.0) / 10.0;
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
            if (raw != null) map.put(code, raw);
        }
        return map;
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

    private static List<Map<String, Object>> submissionSeries(
            List<Map<String, Object>> rows, LocalDate firstDay, int days) {
        Map<String, Map<String, Object>> byDate = new HashMap<>();
        for (var row : rows) {
            Object date = row.get("eventDate");
            if (date != null) byDate.put(date.toString(), row);
        }
        // 事件记录允许失败，零仅表示未查到对应事件。
        List<Map<String, Object>> points = new ArrayList<>(days);
        for (int i = 0; i < days; i++) {
            String date = firstDay.plusDays(i).toString();
            var row = byDate.get(date);
            long first = row == null ? 0 : ((Number) row.get("firstSubmissions")).longValue();
            long repeat = row == null ? 0 : ((Number) row.get("resubmissions")).longValue();
            points.add(Map.of("date", date, "value", first + repeat, "metric", "recordedSubmissionEvents",
                    "firstSubmissions", first, "resubmissions", repeat));
        }
        return points;
    }

    private static Map<String, Object> classActivityStats(Map<String, Object> snapshot,
                                                          LocalDateTime watchSince,
                                                          LocalDateTime eventSince,
                                                          LocalDateTime until) {
        long first = ((Number) snapshot.get("firstSubmissions")).longValue();
        long repeat = ((Number) snapshot.get("resubmissions")).longValue();
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("lessonsViewed", snapshot.get("lessonsViewed"));
        stats.put("watchSince", watchSince.toString());
        stats.put("assignmentsSubmitted", first + repeat);
        stats.put("firstSubmissions", first);
        stats.put("resubmissions", repeat);
        stats.put("submissionSource", "recordedSubmissionEvents");
        stats.put("submissionSince", eventSince.toLocalDate().toString());
        stats.put("until", until.toString());
        // 登录和会话缺少课程级记录。显式列出不可用项，兼容省略 null 的序列化设置。
        stats.put("loginCount", null);
        stats.put("averageSessionTime", null);
        stats.put("unavailableMetrics", List.of("loginCount", "averageSessionTime"));
        return stats;
    }

    private boolean hasText(String value) {
        return value != null && !value.trim().isEmpty();
    }
} 