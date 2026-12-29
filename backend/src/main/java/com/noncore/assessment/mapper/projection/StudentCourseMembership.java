package com.noncore.assessment.mapper.projection;

/** Course identity and owner for checks that do not consume course content. */
public record StudentCourseMembership(Long id, Long teacherId) {
}
