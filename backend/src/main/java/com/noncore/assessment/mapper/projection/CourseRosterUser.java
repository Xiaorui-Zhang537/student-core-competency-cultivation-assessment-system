package com.noncore.assessment.mapper.projection;

/** User fields displayed or searched in the basic course roster. */
public record CourseRosterUser(Long id, String username, String nickname, String avatar,
                              String studentNo, String firstName, String lastName) {
}
