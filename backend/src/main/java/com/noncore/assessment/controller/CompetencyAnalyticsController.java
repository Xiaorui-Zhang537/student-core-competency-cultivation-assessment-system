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
import com.noncore.assessment.service.CompetencyAnalyticsService;
import com.noncore.assessment.service.AnalyticsQueryService;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/teachers/ability")
@Tag(name = "Teacher Ability Analytics")
@PreAuthorize("hasRole('TEACHER') or hasRole('ADMIN')")
public class CompetencyAnalyticsController extends BaseController {

    private final CompetencyAnalyticsService abilityAnalyticsService;
    private final AnalyticsQueryService analyticsQueryService;
    private static final List<String> DIMENSION_CODES = List.of(
            "MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "AI_LITERACY"
    );

    public CompetencyAnalyticsController(CompetencyAnalyticsService abilityAnalyticsService, AnalyticsQueryService analyticsQueryService, UserService userService) {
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
        StringBuilder sb = new StringBuilder();
        sb.append("studentId,studentName,studentNo,competencyScore,coverage,academicGrade");
        for (String code : DIMENSION_CODES) {
            sb.append(',').append(code).append("_score");
            sb.append(',').append(code).append("_rating");
            sb.append(',').append(code).append("_classAvg");
        }
        sb.append('\n');

        List<CourseStudentPerformanceItem> targets = resolveExportStudents(scope, teacherId, query.getCourseId(), query.getStudentId());
        var batch = "all".equalsIgnoreCase(scope) ? abilityAnalyticsService.getExportRadars(query, teacherId) : null;
        for (CourseStudentPerformanceItem target : targets) {
            if (target == null || target.getStudentId() == null) continue;
            AbilityRadarResponse resp = batch == null ? abilityAnalyticsService.getRadar(query, teacherId)
                    : batch.get(target.getStudentId());
            if (resp == null) continue;
            Map<String, Double> studentScores = toScoreMap(resp.getDimensions(), resp.getStudentScores());
            Map<String, Double> classScores = toScoreMap(resp.getDimensions(), resp.getClassAvgScores());
            sb.append(CsvUtils.nullToEmpty(target.getStudentId()))
                    .append(',').append(identityField(target.getStudentName()))
                    .append(',').append(identityField(target.getStudentNo()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getStudentComposite()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getCoverage()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getAcademicGrade()));

            for (String code : DIMENSION_CODES) {
                Double score = studentScores.get(code);
                Double classAvg = classScores.get(code);
                sb.append(',').append(CsvUtils.nullToEmpty(score));
                sb.append(',').append(CsvUtils.escape(dimensionRating(score)));
                sb.append(',').append(CsvUtils.nullToEmpty(classAvg));
            }
            sb.append('\n');
        }
        byte[] bytes = sb.toString().getBytes(StandardCharsets.UTF_8);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=ability_radar_" + query.getCourseId() + "_" + ("all".equalsIgnoreCase(scope) ? "all" : "single") + ".csv");
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    private static String n(Double v) { return v == null ? "" : String.valueOf(v); }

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
        StringBuilder sb = new StringBuilder();
        sb.append("studentId,studentName,studentNo,competencyScoreA,coverageA,academicGradeA,competencyScoreB,coverageB,academicGradeB,compositeDeltaAB");
        for (String code : DIMENSION_CODES) {
            sb.append(',').append(code).append("_A_score");
            sb.append(',').append(code).append("_A_rating");
            sb.append(',').append(code).append("_A_classAvg");
            sb.append(',').append(code).append("_B_score");
            sb.append(',').append(code).append("_B_rating");
            sb.append(',').append(code).append("_B_classAvg");
            sb.append(',').append(code).append("_deltaAB");
        }
        sb.append('\n');

        List<CourseStudentPerformanceItem> targets = resolveExportStudents(scope, teacherId, body.getCourseId(), body.getStudentId());
        var batch = "all".equalsIgnoreCase(scope) ? abilityAnalyticsService.getExportComparisons(body, teacherId) : null;
        for (CourseStudentPerformanceItem target : targets) {
            if (target == null || target.getStudentId() == null) continue;
            AbilityCompareResponse resp = batch == null ? abilityAnalyticsService.getRadarCompare(body, teacherId)
                    : batch.get(target.getStudentId());
            if (resp == null) continue;
            Map<String, Double> scoresA = toScoreMap(resp.getDimensions(), resp.getSeriesA() == null ? null : resp.getSeriesA().getStudentScores());
            Map<String, Double> scoresB = toScoreMap(resp.getDimensions(), resp.getSeriesB() == null ? null : resp.getSeriesB().getStudentScores());
            Map<String, Double> classA = toScoreMap(resp.getDimensions(), resp.getSeriesA() == null ? null : resp.getSeriesA().getClassAvgScores());
            Map<String, Double> classB = toScoreMap(resp.getDimensions(), resp.getSeriesB() == null ? null : resp.getSeriesB().getClassAvgScores());

            sb.append(CsvUtils.nullToEmpty(target.getStudentId()))
                    .append(',').append(identityField(target.getStudentName()))
                    .append(',').append(identityField(target.getStudentNo()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesA().getStudentComposite()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesA().getCoverage()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesA().getAcademicGrade()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesB().getStudentComposite()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesB().getCoverage()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getSeriesB().getAcademicGrade()))
                    .append(',').append(CsvUtils.nullToEmpty(resp.getCompositeDeltaAB()));

            for (String code : DIMENSION_CODES) {
                Double aScore = scoresA.get(code);
                Double bScore = scoresB.get(code);
                Double dScore = (aScore == null || bScore == null) ? null : round(aScore - bScore);
                sb.append(',').append(CsvUtils.nullToEmpty(aScore));
                sb.append(',').append(CsvUtils.escape(dimensionRating(aScore)));
                sb.append(',').append(CsvUtils.nullToEmpty(classA.get(code)));
                sb.append(',').append(CsvUtils.nullToEmpty(bScore));
                sb.append(',').append(CsvUtils.escape(dimensionRating(bScore)));
                sb.append(',').append(CsvUtils.nullToEmpty(classB.get(code)));
                sb.append(',').append(CsvUtils.nullToEmpty(dScore));
            }
            sb.append('\n');
        }
        byte[] bytes = sb.toString().getBytes(StandardCharsets.UTF_8);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=ability_radar_compare_" + body.getCourseId() + "_" + ("all".equalsIgnoreCase(scope) ? "all" : "single") + ".csv");
        return ResponseEntity.ok().headers(headers).body(bytes);
    }

