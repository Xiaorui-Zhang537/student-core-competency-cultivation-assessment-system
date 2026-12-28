package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.request.UpdateAbilityWeightsRequest;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.service.impl.AbilityAnalyticsServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class CourseWeightsTest {
    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> handler) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> handler.apply(method.getName(), args)));
    }

    @Test
    void rejectsTheWholeWeightPatchBeforeAnyDatabaseCall() {
        var service = new AbilityAnalyticsServiceImpl(stub(AbilityAnalyticsMapper.class, (method, args) -> {
            throw new AssertionError(method);
        }), null, null, null, null, null, null);
        var update = new UpdateAbilityWeightsRequest();
        update.setCourseId(7L);
        var values = new java.util.LinkedHashMap<String, Double>();
        update.setWeights(values);
        assertThrows(BusinessException.class, () -> service.updateWeights(null, 9L));
        assertThrows(BusinessException.class, () -> service.updateWeights(update, 9L));
        values.put("LEARNING_METHOD", 2.);
        for (Double bad : new Double[]{null, -0.01, 10.01, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY}) {
            values.put("MORAL_COGNITION", bad);
            assertThrows(BusinessException.class, () -> service.updateWeights(update, 9L));
        }
        values.remove("MORAL_COGNITION");
        for (String key : new String[]{null, "", "UNRECOGNIZED"}) {
            values.put(key, 2.);
            assertThrows(BusinessException.class, () -> service.updateWeights(update, 9L));
            values.remove(key);
        }
        values.put("ACADEMIC_GRADE", Double.NaN);
        assertThrows(BusinessException.class, () -> service.updateWeights(update, 9L));
        values.clear();
        values.put("LEARNING_METHOD", 1.);
        for (Long id : new Long[]{null, 0L, -1L}) {
            assertThrows(BusinessException.class, () -> service.updateWeights(update, id));
            assertThrows(BusinessException.class, () -> service.getWeights(7L, id));
            update.setCourseId(id);
            assertThrows(BusinessException.class, () -> service.updateWeights(update, 9L));
            update.setCourseId(7L);
        }
    }

    @Test
    void writesOneOrderedWeightPatchAndReadsBackStoredPrecision() {
        var update = new UpdateAbilityWeightsRequest();
        update.setCourseId(7L);
        var values = new java.util.LinkedHashMap<String, Double>();
        values.put("MORAL_COGNITION", 10.);
        values.put("ACADEMIC_GRADE", 9.);
        values.put("LEARNING_METHOD", 0.);
        values.put("LEARNING_ABILITY", 1.234);
        update.setWeights(values);
        var calls = new java.util.ArrayList<String>();
        var mapper = stub(AbilityAnalyticsMapper.class, (method, args) -> {
            calls.add(method);
            assertEquals(7L, args[0]);
            return switch (method) {
                case "lockWeightCourse" -> {
                    assertEquals(101L, args[1]);
                    // The write must use exactly the values and course that passed validation.
                    values.put("LEARNING_METHOD", Double.NaN);
                    update.setCourseId(8L);
                    yield 7L;
                }
                case "upsertCourseWeights" -> {
                    var patch = (Map<?, ?>) args[1];
                    assertEquals(List.of("LEARNING_ABILITY", "LEARNING_METHOD", "MORAL_COGNITION"),
                            List.copyOf(patch.keySet()));
                    assertEquals(Map.of("LEARNING_ABILITY", 1.234, "LEARNING_METHOD", 0., "MORAL_COGNITION", 10.), patch);
                    yield 0; // A no-op update can return zero affected rows.
                }
                case "selectCourseWeights" -> List.of(
                        Map.of("dimensionCode", "LEARNING_ABILITY", "weight", new java.math.BigDecimal("1.23")),
                        Map.of("dimensionCode", "LEARNING_METHOD", "weight", 0.),
                        Map.of("dimensionCode", "LEARNING_ATTITUDE", "weight", 4.),
                        Map.of("dimensionCode", "MORAL_COGNITION", "weight", 10.));
                default -> throw new AssertionError(method);
            };
        });
        var service = new AbilityAnalyticsServiceImpl(mapper, null, null, null, null, null, null);
        var result = service.updateWeights(update, 101L);
        assertEquals(7L, result.getCourseId());
        assertEquals(Map.of("ACADEMIC_GRADE", 0., "LEARNING_ABILITY", 1.23, "LEARNING_ATTITUDE", 4.,
                "MORAL_COGNITION", 10., "LEARNING_METHOD", 0.), result.getWeights());
        assertEquals(List.of("lockWeightCourse", "upsertCourseWeights", "selectCourseWeights"), calls);
    }

    @Test
    void readsScopedWeightsAndIgnoresInvalidStoredValues() {
        var mapper = stub(AbilityAnalyticsMapper.class, (method, args) -> {
            assertEquals("selectVisibleCourseWeights", method);
            assertEquals(7L, args[0]);
            if (!Long.valueOf(9L).equals(args[1])) return List.of();
            return List.of(Map.of("dimensionCode", "ACADEMIC_GRADE", "weight", 10.),
                    Map.of("dimensionCode", "UNKNOWN", "weight", 4.),
                    Map.of("dimensionCode", "LEARNING_ABILITY", "weight", "NaN"),
                    Map.of("dimensionCode", "LEARNING_ATTITUDE", "weight", -1.),
                    Map.of("dimensionCode", "MORAL_COGNITION", "weight", 11.),
                    Map.of("dimensionCode", "LEARNING_METHOD", "weight", "2.50"));
        });
        var service = new AbilityAnalyticsServiceImpl(mapper, null, null, null, null, null, null);
        var update = new UpdateAbilityWeightsRequest();
        update.setCourseId(7L);
        update.setWeights(Map.of("ACADEMIC_GRADE", 5.));
        var expected = Map.of("ACADEMIC_GRADE", 0., "LEARNING_ABILITY", 1., "LEARNING_ATTITUDE", 1.,
                "MORAL_COGNITION", 1., "LEARNING_METHOD", 2.5);
        assertEquals(expected, service.getWeights(7L, 9L).getWeights());
        assertEquals(expected, service.updateWeights(update, 9L).getWeights());
        assertThrows(BusinessException.class, () -> service.getWeights(7L, 10L));
        assertThrows(BusinessException.class, () -> service.updateWeights(update, 10L));
    }

    @Test
    void missingOrMismatchedLockStopsTheWriteAndMapperFailuresPropagate() {
        for (Long locked : new Long[]{null, 8L, 7L}) {
            var mapper = stub(AbilityAnalyticsMapper.class, (method, args) -> {
                if (method.equals("lockWeightCourse")) return locked;
                if (Long.valueOf(7L).equals(locked) && method.equals("upsertCourseWeights")) {
                    throw new IllegalStateException("synthetic batch failure");
                }
                throw new AssertionError(method);
            });
            var service = new AbilityAnalyticsServiceImpl(mapper, null, null, null, null, null, null);
            var request = new UpdateAbilityWeightsRequest();
            request.setCourseId(7L);
            request.setWeights(Map.of("LEARNING_ATTITUDE", 1.));
            if (Long.valueOf(7L).equals(locked)) {
                assertThrows(IllegalStateException.class, () -> service.updateWeights(request, 9L));
            } else {
                assertThrows(BusinessException.class, () -> service.updateWeights(request, 9L));
            }
        }
    }

    @Test void studentAndTeacherRadarUseOneCurrentWeightSetAndKeepGradeSeparate() {
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(15L);
        query.setStartDate(java.time.LocalDate.of(2026, 1, 1));
        query.setEndDate(query.getStartDate().plusDays(1));
        var course = new Course();
        course.setTeacherId(9L);
        var reads = new java.util.concurrent.atomic.AtomicInteger();
        var gradeReads = new java.util.concurrent.atomic.AtomicInteger();
        var percent = new java.util.concurrent.atomic.AtomicInteger();
        var analytics = stub(AbilityAnalyticsMapper.class, (name, args) -> switch (name) {
            case "selectCourseWeights" -> {
                reads.incrementAndGet();
                yield List.of(Map.of("dimensionCode", "ACADEMIC_GRADE", "weight", 10.));
            }
            case "selectRadarGradeRatios" -> {
                assertEquals(15L, args[2]);
                gradeReads.incrementAndGet();
                yield Map.of("studentRatio", percent.get() / 100., "classRatio", percent.get() / 100.);
            }
            case "selectClassOrCourseDimensionAvg", "selectStudentDimensionAvg", "selectClassOrCourseDimensionAvgWithAssignments" ->
                List.of("学习态度", "道德认知", "学习方法", "学习能力").stream()
                    .map(d -> Map.of("dimensionName", d, "score", 80., "maxScore", 100., "studentId", 15L, "relatedId", 3L))
                    .toList();
            default -> throw new AssertionError(name);
        });
        var service = new AbilityAnalyticsServiceImpl(analytics,
                stub(CourseMapper.class, (name, args) -> course), null,
                stub(EnrollmentMapper.class, (name, args) -> true), null,
                stub(AbilityReportMapper.class, (name, args) -> List.of()), null);
        for (int grade : new int[]{0, 100}) {
            percent.set(grade);
            query.setStudentId(15L);
            var teacherView = service.getRadar(query, 9L);
            query.setStudentId(99L); // 学生端必须忽略请求中的他人编号，上一周期同样如此。
            for (var radar : List.of(teacherView, service.getRadarForStudent(query, 15L))) {
                assertEquals((double) grade, radar.getPrevPeriod().getStudentScores().get(4));
                assertEquals((double) grade, radar.getStudentScores().get(4));
                assertEquals(80., radar.getStudentComposite());
                assertEquals(80., radar.getClassComposite());
                assertEquals(80., radar.getPrevPeriod().getStudentComposite());
                assertFalse(radar.getWeakDimensions().contains("学习成绩"));
            }
        }
        assertEquals(4, reads.get());
        assertEquals(8, gradeReads.get());
    }

    @Test void currentAndPreviousReadOneAssessmentSetEachWithDeterministicTies() {
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(99L);
        query.setStartDate(java.time.LocalDate.of(2026, 1, 2));
        query.setEndDate(query.getStartDate());
        var reads = new java.util.concurrent.atomic.AtomicInteger();
        var analytics = stub(AbilityAnalyticsMapper.class, (name, args) -> switch (name) {
            case "selectCourseWeights" -> List.of();
            case "selectRadarGradeRatios" -> Map.of("studentRatio", .7, "classRatio", .75);
            case "selectClassOrCourseDimensionAvgWithAssignments" -> {
                var rows = new java.util.ArrayList<Map<String, Object>>();
                // 学生 15 的同一作业有两次同秒评价，取主键较大的 80 分。
                for (long[] row : new long[][]{{15, 1, 9, 80}, {15, 1, 8, 10}, {15, 2, 10, 100}, {16, 1, 11, 30}}) {
                    rows.add(Map.of("studentId", row[0], "relatedId", row[1], "assessmentId", row[2],
                            "score", row[3], "maxScore", 100., "dimensionName", "学习态度",
                            "assessedAt", java.time.LocalDateTime.of(2026, 1, 1, 0, 0)));
                }
                if (reads.incrementAndGet() == 2) java.util.Collections.reverse(rows);
                yield rows;
            }
            default -> throw new AssertionError(name);
        });
        var service = new AbilityAnalyticsServiceImpl(analytics, null, null,
                stub(EnrollmentMapper.class, (name, args) -> true), null,
                stub(AbilityReportMapper.class, (name, args) -> List.of()), null);
        var radar = service.getRadarForStudent(query, 15L);
        assertEquals(2, reads.get());
        assertEquals(90., radar.getStudentScores().get(1));
        assertEquals(60., radar.getClassAvgScores().get(1));
        assertEquals(radar.getStudentScores(), radar.getPrevPeriod().getStudentScores());
        assertEquals(radar.getClassAvgScores(), radar.getPrevPeriod().getClassAvgScores());
    }

    @Test void missingMembershipStopsRadarBeforeDimensionQueries() {
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(15L);
        var course = new Course();
        course.setTeacherId(9L);
        var analytics = stub(AbilityAnalyticsMapper.class, (name, args) -> {
            assertEquals("selectRadarGradeRatios", name);
            return null;
        });
        var service = new AbilityAnalyticsServiceImpl(analytics,
                stub(CourseMapper.class, (name, args) -> course), null,
                stub(EnrollmentMapper.class, (name, args) -> true), null, null, null);
        assertThrows(BusinessException.class, () -> service.getRadar(query, 9L));
        assertThrows(BusinessException.class, () -> service.getRadarForStudent(query, 15L));
    }
}
