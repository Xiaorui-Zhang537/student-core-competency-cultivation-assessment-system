package com.noncore.assessment.mapper.projection;

import java.time.LocalDateTime;

/** 按学生聚合的作业提交时间，不读取提交正文。 */
public record StudentLatestSubmission(Long studentId, LocalDateTime submittedAt) {
}
