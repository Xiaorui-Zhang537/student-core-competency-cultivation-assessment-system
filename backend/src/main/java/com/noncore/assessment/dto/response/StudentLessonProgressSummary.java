package com.noncore.assessment.dto.response;

import java.math.BigDecimal;

/** Compact own-lesson progress for the course overview; no note or viewing metadata. */
public record StudentLessonProgressSummary(Long lessonId, BigDecimal progress) {
    public StudentLessonProgressSummary {
        if (progress == null) progress = BigDecimal.ZERO;
    }
}
