package com.noncore.assessment.service;

import com.noncore.assessment.controller.CompetencyAnalyticsController;
import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityCompareResponse;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.impl.AnalyticsQueryServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class RadarExportTargetTest {

    @Test
    void singleCsvUsesExactRosterIdentityAndComputesOnlyThatStudentForBothExports() {
        var first = user(20L, "active-fixture", "学号-A");
        var completed = user(21L, "completed-fixture", "学号-B");
        for (var student : List.of(first, completed)) {
            student.setFirstName("同名");
            student.setLastName("测试");
            student.setNickname("ignored");
        }

        // The unchanged roster mapper is responsible for active/completed visibility.
        var radarCalls = new ArrayList<Long>();
        var radar = radarService(radarCalls);
        var service = new AnalyticsQueryServiceImpl(users(List.of(first, completed)), courses(),
                null, null, null, null, null, null, radar);
        var controller = controller(9L, service, radar);
        var one = new AbilityRadarQuery();
        one.setCourseId(7L);
        one.setStudentId(21L);
        var compare = new AbilityCompareQuery();
        compare.setCourseId(7L);
        compare.setStudentId(21L);

        for (var export : List.of(controller.exportRadarCsv(one, "single"),
                controller.exportCompareCsv(compare, "single"))) {
            var lines = new String(export.getBody(), StandardCharsets.UTF_8).lines().toList();
            assertEquals(2, lines.size());
            assertTrue(lines.get(1).startsWith("21,测试同名,学号-B,"));
        }
        assertEquals(List.of(21L, 21L), radarCalls);
    }

    @Test
    void nullAndMissingStudentCheckCourseAccessAndDoNotComputeRadar() {
        var calls = new ArrayList<Long>();
        var radar = radarService(calls);
        var service = new AnalyticsQueryServiceImpl(users(List.of(user(20L, "fallback", null))), courses(),
                null, null, null, null, null, null, radar);
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        var owner = controller(9L, service, radar);
        var outsider = controller(10L, service, radar);
        int denied = ErrorCode.COURSE_ACCESS_DENIED.getCode();
        assertEquals(denied, assertThrows(BusinessException.class,
                () -> outsider.exportRadarCsv(query, "single")).getCode());
        assertEquals(1, new String(owner.exportRadarCsv(query, "single").getBody(), StandardCharsets.UTF_8).lines().count());
        query.setStudentId(31L);  // enrolled in a different course
        assertEquals(1, new String(owner.exportRadarCsv(query, "single").getBody(), StandardCharsets.UTF_8).lines().count());
        assertEquals(denied, assertThrows(BusinessException.class,
                () -> outsider.exportRadarCsv(query, "single")).getCode());
        assertEquals(denied, assertThrows(BusinessException.class,
                () -> service.findRadarExportStudent(101L, 99L, null)).getCode());
        assertTrue(calls.isEmpty());
        var admin = service.findRadarExportStudent(101L, 7L, 20L).orElseThrow();
        assertEquals("fallback", admin.getStudentName());
        assertEquals("fallback", admin.getStudentNo());
        assertEquals("other-course", service.findRadarExportStudent(10L, 8L, 31L).orElseThrow().getStudentName());
    }

    @Test
    void allCsvStillUsesRankedReportAndKeepsOrdering() {
        var calls = new ArrayList<Long>();
        var radar = radarService(calls);
        var itemA = CourseStudentPerformanceItem.builder().studentId(21L).studentName("rank first").build();
        var itemB = CourseStudentPerformanceItem.builder().studentId(20L).studentName("rank second").build();
        var service = stub(AnalyticsQueryService.class, (name, args) -> {
            assertEquals("getCourseStudentPerformance", name);
            assertEquals(Arrays.asList(9L, 7L, 1, 100_000, null, "radar", null, null, null), Arrays.asList(args));
            return CourseStudentPerformanceResponse.builder().items(List.of(itemA, itemB)).build();
        });
        var controller = controller(9L, service, radar);
        var query = new AbilityRadarQuery();
        query.setCourseId(7L);
        query.setStudentId(20L);
        var compare = new AbilityCompareQuery();
        compare.setCourseId(7L);
        for (var csv : List.of(controller.exportRadarCsv(query, "All"), controller.exportCompareCsv(compare, "all"))) {
            var lines = new String(csv.getBody(), StandardCharsets.UTF_8).lines().toList();
            assertEquals(3, lines.size());
            assertTrue(lines.get(0).contains("AI_LITERACY"));
            assertTrue(lines.get(1).startsWith("21,"));
            assertTrue(lines.get(2).startsWith("20,"));
        }
        assertEquals(List.of(7L, 7L), calls);
    }

    @Test
    void preservesTheLegacyRankingCutoffOnlyWhenRosterExceedsLimit() {
        var first = user(20L, "fixture", null);
        int limit = AnalyticsQueryService.RADAR_EXPORT_MAX_ROWS;
        var calls = new AtomicInteger();
        var service = new AnalyticsQueryServiceImpl(users(Collections.nCopies(limit + 1, first)), courses(),
                null, null, null, null, null, null, null) {
            @Override
            public CourseStudentPerformanceResponse getCourseStudentPerformance(Long teacherId, Long courseId,
                    Integer page, Integer size, String search, String sortBy, String activity, String grade,
                    String progress, boolean includeStudentOptions) {
                calls.incrementAndGet();
                assertEquals(1, page);
                assertEquals(limit, size);
                assertEquals("radar", sortBy);
                assertFalse(includeStudentOptions);
                return CourseStudentPerformanceResponse.builder().items(List.of()).build();
            }
        };
        assertTrue(service.findRadarExportStudent(9L, 7L, 20L).isEmpty());
        assertEquals(1, calls.get());
    }

    private static CourseMapper courses() {
        return stub(CourseMapper.class, (name, args) -> {
            assertEquals("selectCourseById", name);
            Long id = (Long) args[0];
            if (id != 7L && id != 8L) return null;
            var course = new Course();
            course.setId(id);
            course.setTeacherId(id == 7L ? 9L : 10L);
            return course;
        });
    }

    private static UserMapper users(List<User> roster) {
        return stub(UserMapper.class, (name, args) -> switch (name) {
            case "selectUserById" -> {
                var viewer = new User();
                viewer.setRole(args[0].equals(101L) ? "admin" : "teacher");
                yield viewer;
            }
            case "selectStudentsByCourseId" -> {
                if (args[0].equals(8L)) yield List.of(user(31L, "other-course", null));
                assertEquals(7L, args[0]);
                yield roster;
            }
            default -> throw new AssertionError("Unexpected user mapper call: " + name);
        });
    }

    private static CompetencyAnalyticsService radarService(List<Long> calls) {
        List<String> dims = List.of("道德认知", "学习态度", "学习能力", "学习方法", "AI 素养");
        var scores = List.of(10.0, 20.0, 30.0, 40.0, 50.0);
        var series = AbilityCompareResponse.Series.builder().studentScores(scores).classAvgScores(scores).build();
        return stub(CompetencyAnalyticsService.class, (name, args) -> switch (name) {
            case "getExportRadars" -> {
                calls.add(((AbilityRadarQuery) args[0]).getCourseId());
                var row = AbilityRadarResponse.builder().dimensions(dims).studentScores(scores).classAvgScores(scores).build();
                yield java.util.Map.of(20L, row, 21L, row);
            }
            case "getExportComparisons" -> {
                calls.add(((AbilityCompareQuery) args[0]).getCourseId());
                var row = AbilityCompareResponse.builder().dimensions(dims).seriesA(series).seriesB(series).build();
                yield java.util.Map.of(20L, row, 21L, row);
            }
            case "getRadar" -> {
                calls.add(((AbilityRadarQuery) args[0]).getStudentId());
                yield AbilityRadarResponse.builder().dimensions(dims).studentScores(scores).classAvgScores(scores).build();
            }
            case "getRadarCompare" -> {
                calls.add(((AbilityCompareQuery) args[0]).getStudentId());
                yield AbilityCompareResponse.builder().dimensions(dims).seriesA(series).seriesB(series)
                        .deltasAB(Collections.nCopies(5, 0.0)).compositeDeltaAB(0.0).build();
            }
            default -> throw new AssertionError("Unexpected radar service call: " + name);
        });
    }

    private static CompetencyAnalyticsController controller(Long caller, AnalyticsQueryService analytics,
                                                        CompetencyAnalyticsService radar) {
        return new CompetencyAnalyticsController(radar, analytics, null) {
            @Override
            protected Long getCurrentUserId() {
                return caller;
            }
        };
    }

    private static User user(Long id, String username, String number) {
        var user = new User();
        user.setId(id);
        user.setUsername(username);
        user.setStudentNo(number);
        return user;
    }

    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> body) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> body.apply(method.getName(), args)));
    }
}
