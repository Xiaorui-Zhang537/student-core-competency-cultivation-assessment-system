package com.noncore.assessment.mapper.projection;

/** Identity, display title and owner used by the teacher's course roster. */
public record CourseRosterHeader(Long id, String title, Long teacherId) {
}
