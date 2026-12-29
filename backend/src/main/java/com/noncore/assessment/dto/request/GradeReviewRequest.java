package com.noncore.assessment.dto.request;

import java.math.BigDecimal;

/** 教师复核输入。评分人由登录上下文提供，满分取自锁定的作业。 */
public record GradeReviewRequest(
        Long studentId, Long assignmentId, Long submissionId, Integer submissionCount,
        BigDecimal score, BigDecimal maxScore, String feedback, String strengths, String improvements,
        Boolean allowResubmit, String status, Boolean publishImmediately) {
}
