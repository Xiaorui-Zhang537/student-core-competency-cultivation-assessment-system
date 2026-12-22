package com.noncore.assessment.mapper.projection;

/** The fields a teacher's chat contact list displays for each enrollment. */
public record TeacherContactStudent(Long id, String username, String nickname, String avatar) {
}
