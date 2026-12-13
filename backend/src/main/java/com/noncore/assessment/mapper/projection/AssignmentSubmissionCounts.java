package com.noncore.assessment.mapper.projection;

/** 同一查询中读取的作业提交记录总数及已评分记录数。 */
public record AssignmentSubmissionCounts(long total, long graded) {
}
