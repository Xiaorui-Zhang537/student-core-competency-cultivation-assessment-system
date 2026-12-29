package com.noncore.assessment.service;

import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.mapper.projection.CourseCompletionRate;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.*;

class StudentCourseProgressSyncTest {
    private final List<List<Long>> batches = new ArrayList<>();
    private final List<Long> singles = new ArrayList<>();
    private final List<Map.Entry<Long, Double>> writes = new ArrayList<>();
    private int scopeQueries;

    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> handler) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (p, m, args) -> handler.apply(m.getName(), args)));
    }

    private EnrollmentService service(List<Long> ids, boolean simulateFailure) {
        var courses = stub(CourseMapper.class, (method, args) -> {
            assertEquals("selectCourseIdsByStudentId", method);
            assertEquals(7L, args[0]);
            scopeQueries++;
            return ids;
        });
        var progress = stub(LessonProgressMapper.class, (method, args) -> {
            assertEquals(7L, args[0]);
            if (method.equals("selectStudentCompletionByCourses")) {
                @SuppressWarnings("unchecked") var chunk = (List<Long>) args[1];
                batches.add(List.copyOf(chunk));
                if (simulateFailure && chunk.contains(2L)) throw new IllegalStateException("fixture chunk");
                // Simulate sparse and unordered SQL groups, including a partial percentage.
                return chunk.stream().filter(id -> id % 3L == 0).distinct()
                        .sorted(java.util.Comparator.reverseOrder())
                        .map(id -> new CourseCompletionRate(id, new BigDecimal("33.33333"))).toList();
            }
            assertEquals("calculateCourseCompletionRate", method);
            long id = (long) args[1];
            singles.add(id);
            if (simulateFailure && id == 2) throw new IllegalStateException("fixture read");
            return id % 3 == 0 ? new BigDecimal("33.33333") : null;
        });
        var enrollments = stub(EnrollmentMapper.class, (method, args) -> {
            assertEquals("updateProgress", method);
            assertEquals(7L, args[0]);
            long id = (long) args[1];
            writes.add(Map.entry(id, (Double) args[2]));
            if (simulateFailure && id == 9) throw new IllegalStateException("fixture write");
            // Preserve old count: a successful call counts even when the mapper returns zero.
            return 0;
        });
        return new EnrollmentServiceImpl(enrollments, courses, null, progress, null, null);
    }

    @Test void boundsReadsAndPreservesEveryOrderedWriteIncludingDuplicateEnrollment() {
        var ids = new ArrayList<>(LongStream.rangeClosed(1, 200).boxed().toList());
        ids.add(3L);
        assertEquals(201, service(ids, false).syncStudentCourseProgress(7L));
        assertEquals(1, scopeQueries);
        assertEquals(List.of(100, 100, 1), batches.stream().map(List::size).toList());
        assertEquals(ids, batches.stream().flatMap(List::stream).toList());
        assertTrue(singles.isEmpty());
        assertEquals(ids.stream().map(id -> Map.entry(id, id % 3 == 0 ? 33.33333 : 0.0)).toList(), writes);
    }

    @Test void failedChunkFallsBackLocallyAndIndividualFailuresDoNotSkipLaterCourses() {
        var ids = LongStream.rangeClosed(1, 101).boxed().toList();
        assertEquals(99, service(ids, true).syncStudentCourseProgress(7L));
        assertEquals(List.of(100, 1), batches.stream().map(List::size).toList());
        assertEquals(ids.subList(0, 100), singles);
        assertEquals(ids.stream().filter(id -> id != 2).map(id ->
                Map.entry(id, id % 3 == 0 ? 33.33333 : 0.0)).toList(), writes);
    }

    @Test void emptyOrNullScopeDoesNotQueryRatesOrWriteAnything() {
        assertEquals(0, service(List.of(), false).syncStudentCourseProgress(7L));
        assertEquals(0, service(null, false).syncStudentCourseProgress(7L));
        assertEquals(2, scopeQueries);
        assertTrue(batches.isEmpty() && singles.isEmpty() && writes.isEmpty());
    }
}
