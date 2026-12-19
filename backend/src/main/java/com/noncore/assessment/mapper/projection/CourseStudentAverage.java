package com.noncore.assessment.mapper.projection;

import java.math.BigDecimal;

/** 一名学生在指定课程中的已发布成绩均分。 */
public record CourseStudentAverage(Long studentId, BigDecimal averageScore) {
}
