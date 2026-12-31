package com.noncore.assessment.service;

import com.noncore.assessment.controller.StudentController;
import com.noncore.assessment.mapper.projection.CourseProgressWatchTime;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class StudyDurationMinutesTest {
    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> result) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> result.apply(method.getName(), args)));
    }

    @Test
    void studentProgressReportsWholeMinutesAndPreservesCourseAndTitle() {
        var mapper = stub(LessonProgressMapper.class, (method, args) -> {
            assertEquals(7L, args[0]);
            return switch (method) {
                case "calculateCourseOverallProgress" -> BigDecimal.valueOf(50);
                case "selectCourseProgressWatchTime" -> {
                    assertEquals(11L, args[1]);
                    yield new CourseProgressWatchTime(3599, 61L);
                }
                case "selectRecentStudiedLessons" -> List.of(Map.of("lessonTitle", "Fixture"));
                default -> throw new AssertionError(method);
            };
        });
        var lessons = new LessonServiceImpl(null, null, mapper, null, null);
        var controller = new StudentController(null, null, null, null, null, lessons, null, null) {
            @Override protected Long getCurrentUserId() { return 7L; }
        };
        var data = controller.getCourseProgress(11L).getBody().getData();
        assertAll(
                () -> assertEquals(59L, data.getTotalStudyMinutes()),
                () -> assertEquals(1L, data.getWeeklyStudyMinutes()),
                () -> assertEquals(11L, data.getCourseId()),
                () -> assertEquals(50.0, data.getProgress()),
                () -> assertEquals("Fixture", data.getLastStudiedLessonTitle()));
    }

    @Test
    void courseProgressKeepsZeroResponseOnDurationReadFailure() {
        var mapper = stub(LessonProgressMapper.class, (method, args) -> switch (method) {
            case "calculateCourseOverallProgress" -> BigDecimal.valueOf(50);
            case "selectCourseProgressWatchTime" -> throw new IllegalStateException("fixture");
            default -> throw new AssertionError(method);
        });
        var lessons = new LessonServiceImpl(null, null, mapper, null, null);
        var controller = new StudentController(null, null, null, null, null, lessons, null, null) {
            @Override protected Long getCurrentUserId() { return 7L; }
        };
        var data = controller.getCourseProgress(11L).getBody().getData();
        assertAll(
                () -> assertEquals(11L, data.getCourseId()),
                () -> assertEquals(0.0, data.getProgress()),
                () -> assertEquals(0L, data.getTotalStudyMinutes()),
                () -> assertEquals(0L, data.getWeeklyStudyMinutes()),
                () -> assertEquals("", data.getLastStudiedLessonTitle()));
    }

    @Test
    void teacherActivityReportsWholeWeeklyMinutes() {
        var enrollments = stub(EnrollmentMapper.class, (m, a) -> null);
        var progress = stub(LessonProgressMapper.class, (m, a) -> switch (m) {
            case "calculateWeeklyStudyTime" -> {
                assertEquals(7L, a[0]);
                yield 3599L;
            }
            case "selectTeacherRecentLessons" -> List.of();
            default -> throw new AssertionError(m);
        });
        var service = new TeacherStudentServiceImpl(null, enrollments, null, null, progress,
                null, stub(SubmissionMapper.class, (m, a) -> List.of()),
                stub(AiConversationService.class, (m, a) -> null),
                stub(CommunityService.class, (m, a) -> null), null, null, id -> {
                    assertEquals(7L,id);
                    return List.of(new StudentCourseMembership(11L,9L));
                });
        var data = service.getStudentActivity(9L, 7L, 30, 5);
        assertEquals(59L, data.getWeeklyStudyMinutes());
        assertTrue(data.getRecentEvents().isEmpty());
    }
}
