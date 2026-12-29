package com.noncore.assessment.controller;

import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.request.UpdateAbilityWeightsRequest;
import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.AbilityWeightsResponse;
import com.noncore.assessment.dto.response.AbilityCompareResponse;
import com.noncore.assessment.dto.response.AbilityDimensionInsightsResponse;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;
import com.noncore.assessment.service.AbilityAnalyticsService;
import com.noncore.assessment.service.AnalyticsQueryService;
import com.noncore.assessment.service.RadarSummary;
import com.noncore.assessment.service.UserService;
import com.noncore.assessment.util.ApiResponse;
import com.noncore.assessment.util.CsvUtils;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name = "assessment.legacy-radar.enabled", havingValue = "true")
@RestController
@RequestMapping("/v1/teachers/ability")
@Tag(name = "Teacher Ability Analytics")
@PreAuthorize("hasRole('TEACHER') or hasRole('ADMIN')")
public class AbilityAnalyticsController extends BaseController {

    private final AbilityAnalyticsService abilityAnalyticsService;
    private final AnalyticsQueryService analyticsQueryService;
    private static final List<String> DIMENSION_CODES = List.of(
            "MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE"
    );

    public AbilityAnalyticsController(@org.springframework.beans.factory.annotation.Qualifier("legacyRadar") AbilityAnalyticsService abilityAnalyticsService, AnalyticsQueryService analyticsQueryService, UserService userService) {
        super(userService);
        this.abilityAnalyticsService = abilityAnalyticsService;
        this.analyticsQueryService = analyticsQueryService;
    }

