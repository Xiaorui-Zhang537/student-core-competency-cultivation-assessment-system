package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class RadarReportDimensionTest {

    @Test
    void normalizesExactChineseAliasesAndUppercasesBeforeStrippingNonAscii() {
        var report = payload("""
                {
                  "unrelated":100,"moral__reasoning 🧪":4,"道德认知":85,
                  "  学习态度  ":"3.75","learnıng--abılity":4.25,
                  "ſtrategy.optimization":65,"attİtude":99,"learning grade":100
                }
                """, null);
        var result = radar(List.of(report));
        assertEquals(List.of(85.0, 75.0, 85.0, 65.0, 75.0), result.getStudentScores());
        assertEquals(List.of(85.0, 75.0, 85.0, 65.0, 82.5), result.getClassAvgScores());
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
        var result = radar(List.of(bestWrapper, flatRaw, nestedRaw));
        assertEquals(List.of(90.0, 0.0, 82.0, 70.0, 75.0), result.getStudentScores());
        assertEquals(List.of(90.0, 0.0, 82.0, 70.0, 82.5), result.getClassAvgScores());
    }

    @Test
    void ignoresOtherStudentsForPersonalScoresAndUsesPublishedReportsOnly() {
        var own = payload("{\"学习能力\":80}", null);
        var other = new AbilityReportMapper.RadarReportPayload(2L, 2002L,
                "{\"dimensionAverages\":{\"ATTITUDE--development\":4.4,\"ability\":100}}", "{");
        var result = radar(List.of(own, other));
        assertEquals(List.of(0.0, 0.0, 80.0, 0.0, 75.0), result.getStudentScores());
        assertEquals(List.of(0.0, 88.0, 90.0, 0.0, 82.5), result.getClassAvgScores());
        var nested = payload("{\"attitude\":4.4}", "{\"dimensionScores\":{\"learning_method\":63}}");
        assertEquals(List.of(0.0, 0.0, 80.0, 63.0, 75.0), radar(List.of(own, nested)).getStudentScores());
    }

    private static AbilityReportMapper.RadarReportPayload payload(String scores, String trends) {
        return new AbilityReportMapper.RadarReportPayload(1L, 2001L, scores, trends);
    }

    private static AbilityRadarResponse radar(List<AbilityReportMapper.RadarReportPayload> published) {
        var course = new Course();
        course.setTeacherId(9L);
        var courses = stub(CourseMapper.class, (p, m, a) -> {
            assertEquals("selectCourseById", m.getName());
            assertEquals(7L, a[0]);
            return course;
        });
        var analytics = stub(AbilityAnalyticsMapper.class, (p, m, a) -> switch (m.getName()) {
            case "selectClassOrCourseDimensionAvg", "selectStudentDimensionAvg", "selectCourseWeights" -> List.of();
            case "selectRadarGradeRatios" -> Map.of("classRatio", 0.825, "studentRatio", 0.75);
            default -> throw new AssertionError(m.getName());
        });
        var reads = new java.util.concurrent.atomic.AtomicInteger();
        var reports = stub(AbilityReportMapper.class, (p, m, a) -> {
            assertEquals("selectPublishedRadarReports", m.getName());
            assertEquals(7L, a[1]);
            reads.incrementAndGet();
            return published;
        });
        var service = new AbilityAnalyticsServiceImpl(analytics, courses, null, null, null, reports, null);
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(2001L);
        var result = service.getRadar(query, 9L);
        assertEquals(1, reads.get());
        return result;
    }

    private static <T> T stub(Class<T> mapper, InvocationHandler handler) {
        return mapper.cast(Proxy.newProxyInstance(mapper.getClassLoader(), new Class<?>[]{mapper}, handler));
    }
}
