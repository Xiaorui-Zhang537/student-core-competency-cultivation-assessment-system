package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.GradeReviewRequest;
import com.noncore.assessment.dto.request.GradeRegradeRequest;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AssignmentMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.*;
import static com.noncore.assessment.entity.Grade.getString;

// Temporary integration fixture. Only the review, regrade and publication methods are under test.
class ReviewServiceProbe {
    private static final Logger logger = LoggerFactory.getLogger(ReviewServiceProbe.class);
    private final ReviewMapperProbe gradeMapper;
    private final SubmissionService submissionService;
    private final NotificationService notificationService;
    ReviewServiceProbe(ReviewMapperProbe mapper, AssignmentMapper unused, SubmissionService submissions,
                       NotificationService notifications, Object unusedUser) {
        gradeMapper = mapper;
        submissionService = submissions;
        notificationService = notifications;
    }

    public boolean publishGrade(Long gradeId, Long teacherId) {
        return publishGrade(gradeId, teacherId, false);
    }

    private static final int PUBLISH_READ_BATCH_SIZE = 500;

    public Grade reviewGrade(GradeReviewRequest request, Long teacherId) {
        if (teacherId == null) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        if (request == null || request.assignmentId() == null || request.studentId() == null
                || request.score() == null || request.score().signum() < 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        if ((request.submissionId() == null) != (request.submissionCount() == null)
                || (request.submissionCount() != null && request.submissionCount() < 1)) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        // 兼容只传 status 的请求。两个发布信号冲突时不能推断教师意图。
        boolean publish = request.publishImmediately() != null
                ? request.publishImmediately() : "published".equals(request.status());
        String expectedStatus = publish ? "published" : "draft";
        if (request.status() != null && !expectedStatus.equals(request.status())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "评分状态与发布选项不一致");
        }
        BigDecimal max = gradeMapper.lockReviewMaxScore(teacherId, request.studentId(),
                request.assignmentId(), request.submissionId(), request.submissionCount());
        if (max == null || (request.maxScore() != null && max.compareTo(request.maxScore()) != 0)) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        if (max.signum() <= 0 || request.score().compareTo(max) > 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "成绩超出评分范围");
        }