    @GetMapping("/radar")
    @Operation(summary = "获取五维能力雷达数据（学生 vs 班级）")
    public ResponseEntity<ApiResponse<AbilityRadarResponse>> getRadar(AbilityRadarQuery query) {
        Long teacherId = getCurrentUserId();
        AbilityRadarResponse resp = abilityAnalyticsService.getRadar(query, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    @GetMapping("/weights")
    @Operation(summary = "读取课程五维权重")
    public ResponseEntity<ApiResponse<AbilityWeightsResponse>> getWeights(@RequestParam Long courseId) {
        Long teacherId = getCurrentUserId();
        AbilityWeightsResponse resp = abilityAnalyticsService.getWeights(courseId, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    @PutMapping("/weights")
    @Operation(summary = "更新课程五维权重")
    public ResponseEntity<ApiResponse<AbilityWeightsResponse>> updateWeights(@Valid @RequestBody UpdateAbilityWeightsRequest request) {
        Long teacherId = getCurrentUserId();
        AbilityWeightsResponse resp = abilityAnalyticsService.updateWeights(request, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    @GetMapping(value = "/radar/export", produces = MediaType.TEXT_PLAIN_VALUE)
    @Operation(summary = "导出雷达数据（CSV）")
    public ResponseEntity<byte[]> exportRadarCsv(AbilityRadarQuery query, @RequestParam(defaultValue = "single") String scope) {
        Long teacherId = getCurrentUserId();
        CsvBuffer csv = new CsvBuffer();
        csv.append("studentId,studentName,studentNo,radarArea,radarClassification");
        for (String code : DIMENSION_CODES) {
            csv.append(',').append(code).append("_score");
            csv.append(',').append(code).append("_rating");
            csv.append(',').append(code).append("_classAvg");
        }
        csv.endRow();

        List<CourseStudentPerformanceItem> targets = resolveExportStudents(scope, teacherId, query.getCourseId(), query.getStudentId());
        ScoreColumns columns = new ScoreColumns();
        for (CourseStudentPerformanceItem target : targets) {
            if (target == null || target.getStudentId() == null) continue;
            AbilityRadarQuery one = new AbilityRadarQuery();
            one.setCourseId(query.getCourseId());
            one.setClassId(query.getClassId());
            one.setStudentId(target.getStudentId());
            one.setStartDate(query.getStartDate());
            one.setEndDate(query.getEndDate());

            AbilityRadarResponse resp = abilityAnalyticsService.getRadar(one, teacherId);
            columns.load(resp.getDimensions(), resp.getStudentScores(), resp.getClassAvgScores());
            csv.appendStudent(target);
            columns.appendSummary(csv);
            for (int i = 0; i < DIMENSION_CODES.size(); i++) columns.appendDimension(csv, i);
            csv.endRow();
        }
        byte[] bytes = csv.toByteArray();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=ability_radar_" + query.getCourseId() + "_" + fileScope(scope) + ".csv");
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    @PostMapping("/radar/compare")
    @Operation(summary = "对比两段区间/作业集合的五维能力（同一学生）")
    public ResponseEntity<ApiResponse<AbilityCompareResponse>> compare(@Valid @RequestBody AbilityCompareQuery body) {
        Long teacherId = getCurrentUserId();
        AbilityCompareResponse resp = abilityAnalyticsService.getRadarCompare(body, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    @PostMapping(value = "/radar/compare/export", produces = MediaType.TEXT_PLAIN_VALUE)
    @Operation(summary = "导出对比雷达数据（CSV）")
    public ResponseEntity<byte[]> exportCompareCsv(@Valid @RequestBody AbilityCompareQuery body, @RequestParam(defaultValue = "single") String scope) {
        Long teacherId = getCurrentUserId();
        CsvBuffer csv = new CsvBuffer();
        csv.append("studentId,studentName,studentNo,radarAreaA,radarClassificationA,radarAreaB,radarClassificationB,compositeDeltaAB");
        for (String code : DIMENSION_CODES) {
            csv.append(',').append(code).append("_A_score");
            csv.append(',').append(code).append("_A_rating");
            csv.append(',').append(code).append("_A_classAvg");
            csv.append(',').append(code).append("_B_score");
            csv.append(',').append(code).append("_B_rating");
            csv.append(',').append(code).append("_B_classAvg");
            csv.append(',').append(code).append("_deltaAB");
        }
        csv.endRow();

        List<CourseStudentPerformanceItem> targets = resolveExportStudents(scope, teacherId, body.getCourseId(), body.getStudentId());
        ScoreColumns columnsA = new ScoreColumns();
        ScoreColumns columnsB = new ScoreColumns();
        for (CourseStudentPerformanceItem target : targets) {
            if (target == null || target.getStudentId() == null) continue;
            AbilityCompareQuery one = copyCompareBody(body);
            one.setStudentId(target.getStudentId());
            AbilityCompareResponse resp = abilityAnalyticsService.getRadarCompare(one, teacherId);

            var a = resp.getSeriesA();
            var b = resp.getSeriesB();
            columnsA.load(resp.getDimensions(), a == null ? null : a.getStudentScores(), a == null ? null : a.getClassAvgScores());
            columnsB.load(resp.getDimensions(), b == null ? null : b.getStudentScores(), b == null ? null : b.getClassAvgScores());
            csv.appendStudent(target);
            columnsA.appendSummary(csv);
            columnsB.appendSummary(csv);
            csv.appendNumberField(resp.getCompositeDeltaAB());
            for (int i = 0; i < DIMENSION_CODES.size(); i++) {
                columnsA.appendDimension(csv, i);
                columnsB.appendDimension(csv, i);
                Double left = columnsA.values[i];
                Double right = columnsB.values[i];
                csv.append(',');
                if (left != null && right != null) csv.append(roundScore(left - right));
            }
            csv.endRow();
        }
        byte[] bytes = csv.toByteArray();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=ability_radar_compare_" + body.getCourseId() + "_" + fileScope(scope) + ".csv");
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    @PostMapping("/dimension-insights")
    @Operation(summary = "维度解析（预留：后续可由AI生成）")
    public ResponseEntity<ApiResponse<AbilityDimensionInsightsResponse>> insights(@Valid @RequestBody AbilityCompareQuery body) {
        Long teacherId = getCurrentUserId();
        AbilityDimensionInsightsResponse resp = abilityAnalyticsService.getDimensionInsights(body, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    private List<CourseStudentPerformanceItem> resolveExportStudents(String scope, Long teacherId, Long courseId, Long studentId) {
        if (!"all".equalsIgnoreCase(scope)) {
            return analyticsQueryService.findRadarExportStudent(teacherId, courseId, studentId)
                    .map(List::of).orElseGet(List::of);
        }
        CourseStudentPerformanceResponse perf = analyticsQueryService.getCourseStudentPerformance(
                teacherId, courseId, 1, AnalyticsQueryService.RADAR_EXPORT_MAX_ROWS,
                null, "radar", null, null, null
        );
        return perf == null || perf.getItems() == null ? List.of() : perf.getItems();
    }

    private static AbilityCompareQuery copyCompareBody(AbilityCompareQuery src) {
        AbilityCompareQuery dst = new AbilityCompareQuery();
        dst.setCourseId(src.getCourseId());
        dst.setClassId(src.getClassId());
        dst.setStudentId(src.getStudentId());
        dst.setStartDateA(src.getStartDateA());
        dst.setEndDateA(src.getEndDateA());
        dst.setAssignmentIdsA(src.getAssignmentIdsA());
        dst.setStartDateB(src.getStartDateB());
        dst.setEndDateB(src.getEndDateB());
        dst.setAssignmentIdsB(src.getAssignmentIdsB());
        dst.setIncludeClassAvg(src.getIncludeClassAvg());
        return dst;
    }

    // 每个请求独立复用两组固定长度的列。每行清空，允许各学生的维度顺序不同。
    private static final class ScoreColumns {
        private final Double[] values = new Double[DIMENSION_CODES.size()];
        private final Double[] classAverages = new Double[DIMENSION_CODES.size()];

        void load(List<String> dimensions, List<Double> scores, List<Double> averages) {
            Arrays.fill(values, null);
            Arrays.fill(classAverages, null);
            if (dimensions == null) return;
            for (int i = 0; i < dimensions.size(); i++) {
                String code = dimToCode(dimensions.get(i));
                int column = code == null ? -1 : DIMENSION_CODES.indexOf(code);
                if (column < 0) continue;
                values[column] = valueAt(scores, i);
                classAverages[column] = valueAt(averages, i);
            }
        }

        private static Double valueAt(List<Double> scores, int index) {
            Double value = scores == null || index < 0 || index >= scores.size() ? null : scores.get(index);
            return value != null && Double.isFinite(value) ? value : null;
        }

        void appendSummary(CsvBuffer csv) {
            // 面积依赖四条能力轴，交叉分类还需要成绩。缺项不输出误导性的低分或 D。
            if (values[0] == null || values[1] == null || values[2] == null || values[3] == null) {
                csv.append(",,");
                return;
            }
            var summary = RadarSummary.of(values[0], values[1], values[2], values[3], values[4]);
            csv.append(',').append(summary.area()).append(',').append(values[4] == null ? "" : summary.classification());
        }

        void appendDimension(CsvBuffer csv, int column) {
            Double score = values[column];
            csv.appendNumberField(score);
            csv.append(',').append(dimensionRating(score));
            csv.appendNumberField(classAverages[column]);
        }
    }

    private static String fileScope(String scope) {
        return "all".equalsIgnoreCase(scope) ? "all" : "single";
    }

    private static String dimToCode(String nameZh) {
        if ("道德认知".equals(nameZh)) return "MORAL_COGNITION";
        if ("学习态度".equals(nameZh)) return "LEARNING_ATTITUDE";
        if ("学习能力".equals(nameZh)) return "LEARNING_ABILITY";
        if ("学习方法".equals(nameZh)) return "LEARNING_METHOD";
        if ("学习成绩".equals(nameZh)) return "ACADEMIC_GRADE";
        return nameZh;
    }

    private static String dimensionRating(Double score) {
        if (score == null) return "";
        double s = score;
        if (s >= 85.0) return "A";
        if (s >= 70.0) return "B";
        if (s >= 60.0) return "C";
        return "D";
    }

    private static double roundScore(double v) { return Math.round(v * 10.0) / 10.0; }

    // 按整行分段编码。鉴权和全部行构建成功后才返回响应，不向客户端写入半份 CSV。
    private static final class CsvBuffer {
        private static final int CHUNK_CHARS = 16 * 1024;
        private final List<byte[]> chunks = new ArrayList<>();
        private final StringBuilder pending = new StringBuilder(512);
        private int encodedSize;

        CsvBuffer append(String value) {
            pending.append(value);
            return this;
        }

        CsvBuffer append(char value) {
            pending.append(value);
            return this;
        }

        CsvBuffer append(double value) {
            pending.append(value);
            return this;
        }

        void appendNumberField(Double value) {
            pending.append(',');
            if (value != null && Double.isFinite(value)) pending.append(value.doubleValue());
        }

        void appendStudent(CourseStudentPerformanceItem target) {
            pending.append(target.getStudentId().longValue())
                    .append(',').append(identityField(target.getStudentName()))
                    .append(',').append(identityField(target.getStudentNo()));
        }

        // 表格软件可能把以运算符开头的姓名或学号解释为公式。只处理文本列。
        private static String identityField(String value) {
            if (value == null) return "";
            int i = 0;
            while (i < value.length() && (Character.isWhitespace(value.charAt(i))
                    || Character.isSpaceChar(value.charAt(i)) || value.charAt(i) == 0xFEFF)) i++;
            if (i < value.length() && "=+-@＝＋－＠".indexOf(value.charAt(i)) >= 0) {
                return CsvUtils.escape("'" + value);
            }
            return CsvUtils.escape(value);
        }

        void endRow() {
            pending.append('\n');
            if (pending.length() >= CHUNK_CHARS) {
                byte[] chunk = pending.toString().getBytes(StandardCharsets.UTF_8);
                encodedSize = Math.addExact(encodedSize, chunk.length);
                chunks.add(chunk);
                pending.setLength(0);
            }
        }

        byte[] toByteArray() {
            byte[] tail = pending.toString().getBytes(StandardCharsets.UTF_8);
            if (chunks.isEmpty()) return tail;
            if (chunks.size() == 1 && tail.length == 0) return chunks.get(0);
            byte[] result = new byte[Math.addExact(encodedSize, tail.length)];
            int offset = 0;
            for (byte[] chunk : chunks) {
                System.arraycopy(chunk, 0, result, offset, chunk.length);
                offset += chunk.length;
            }
            System.arraycopy(tail, 0, result, offset, tail.length);
            return result;
        }
    }
}
