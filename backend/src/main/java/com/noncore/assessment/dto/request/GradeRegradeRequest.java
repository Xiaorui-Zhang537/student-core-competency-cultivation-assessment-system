package com.noncore.assessment.dto.request;

import java.math.BigDecimal;

/** 重评绑定教师打开的稿件与评分。确实未提交时，提交 ID 和次数同时为空。 */
public record GradeRegradeRequest(
        Long studentId, Long assignmentId, Long submissionId, Integer submissionCount,
        String expectedStatus, BigDecimal expectedScore, BigDecimal newScore, String reason) {
}
