package com.noncore.assessment.mapper.projection;

import java.math.BigDecimal;

/** 与现有单人完成率口径一致的课程报表投影。 */
public record StudentCourseCompletion(Long studentId, BigDecimal completionRate) {
}
