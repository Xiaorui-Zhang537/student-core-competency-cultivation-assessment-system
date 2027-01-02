package com.noncore.assessment.service.impl;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.dto.request.GradeReturnRequest;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.GradePublicationMapper;
import com.noncore.assessment.service.GradeService;
import com.noncore.assessment.util.PageResult;
import com.noncore.assessment.dto.response.GradeListItem;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;
import java.util.function.Function;
import com.noncore.assessment.entity.User;

import static com.noncore.assessment.entity.Grade.getString;
import com.noncore.assessment.dto.response.GradeStatsResponse;
import com.github.pagehelper.PageHelper;
import com.github.pagehelper.PageInfo;

/**
 * 成绩管理服务实现类
 *
 * @author System
 * @version 1.0.0
 * @since 2024-12-28
 */
@Service
@Transactional
public class GradeServiceImpl implements GradeService {

    private static final Logger logger = LoggerFactory.getLogger(GradeServiceImpl.class);

    private final GradeMapper gradeMapper;
    private final AssignmentMapper assignmentMapper;
    private final com.noncore.assessment.mapper.UserMapper userMapper;
    private final com.noncore.assessment.service.SubmissionService submissionService;
    private final com.noncore.assessment.service.NotificationService notificationService;
    private final GradePublicationMapper publicationMapper;

    public GradeServiceImpl(GradeMapper gradeMapper, AssignmentMapper assignmentMapper,
                            com.noncore.assessment.service.SubmissionService submissionService,
                            com.noncore.assessment.service.NotificationService notificationService,
                            com.noncore.assessment.mapper.UserMapper userMapper,
                            GradePublicationMapper publicationMapper) {
        this.gradeMapper = gradeMapper;
        this.assignmentMapper = assignmentMapper;
        this.submissionService = submissionService;
        this.notificationService = notificationService;
        this.userMapper = userMapper;
        this.publicationMapper = publicationMapper;
    }

    @Override
    public Grade getGradeById(Long gradeId) {
        logger.info("获取成绩详情，ID: {}", gradeId);
        Grade grade = gradeMapper.selectGradeById(gradeId);
        
        if (grade == null) {
            throw new BusinessException(ErrorCode.GRADE_NOT_FOUND);
        }
        
        return grade;
    }

