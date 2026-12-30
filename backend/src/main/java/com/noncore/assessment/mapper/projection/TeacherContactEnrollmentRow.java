package com.noncore.assessment.mapper.projection;

import java.time.LocalDateTime;

/** Course key and original contact display/order fields. */
public record TeacherContactEnrollmentRow(Long courseId, Long id, String username, String nickname,
                                          String avatar, LocalDateTime enrolledAt) {
}
