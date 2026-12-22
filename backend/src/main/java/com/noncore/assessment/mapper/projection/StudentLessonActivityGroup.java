package com.noncore.assessment.mapper.projection;

import java.time.LocalDateTime;

/** Keep the same JDBC Boolean conversion as the original detailed result. */
public record StudentLessonActivityGroup(Long studentId, Boolean completed, Long rowCount,
                                         LocalDateTime lastStudiedAt) {
}
