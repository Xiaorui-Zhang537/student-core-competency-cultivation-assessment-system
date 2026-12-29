package com.noncore.assessment.service;

import com.noncore.assessment.dto.response.CourseStudentBasicItem;
import com.noncore.assessment.mapper.projection.CourseRosterHeader;
import com.noncore.assessment.mapper.projection.CourseRosterEnrollment;
import com.noncore.assessment.mapper.projection.CourseRosterUser;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.mapper.projection.CourseStudentAverage;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Function;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.*;

class TeacherCourseRosterTest {

    private final List<List<Long>> requestedBatches = new ArrayList<>();
    private final List<List<Long>> requestedGradeBatches = new ArrayList<>();

    private TeacherStudentService service(List<CourseRosterEnrollment> roster, Function<List<Long>, List<CourseRosterUser>> results) {
        var course = new CourseRosterHeader(7L, "Fixture", 9L);
        return new TeacherStudentServiceImpl(
                mapper(UserMapper.class, "selectCourseRosterUsersByIds", args -> {
                    @SuppressWarnings("unchecked")
                    List<Long> batch = (List<Long>) args[0];
                    requestedBatches.add(List.copyOf(batch));
                    return results.apply(batch);
                }),
                mapper(EnrollmentMapper.class, "selectCourseRosterEnrollments", args -> roster),
                mapper(GradeMapper.class, "calculateCourseAverageScores", args -> {
                    assertEquals(7L, args[0]);
                    @SuppressWarnings("unchecked")
                    List<Long> batch = (List<Long>) args[1];
                    requestedGradeBatches.add(List.copyOf(batch));
                    return batch.contains(1L)
                            ? List.of(new CourseStudentAverage(1L, new BigDecimal("88.5")))
                            : List.of();
                }),
                mapper(CourseMapper.class, "selectCourseRosterHeader", args -> {
                    assertEquals(7L, args[0]);
                    return course;
                }),
                null, null, null, null, null, null, null, null);
    }