        Grade grade = Grade.builder().studentId(request.studentId()).assignmentId(request.assignmentId())
                .submissionId(request.submissionId()).graderId(teacherId).score(request.score()).maxScore(max)
                .feedback(request.feedback()).strengths(request.strengths()).improvements(request.improvements())
                .allowResubmit(request.allowResubmit()).status("draft").build();
        grade.setReviewedSubmissionCount(request.submissionCount() == null ? 0 : request.submissionCount());
        Grade saved = saveReviewedDraft(grade);
        if (saved == null || saved.getId() == null || !Objects.equals(saved.getSubmissionId(), request.submissionId())) {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "复核草稿与提交不匹配");
        }
        if (publish) {
            // 复核锁还在本事务中，使用刚刚保存的服务端版本。
            if (!writePublication(grade)) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            notifyGradePublished(saved);
            saved = gradeMapper.selectGradeById(saved.getId());
        }
        if (saved == null || saved.getId() == null || !expectedStatus.equals(saved.getStatus())
                || !Objects.equals(saved.getSubmissionId(), request.submissionId())) {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "成绩状态未确认");
        }
        return saved;
    }

    private Grade saveReviewedDraft(Grade grade) {
        // lockReviewMaxScore 已在本事务中确认作业、满分和版本，无需再次加载作业。
        Grade existing = gradeMapper.lockGradeForChange(grade.getStudentId(), grade.getAssignmentId());
        LocalDateTime now = LocalDateTime.now();
        grade.setCreatedAt(now);
        grade.setUpdatedAt(now);
        grade.setDeleted(false);
        if (grade.getAllowResubmit() == null) grade.setAllowResubmit(false);
        calculateGradeMetrics(grade);
        if (existing == null) {
            if (gradeMapper.insertGrade(grade) != 1) throw new BusinessException(ErrorCode.OPERATION_FAILED);
            return grade;
        }
        grade.setId(existing.getId());
        // 重交复用成绩行。新版本不能从上一稿继承未填写的反馈或打回期限。
        boolean sameRevision = Objects.equals(existing.getSubmissionId(), grade.getSubmissionId())
                && Objects.equals(existing.getReviewedSubmissionCount(), grade.getReviewedSubmissionCount());
        int changed = sameRevision ? gradeMapper.updateGrade(grade) : gradeMapper.replaceReviewedDraft(grade);
        if (changed != 1) throw new BusinessException(ErrorCode.OPERATION_FAILED);
        return gradeMapper.selectGradeById(existing.getId());
    }

    public boolean publishGrade(Long gradeId, Long actorId, boolean admin) {
        if (gradeId == null) throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        Grade existing = lockPublishableGrades(List.of(gradeId), actorId, admin).get(0);
        if ("published".equals(existing.getStatus())) return true;
        if (!writePublication(existing)) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        notifyGradePublished(existing);
        return true;
    }

    private boolean writePublication(Grade existing) {
        int changed = gradeMapper.publishReviewedDraft(existing.getId(),
                existing.getReviewedSubmissionCount(), LocalDateTime.now());
        if (changed != 1) return false;
        if (existing.getSubmissionId() != null) {
            // 同步失败必须传播到事务边界，避免成绩和提交状态分离。
            submissionService.updateSubmissionStatus(existing.getSubmissionId(), "graded");
        }
        return true;
    }

    private void notifyGradePublished(Grade existing) {
        try {
            notificationService.sendGradeNotification(existing.getId(), "grade_published", null);
        } catch (Exception e) {
            logger.warn("成绩已发布，但发送通知失败，gradeId={}", existing.getId(), e);
        }
    }

    private List<Grade> lockPublishableGrades(List<Long> gradeIds, Long actorId, boolean admin) {
        if (actorId == null || actorId <= 0) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        if (gradeIds == null || gradeIds.stream().anyMatch(id -> id == null || id <= 0)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        // 按固定顺序分块读取。所有分块都通过后，才允许写入、同步提交状态或发通知。
        List<Long> ids = gradeIds.stream().distinct().sorted().toList();
        List<Grade> owned = new ArrayList<>(ids.size());
        for (int start = 0; start < ids.size(); start += PUBLISH_READ_BATCH_SIZE) {
            List<Long> part = ids.subList(start, Math.min(start + PUBLISH_READ_BATCH_SIZE, ids.size()));
            List<Grade> rows = gradeMapper.lockOwnedGradesForPublish(part, actorId, admin);
            // 同一成绩可能关联多条有效选课记录。按 SQL 的 ID 顺序核对，每条成绩只处理一次。
            int next = 0;
            Grade previous = null;
            for (Grade row : rows) {
                if (previous != null && previous.getId().equals(row.getId())) {
                    if (!Objects.equals(previous.getReviewedSubmissionCount(), row.getReviewedSubmissionCount())) {
                        throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
                    }
                    continue;
                }
                if (next >= part.size() || !part.get(next).equals(row.getId())) {
                    throw new BusinessException(ErrorCode.PERMISSION_DENIED);
                }
                owned.add(row);
                previous = row;
                next++;
            }
            if (next != part.size()) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        }
        // 锁定查询仅在稿件、复核版本和满分仍匹配时返回复核次数。
        if (owned.stream().anyMatch(row -> row.getReviewedSubmissionCount() == null)) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
        return owned;
    }

    public Map<String, Object> batchPublishGrades(List<Long> gradeIds, Long teacherId) {
        List<Grade> owned = lockPublishableGrades(gradeIds, teacherId, false);
        List<Grade> changed = new ArrayList<>();
        for (Grade grade : owned) {
            if ("published".equals(grade.getStatus())) continue;
            if (!writePublication(grade)) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
            changed.add(grade);
        }
        changed.forEach(this::notifyGradePublished);
        return Map.of("successCount", owned.size(), "failCount", 0, "errors", List.of());
    }

    public void regrade(Long gradeId, Long teacherId, GradeRegradeRequest request) {
        if (teacherId == null) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        if (gradeId == null || request == null || request.studentId() == null || request.assignmentId() == null
                || request.expectedScore() == null || request.newScore() == null
                || (!"draft".equals(request.expectedStatus()) && !"published".equals(request.expectedStatus()))
                || (request.submissionId() == null) != (request.submissionCount() == null)
                || (request.submissionCount() != null && request.submissionCount() < 1)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        // 与复核和打回共用锁顺序。登录教师、当前稿件和作业满分在写入事务内确认。
        BigDecimal max = gradeMapper.lockReviewMaxScore(teacherId, request.studentId(), request.assignmentId(),
                request.submissionId(), request.submissionCount());
        if (max == null) throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        BigDecimal score = request.newScore();
        if (max.signum() <= 0 || score.signum() < 0 || score.compareTo(max) > 0
                || score.stripTrailingZeros().scale() > 2) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "成绩超出范围或超过两位小数");
        }
        Grade change = Grade.builder().id(gradeId).studentId(request.studentId())
                .assignmentId(request.assignmentId()).submissionId(request.submissionId())
                .reviewedSubmissionCount(request.submissionCount() == null ? 0 : request.submissionCount())
                .status(request.expectedStatus()).score(score).maxScore(max)
                .regradeReason(request.reason()).updatedAt(LocalDateTime.now()).build();
        calculateGradeMetrics(change);
        if (gradeMapper.regradeReviewed(change, request.expectedScore()) != 1) {
            throw new BusinessException(ErrorCode.GRADE_REVIEW_CHANGED);
        }
    }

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

    private String calculateGradeLevel(BigDecimal percentage) {
        return getString(percentage);
    }
}
