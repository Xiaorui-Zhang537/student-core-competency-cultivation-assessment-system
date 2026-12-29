package com.noncore.assessment.mapper.projection;

/** Course key plus the display fields for one contact enrollment (not a distinct user). */
public record TeacherContactEnrollment(Long courseId, Long id, String username, String nickname, String avatar) {
}
