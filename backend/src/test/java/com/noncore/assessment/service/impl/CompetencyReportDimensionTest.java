package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.entity.AbilityReport;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.AbilityService;
import com.noncore.assessment.service.CacheService;
import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;

class CompetencyReportDimensionTest {

    @Test
    void normalizesExactChineseAliasesAndUppercasesBeforeStrippingNonAscii() {
        var report = payload("""
                {
                  "unrelated":100,"moral__reasoning 🧪":4,"道德认知":85,
                  "  学习态度  ":"3.75","learnıng--abılity":4.25,
                  "ſtrategy.optimization":65,"attİtude":99,"learning grade":100
                }
                """, null);
        var result = radar(List.of(report), List.of(report), null);
        assertEquals(75.0, result.getAcademicGrade());
        assertEquals(82.5, result.getClassAcademicGrade());
        assertEquals(80.0, result.getCoverage());
        assertEquals(java.util.Arrays.asList(85.0, 75.0, 85.0, 65.0, null), result.getStudentScores());
        assertEquals(java.util.Arrays.asList(85.0, 75.0, 85.0, 65.0, null), result.getClassAvgScores());
    }

    @Test
    void keepsNestedPrecedenceAndFallsBackOnMalformedOrUnrecognizedTrends() {
        var bestWrapper = payload("{\"attitude\":98}", """
                {
                  "overall":{"dimension_averages":{"learnıng--abılity":4.1}},
                  "dimension_averages":{"attitude":96},"dimensionScores":{"strategy":94},
                  "moral-reasoning":97
                }
                """);
        var flatRaw = payload("{\"moral-reasoning\":90}", "{\"attitude\":7");
        var nestedRaw = payload("""
                {"dimension_scores":{"策略":100,"learning method":70},"learning method":93}
                """, "{\"dimensionAverages\":{\"unknown\":100},\"learning method\":90}");
        var result = radar(List.of(bestWrapper, flatRaw, nestedRaw), List.of(), null);
        assertEquals(java.util.Arrays.asList(90.0, null, 82.0, 70.0, null), result.getStudentScores());
        assertEquals(java.util.Arrays.asList(90.0, null, 82.0, 70.0, null), result.getClassAvgScores());
    }

    @Test
    void neverFillsCourseGapsWithAnUnrelatedLatestReport() {
        var latest = new AbilityReport();
        latest.setDimensionScores("{\"dimensionAverages\":{\"ATTITUDE--development\":4.4,\"ability\":99}}");
        latest.setTrendsAnalysis("{");
        var base = List.of(payload("{\"学习能力\":80}", null));
        assertEquals(java.util.Arrays.asList(null, null, 80.0, null, null), radar(base, base, latest).getStudentScores());
        latest.setTrendsAnalysis("{\"dimensionScores\":{\"learning_method\":63}}");
        assertEquals(java.util.Arrays.asList(null, null, 80.0, null, null), radar(base, base, latest).getStudentScores());
    }

    private static AbilityReportMapper.ProfileReportPayload payload(String scores, String trends) {
        return new AbilityReportMapper.ProfileReportPayload(1L, scores, trends, 2001L, (long) java.util.Objects.hash(scores, trends));
    }

    private static AbilityRadarResponse radar(List<AbilityReportMapper.ProfileReportPayload> student,
                                               List<AbilityReportMapper.ProfileReportPayload> group,
                                               AbilityReport latest) {
        var course = new Course();
        course.setId(7L);
        course.setTeacherId(9L);
        var courses = stub(CourseMapper.class, (p, m, a) -> {
            assertEquals("selectCourseById", m.getName());
            assertEquals(7L, a[0]);
            return course;
        });
        var cache = stub(CacheService.class, (p, m, a) -> switch (m.getName()) {
            case "get" -> Optional.empty();
            case "set" -> null;
            default -> throw new AssertionError(m.getName());
        });
        var analytics = stub(AbilityAnalyticsMapper.class, (p, m, a) -> switch (m.getName()) {
            case "selectProfileRows" -> List.of(Map.of("studentId", 2001L, "assignmentId", 1L, "gradePercent", 75.0), Map.of("studentId", 2002L, "assignmentId", 1L, "gradePercent", 90.0));
            case "selectClassOrCourseDimensionAvg", "selectStudentDimensionAvg", "selectClassAbilitySnapshot",
                    "selectStudentAbilitySnapshot", "selectCourseWeights" -> List.of();
            case "selectCourseGradeAvg" -> Map.of("avgRatio", a[2] == null ? 0.825 : 0.75);
            default -> throw new AssertionError(m.getName());
        });
        var reports = stub(AbilityReportMapper.class, (p, m, a) -> {
            assertEquals("selectReportsForRadar", m.getName());
            return student;
        });
        var ability = stub(AbilityService.class, (p, m, a) -> {
            assertEquals("getLatestAbilityReportByContext", m.getName());
            return latest;
        });
        var users = stub(UserMapper.class, (p, m, a) -> {
            assertEquals("selectUserById", m.getName());
            return null;
        });
        var service = new CompetencyAnalyticsServiceImpl(analytics, courses, cache, null, ability, reports, users);
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(2001L);
        return service.getRadar(query, 9L);
    }

    private static <T> T stub(Class<T> mapper, InvocationHandler handler) {
        return mapper.cast(Proxy.newProxyInstance(mapper.getClassLoader(), new Class<?>[]{mapper}, handler));
    }
}