    private static <T> T mapper(Class<T> type, String allowedMethod, Function<Object[], Object> apply) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, method, args) -> {
            assertEquals(allowedMethod, method.getName(), "Unexpected " + type.getSimpleName() + " call");
            return apply.apply(args);
        }));
    }

    @Test
    void preservesEnrollmentOrderDuplicateAndFirstNullProgressAfterFiltering() {
        var first = new CourseRosterUser(1L, "synthetic-student-1", "Alpha", null, "A-01", "宁", "张");
        var second = new CourseRosterUser(2L, "synthetic-student-2", null, null, "A-02", null, null);

        var service = service(List.of(enrollment(1L, null), enrollment(null, 15.0), enrollment(2L, 30.0),
                enrollment(1L, 90.0), enrollment(3L, 99.0)), batch -> List.of(second, first));

        var firstPage = service.getCourseStudentsBasic(9L, 7L, 1, 2, "a-0");
        assertEquals(7L, firstPage.getCourseId());
        assertEquals("Fixture", firstPage.getCourseTitle());
        assertEquals(3L, firstPage.getTotal());
        assertEquals(List.of(1L, 2L), firstPage.getItems().stream().map(CourseStudentBasicItem::getStudentId).toList());
        assertEquals("张宁", firstPage.getItems().get(0).getStudentName());
        assertNull(firstPage.getItems().get(0).getProgress());
        assertEquals(88.5, firstPage.getItems().get(0).getAverageGrade());
        assertEquals(30.0, firstPage.getItems().get(1).getProgress());
        assertEquals(0.0, firstPage.getItems().get(1).getAverageGrade());

        var secondPage = service.getCourseStudentsBasic(9L, 7L, 2, 2, "a-0");
        assertEquals(firstPage.getItems().get(0), secondPage.getItems().get(0));
        assertEquals(List.of(List.of(1L, 2L, 3L), List.of(1L, 2L, 3L)), requestedBatches);
        assertEquals(List.of(List.of(1L, 2L), List.of(1L)), requestedGradeBatches);
    }

    @Test
    void loadsAFullRosterInBoundedBatchesWithoutDependingOnMapperOrder() {
        List<Long> ids = LongStream.rangeClosed(1, 501).boxed().toList();
        var service = service(ids.stream().map(id -> enrollment(id, 100.0)).toList(), batch -> {
            List<CourseRosterUser> result = new ArrayList<>(batch.stream().map(TeacherCourseRosterTest::user).toList());
            Collections.reverse(result);
            return result;
        });

        var roster = service.getCourseStudentsBasic(9L, 7L, null, null, null);
        assertEquals(501L, roster.getTotal());
        assertEquals(ids, roster.getItems().stream().map(CourseStudentBasicItem::getStudentId).toList());
        assertEquals(List.of(ids.subList(0, 500), ids.subList(500, 501)), requestedBatches);
        assertEquals(requestedBatches, requestedGradeBatches);
    }

    @Test
    void doesNotQueryUsersWhenNoEnrollmentReferencesAStudent() {
        var service = service(List.of(enrollment(null, null)), batch -> fail("No students to query"));
        var roster = service.getCourseStudentsBasic(9L, 7L, null, null, null);
        assertEquals(0L, roster.getTotal());
        assertEquals(List.of(), roster.getItems());
        assertTrue(requestedBatches.isEmpty());
        assertTrue(requestedGradeBatches.isEmpty());
    }

    @Test
    void skipsGradeReadsForOffPageAndDeduplicatesGradesForRetainedRows() {
        var first = user(1L);
        var second = user(2L);
        var service = service(List.of(enrollment(1L, null), enrollment(1L, 90.0), enrollment(2L, 30.0)),
                batch -> List.of(second, first));

        var page = service.getCourseStudentsBasic(9L, 7L, 1, 2, null);
        assertEquals(3L, page.getTotal());
        assertEquals(List.of(88.5, 88.5), page.getItems().stream().map(CourseStudentBasicItem::getAverageGrade).toList());
        assertTrue(service.getCourseStudentsBasic(9L, 7L, 9, 2, null).getItems().isEmpty());
        assertEquals(List.of(List.of(1L)), requestedGradeBatches);
    }

    @Test
    void buildsDisplayDataOnlyForTheRequestedPageButStillCountsAllMatches() {
        var progressReads = new java.util.concurrent.atomic.AtomicInteger();
        List<CourseRosterEnrollment> rows = LongStream.rangeClosed(1, 501).mapToObj(id -> {
            CourseRosterEnrollment row = new CourseRosterEnrollment() {
                @Override public Double getProgress() {
                    progressReads.incrementAndGet();
                    return 25.0;
                }
            };
            row.setStudentId(id);
            return row;
        }).toList();
        var service = service(rows, batch -> batch.stream().map(TeacherCourseRosterTest::user).toList());

        var middle = service.getCourseStudentsBasic(9L, 7L, 25, 10, "SYNTHETIC");
        assertEquals(501L, middle.getTotal());
        assertEquals(LongStream.rangeClosed(241, 250).boxed().toList(),
                middle.getItems().stream().map(CourseStudentBasicItem::getStudentId).toList());
        assertEquals(10, progressReads.get());

        progressReads.set(0);
        var last = service.getCourseStudentsBasic(9L, 7L, 51, 10, null);
        assertEquals(501L, last.getTotal());
        assertEquals(List.of(501L), last.getItems().stream().map(CourseStudentBasicItem::getStudentId).toList());
        assertEquals(1, progressReads.get());

        progressReads.set(0);
        var beyond = service.getCourseStudentsBasic(9L, 7L, 61, 10, null);
        assertEquals(501L, beyond.getTotal());
        assertTrue(beyond.getItems().isEmpty());
        assertEquals(0, progressReads.get());
        assertEquals(List.of(LongStream.rangeClosed(241, 250).boxed().toList(), List.of(501L)), requestedGradeBatches);

        var huge = service.getCourseStudentsBasic(9L, 7L, Integer.MAX_VALUE, Integer.MAX_VALUE, null);
        assertEquals(501L, huge.getTotal());
        assertTrue(huge.getItems().isEmpty());
        assertEquals(0, progressReads.get());
    }

    private static CourseRosterEnrollment enrollment(Long id, Double progress) {
        CourseRosterEnrollment enrollment = new CourseRosterEnrollment();
        enrollment.setStudentId(id);
        enrollment.setProgress(progress);
        return enrollment;
    }

    private static CourseRosterUser user(Long id) {
        return new CourseRosterUser(id, "synthetic-student-" + id, null, null, null, null, null);
    }
}
