package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.response.StudentAnalysisResponse;
import com.noncore.assessment.entity.StudentAbility;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.mapper.StudentAbilityMapper;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.service.StudentAnalysisService;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class StudentAnalysisServiceImpl implements StudentAnalysisService {

    private static final int ASSIGNMENT_COURSE_BATCH = 100;
    private final GradeMapper gradeMapper;
    private final LessonProgressMapper lessonProgressMapper;
    private final SubmissionMapper submissionMapper;
    private final StudentAbilityMapper studentAbilityMapper; // reserved for radar dimensions
    private final AssignmentMapper assignmentMapper;
    private final CourseMapper courseMapper;

    public StudentAnalysisServiceImpl(GradeMapper gradeMapper,
                                      LessonProgressMapper lessonProgressMapper,
                                      SubmissionMapper submissionMapper,
                                      StudentAbilityMapper studentAbilityMapper,
                                      AssignmentMapper assignmentMapper,
                                      CourseMapper courseMapper) {
        this.gradeMapper = gradeMapper;
        this.lessonProgressMapper = lessonProgressMapper;
        this.submissionMapper = submissionMapper;
        this.studentAbilityMapper = studentAbilityMapper;
        this.assignmentMapper = assignmentMapper;
        this.courseMapper = courseMapper;
    }

    @Override
    public StudentAnalysisResponse getStudentAnalysis(Long studentId, String range) {
        String safeRange = (range == null || range.isBlank()) ? "30d" : range;
        List<Map<String, Object>> studyHeat = loadStudyHeatmap(studentId, safeRange);
        LocalDateTime[] rangeTimes = toRange(safeRange);
        List<Assignment> allAssignments = loadStudentAssignments(studentId);
        List<Submission> mySubs = loadStudentSubmissions(studentId);

        // KPI
        BigDecimal avgScoreBD = gradeMapper.calculateAverageScore(studentId);
        double avgScore = avgScoreBD != null ? avgScoreBD.doubleValue() : 0.0;

        double completionRate = calculateCompletionRate(allAssignments, mySubs, rangeTimes[0], rangeTimes[1]);

        // 学习时长：按区间热力图聚合
        long studyMinutes = sumStudyMinutes(studyHeat);
        long studyHours = Math.max(0, Math.round(studyMinutes / 60.0));
        long activeDays = countActiveDays(studyHeat);

        StudentAnalysisResponse.Kpi kpi = StudentAnalysisResponse.Kpi.builder()
                .avgScore(avgScore)
                .completionRate(completionRate)
                .studyHours(studyHours)
                .activeDays(activeDays)
                .build();

        StudentAnalysisResponse.Radar radar = buildRadar(studentId, avgScore, completionRate);

        // 趋势：成绩趋势（近区间）使用 GradeMapper 已有方法
        List<StudentAnalysisResponse.Point> scoreTrend = new ArrayList<>();
        List<Map<String, Object>> scoreList = gradeMapper.selectDailyAvgScore(studentId, rangeTimes[0], rangeTimes[1]);
        for (Map<String, Object> row : scoreList) {
            String x = Objects.toString(row.getOrDefault("date", row.getOrDefault("x", "")));
            Double y = toDouble(row.get("score"), row.get("y"));
            scoreTrend.add(StudentAnalysisResponse.Point.builder().x(x).y(y).build());
        }

        // 完成率趋势：保留按自然日的原口径，避免每天遍历全部历史。
        List<StudentAnalysisResponse.Point> completionTrend = new ArrayList<>();
        try {
            buildCompletionTrend(allAssignments, mySubs, rangeTimes[0].toLocalDate(),
                    rangeTimes[1].toLocalDate(), completionTrend);
        } catch (Exception ignore) {}
        // 学习时长趋势：复用热力图数据（天粒度的分钟数→小时）
        List<StudentAnalysisResponse.Point> hoursTrend = new ArrayList<>();
        try {
            for (Map<String, Object> r : studyHeat) {
                String x = Objects.toString(r.getOrDefault("date", r.getOrDefault("day", r.getOrDefault("x", ""))));
                Double minutes = toDouble(r.get("studyTime"), r.get("minutes"), r.get("value"), r.get("y"));
                double hours = minutes == null ? 0.0 : minutes / 60.0;
                hoursTrend.add(StudentAnalysisResponse.Point.builder().x(x).y(hours).build());
            }
        } catch (Exception ignore) {}

        StudentAnalysisResponse.Trends trends = StudentAnalysisResponse.Trends.builder()
                .score(scoreTrend)
                .completion(completionTrend)
                .hours(hoursTrend)
                .build();

        // 最近成绩：可从 GradeMapper.selectByStudentId 限制TopN（无limit方法，先取全部再截断）
        List<Map<String, Object>> recent = gradeMapper.selectGradesForExport(null, null, studentId);
        List<StudentAnalysisResponse.RecentGradeItem> recentGrades = new ArrayList<>();
        int count = 0;
        for (Map<String, Object> m : recent) {
            if (count >= 10) break;
            StudentAnalysisResponse.RecentGradeItem item = StudentAnalysisResponse.RecentGradeItem.builder()
                    .assignmentTitle(Objects.toString(m.getOrDefault("assignment_title", "")))
                    .courseTitle(Objects.toString(m.getOrDefault("course_title", "")))
                    .score((m.get("score") instanceof BigDecimal) ? (BigDecimal) m.get("score") : null)
                    .gradedAt(Objects.toString(m.getOrDefault("graded_at", m.getOrDefault("created_at", ""))))
                    .build();
            recentGrades.add(item);
            count++;
        }

        return StudentAnalysisResponse.builder()
                .kpi(kpi)
                .radar(radar)
                .trends(trends)
                .recentGrades(recentGrades)
                .build();
    }

    private LocalDateTime[] toRange(String range) {
        LocalDateTime end = LocalDateTime.now();
        LocalDateTime start;
        switch (range) {
            case "7d" -> start = end.minusDays(7);
            case "term" -> start = end.minusMonths(4); // 简化：一学期按4个月
            default -> start = end.minusDays(30);
        }
        return new LocalDateTime[]{start, end};
    }

    private List<Assignment> loadStudentAssignments(Long studentId) {
        List<Assignment> allAssignments = new ArrayList<>();
        try {
            List<Long> courseIds = courseMapper.selectCourseIdsByStudentId(studentId);
            if (courseIds == null || courseIds.isEmpty()) {
                return allAssignments;
            }
            List<Long> ids = courseIds.stream().filter(Objects::nonNull).toList();
            for (int i = 0; i < ids.size(); i += ASSIGNMENT_COURSE_BATCH) {
                List<Long> batch = ids.subList(i, Math.min(i + ASSIGNMENT_COURSE_BATCH, ids.size()));
                if (batch.size() > 1) {
                    Map<Long, List<Assignment>> byCourse = new HashMap<>();
                    try {
                        for (Assignment row : assignmentMapper.selectAnalysisAssignmentsByCourseIds(batch)) {
                            byCourse.computeIfAbsent(row.getCourseId(), ignored -> new ArrayList<>()).add(row);
                        }
                    } catch (RuntimeException batchFailure) {
                        // 按原逻辑逐课恢复，可保留出错课程之前已读到的数据。
                        appendAssignmentsByCourse(allAssignments, batch);
                        continue;
                    }
                    // 保留原课程顺序，以及重复报名记录的计数口径。
                    for (Long id : batch) allAssignments.addAll(byCourse.getOrDefault(id, List.of()));
                } else {
                    appendAssignmentsByCourse(allAssignments, batch);
                }
            }
        } catch (Exception ignore) {}
        return allAssignments;
    }

    private void appendAssignmentsByCourse(List<Assignment> out, List<Long> courseIds) {
        for (Long courseId : courseIds) {
            List<Assignment> rows = assignmentMapper.selectAnalysisAssignmentsByCourseId(courseId);
            if (rows != null) out.addAll(rows);
        }
    }

    private List<Submission> loadStudentSubmissions(Long studentId) {
        try {
            List<Submission> submissions = submissionMapper.selectAnalysisSubmissionTimes(studentId);
            return submissions == null ? List.of() : submissions;
        } catch (Exception ignore) {
            return List.of();
        }
    }

    private double calculateCompletionRate(List<Assignment> assignments,
                                           List<Submission> submissions,
                                           LocalDateTime start,
                                           LocalDateTime end) {
        if (assignments == null || assignments.isEmpty()) {
            return 0.0;
        }

        java.util.Set<Long> submittedAssignmentIds = new java.util.HashSet<>();
        if (submissions != null) {
            for (Submission submission : submissions) {
                if (submission == null || submission.getAssignmentId() == null) {
                    continue;
                }
                if (submission.getSubmittedAt() != null && submission.getSubmittedAt().isAfter(end)) {
                    continue;
                }
                submittedAssignmentIds.add(submission.getAssignmentId());
            }
        }

        int totalRelevant = 0;
        int completed = 0;
        for (Assignment assignment : assignments) {
            if (!isAssignmentRelevantInRange(assignment, start, end)) {
                continue;
            }
            totalRelevant++;
            if (assignment.getId() != null && submittedAssignmentIds.contains(assignment.getId())) {
                completed++;
            }
        }

        if (totalRelevant <= 0) {
            return 0.0;
        }
        return Math.min(100.0, (completed * 100.0) / totalRelevant);
    }

    private int getRangeDays(String range) {
        return switch (range) {
            case "7d" -> 7;
            case "term" -> 120;
            default -> 30;
        };
    }

    private List<Map<String, Object>> loadStudyHeatmap(Long studentId, String range) {
        try {
            List<Map<String, Object>> rows = lessonProgressMapper.getStudyHeatmapData(studentId, getRangeDays(range));
            return rows == null ? List.of() : rows;
        } catch (Exception ignore) {
            return List.of();
        }
    }

    private long sumStudyMinutes(List<Map<String, Object>> heatRows) {
        long total = 0L;
        if (heatRows == null || heatRows.isEmpty()) {
            return total;
        }
        for (Map<String, Object> row : heatRows) {
            Double minutes = toDouble(row.get("studyTime"), row.get("minutes"), row.get("value"), row.get("y"));
            if (minutes == null || minutes <= 0) {
                continue;
            }
            total += Math.round(minutes);
        }
        return total;
    }

    private long countActiveDays(List<Map<String, Object>> heatRows) {
        long total = 0L;
        if (heatRows == null || heatRows.isEmpty()) {
            return total;
        }
        for (Map<String, Object> row : heatRows) {
            Double minutes = toDouble(row.get("studyTime"), row.get("minutes"), row.get("value"), row.get("y"));
            if (minutes != null && minutes > 0) {
                total++;
            }
        }
        return total;
    }

    private boolean isAssignmentRelevantInRange(Assignment assignment, LocalDateTime start, LocalDateTime end) {
        if (assignment == null) {
            return false;
        }
        if (Boolean.TRUE.equals(assignment.getDeleted())) {
            return false;
        }
        String status = assignment.getStatus() == null ? "" : assignment.getStatus().toLowerCase();
        if (!"published".equals(status)) {
            return false;
        }
        boolean wasVisibleByRangeEnd = assignment.getCreatedAt() == null || !assignment.getCreatedAt().isAfter(end);
        boolean notExpiredBeforeRange = assignment.getDueDate() == null || !assignment.getDueDate().isBefore(start);
        return wasVisibleByRangeEnd && notExpiredBeforeRange;
    }

    private void buildCompletionTrend(List<Assignment> assignments, List<Submission> submissions,
                                      LocalDate start, LocalDate end,
                                      List<StudentAnalysisResponse.Point> points) {
        // 每个作业在创建日至截止日之间有效，包含边界；用变更量记录有效作业总数。
        Map<LocalDate, Integer> needChanges = new HashMap<>();
        for (Assignment a : assignments) {
            if (a == null || Boolean.TRUE.equals(a.getDeleted())
                    || a.getStatus() == null || !"published".equals(a.getStatus().toLowerCase())) {
                continue;
            }
            LocalDate created = a.getCreatedAt() == null ? start : a.getCreatedAt().toLocalDate();
            LocalDate due = a.getDueDate() == null ? end : a.getDueDate().toLocalDate();
            LocalDate first = created.isBefore(start) ? start : created;
            LocalDate last = due.isAfter(end) ? end : due;
            if (first.isAfter(last)) {
                continue;
            }
            needChanges.merge(first, 1, Integer::sum);
            if (last.isBefore(end)) {
                needChanges.merge(last.plusDays(1), -1, Integer::sum);
            }
        }

        // 当天提交按作业编号去重，仍不要求该作业属于当天的分母集合。
        Map<LocalDate, Set<Long>> submittedByDay = new HashMap<>();
        if (submissions != null) {
            for (Submission s : submissions) {
                if (s == null || s.getSubmittedAt() == null || s.getAssignmentId() == null) {
                    continue;
                }
                LocalDate day = s.getSubmittedAt().toLocalDate();
                if (!day.isBefore(start) && !day.isAfter(end)) {
                    submittedByDay.computeIfAbsent(day, ignored -> new HashSet<>()).add(s.getAssignmentId());
                }
            }
        }

        int need = 0;
        for (LocalDate day = start; !day.isAfter(end); day = day.plusDays(1)) {
            need += needChanges.getOrDefault(day, 0);
            int done = submittedByDay.getOrDefault(day, Set.of()).size();
            double rate = need > 0 ? Math.min(100.0, (done * 100.0) / need) : 0.0;
            points.add(StudentAnalysisResponse.Point.builder().x(day.toString()).y(rate).build());
        }
    }

    private Double toDouble(Object... candidates) {
        for (Object o : candidates) {
            if (o == null) continue;
            if (o instanceof Number n) return n.doubleValue();
            try {
                return Double.parseDouble(String.valueOf(o));
            } catch (Exception ignore) {}
        }
        return 0.0;
    }

    private StudentAnalysisResponse.Radar buildRadar(Long studentId, double avgScore, double completionRate) {
        List<StudentAbility> snapshots = new ArrayList<>();
        try {
            List<StudentAbility> fetched = studentAbilityMapper.selectByStudentId(studentId);
            if (fetched != null) {
                snapshots = fetched;
            }
        } catch (Exception ignore) {}

        Map<String, Double> dims = extractDimensionScores(snapshots);
        double overall = average(dims.values());

        double invest = firstPositive(
                dims.get("LEARNING_ATTITUDE"),
                completionRate,
                overall
        );
        double quality = firstPositive(
                clamp100(avgScore),
                overall
        );
        double mastery = firstPositive(
                dims.get("LEARNING_ABILITY"),
                overall
        );
        double stability = firstPositive(
                dims.get("MORAL_COGNITION"),
                overall
        );
        double growth = firstPositive(
                dims.get("LEARNING_METHOD"),
                average(List.of(invest, mastery, stability)),
                overall
        );

        return StudentAnalysisResponse.Radar.builder()
                .invest(round2(invest))
                .quality(round2(quality))
                .mastery(round2(mastery))
                .stability(round2(stability))
                .growth(round2(growth))
                .build();
    }

    private Map<String, Double> extractDimensionScores(List<StudentAbility> snapshots) {
        Map<String, Double> scores = new HashMap<>();
        if (snapshots == null || snapshots.isEmpty()) {
            return scores;
        }

        for (StudentAbility item : snapshots) {
            if (item == null || item.getDimensionName() == null || item.getCurrentScore() == null) {
                continue;
            }
            double normalized = normalizeAbilityScore(item.getCurrentScore());
            switch (item.getDimensionName()) {
                case "道德认知" -> scores.put("MORAL_COGNITION", normalized);
                case "学习态度" -> scores.put("LEARNING_ATTITUDE", normalized);
                case "学习能力" -> scores.put("LEARNING_ABILITY", normalized);
                case "学习方法" -> scores.put("LEARNING_METHOD", normalized);
                default -> {
                    // Ignore unknown dimensions in the student overview radar.
                }
            }
        }

        return scores;
    }

    private double normalizeAbilityScore(BigDecimal score) {
        if (score == null) {
            return 0.0;
        }
        double value = score.doubleValue();
        if (value <= 5.0) {
            value = value * 20.0;
        }
        return clamp100(value);
    }

    private double clamp100(double value) {
        if (value < 0) return 0.0;
        if (value > 100) return 100.0;
        return value;
    }

    private double firstPositive(Double... candidates) {
        for (Double candidate : candidates) {
            if (candidate != null && candidate > 0) {
                return candidate;
            }
        }
        return 0.0;
    }

    private double average(Iterable<Double> values) {
        if (values == null) {
            return 0.0;
        }
        double sum = 0.0;
        int count = 0;
        for (Double value : values) {
            if (value == null || value <= 0) {
                continue;
            }
            sum += value;
            count++;
        }
        if (count == 0) {
            return 0.0;
        }
        return sum / count;
    }

    private double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