    @Override
    public void deleteGrade(Long gradeId) {
        logger.info("删除成绩记录，ID: {}", gradeId);
        
        // 检查成绩是否存在
        Grade grade = gradeMapper.selectGradeById(gradeId);
        if (grade == null) {
            throw new BusinessException(ErrorCode.GRADE_NOT_FOUND);
        }
        
        // 软删除
        int result = gradeMapper.deleteGrade(gradeId);
        if (result > 0) {
            logger.info("成绩记录删除成功，ID: {}", gradeId);
        } else {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "删除成绩记录失败");
        }
    }

    @Override
    public List<Grade> getGradesByStudent(Long studentId) {
        logger.info("获取学生成绩列表，学生ID: {}", studentId);
        return gradeMapper.selectByStudentId(studentId);
    }

    @Override
    public PageResult<GradeListItem> getStudentGradesWithPagination(Long studentId, Integer page, Integer size, Long courseId) {
        return getScopedGradePage(studentId, page, size, courseId, null, false);
    }

    @Override
    public void requireGradeContext(Long assignmentId, Long teacherId, Long studentId, Long submissionId) {
        if (assignmentId == null || gradeMapper.countGradeContext(assignmentId, teacherId, studentId, submissionId) != 1) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        }
    }

    @Override
    public void requireTeacherCourse(Long teacherId, Long courseId) {
        if (teacherId == null || courseId == null || gradeMapper.countTeacherCourse(teacherId, courseId) != 1) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        }
    }

    @Override
    public List<Grade> getScopedGrades(Long studentId, Long teacherId, boolean publishedOnly, Long gradeId, Long assignmentId) {
        return gradeMapper.selectScopedGrades(studentId, teacherId, publishedOnly, gradeId, assignmentId);
    }

    // Keep the IN list bounded even for the large page used by the teacher export view.
    private static <T> Map<Long, T> loadGradeMetadata(List<Long> ids, Function<List<Long>, List<T>> fetch,
                                                       Function<T, Long> key) {
        Map<Long, T> rows = new HashMap<>();
        final int batchSize = 500;
        for (int start = 0; start < ids.size(); start += batchSize) {
            var batch = ids.subList(start, Math.min(start + batchSize, ids.size()));
            for (T row : fetch.apply(batch)) rows.put(key.apply(row), row);
        }
        return rows;
    }

    @Override
    public PageResult<GradeListItem> getScopedGradePage(Long studentId, Integer page, Integer size, Long courseId,
                                                       Long teacherId, boolean publishedOnly) {
        logger.info("分页获取学生成绩，学生ID: {}, 页码: {}, 每页大小: {}, 课程ID: {}", studentId, page, size, courseId);
        PageHelper.startPage(page, size);
        // 先按权限分页，再批量补全本页信息。最终顺序由成绩查询决定。
        List<Grade> base = gradeMapper.selectByStudentIdFiltered(studentId, teacherId, publishedOnly, courseId);
        PageInfo<Grade> pageInfo = new PageInfo<>(base);
        var assignmentIds = base.stream().map(Grade::getAssignmentId).filter(Objects::nonNull).distinct().toList();
        var assignments = loadGradeMetadata(assignmentIds, assignmentMapper::selectStudentGradeAssignments, Assignment::getId);
        var teacherIds = assignments.values().stream().map(Assignment::getTeacherId).filter(Objects::nonNull).distinct().toList();
        var teachers = loadGradeMetadata(teacherIds, userMapper::selectStudentGradeTeachers, User::getId);
        List<GradeListItem> view = new ArrayList<>(base.size());
        for (Grade g : base) {
            Assignment a = assignments.get(g.getAssignmentId());
            String courseTitle = a == null ? null : a.getCourseName();
            Long courseIdVal = a == null ? null : a.getCourseId();
            User teacher = a == null ? null : teachers.get(a.getTeacherId());
            String teacherName = teacher == null ? null :
                    (teacher.getNickname() != null ? teacher.getNickname() : teacher.getUsername());
            view.add(GradeListItem.builder()
                    .id(g.getId())
                    .submissionId(g.getSubmissionId())
                    .studentId(g.getStudentId())
                    .assignmentId(g.getAssignmentId())
                    .courseId(courseIdVal)
                    .assignmentTitle(a == null ? null : a.getTitle())
                    .courseTitle(courseTitle)
                    .teacherName(teacherName)
                    .score(g.getScore())
                    .maxScore(g.getMaxScore())
                    .percentage(g.getPercentage())
                    .gradeLevel(g.getGradeLevel())
                    .status(g.getStatus())
                    .gradedAt(g.getPublishedAt() != null ? g.getPublishedAt() : g.getUpdatedAt())
                    .isPublished("published".equalsIgnoreCase(g.getStatus()))
                    .build());
        }
        return PageResult.of(view, page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public List<Grade> getGradesByAssignment(Long assignmentId) {
        logger.info("获取作业成绩列表，作业ID: {}", assignmentId);
        return gradeMapper.selectByAssignmentId(assignmentId);
    }

    @Override
    public PageResult<Grade> getAssignmentGradesWithPagination(Long assignmentId, Integer page, Integer size) {
        logger.info("分页获取作业成绩，作业ID: {}, 页码: {}, 每页大小: {}", assignmentId, page, size);
        PageHelper.startPage(page, size);
        List<Grade> grades = gradeMapper.selectByAssignmentId(assignmentId);
        PageInfo<Grade> pageInfo = new PageInfo<>(grades);
        return PageResult.of(pageInfo.getList(), page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public Grade getStudentAssignmentGrade(Long studentId, Long assignmentId) {
        logger.info("获取学生作业成绩，学生ID: {}, 作业ID: {}", studentId, assignmentId);
        return gradeMapper.selectByStudentAndAssignment(studentId, assignmentId);
    }

    @Override
    public Map<String, Object> batchGrading(List<Grade> grades, Long actorId, boolean admin) {
        if (grades == null || grades.isEmpty() || grades.stream().anyMatch(g -> g == null
                || g.getAssignmentId() == null || g.getStudentId() == null || !"draft".equals(g.getStatus()))) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        // 复核会独占学生行。跨作业的批次也必须按同一顺序获取学生锁。
        var order = Comparator.comparing(Grade::getStudentId).thenComparing(Grade::getAssignmentId);
        var ordered = grades.stream().sorted(order).toList();
        for (int i = 1; i < ordered.size(); i++) {
            if (order.compare(ordered.get(i - 1), ordered.get(i)) == 0) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER);
            }
        }
        // 同一学生先按作业顺序锁齐已有成绩，再锁学生并写入。
        // 否则单条复核可能持有后一份成绩等学生，而批次持有学生等该成绩。
        Long[] ids = new Long[ordered.size()];
        for (int start = 0; start < ordered.size();) {
            Long student = ordered.get(start).getStudentId();
            int end = start;
            while (end < ordered.size() && student.equals(ordered.get(end).getStudentId())) {
                ids[end] = prepareReview(ordered.get(end), actorId);
                end++;
            }
            for (int i = start; i < end; i++) {
                writeReview(ordered.get(i), ids[i], admin);
            }
            start = end;
        }
        return Map.of("successCount", grades.size(), "failCount", 0, "errors", List.of());
    }

    @Override
    public BigDecimal calculateStudentAverageScore(Long studentId) {
        logger.info("计算学生平均分，学生ID: {}", studentId);
        BigDecimal average = gradeMapper.calculateAverageScore(studentId);
        return average != null ? average : BigDecimal.ZERO;
    }

    @Override
    public BigDecimal calculateStudentCourseAverageScore(Long studentId, Long courseId) {
        logger.info("计算学生课程平均分，学生ID: {}, 课程ID: {}", studentId, courseId);
        BigDecimal average = gradeMapper.calculateCourseAverageScore(studentId, courseId);
        return average != null ? average : BigDecimal.ZERO;
    }

    @Override
    public BigDecimal calculateAssignmentAverageScore(Long assignmentId) {
        logger.info("计算作业平均分，作业ID: {}", assignmentId);
        BigDecimal average = gradeMapper.calculateAssignmentAverageScore(assignmentId);
        return average != null ? average : BigDecimal.ZERO;
    }

    @Override
    public List<Map<String, Object>> getGradeDistribution(Long assignmentId) {
        logger.info("获取作业成绩分布，作业ID: {}", assignmentId);
        return gradeMapper.getGradeDistribution(assignmentId);
    }

    @Override
    public GradeStatsResponse getCourseGradeStatistics(Long courseId) {
        logger.info("获取课程成绩统计，课程ID: {}", courseId);

        Map<String, Object> stats = gradeMapper.getCourseGradeStats(courseId);
        if (stats == null || stats.isEmpty()) {
            return new GradeStatsResponse();
        }

        return GradeStatsResponse.builder()
                .averageScore((BigDecimal) stats.get("averageScore"))
                .maxScore((BigDecimal) stats.get("maxScore"))
                .minScore((BigDecimal) stats.get("minScore"))
                .submissionCount(((Number) stats.get("submissionCount")).intValue())
                .gradeDistribution(safeCastGradeDistribution(stats.get("gradeDistribution")))
                .build();
    }

    @Override
    public Map<String, Object> getStudentGradeStatistics(Long studentId) {
        logger.info("获取学生成绩统计，学生ID: {}", studentId);
        
        Map<String, Object> stats = new HashMap<>();
        
        // 获取学生所有成绩
        List<Grade> grades = gradeMapper.selectScopedGrades(studentId, null, true, null, null);
        
        if (grades.isEmpty()) {
            stats.put("totalGrades", 0);
            stats.put("averageScore", BigDecimal.ZERO);
            stats.put("highestScore", BigDecimal.ZERO);
            stats.put("lowestScore", BigDecimal.ZERO);
            return stats;
        }
        
        // 计算统计数据
        BigDecimal totalScore = BigDecimal.ZERO;
        BigDecimal highestScore = null;
        BigDecimal lowestScore = null;
        int gradedCount = 0;

        for (Grade grade : grades) {
            if (grade.getScore() != null) {
                BigDecimal currentScore = grade.getScore();
                totalScore = totalScore.add(currentScore);
                gradedCount++;

                if (highestScore == null || currentScore.compareTo(highestScore) > 0) {
                    highestScore = currentScore;
                }
                if (lowestScore == null || currentScore.compareTo(lowestScore) < 0) {
                    lowestScore = currentScore;
                }
            }
        }

        stats.put("totalGrades", grades.size());
        stats.put("gradedCount", gradedCount);
        if (gradedCount > 0) {
            stats.put("averageScore", totalScore.divide(new BigDecimal(gradedCount), 2, RoundingMode.HALF_UP));
        } else {
            stats.put("averageScore", BigDecimal.ZERO);
        }
        stats.put("highestScore", highestScore != null ? highestScore : BigDecimal.ZERO);
        stats.put("lowestScore", lowestScore != null ? lowestScore : BigDecimal.ZERO);
        
        return stats;
    }

    @Override
    public PageResult<Map<String, Object>> getPendingGrades(Long teacherId, Integer page, Integer size) {
        logger.info("获取教师待评分作业，教师ID: {}, 页码: {}, 每页大小: {}", teacherId, page, size);

        PageHelper.startPage(page, size);
        List<Grade> pendingGrades = gradeMapper.selectPendingGradesWithPagination(teacherId);
        PageInfo<Grade> pageInfo = new PageInfo<>(pendingGrades);

        // 转换为包含详细信息的Map
        List<Map<String, Object>> result = pageInfo.getList().stream()
                .map(this::convertGradeToDetailMap)
                .collect(Collectors.toList());

        return PageResult.of(result, page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public boolean publishGrade(Long gradeId, Long actorId, boolean admin) {
        if (gradeId == null) throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        publishLocked(List.of(gradeId), actorId, admin);
        return true;
    }

    // 已发布报告由雷达按可见范围读取。成绩操作不将报告内容写入独立能力评估。
    private void publishExisting(Grade existing) {
        Grade grade = new Grade();
        grade.setId(existing.getId());
        grade.setStatus("published");
        LocalDateTime now = LocalDateTime.now();
        grade.setUpdatedAt(now);
        grade.setPublishedAt(now);

        if (gradeMapper.updateGrade(grade) != 1) {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "发布成绩失败");
        }
        if (existing.getSubmissionId() != null) {
            submissionService.updateSubmissionStatus(existing.getSubmissionId(), "graded");
        }
    }

    private void notifyGradePublished(Grade existing) {
        try {
            notificationService.sendGradeNotification(existing.getId(), "grade_published", null);
        } catch (Exception e) {
            logger.warn("成绩已发布，但发送通知失败，gradeId={}", existing.getId(), e);
        }
    }

    private static final int PUBLISH_READ_BATCH_SIZE = 500;

    @Override
    public Map<String, Object> batchPublishGrades(List<Long> gradeIds, Long teacherId) {
        int count = publishLocked(gradeIds, teacherId, false);
        Map<String, Object> result = new HashMap<>();
        result.put("successCount", count);
        result.put("failCount", 0);
        result.put("errors", List.of());
        return result;
    }

    private List<Grade> lockReviewed(List<Long> gradeIds, Long actorId, boolean admin) {
        if (actorId == null || actorId <= 0) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        if (gradeIds == null || gradeIds.isEmpty() || gradeIds.stream().anyMatch(id -> id == null || id <= 0)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        // 在同一事务内按固定顺序锁定所有分块。整批校验通过之前不写成绩、不通知。
        List<Long> ids = gradeIds.stream().distinct().sorted().toList();
        List<Grade> owned = new ArrayList<>(ids.size());
        // 发布按成绩 ID、复核按学生及作业加锁。多条发布不等待冲突行，最后一块只剩一条时也一样。
        boolean failFast = ids.size() > 1;
        for (int start = 0; start < ids.size(); start += PUBLISH_READ_BATCH_SIZE) {
            var part = ids.subList(start, Math.min(start + PUBLISH_READ_BATCH_SIZE, ids.size()));
            List<Grade> rows;
            try {
                rows = publicationMapper.lockPublishChunk(part, actorId, admin, failFast);
            } catch (DataAccessException ex) {
                // 仅转换 MySQL ER_LOCK_NOWAIT。权限、版本和其他数据库异常沿用原处理。
                if (failFast && ex.getMostSpecificCause() instanceof SQLException sql && sql.getErrorCode() == 3572) {
                    throw new BusinessException(ErrorCode.GRADE_PUBLICATION_BUSY);
                }
                throw ex;
            }
            int next = 0;
            Long last = null;
            for (Grade row : rows) {
                if (last != null && last.equals(row.getId())) continue; // 同一学生可能有重复选课记录
                if (next >= part.size() || !part.get(next).equals(row.getId())) {
                    throw new BusinessException(ErrorCode.PERMISSION_DENIED);
                }
                owned.add(row);
                last = row.getId();
                next++;
            }
            if (next != part.size()) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        }
        return owned;
    }

    private int publishLocked(List<Long> gradeIds, Long actorId, boolean admin) {
        var owned = lockReviewed(gradeIds, actorId, admin);
        var pending = owned.stream().filter(row -> "draft".equals(row.getStatus())).toList();
        pending.forEach(this::publishExisting);
        pending.forEach(this::notifyGradePublished);
        return owned.size();
    }

    @Override
    public List<Map<String, Object>> getGradeRanking(Long courseId, Long assignmentId) {
        logger.info("获取成绩排名，课程ID: {}, 作业ID: {}", courseId, assignmentId);
        
        if (assignmentId != null) {
            return gradeMapper.selectGradeRankingForAssignment(assignmentId);
        } else if (courseId != null) {
            return gradeMapper.selectGradeRankingForCourse(courseId);
        } else {
            return Collections.emptyList();
        }
    }

    @Override
    public Map<String, Object> getStudentRanking(Long studentId, Long courseId) {
        logger.info("获取学生排名，学生ID: {}, 课程ID: {}", studentId, courseId);
        
        List<Map<String, Object>> rankings = gradeMapper.selectGradeRankingForCourse(courseId);
        
        Optional<Map<String, Object>> studentRankOptional = rankings.stream()
            .filter(rank -> studentId.equals(rank.get("student_id")))
            .findFirst();
            
        if (studentRankOptional.isPresent()) {
            Map<String, Object> studentRank = new HashMap<>(studentRankOptional.get());
            long totalStudents = rankings.size();
            long rank = (long) studentRank.get("rank");
            
            double percentile = 0.0;
            if (totalStudents > 0) {
                percentile = ((double) (totalStudents - rank + 1) / totalStudents) * 100.0;
            }
            
            studentRank.put("totalStudents", totalStudents);
            studentRank.put("percentile", new BigDecimal(percentile).setScale(2, RoundingMode.HALF_UP));
            return studentRank;
        }
        
        return Collections.emptyMap();
    }

    @Override
    public Map<String, Object> exportGrades(Long courseId, Long assignmentId, Long studentId, String format) {
        logger.info("Exporting grades for courseId: {}, assignmentId: {}, format: {}", courseId, assignmentId, format);
        
        List<Map<String, Object>> gradesData = gradeMapper.selectGradesForExport(courseId, assignmentId, studentId);
        
        // In a real application, you would convert this data to the specified format (e.g., CSV, PDF)
        // For this simplified version, we'll just return the data.
        Map<String, Object> result = new HashMap<>();
        result.put("format", format);
        result.put("data", gradesData);
        result.put("message", "Grades exported successfully.");
        
        return result;
    }

    @Override
    public void returnForResubmission(Long gradeId, Long teacherId, GradeReturnRequest request) {
        if (gradeId == null || request == null || request.studentId() == null || request.assignmentId() == null
                || (request.submissionId() == null) != (request.submissionCount() == null)
                || (request.submissionCount() != null && request.submissionCount() < 1)) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        LocalDateTime until = null;
        if (request.resubmitUntil() != null) {
            try {
                until = LocalDateTime.parse(request.resubmitUntil().replace(' ', 'T'));
            } catch (java.time.format.DateTimeParseException e) {
                throw new BusinessException(ErrorCode.INVALID_PARAMETER);
            }
        }

        // 重交和重新复核会复用成绩 ID。持锁比较页面版本，不能用库中最新次数代替。
        Grade existing = lockReviewed(List.of(gradeId), teacherId, false).get(0);
        if (!request.studentId().equals(existing.getStudentId())
                || !request.assignmentId().equals(existing.getAssignmentId())
                || !Objects.equals(request.submissionId(), existing.getSubmissionId())
                || !Objects.equals(request.submissionCount(), existing.getSubmissionCount())) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        String reason = request.reason();
        Grade patch = new Grade();
        patch.setId(existing.getId());
        patch.setStatus("returned");
        patch.setRegradeReason(reason);
        patch.setUpdatedAt(java.time.LocalDateTime.now());
        patch.setResubmitUntil(until);
        int u = gradeMapper.updateGrade(patch);
        if (u <= 0) throw new BusinessException(ErrorCode.OPERATION_FAILED, "设置打回状态失败");

        // 同步失败必须回滚打回操作。
        if (existing.getSubmissionId() != null) {
            submissionService.updateSubmissionStatus(existing.getSubmissionId(), "returned");
        }
        // 通知（简化：调用通知服务）
        try {
            notificationService.sendGradeNotification(existing.getId(), "assignment_returned", reason);
        } catch (Exception e) {
            logger.warn("打回成功但发送通知失败 gradeId={}", existing.getId(), e);
        }
    }

    @Override
    public List<Map<String, Object>> getGradeTrend(Long studentId, Long courseId, Integer days) {
        logger.info("获取成绩趋势，学生ID: {}, 课程ID: {}, 周期天数: {}", studentId, courseId, days);

        LocalDateTime endDate = LocalDateTime.now();
        LocalDateTime startDate = endDate.minusDays(days);

        return gradeMapper.selectGradeTrendByStudentAndCourse(studentId, courseId, startDate, endDate);
    }

    @Override
    public boolean canModifyGrade(Long gradeId, Long userId) {
        logger.info("检查成绩修改权限，成绩ID: {}, 用户ID: {}", gradeId, userId);
        
        Grade grade = gradeMapper.selectGradeById(gradeId);
        if (grade == null) {
            return true;
        }
        
        // 检查是否是教师且是该作业的创建者
        Assignment assignment = assignmentMapper.selectAssignmentById(grade.getAssignmentId());
        return assignment == null || !userId.equals(assignment.getTeacherId());
    }

    @Override
    public void addGradeFeedback(Long gradeId, String feedback, Long actorId, boolean admin) {
        logger.info("添加成绩评语，成绩ID: {}", gradeId);
        
        Grade grade = new Grade();
        grade.setId(gradeId);
        lockReviewed(List.of(gradeId), actorId, admin);
        grade.setStatus(null);
        grade.setFeedback(feedback);
        grade.setUpdatedAt(LocalDateTime.now());
        
        int result = gradeMapper.updateGrade(grade);
        if(result > 0) {
            return;
        }
        throw new BusinessException(ErrorCode.OPERATION_FAILED, "添加评语失败");
    }

    @Override
    public void regrade(Long gradeId, BigDecimal newScore, String reason, Long actorId, boolean admin) {
        Grade grade = lockReviewed(List.of(gradeId), actorId, admin).get(0);
        if (newScore == null || newScore.signum() < 0 || newScore.stripTrailingZeros().scale() > 2
                || newScore.compareTo(grade.getMaxScore()) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        grade.setScore(newScore);
        grade.setRegradeReason(reason);
        grade.setUpdatedAt(LocalDateTime.now());
        
        // 重新计算百分比和等级
        calculateGradeMetrics(grade);
        
        int result = gradeMapper.updateGrade(grade);
        if(result > 0) {
            return;
        }
        throw new BusinessException(ErrorCode.OPERATION_FAILED, "重新评分失败");
    }

    @Override
    public List<Map<String, Object>> getGradeHistory(Long gradeId) {
        logger.info("获取成绩历史记录，成绩ID: {}", gradeId);
        // This is a simplified implementation as we don't have a separate audit/history table.
        // It returns the current state as a single history entry.
        return gradeMapper.selectGradeHistoryByGradeId(gradeId);
    }

    @Override
    public BigDecimal calculateGPA(Long studentId, Long courseId) {
        logger.info("计算GPA，学生ID: {}, 课程ID: {}", studentId, courseId);
        
        List<Grade> grades;
        if (courseId != null) {
            grades = gradeMapper.selectByStudentAndCourse(studentId, courseId);
        } else {
            grades = gradeMapper.selectByStudentId(studentId);
        }
        
        if (grades.isEmpty()) {
            return BigDecimal.ZERO;
        }
        
        // 计算GPA（4.0制）
        BigDecimal totalPoints = BigDecimal.ZERO;
        int count = 0;
        
        for (Grade grade : grades) {
            if ("published".equals(grade.getStatus()) && grade.getScore() != null) {
                BigDecimal gpaPoint = convertScoreToGPA(grade.getScore());
                totalPoints = totalPoints.add(gpaPoint);
                count++;
            }
        }
        
        return count > 0 ? totalPoints.divide(new BigDecimal(count), 2, RoundingMode.HALF_UP) : BigDecimal.ZERO;
    }

    @Override
    public Grade upsertGradeAndMaybePublish(Grade grade, boolean publishImmediately, Long actorId, boolean admin) {
        Long id = prepareReview(grade, actorId);
        boolean publish = publishImmediately || "published".equals(grade.getStatus());
        writeReview(grade, id, admin);
        if (publish) publishGrade(grade.getId(), actorId, admin);
        return gradeMapper.selectGradeById(grade.getId());
    }

    private Long prepareReview(Grade grade, Long actorId) {
        if (actorId == null || actorId <= 0) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        if (grade == null || grade.getStudentId() == null || grade.getAssignmentId() == null
                || grade.getScore() == null || grade.getScore().signum() < 0
                || grade.getScore().stripTrailingZeros().scale() > 2
                || !("draft".equals(grade.getStatus()) || "published".equals(grade.getStatus()))) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        grade.setGraderId(actorId);
        if (grade.getSubmissionId() == null) {
            if (grade.getSubmissionCount() != null) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            grade.setSubmissionCount(0);
        } else {
            // 旧客户端只兼容首稿，绝不从数据库推断重交次数。
            if (grade.getSubmissionCount() == null) grade.setSubmissionCount(1);
            if (grade.getSubmissionCount() < 1) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        // 已有成绩沿用先锁成绩、再锁复核范围的顺序。首次写入不能先锁空索引区间。
        Long id = grade.getId();
        if (id == null) id = publicationMapper.findGradeId(grade.getStudentId(), grade.getAssignmentId());
        if (id != null) {
            Grade existing = publicationMapper.lockReviewGrade(grade.getStudentId(), grade.getAssignmentId());
            if (existing == null || !id.equals(existing.getId())) {
                throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            }
            Long previous = existing.getSubmissionId();
            Integer reviewed = existing.getSubmissionCount();
            if (previous != null && (!previous.equals(grade.getSubmissionId())
                    || (reviewed != null && reviewed > grade.getSubmissionCount()))) {
                throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            }
            // 只有缺交后的首稿或可证明的重交才能另存草稿。未知历史版本不能降级已发布成绩。
            boolean newWork = grade.getSubmissionId() != null && (previous == null
                    || (reviewed != null && reviewed > 0 && reviewed < grade.getSubmissionCount()));
            if ("published".equals(existing.getStatus()) && !"published".equals(grade.getStatus()) && !newWork) {
                throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            }
        }
        return id;
    }

    private void writeReview(Grade grade, Long id, boolean admin) {
        BigDecimal max = publicationMapper.lockReviewMaxScore(grade, admin);
        if (max == null || (grade.getMaxScore() != null && grade.getMaxScore().compareTo(max) != 0)) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        if (max.signum() <= 0 || grade.getScore().compareTo(max) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        // 同一学生的首次复核由上面的学生行锁串行化。等待后用当前读检查，拒绝覆盖先提交的评分。
        if (id == null && publicationMapper.lockGradeId(grade.getStudentId(), grade.getAssignmentId()) != null) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        grade.setId(id);
        grade.setMaxScore(max);
        grade.setStatus("draft");
        if (grade.getAllowResubmit() == null) grade.setAllowResubmit(false);
        calculateGradeMetrics(grade);
        int writes = id == null ? publicationMapper.insertReview(grade) : publicationMapper.replaceReview(grade);
        if (writes != 1 || grade.getId() == null) throw new BusinessException(ErrorCode.OPERATION_FAILED);
    }

    // 私有辅助方法

    /**
     * 计算成绩相关指标
     */
    private void calculateGradeMetrics(Grade grade) {
        if (grade.getScore() != null && grade.getMaxScore() != null && 
            grade.getMaxScore().compareTo(BigDecimal.ZERO) > 0) {
            
            // 计算百分比
            BigDecimal percentage = grade.getScore()
                .divide(grade.getMaxScore(), 4, RoundingMode.HALF_UP)
                .multiply(new BigDecimal("100"));
            grade.setPercentage(percentage);
            
            // 计算等级
            grade.setGradeLevel(calculateGradeLevel(percentage));
        }
    }

    /**
     * 根据百分比计算等级
     */
    private String calculateGradeLevel(BigDecimal percentage) {
        return getString(percentage);
    }

    /**
     * 将分数转换为GPA点数
     */
    private BigDecimal convertScoreToGPA(BigDecimal score) {
        // 简化的分数到GPA转换（假设满分100分）
        if (score.compareTo(new BigDecimal("90")) >= 0) return new BigDecimal("4.0");
        if (score.compareTo(new BigDecimal("80")) >= 0) return new BigDecimal("3.0");
        if (score.compareTo(new BigDecimal("70")) >= 0) return new BigDecimal("2.0");
        if (score.compareTo(new BigDecimal("60")) >= 0) return new BigDecimal("1.0");
        return BigDecimal.ZERO;
    }

    /**
     * 将成绩转换为详细信息Map
     */
    private Map<String, Object> convertGradeToDetailMap(Grade grade) {
        Map<String, Object> detail = new HashMap<>();
        detail.put("gradeId", grade.getId());
        detail.put("studentId", grade.getStudentId());
        detail.put("assignmentId", grade.getAssignmentId());
        detail.put("score", grade.getScore());
        detail.put("status", grade.getStatus());
        detail.put("createdAt", grade.getCreatedAt());
        
        // 添加学生和作业信息（简化实现）
        detail.put("studentName", "学生姓名");
        detail.put("assignmentTitle", "作业标题");
        
        return detail;
    }

    /**
     * Safely casts an object to a list of maps, returning an empty list if the cast is not possible.
     * This method encapsulates the unavoidable unchecked cast.
     *
     * @param obj The object to cast.
     * @return A list of maps, or an empty list.
     */
    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> safeCastGradeDistribution(Object obj) {
        if (obj instanceof List) {
            // We assume the list contains Map<String, Object> as returned by the mapper.
            // A more robust implementation would iterate and check each element, but this is a reasonable trade-off.
            return (List<Map<String, Object>>) obj;
        }
        return Collections.emptyList();
    }

} 