    @PostMapping("/dimension-insights")
    @Operation(summary = "维度解析（预留：后续可由AI生成）")
    public ResponseEntity<ApiResponse<AbilityDimensionInsightsResponse>> insights(@Valid @RequestBody AbilityCompareQuery body) {
        Long teacherId = getCurrentUserId();
        AbilityDimensionInsightsResponse resp = abilityAnalyticsService.getDimensionInsights(body, teacherId);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    private static Double safeGet(java.util.List<Double> list, int i) {
        if (list == null || i < 0 || i >= list.size()) return null;
        return list.get(i);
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

    private static Map<String, Double> toScoreMap(List<String> dims, List<Double> scores) {
        Map<String, Double> map = new LinkedHashMap<>();
        if (dims == null) return map;
        for (int i = 0; i < dims.size(); i++) {
            String code = dimToCode(dims.get(i));
            Double value = (scores != null && i < scores.size()) ? scores.get(i) : null;
            map.put(code, value);
        }
        return map;
    }

    private static String dimToCode(String nameZh) {
        if ("道德认知".equals(nameZh)) return "MORAL_COGNITION";
        if ("学习态度".equals(nameZh)) return "LEARNING_ATTITUDE";
        if ("学习能力".equals(nameZh)) return "LEARNING_ABILITY";
        if ("学习方法".equals(nameZh)) return "LEARNING_METHOD";
        if ("AI 素养".equals(nameZh)) return "AI_LITERACY";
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

    private static Double round(Double v) { return v == null ? null : Math.round(v * 10.0) / 10.0; }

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
}
