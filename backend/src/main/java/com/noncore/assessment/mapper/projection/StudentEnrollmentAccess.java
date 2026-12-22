package com.noncore.assessment.mapper.projection;

import java.time.LocalDateTime;

public record StudentEnrollmentAccess(Long studentId, LocalDateTime lastAccessAt) {
}
