package com.noncore.assessment.mapper.projection;

/** Course-scoped lifetime seconds and the student's seven-day seconds across all courses. */
public record CourseProgressWatchTime(Integer courseSeconds, Long weeklySeconds) {
}
