package com.noncore.assessment.service;

import com.noncore.assessment.controller.LessonController;
import com.noncore.assessment.dto.response.StudentLessonProgressSummary;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class StudentLessonProgressSummaryTest {
    @Test
    void currentStudentAndCourseArePassedToCompactMapper() throws Exception {
        var rows = List.of(new StudentLessonProgressSummary(3L, null),
                new StudentLessonProgressSummary(5L, new BigDecimal("99.50")));
        var mapper = (LessonProgressMapper) Proxy.newProxyInstance(LessonProgressMapper.class.getClassLoader(),
                new Class<?>[]{LessonProgressMapper.class}, (proxy, method, args) -> {
                    assertEquals("selectStudentCourseProgressSummary", method.getName());
                    assertArrayEquals(new Object[]{7L, 11L}, args);
                    return rows;
                });
        var lessons = new LessonServiceImpl(null, null, mapper, null, null);
        var controller = new LessonController(lessons, null, null) {
            @Override protected Long getCurrentUserId() { return 7L; }
        };
        assertEquals(rows, controller.getMyCourseProgressSummary(11L).getBody().getData());
        assertEquals(BigDecimal.ZERO, rows.get(0).progress());
        assertEquals("hasRole('STUDENT')", LessonController.class
                .getMethod("getMyCourseProgressSummary", Long.class).getAnnotation(PreAuthorize.class).value());
        assertArrayEquals(new String[]{"view=map", "!studentId"}, LessonController.class
                .getMethod("getMyCourseProgressSummary", Long.class).getAnnotation(GetMapping.class).params());
    }
}
