package com.noncore.assessment.controller;

import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.AbilityCompareResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;
import com.noncore.assessment.service.AbilityAnalyticsService;
import com.noncore.assessment.service.AnalyticsQueryService;
import com.noncore.assessment.service.RadarSummary;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class AbilityRadarCsvTest {
    private static final List<String> CODES = List.of("MORAL_COGNITION", "LEARNING_ATTITUDE",
            "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE");

    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> handler) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> handler.apply(method.getName(), args)));
    }

    private static CourseStudentPerformanceItem item(String name) {
        var item = new CourseStudentPerformanceItem();
        item.setStudentId(7L);
        item.setStudentName(name);
        item.setStudentNo("S7");
        return item;
    }

    private static AbilityAnalyticsController controller(List<CourseStudentPerformanceItem> rows, boolean denied) {
        List<Double> zeros = Collections.nCopies(5, 0.0);
        return controller(rows, denied, id -> zeros);
    }

    private static AbilityAnalyticsController controller(List<CourseStudentPerformanceItem> rows, boolean denied,
                                                         java.util.function.Function<Long, List<Double>> scores) {
        var roster = stub(AnalyticsQueryService.class, (method, args) -> {
            assertEquals(9L, args[0]);
            if (denied) throw new SecurityException();
            assertEquals("getCourseStudentPerformance", method);
            var result = new CourseStudentPerformanceResponse();
            result.setItems(rows);
            return result;
        });
        var service = stub(AbilityAnalyticsService.class, (method, args) -> {
            assertEquals(9L, args[1]);
            if (denied) throw new SecurityException();
            if ("getRadar".equals(method)) {
                var query = (AbilityRadarQuery) args[0];
                return AbilityRadarResponse.builder().dimensions(CODES)
                        .studentScores(scores.apply(query.getStudentId())).classAvgScores(Collections.nCopies(5, 0.0)).build();
            }
            assertEquals("getRadarCompare", method);
            var query = (AbilityCompareQuery) args[0];
            var side = AbilityCompareResponse.Series.builder()
                    .studentScores(scores.apply(query.getStudentId())).classAvgScores(Collections.nCopies(5, 0.0)).build();
            return AbilityCompareResponse.builder().dimensions(CODES).seriesA(side).seriesB(side)
                    .compositeDeltaAB(0.).build();
        });
        return new AbilityAnalyticsController(service, roster, null) {
            @Override
            protected Long getCurrentUserId() { return 9L; }
        };
    }

    private static byte[] render(AbilityAnalyticsController controller, boolean compare) {
        return compare ? controller.exportCompareCsv(new AbilityCompareQuery(), "all").getBody()
                : controller.exportRadarCsv(new AbilityRadarQuery(), "all").getBody();
    }

    @Test
    void concurrentDownloadsPreserveExactUtf8RowsAndTrailingNewline() throws Exception {
        var controller = controller(Collections.nCopies(800, item("测,试\"🧪\r\n")), false);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var ordinary = pool.submit(() -> render(controller, false));
            var comparison = pool.submit(() -> render(controller, true));
            String name = "7,\"测,试\"\"🧪  \",S7,";
            String header = "studentId,studentName,studentNo,radarArea,radarClassification";
            String dual = "studentId,studentName,studentNo,radarAreaA,radarClassificationA,radarAreaB,radarClassificationB,compositeDeltaAB";
            for (String code : CODES) {
                for (String suffix : List.of("_score","_rating","_classAvg")) header += "," + code + suffix;
                for (String suffix : List.of("_A_score","_A_rating","_A_classAvg","_B_score","_B_rating","_B_classAvg","_deltaAB")) {
                    dual += "," + code + suffix;
                }
            }
            String row = name + "0.0,D" + ",0.0,D,0.0".repeat(5) + "\n";
            String pair = name + "0.0,D,0.0,D,0.0" + ",0.0,D,0.0,0.0,D,0.0,0.0".repeat(5) + "\n";
            assertArrayEquals((header + "\n" + row.repeat(800)).getBytes(StandardCharsets.UTF_8),
                    ordinary.get(10, TimeUnit.SECONDS));
            assertArrayEquals((dual + "\n" + pair.repeat(800)).getBytes(StandardCharsets.UTF_8),
                    comparison.get(10, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void deniedOrInterruptedExportDoesNotReturnPartialBytes() {
        var broken = new CourseStudentPerformanceItem() {
            @Override
            public String getStudentName() { throw new IllegalStateException(); }
        };
        broken.setStudentId(7L);
        var rows = List.of(item("界".repeat(20000)), broken);
        var denied = controller(rows, true);
        var interrupted = controller(rows, false);
        for (boolean compare : List.of(false, true)) {
            assertThrows(SecurityException.class, () -> render(denied, compare));
            assertThrows(SecurityException.class, () -> render(controller(List.of(), true), compare));
            assertThrows(IllegalStateException.class, () -> render(interrupted, compare));
            String empty = new String(render(controller(List.of(), false), compare), StandardCharsets.UTF_8);
            assertEquals(1L, empty.lines().count());
            assertTrue(empty.endsWith("\n"));
        }
    }

    @Test
    void sparseRowsNeverReuseAnotherStudentsValuesOrTurnMissingDataIntoD() {
        var second = item("second");
        second.setStudentId(8L);
        var third = item("third");
        third.setStudentId(9L);
        var api = controller(List.of(item("first"), second, third), false, id -> switch (id.intValue()) {
            case 7 -> List.of(80., 80., 80., 80., 0.);
            case 8 -> List.of(80., 80., 80., 80.);
            default -> Arrays.asList(null, Double.NaN, Double.POSITIVE_INFINITY, 80., 72.);
        });
        for (boolean compare : List.of(false, true)) {
            var rows = new String(render(api, compare), StandardCharsets.UTF_8).lines().toList();
            assertEquals(4, rows.size());
            String[] first = rows.get(1).split(",", -1);
            assertEquals("64.0", first[3]);
            assertEquals("B", first[4]);
            String[] missingGrade = rows.get(2).split(",", -1);
            assertEquals("64.0", missingGrade[3]);
            assertEquals("", missingGrade[4]);
            assertEquals("", missingGrade[compare ? 36 : 17]);
            String[] shortRow = rows.get(3).split(",", -1);
            assertEquals(compare ? 43 : 20, shortRow.length);
            assertEquals("", shortRow[3]);
            assertEquals("", shortRow[4]);
            assertEquals("", shortRow[compare ? 8 : 5]);
            assertFalse(rows.get(3).contains("NaN"));
            assertFalse(rows.get(3).contains("Infinity"));
        }
    }

    @Test
    void neutralizesFormulaPrefixesOnlyInIdentityColumns() {
        var row = item("  =1+2");
        row.setStudentNo("\t@lookup");
        var api = controller(List.of(row), false);
        for (boolean compare : List.of(false, true)) {
            String csv = new String(render(api, compare), StandardCharsets.UTF_8);
            assertTrue(csv.lines().skip(1).findFirst().orElseThrow().startsWith("7,'  =1+2,'\t@lookup,0.0,D,"));
        }
    }

    @Test
    void areaUsesFourAbilityAxesAndKeepsTheGradeCrossClassificationSeparate() {
        var random = new java.util.Random(49);
        for (int i = 0; i < 10000; i++) {
            double a = random.nextInt(101), b = random.nextInt(101);
            double c = random.nextInt(101), d = random.nextInt(101);
            double expected = Math.round((a*b + b*c + c*d + d*a) / 400.0 * 10) / 10.;
            for (double grade : new double[]{0., 75., 100.}) {
                var summary = RadarSummary.of(a, b, c, d, grade);
                assertEquals(expected, summary.area());
                assertEquals(a+b+c+d >= 300 ? (grade >= 75 ? "A" : "B") : (grade >= 75 ? "C" : "D"),
                        summary.classification());
            }
        }
    }
}
