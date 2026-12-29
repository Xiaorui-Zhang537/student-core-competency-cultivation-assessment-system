package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.AbilityCompareResponse;

public interface CompetencyAnalyticsService extends AbilityAnalyticsService {
    java.util.Map<Long, AbilityRadarResponse> getCourseRadars(Long courseId, Long teacherId);
    java.util.Map<Long, AbilityRadarResponse> getExportRadars(AbilityRadarQuery query, Long teacherId);
    java.util.Map<Long, AbilityCompareResponse> getExportComparisons(AbilityCompareQuery query, Long teacherId);
}
