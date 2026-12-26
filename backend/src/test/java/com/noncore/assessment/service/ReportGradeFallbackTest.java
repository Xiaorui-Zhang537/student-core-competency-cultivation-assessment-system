package com.noncore.assessment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.projection.CourseRosterUser;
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

import static org.junit.jupiter.api.Assertions.*;

class ReportGradeFallbackTest {
    @Test
    void combinesRawSumsAcrossBatchesBeforeRoundingAndKeepsRadarOverride() {
        var course = new Course();
        course.setTeacherId(9L);
        var users = stub(UserMapper.class, (name, args) -> switch (name) {
            case "selectUserById" -> null;
            case "selectAnalyticsCourseRosterUsers" -> List.of(student(1), student(2), student(3));
            default -> throw new AssertionError(name);
        });
        var courses = stub(CourseMapper.class, (name, args) -> course);
        var assignments = stub(AssignmentMapper.class, (name, args) -> {
            assertEquals("selectReportAssignmentIds", name);
            assertEquals(7L, args[0]);
            return LongStream.rangeClosed(1, 501).boxed().toList();
        });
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

    @Test
    void projectsOnlyNamesAndIdsInExistingRankOrderWithLegacyLimit() {
        var course = new Course();
        course.setTeacherId(9L);
        var roster = LongStream.iterate(1002, id -> id > 0, id -> id - 1)
                .mapToObj(ReportGradeFallbackTest::student).toList();
        var service = new AnalyticsQueryServiceImpl(
                stub(UserMapper.class, (name, args) -> name.equals("selectUserById") ? null : roster),
                stub(CourseMapper.class, (name, args) -> course),
                stub(AssignmentMapper.class, (name, args) -> List.of()),
                stub(GradeMapper.class, (name, args) -> List.of()),
                stub(LessonProgressMapper.class, (name, args) -> List.of()),
                stub(LessonMapper.class, (name, args) -> 4),
                stub(EnrollmentMapper.class, (name, args) -> List.of()),
                stub(SubmissionMapper.class, (name, args) -> List.of()),
                stub(AbilityAnalyticsService.class, (name, args) -> null));
        var legacy = service.getCourseStudentPerformance(9L, 7L, 1, 1000, null, "radar", null, null, null);
        var first = service.getCourseStudentPerformance(9L, 7L, 1, 10, null, "radar", null, null, null, true);
        assertEquals(1002, first.getTotal());
        assertEquals(legacy.getItems().subList(0, 10), first.getItems());
        assertEquals(legacy.getAverageProgress(), first.getAverageProgress());
        assertEquals(legacy.getAverageGrade(), first.getAverageGrade());
        assertEquals(legacy.getActiveStudents(), first.getActiveStudents());
        assertEquals(legacy.getPassRate(), first.getPassRate());
        assertEquals(1000, first.getStudentOptions().size());
        for (int i = 0; i < 1000; i++) {
            var row = legacy.getItems().get(i);
            var option = first.getStudentOptions().get(i);
            assertEquals(row.getStudentId(), option.studentId());
            assertEquals(row.getStudentName(), option.studentName());
        }

        var mapper = new ObjectMapper();
        var oldJson = mapper.valueToTree(legacy);
        var newJson = mapper.valueToTree(first);
        assertFalse(oldJson.has("studentOptions"));
        assertEquals(2, newJson.path("studentOptions").get(0).size());
        assertTrue(newJson.toString().length() < oldJson.toString().length());
        var empty = service.getCourseStudentPerformance(9L, 7L, 1, 10, "no-such-learner", "radar", null, null, null, true);
        assertEquals(0, empty.getTotal());
        assertEquals(List.of(), empty.getStudentOptions());
    }

    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> body) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> body.apply(method.getName(), args)));
    }

    private static CourseRosterUser student(long id) {
        return new CourseRosterUser(id, "fixture-" + id, null, null, null, null, null);
    }
}
