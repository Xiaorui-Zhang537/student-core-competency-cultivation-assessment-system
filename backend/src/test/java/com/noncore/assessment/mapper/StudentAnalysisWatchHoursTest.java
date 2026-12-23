package com.noncore.assessment.mapper;

import com.noncore.assessment.dto.response.StudentAnalysisResponse;
import com.noncore.assessment.service.impl.StudentAnalysisServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class StudentAnalysisWatchHoursTest {
    private static <T> T stub(Class<T> type, Function<String, Object> result) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> result.apply(method.getName())));
    }

    private static StudentAnalysisResponse analysis(List<Map<String, Object>> days) {
        var service = new StudentAnalysisServiceImpl(
                stub(GradeMapper.class, name -> "calculateAverageScore".equals(name) ? BigDecimal.valueOf(75) : List.of()),
                stub(LessonProgressMapper.class, name -> days),
                stub(SubmissionMapper.class, name -> List.of()), stub(StudentAbilityMapper.class, name -> List.of()),
                stub(AssignmentMapper.class, name -> List.of()), stub(CourseMapper.class, name -> List.of()));
        return service.getStudentAnalysis(7L, "7d");
    }

    @Test
    void convertsSecondsToHoursWithoutPerDayRounding() {
        // MySQL SUM(watch_time) returns decimal seconds; an all-NULL sum has no value.
        var response = analysis(List.of(
                Map.of("date","2026-01-01","studyTime",BigDecimal.valueOf(3600)),
                Map.of("date","2026-01-02","studyTime",BigDecimal.valueOf(900)),
                Map.of("date","2026-01-03","studyTime",BigDecimal.valueOf(900)),
                Map.of("date","2026-01-04","studyTime",BigDecimal.ZERO),
                Map.of("date","2026-01-05")));
        var hours = response.getTrends().getHours();
        assertAll(
                () -> assertEquals(2L, response.getKpi().getStudyHours()),
                () -> assertEquals(3L, response.getKpi().getActiveDays()),
                () -> assertEquals(List.of(1.0,0.25,0.25,0.0,0.0), hours.stream().map(StudentAnalysisResponse.Point::getY).toList()),
                () -> assertEquals(List.of("2026-01-01","2026-01-02","2026-01-03","2026-01-04","2026-01-05"),
                        hours.stream().map(StudentAnalysisResponse.Point::getX).toList()),
                () -> assertEquals(75.0, response.getKpi().getAvgScore()));
    }

    @Test
    void roundsTheTotalOnlyAndKeepsEmptyHistoryEmpty() {
        var shortDay = analysis(List.of(Map.of("date","2026-01-01","studyTime",1799)));
        assertAll(
                () -> assertEquals(0L, shortDay.getKpi().getStudyHours()),
                () -> assertEquals(1799 / 3600.0, shortDay.getTrends().getHours().get(0).getY(), 1e-12),
                () -> assertEquals(1L, shortDay.getKpi().getActiveDays()));
        var empty = analysis(List.of());
        assertEquals(0L, empty.getKpi().getStudyHours());
        assertEquals(0L, empty.getKpi().getActiveDays());
        assertTrue(empty.getTrends().getHours().isEmpty());
    }
}
