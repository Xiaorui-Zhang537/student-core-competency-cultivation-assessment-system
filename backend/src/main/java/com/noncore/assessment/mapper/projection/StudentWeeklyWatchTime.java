package com.noncore.assessment.mapper.projection;

/** Aggregate watch time in seconds across all courses for one student. */
public record StudentWeeklyWatchTime(Long studentId, Long watchTime) {
}
