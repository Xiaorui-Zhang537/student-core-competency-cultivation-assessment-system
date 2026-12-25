package com.noncore.assessment.mapper.projection;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/** 单学生课程导出的一行成绩；不装载评语、评分规则等未导出字段。 */
public record CourseStudentExportGrade(Long assignmentId, Long submissionId, BigDecimal score,
                                      BigDecimal maxScore, BigDecimal percentage, String gradeLevel,
                                      String status, LocalDateTime publishedAt, LocalDateTime updatedAt) {}
