package com.noncore.assessment.service;

import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.Enrollment;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.projection.CourseRosterHeader;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.AbstractList;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.*;

class EnrollmentInvitationTest {
    private static <T> T stub(Class<T> kind, BiFunction<String, Object[], Object> handler) {
        return kind.cast(Proxy.newProxyInstance(kind.getClassLoader(), new Class<?>[]{kind},
                (p, method, args) -> handler.apply(method.getName(), args)));
    }

    @Test void buildsMembershipIndexOnceAndKeepsRequestOrderAndDuplicateNewIds() {
        class CountedIds extends AbstractList<Long> {
            int visits;
            public Long get(int index) { visits++; return (long)index + 1; }
            public int size() { return 200; }
        }
        var known = new CountedIds();
        var input = new ArrayList<>(LongStream.rangeClosed(1, 200).boxed().toList());
        input.addAll(List.of(205L, 13L, 204L, 205L));
        var ordered = List.of(205L, 204L, 205L);
        var calls = new ArrayList<String>();
        var enrollment = stub(EnrollmentMapper.class, (name,args) -> {
            calls.add(name);
            if (name.equals("selectEnrolledStudentIds")) {
                assertEquals(input, args[1]); return known;
            }
            assertEquals("batchInsertEnrollments",name);
            @SuppressWarnings("unchecked") var batch = (List<Enrollment>)args[0];
            assertEquals(ordered, batch.stream().map(Enrollment::getStudentId).toList());
            return null;
        });
        var courses = stub(CourseMapper.class, (name,args) -> {
            calls.add(name);
            return switch (name) {
                case "selectCourseById" -> Course.builder().id(7L).teacherId(9L).build();
                case "updateEnrollmentCount" -> { assertEquals(3,args[1]); yield 1; }
                case "selectCourseRosterHeader" -> new CourseRosterHeader(7L, "Fixture", 9L);
                default -> throw new AssertionError(name);
            };
        });
        var notifications = stub(NotificationService.class, (name,args) -> {
            calls.add(name);
            assertEquals(ordered,args[0]);
            assertEquals("你已被添加到课程《Fixture》",args[3]);
            return Map.of();
        });
        new EnrollmentServiceImpl(enrollment,courses,null,null,null,notifications)
                .addStudentsToCourse(9L,7L,input);
        assertEquals(200,known.visits);
        assertEquals(List.of("selectCourseById","selectEnrolledStudentIds","batchInsertEnrollments",
                "updateEnrollmentCount","selectCourseRosterHeader","batchSendNotification"),calls);
    }
}
