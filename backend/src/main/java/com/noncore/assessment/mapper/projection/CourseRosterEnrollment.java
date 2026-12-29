package com.noncore.assessment.mapper.projection;

import lombok.Data;

/** Read-only roster fields. Keep the full entity's default for a JDBC NULL. */
@Data
public class CourseRosterEnrollment {
    private Long id;
    private Long studentId;
    private Double progress = 0.0;
}
