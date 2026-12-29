package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.service.impl.AbilityAnalyticsServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class RadarComparisonTest {
    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> fn) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> fn.apply(method.getName(), args)));
    }

    private final AtomicInteger grades = new AtomicInteger();
    private final AtomicInteger assessments = new AtomicInteger();
    private final AtomicInteger reports = new AtomicInteger();

    private AbilityAnalyticsService service() {
        var course = new Course();
        course.setTeacherId(9L);
        var analytics = stub(AbilityAnalyticsMapper.class, (method, args) -> switch (method) {
            case "selectRadarGradeRatios" -> {
                grades.incrementAndGet();
                yield Map.of("studentRatio", (Long) args[2] / 10.0, "classRatio", 0.75);
            }
            case "selectClassOrCourseDimensionAvgWithAssignments" -> {
                assessments.incrementAndGet();
                yield List.of();
            }
            case "selectCourseWeights" -> List.of();
            default -> throw new AssertionError(method);
        });
        var membership = stub(EnrollmentMapper.class, (method, args) -> {
            boolean allowed = List.of(7L, 8L).contains(args[0]);
            if ("checkEnrollmentExists".equals(method)) return allowed ? 1 : 0;
            assertEquals("hasRadarAccess", method);
            return allowed;
        });
        var source = stub(AbilityReportMapper.class, (method, args) -> {
            assertEquals("selectPublishedRadarReports", method);
            reports.incrementAndGet();
            return List.of(new AbilityReportMapper.RadarReportPayload(1L, 7L, "{\"attitude\":4}", null),
                    new AbilityReportMapper.RadarReportPayload(2L, 8L, "{\"attitude\":2}", null));
        });
        return new AbilityAnalyticsServiceImpl(analytics, stub(CourseMapper.class, (m, a) -> course),
                null, membership, null, source, null);
    }

    private AbilityCompareQuery query() {
        var q = new AbilityCompareQuery();
        q.setCourseId(1L);
        q.setStudentId(7L);
        q.setAssignmentIdsA(List.of(11L));
        q.setAssignmentIdsB(List.of(11L));
        return q;
    }

    private void assertReads(int count) {
        assertEquals(count, grades.get());
        assertEquals(count, assessments.get());
        assertEquals(count, reports.get());
    }

    @Test
    void identicalFiltersShareWorkButNotMutableResults() {
        var service = service();
        var q = query();
        var result = service.getRadarCompare(q, 9L);
        assertReads(1);
        assertEquals(List.of(0., 0., 0., 0., 0.), result.getDeltasAB());
        assertTrue(result.getSeriesA().getStudentScores() != result.getSeriesB().getStudentScores());
        assertTrue(result.getSeriesA().getClassAvgScores() != result.getSeriesB().getClassAvgScores());
        q.setIncludeClassAvg("B");
        var second = service.getRadarCompareForStudent(q, 8L);
        assertNull(second.getSeriesA().getClassAvgScores());
        assertEquals(60., second.getSeriesB().getClassAvgScores().get(1).doubleValue());
        assertEquals(7L, q.getStudentId().longValue());
        assertReads(2);
        q.setAssignmentIdsB(null);
        service.getDimensionInsightsForStudent(q, 8L);
        assertNull(q.getAssignmentIdsB());
        assertReads(3);
        service.getRadarCompare(q, 9L);
        assertReads(5);
    }

    @Test
    void filtersAndAuthorizationAreCheckedBeforeReuse() {
        var service = service();
        var q = query();
        assertThrows(BusinessException.class, () -> service.getRadarCompare(q, null));
        assertThrows(BusinessException.class, () -> service.getDimensionInsights(q, 10L));
        assertThrows(BusinessException.class, () -> service.getRadarCompareForStudent(q, 10L));
        assertThrows(BusinessException.class, () -> service.getDimensionInsightsForStudent(q, null));
        assertReads(0);
        q.setAssignmentIdsB(List.of(12L));
        service.getRadarCompare(q, 9L);
        assertReads(2);
        q.setAssignmentIdsB(q.getAssignmentIdsA());
        var day = LocalDate.of(2026, 1, 1);
        q.setStartDateA(day);
        q.setEndDateA(day.plusDays(2));
        q.setStartDateB(day.plusDays(1));
        q.setEndDateB(q.getEndDateA());
        service.getRadarCompare(q, 9L);
        assertReads(4);
        q.setStartDateB(day);
        q.setEndDateB(day.plusDays(3));
        service.getRadarCompare(q, 9L);
        assertReads(6);
        q.setEndDateB(day.minusDays(1));
        assertThrows(BusinessException.class, () -> service.getRadarCompare(q, 9L));
        assertReads(6);
    }

    @Test
    void sharedFiltersNeverCarryStudentIdentityBetweenCalls() throws Exception {
        var service = service();
        var q = query();
        var pool = Executors.newFixedThreadPool(8);
        try {
            var tasks = new java.util.ArrayList<Future<?>>();
            for (int i = 0; i < 400; i++) {
                long actor = 7L + i % 2;
                tasks.add(pool.submit(() -> {
                    var result = service.getRadarCompareForStudent(q, actor);
                    var scores = result.getSeriesA().getStudentScores();
                    assertEquals(actor == 7 ? 80. : 40., scores.get(1).doubleValue());
                    assertEquals(actor * 10., scores.get(4).doubleValue());
                    assertEquals(scores, result.getSeriesB().getStudentScores());
                }));
            }
            for (var task : tasks) task.get(10, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        assertEquals(7L, q.getStudentId().longValue());
        assertReads(400);
    }
}
