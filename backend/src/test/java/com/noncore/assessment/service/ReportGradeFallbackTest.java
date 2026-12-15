package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.mapper.projection.ReportGradeTotals;
import com.noncore.assessment.service.impl.AnalyticsQueryServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;

class ReportGradeFallbackTest {
    @Test
    void combinesRawSumsAcrossBatchesBeforeRoundingAndKeepsRadarOverride() {
        var course = new Course();
        course.setTeacherId(9L);
        var users = stub(UserMapper.class, (name, args) -> switch (name) {
            case "selectUserById" -> null;
            case "selectStudentsByCourseId" -> List.of(student(1), student(2), student(3));
            default -> throw new AssertionError(name);
        });
        var courses = stub(CourseMapper.class, (name, args) -> course);
        var assignments = stub(AssignmentMapper.class, (name, args) -> LongStream.rangeClosed(1, 501)
                .mapToObj(id -> { var a = new Assignment(); a.setId(id); return a; }).toList());
        var lessonCountCalls = new AtomicInteger();
        var gradeCalls = new AtomicInteger();
        var grades = stub(GradeMapper.class, (name, args) -> {
            assertEquals("selectReportGradeTotals", name);
            assertEquals(List.of(1L, 2L, 3L), args[0]);
            gradeCalls.incrementAndGet();
            return ((List<?>) args[1]).size() == 500
                    ? List.of(new ReportGradeTotals(1L, new BigDecimal("90.00"), 2L),
                              new ReportGradeTotals(2L, new BigDecimal("10.00"), 1L))
                    : List.of(new ReportGradeTotals(1L, new BigDecimal("10.00"), 1L));
        });
        var radar = stub(AbilityAnalyticsService.class, (name, args) ->
            ((AbilityRadarQuery) args[0]).getStudentId() == 2L
                    ? AbilityRadarResponse.builder().dimensions(List.of("学习成绩")).studentScores(List.of(73.8)).build()
                    : null);
        var service = new AnalyticsQueryServiceImpl(users, courses, assignments, grades,
                stub(LessonProgressMapper.class, (name, args) -> List.of()),
                stub(LessonMapper.class, (name, args) -> {
                    assertEquals("countLessonsByCourse", name);
                    assertEquals(7L, args[0]);
                    lessonCountCalls.incrementAndGet();
                    return 4;
                }),
                stub(EnrollmentMapper.class, (name, args) -> List.of()),
                stub(SubmissionMapper.class, (name, args) -> List.of()), radar);

        var report = service.getCourseStudentPerformance(9L, 7L, 1, 20, null, null, null, null, null);
        var result = report.getItems().stream().collect(Collectors.toMap(CourseStudentPerformanceItem::getStudentId,
                CourseStudentPerformanceItem::getAverageGrade));
        assertEquals(33.33, result.get(1L));
        assertEquals(73.8, result.get(2L));
        assertEquals(0.0, result.get(3L));
        assertEquals(List.of(4, 4, 4), report.getItems().stream()
                .map(CourseStudentPerformanceItem::getTotalLessons).toList());
        assertEquals(2, gradeCalls.get());
        assertEquals(1, lessonCountCalls.get());

        var emptyReport = service.getCourseStudentPerformance(9L, 7L, 1, 20,
                "no-such-learner", null, null, null, null);
        assertEquals(0, emptyReport.getTotal());
        assertEquals(1, lessonCountCalls.get());
    }

    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> body) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> body.apply(method.getName(), args)));
    }

    private static User student(long id) {
        var student = new User();
        student.setId(id);
        student.setUsername("fixture-" + id);
        return student;
    }
}
