package com.noncore.assessment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.service.impl.AnalyticsQueryServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.*;

class ReportGradeFallbackTest {
    @Test
    void readsOneCourseProfileBatchAndExcludesMissingGradesFromMean() {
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
        var profileCalls = new AtomicInteger();
        var grades = stub(GradeMapper.class, (name, args) -> { throw new AssertionError(name); });
        var radar = stub(CompetencyAnalyticsService.class, (name, args) -> {
            assertEquals("getCourseRadars", name);
            assertArrayEquals(new Object[]{7L, 9L}, args);
            profileCalls.incrementAndGet();
            return java.util.Map.of(
                    1L, AbilityRadarResponse.builder().academicGrade(33.33).coverage(80.0).build(),
                    2L, AbilityRadarResponse.builder().academicGrade(73.8).coverage(100.0)
                            .studentComposite(89.0).build());
        });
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
                item -> item));
        assertEquals(33.33, result.get(1L).getAverageGrade());
        assertEquals(73.8, result.get(2L).getAverageGrade());
        assertNull(result.get(3L).getAverageGrade());
        assertNull(result.get(1L).getCompetencyScore());
        assertEquals(89.0, result.get(2L).getCompetencyScore());
        assertEquals(53.6, report.getAverageGrade());
        assertEquals(50.0, report.getPassRate());
        assertEquals(List.of(4, 4, 4), report.getItems().stream()
                .map(CourseStudentPerformanceItem::getTotalLessons).toList());
        assertEquals(1, profileCalls.get());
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
                stub(CompetencyAnalyticsService.class, (name, args) -> java.util.Map.of()));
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

    private static User student(long id) {
        var student = new User();
        student.setId(id);
        student.setUsername("fixture-" + id);
        return student;
    }
}
