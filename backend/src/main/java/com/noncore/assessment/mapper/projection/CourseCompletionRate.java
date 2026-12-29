package com.noncore.assessment.mapper.projection;

import java.math.BigDecimal;

/** 一名学生在指定课程中的完成率。 */
public record CourseCompletionRate(Long courseId, BigDecimal completionRate) {
}
