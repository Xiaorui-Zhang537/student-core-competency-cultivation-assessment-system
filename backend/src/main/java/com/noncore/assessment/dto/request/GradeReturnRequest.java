package com.noncore.assessment.dto.request;

/** 打回依据教师打开的稿件。未提交时提交 ID 与次数均为空。 */
public record GradeReturnRequest(
        Long studentId, Long assignmentId, Long submissionId, Integer submissionCount,
        String reason, String resubmitUntil) {
}
