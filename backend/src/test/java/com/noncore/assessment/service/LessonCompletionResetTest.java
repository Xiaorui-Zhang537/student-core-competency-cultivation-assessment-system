package com.noncore.assessment.service;

import com.noncore.assessment.entity.LessonProgress;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class LessonCompletionResetTest {
    private static final LocalDateTime ORIGINAL_TIME = LocalDateTime.of(2026, 1, 1, 9, 0);

    @Test
    void explicitUndoClearsCompletionAndRefreshesCourseProgress() {
        Fixture f = fixture(completedRow());
        assertTrue(f.service().markLessonIncomplete(20L, 81L));
        LessonProgress row = f.persisted().get();
        assertEquals(BigDecimal.ZERO, row.getProgress());
        assertEquals(Boolean.FALSE, row.getCompleted());
        assertNull(row.getCompletedAt());
        assertEquals(23, row.getStudyTime());
        assertEquals("Unchanged notes", row.getNotes());
        assertEquals(50.0, f.courseProgress().get());
    }

    @Test
    void ordinaryPartialPlaybackDoesNotUndoPreviousCompletion() {
        Fixture f = fixture(completedRow());
        assertTrue(f.service().updateStudentProgress(20L, 81L, new BigDecimal("30"), 2, 15));
        LessonProgress row = f.persisted().get();
        assertEquals(new BigDecimal("30"), row.getProgress());
        assertEquals(Boolean.TRUE, row.getCompleted());
        assertEquals(ORIGINAL_TIME, row.getCompletedAt());
        assertEquals(25, row.getStudyTime());
    }

    @Test
    void explicitUndoWithoutProgressKeepsInitialRowUncompleted() {
        Fixture f = fixture(null);
        assertTrue(f.service().markLessonIncomplete(20L, 81L));
        LessonProgress row = f.persisted().get();
        assertEquals(BigDecimal.ZERO, row.getProgress());
        assertEquals(Boolean.FALSE, row.getCompleted());
        assertNull(row.getCompletedAt());
        assertEquals(8L, row.getCourseId());
    }

    @Test
    void missingOrUnavailableCourseReferenceStillWritesProgressWithoutEnrollmentRefresh() {
        for (boolean fails : new boolean[]{false, true}) {
            Fixture f = fixture(null, null, fails);
            assertTrue(f.service().updateStudentProgress(20L, 81L, new BigDecimal("20"), 2, 15));
            assertNull(f.persisted().get().getCourseId());
            assertEquals(15, f.persisted().get().getLastPosition());
            assertNull(f.courseProgress().get());
        }
    }

    private static LessonProgress completedRow() {
        LessonProgress row = new LessonProgress();
        row.setCourseId(8L);
        row.setProgress(new BigDecimal("100"));
        row.setCompleted(true);
        row.setCompletedAt(ORIGINAL_TIME);
        row.setStudyTime(23);
        row.setNotes("Unchanged notes");
        return row;
    }

    private record Fixture(LessonService service, AtomicReference<LessonProgress> persisted,
                           AtomicReference<Double> courseProgress) {}

    private static Fixture fixture(LessonProgress existing) {
        return fixture(existing, 8L, false);
    }

    private static Fixture fixture(LessonProgress existing, Long courseId, boolean fails) {
        var written = new AtomicReference<LessonProgress>();
        var courseProgress = new AtomicReference<Double>();
        var lessonMapper = stub(LessonMapper.class, (proxy, method, args) -> {
            assertEquals("selectCourseIdForProgress", method.getName());
            assertEquals(81L, args[0]);
            if (fails) throw new IllegalStateException("fixture read failure");
            return courseId;
        });
        var progressMapper = stub(LessonProgressMapper.class, (proxy, method, args) ->
                switch (method.getName()) {
                    case "selectByStudentAndLesson" -> {
                        assertEquals(20L, args[0]);
                        assertEquals(81L, args[1]);
                        yield existing;
                    }
                    case "insertLessonProgress", "updateLessonProgress" -> {
                        assertEquals(existing == null ? "insertLessonProgress" : "updateLessonProgress", method.getName());
                        written.set((LessonProgress) args[0]);
                        yield 1;
                    }
                    case "calculateCourseCompletionRate" -> {
                        assertEquals(20L, args[0]);
                        assertEquals(8L, args[1]);
                        assertNotNull(written.get());
                        yield new BigDecimal("50.00");
                    }
                    default -> fail(method.getName());
                });
        var enrollmentMapper = stub(EnrollmentMapper.class, (proxy, method, args) -> {
            assertEquals("updateProgress", method.getName());
            assertEquals(20L, args[0]);
            assertEquals(8L, args[1]);
            courseProgress.set((Double) args[2]);
            return 1;
        });
        return new Fixture(new LessonServiceImpl(lessonMapper, null, progressMapper, null, enrollmentMapper),
                written, courseProgress);
    }

    private static <T> T stub(Class<T> type, InvocationHandler handler) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, handler));
    }
}
