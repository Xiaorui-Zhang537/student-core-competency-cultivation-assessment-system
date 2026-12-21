package com.noncore.assessment.mapper.projection;

/** Watch totals in seconds; preserve the legacy JDBC integer read for the all-time sum. */
public record StudentDashboardWatchTime(Integer totalSeconds, Long weeklySeconds) {
}
