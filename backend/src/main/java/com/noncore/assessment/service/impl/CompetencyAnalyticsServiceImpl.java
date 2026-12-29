package com.noncore.assessment.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.request.UpdateAbilityWeightsRequest;
import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.response.AbilityRadarResponse;
import com.noncore.assessment.dto.response.AbilityWeightsResponse;
import com.noncore.assessment.dto.response.AbilityCompareResponse;
import com.noncore.assessment.dto.response.AbilityDimensionInsightsResponse;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.CompetencyAnalyticsService;
import com.noncore.assessment.service.CacheService;
import com.noncore.assessment.service.AbilityService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalTime;
import com.noncore.assessment.service.ability.CompetencyProfile;
import com.noncore.assessment.service.ability.CourseProfiles;
import static com.noncore.assessment.service.ability.CompetencyProfile.*;
import java.util.*;
import java.util.regex.Pattern;

@Service
@org.springframework.context.annotation.Primary
@Transactional(readOnly = true)
public class CompetencyAnalyticsServiceImpl implements CompetencyAnalyticsService {

    private static final ObjectReader RADAR_JSON_READER = new ObjectMapper().readerFor(Object.class);
    private static final Pattern RADAR_NON_ASCII_LETTERS = Pattern.compile("[^A-Z]");

    private static final List<String> DIMENSIONS = NAMES;
    private static final String WEIGHT_PREFIX = "V2_";

    private final AbilityAnalyticsMapper analyticsMapper;
    private final CourseMapper courseMapper;
    private final CacheService cacheService;
    private final AbilityService abilityService;
    private final EnrollmentMapper enrollmentMapper;
    private final AbilityReportMapper abilityReportMapper;
    private final UserMapper userMapper;

    public CompetencyAnalyticsServiceImpl(AbilityAnalyticsMapper analyticsMapper,
                                       CourseMapper courseMapper,
                                       CacheService cacheService,
                                       EnrollmentMapper enrollmentMapper,
                                       AbilityService abilityService,
                                       AbilityReportMapper abilityReportMapper,
                                       UserMapper userMapper) {
        this.analyticsMapper = analyticsMapper;
        this.courseMapper = courseMapper;
        this.cacheService = cacheService;
        this.enrollmentMapper = enrollmentMapper;
        this.abilityService = abilityService;
        this.abilityReportMapper = abilityReportMapper;
        this.userMapper = userMapper;
    }

    /**
     * 判断是否为管理员用户。
     *
     * <p>说明：教师端能力分析接口在 Controller 层可能允许 ADMIN 调用，
     * 但原先的 teacherId==course.teacherId 校验会拦截管理员。
     * 这里通过用户角色进行旁路处理，确保管理员能全局审计任意课程数据。</p>
     */
    private boolean isAdminUser(Long userId) {
        if (userId == null) return false;
        try {
            User u = userMapper.selectUserById(userId);
            return u != null && "admin".equalsIgnoreCase(u.getRole());
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public AbilityRadarResponse getRadar(AbilityRadarQuery query, Long teacherId) {
        Course course = courseMapper.selectCourseById(query.getCourseId());
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !Objects.equals(course.getTeacherId(), teacherId))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }

        return radar(query, query.getStudentId());
    }

    private static boolean samePeriod(AbilityCompareQuery q) {
        return Objects.equals(q.getStartDateA(), q.getStartDateB())
                && Objects.equals(q.getEndDateA(), q.getEndDateB())
                && Objects.equals(q.getAssignmentIdsA(), q.getAssignmentIdsB());
    }

    private boolean enrolled(Long studentId, Long courseId) {
        if (studentId == null || courseId == null) return false;
        var row = enrollmentMapper.selectEnrollmentByStudentAndCourse(studentId, courseId);
        return row != null && ("active".equals(row.getStatus()) || "completed".equals(row.getStatus()));
    }

    @Override
    public AbilityRadarResponse getRadarForStudent(AbilityRadarQuery query, Long studentId) {
        if (!enrolled(studentId, query.getCourseId())) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        return radar(query, studentId);
    }

    private CourseProfiles.Summary period(Long course, LocalDate start, LocalDate end,
                                           List<Long> assignments, Map<String, Double> weights) {
        validateOptionalDates(start, end);
        var from = start == null ? null : start.atStartOfDay();
        var until = end == null ? null : end.atTime(LocalTime.MAX);
        var profiles = new CourseProfiles();
        for (var row : analyticsMapper.selectProfileRows(course, from, until, assignments)) profiles.add(row);
        var seen = new HashSet<List<Long>>();
        for (var report : abilityReportMapper.selectReportsForRadar(null, course, from, until, assignments)) {
            if (!seen.add(List.of(report.studentId(), report.assignmentId()))) continue;
            var scores = extractDimensionPercentages(report.trendsAnalysis());
            if (scores.isEmpty()) scores = extractDimensionPercentages(report.dimensionScores());
            profiles.supplement(report.studentId(), report.assignmentId(), scores);
        }
        return profiles.summarize(weights);
    }

    @Override
    public Map<Long, AbilityRadarResponse> getCourseRadars(Long courseId, Long teacherId) {
        var query = new AbilityRadarQuery();
        query.setCourseId(courseId);
        return getExportRadars(query, teacherId);
    }

    @Override
    public Map<Long, AbilityRadarResponse> getExportRadars(AbilityRadarQuery query, Long teacherId) {
        var weights = getWeights(query.getCourseId(), teacherId).getWeights();
        var period = period(query.getCourseId(), query.getStartDate(), query.getEndDate(), null, weights);
        var result = new HashMap<Long, AbilityRadarResponse>();
        for (Long student : period.students().keySet()) result.put(student, response(period, student, weights));
        return result;
    }

    private AbilityRadarResponse radar(AbilityRadarQuery query, Long studentId) {
        var weights = loadWeightsOrDefault(query.getCourseId());
        var start = query.getStartDate();
        var end = query.getEndDate();
        var result = response(period(query.getCourseId(), start, end, null, weights), studentId, weights);
        if (start != null && end != null) {
            long days = java.time.temporal.ChronoUnit.DAYS.between(start, end) + 1;
            var prev = response(period(query.getCourseId(), start.minusDays(days), start.minusDays(1), null, weights), studentId, weights);
            result.setPrevPeriod(AbilityRadarResponse.PreviousPeriod.builder()
                    .studentScores(prev.getStudentScores()).classAvgScores(prev.getClassAvgScores())
                    .studentComposite(prev.getStudentComposite()).classComposite(prev.getClassComposite())
                    .academicGrade(prev.getAcademicGrade()).classAcademicGrade(prev.getClassAcademicGrade())
                    .provisionalComposite(prev.getProvisionalComposite()).coverage(prev.getCoverage())
                    .literacy(prev.getLiteracy()).dimensionCounts(prev.getDimensionCounts())
                    .assessedStudents(prev.getAssessedStudents()).enrolledStudents(prev.getEnrolledStudents()).build());
        }
        return result;
    }

    private AbilityRadarResponse response(CourseProfiles.Summary period, Long id, Map<String, Double> weights) {
        var empty = Collections.<Double>nCopies(5, null);
        var student = period.students().getOrDefault(id, new CourseProfiles.Student(empty, null, calculate(empty, weights), null));
        var group = period.average();
        var deltas = new ArrayList<Double>();
        var weak = new ArrayList<String>();
        for (int i = 0; i < CODES.size(); i++) {
            Double value = student.values().get(i);
            Double diff = delta(value, group.values().get(i));
            deltas.add(diff);
            if (value != null && (value < 60 || (diff != null && diff < -10))) weak.add(NAMES.get(i));
        }
        return AbilityRadarResponse.builder().profileVersion(VERSION).dimensions(NAMES).dimensionCodes(CODES)
                .studentScores(student.values()).classAvgScores(group.values()).weights(weights)
                .deltas(deltas).weakDimensions(weak).dimensionCounts(period.counts())
                .academicGrade(student.grade()).classAcademicGrade(group.grade()).literacy(student.evidence())
                .coverage(student.score().coverage()).provisionalComposite(student.score().provisional())
                .studentComposite(student.score().official()).classComposite(group.score().official())
                .compositeDelta(delta(student.score().official(), group.score().official()))
                .assessedStudents(period.complete()).enrolledStudents(period.students().size()).build();
    }

    private AbilityCompareResponse.Series series(AbilityRadarResponse data, boolean include) {
        return AbilityCompareResponse.Series.builder().studentScores(data.getStudentScores())
                .academicGrade(data.getAcademicGrade()).coverage(data.getCoverage()).literacy(data.getLiteracy())
                .provisionalComposite(data.getProvisionalComposite()).studentComposite(data.getStudentComposite())
                .classAvgScores(include ? data.getClassAvgScores() : null)
                .classAcademicGrade(include ? data.getClassAcademicGrade() : null)
                .classComposite(include ? data.getClassComposite() : null)
                .dimensionCounts(include ? data.getDimensionCounts() : null)
                .assessedStudents(include ? data.getAssessedStudents() : null)
                .enrolledStudents(include ? data.getEnrolledStudents() : null).build();
    }

    @Override
    public AbilityCompareResponse getRadarCompareForStudent(AbilityCompareQuery query, Long studentId) {
        Objects.requireNonNull(studentId, "studentId required");
        query.setStudentId(studentId);
        return getRadarCompare(query, null);
    }

    @Override
    public AbilityDimensionInsightsResponse getDimensionInsightsForStudent(AbilityCompareQuery query, Long studentId) {
        Objects.requireNonNull(studentId, "studentId required");
        query.setStudentId(studentId);
        return getDimensionInsights(query, null);
    }

    @Override
    public AbilityWeightsResponse getWeights(Long courseId, Long teacherId) {
        Course course = courseMapper.selectCourseById(courseId);
        boolean isAdmin = isAdminUser(teacherId);
        if (course == null || (!isAdmin && !Objects.equals(course.getTeacherId(), teacherId))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        Map<String, Double> weights = loadWeightsOrDefault(courseId);
        return AbilityWeightsResponse.builder()
                .courseId(courseId)
                .weights(weights)
                .updatedAt(java.time.LocalDateTime.now())
                .build();
    }

    @Override
    public AbilityCompareResponse getRadarCompare(AbilityCompareQuery query, Long teacherId) {
        Objects.requireNonNull(query.getCourseId(), "courseId required");
        Objects.requireNonNull(query.getStudentId(), "studentId required");

        Course course = courseMapper.selectCourseById(query.getCourseId());
        if (course == null) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        // 教师侧：必须为课程任课老师；学生侧：必须为该课程已报名学生
        if (teacherId != null) {
            boolean isAdmin = isAdminUser(teacherId);
            if (!isAdmin && !Objects.equals(course.getTeacherId(), teacherId)) {
                throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
            }
        } else {
            // student context
            if (!enrolled(query.getStudentId(), query.getCourseId())) {
                throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
            }
        }

        // 校验日期跨度与区间合法性（允许为空；若存在则<=365天，end>=start）
        // 仅作业对比时可不校验日期
        if (query.getAssignmentIdsA() == null && query.getAssignmentIdsB() == null) {
            validateOptionalDates(query.getStartDateA(), query.getEndDateA());
            validateOptionalDates(query.getStartDateB(), query.getEndDateB());
        }

        var weights = loadWeightsOrDefault(query.getCourseId());
        var first = period(query.getCourseId(), query.getStartDateA(), query.getEndDateA(), query.getAssignmentIdsA(), weights);
        var a = response(first, query.getStudentId(), weights);
        var b = response(samePeriod(query) ? first : period(query.getCourseId(), query.getStartDateB(), query.getEndDateB(),
                query.getAssignmentIdsB(), weights), query.getStudentId(), weights);
        return comparison(query, a, b, weights);
    }

    @Override
    public Map<Long, AbilityCompareResponse> getExportComparisons(AbilityCompareQuery query, Long teacherId) {
        var weights = getWeights(query.getCourseId(), teacherId).getWeights();
        var a = period(query.getCourseId(), query.getStartDateA(), query.getEndDateA(), query.getAssignmentIdsA(), weights);
        var b = samePeriod(query) ? a : period(query.getCourseId(), query.getStartDateB(), query.getEndDateB(), query.getAssignmentIdsB(), weights);
        var rows = new HashMap<Long, AbilityCompareResponse>();
        for (Long id : a.students().keySet()) {
            rows.put(id, comparison(query, response(a, id, weights), response(b, id, weights), weights));
        }
        return rows;
    }

    private AbilityCompareResponse comparison(AbilityCompareQuery query, AbilityRadarResponse a,
                                              AbilityRadarResponse b, Map<String, Double> weights) {
        String include = query.getIncludeClassAvg() == null || query.getIncludeClassAvg().isBlank()
                ? "both" : query.getIncludeClassAvg();
        var differences = new ArrayList<Double>();
        for (int i = 0; i < CODES.size(); i++) differences.add(delta(a.getStudentScores().get(i), b.getStudentScores().get(i)));
        AbilityCompareResponse resp = AbilityCompareResponse.builder()
                .profileVersion(VERSION).dimensionCodes(CODES).dimensions(NAMES)
                .seriesA(series(a, "A".equalsIgnoreCase(include) || "both".equalsIgnoreCase(include)))
                .seriesB(series(b, "B".equalsIgnoreCase(include) || "both".equalsIgnoreCase(include)))
                .deltasAB(differences).compositeDeltaAB(delta(a.getStudentComposite(), b.getStudentComposite()))
                .weights(weights)
                .meta(AbilityCompareResponse.Meta.builder()
                        .includeClassAvg(include)
                        .periodA(AbilityCompareResponse.Period.builder()
                                .startDate(query.getStartDateA() == null ? null : query.getStartDateA().toString())
                                .endDate(query.getEndDateA() == null ? null : query.getEndDateA().toString())
                                .assignmentIds(query.getAssignmentIdsA())
                                .build())
                        .periodB(AbilityCompareResponse.Period.builder()
                                .startDate(query.getStartDateB() == null ? null : query.getStartDateB().toString())
                                .endDate(query.getEndDateB() == null ? null : query.getEndDateB().toString())
                                .assignmentIds(query.getAssignmentIdsB())
                                .build())
                        .build())
                .build();

        return resp;
    }

    @Override
    public AbilityDimensionInsightsResponse getDimensionInsights(AbilityCompareQuery query, Long teacherId) {
        boolean compare = query.getStartDateB() != null || query.getEndDateB() != null
                || (query.getAssignmentIdsB() != null && !query.getAssignmentIdsB().isEmpty());
        if (!compare) query.setIncludeClassAvg("A");
        AbilityCompareResponse cmp = getRadarCompare(query, teacherId);
        List<AbilityDimensionInsightsResponse.Item> items = new ArrayList<>();
        for (int i = 0; i < DIMENSIONS.size(); i++) {
            String name = DIMENSIONS.get(i);
            String code = CODES.get(i);
            Double a = safeIndex(cmp.getSeriesA().getStudentScores(), i);
            Double b = safeIndex(compare ? cmp.getSeriesB().getStudentScores() : cmp.getSeriesA().getClassAvgScores(), i);
            Double delta = delta(a, b);
            Double w = cmp.getWeights() == null ? null : cmp.getWeights().get(code);
            String analysis = buildBasicAnalysis(a, b, delta, name);
            String suggestion = buildBasicSuggestion(a, b, delta, name);
            if (!compare && a != null) {
                analysis = b == null ? name + "暂无班级均值" : String.format("%s得分%.1f，班级均分%.1f，差值%+.1f", name, a, b, delta);
                suggestion = a < 60 ? "可结合已评作业中的具体证据进行针对性练习。" : "请对照教师反馈核实本次表现。";
            }
            items.add(AbilityDimensionInsightsResponse.Item.builder()
                    .code(code).name(name).scoreA(a).scoreB(b).delta(delta).weight(w).analysis(analysis).suggestion(suggestion)
                    .build());
        }
        return AbilityDimensionInsightsResponse.builder().items(items).build();
    }

    private String buildBasicAnalysis(Double a, Double b, Double delta, String name) {
        if (a == null) return name + "尚无足够的已复核证据";
        if (b == null) return name + "缺少可比较数据";
        double aa = a;
        double bb = b == null ? 0.0 : b;
        double dd = delta == null ? aa - bb : delta;
        String trend = dd > 2 ? "上升" : (dd < -2 ? "下降" : "基本持平");
        return String.format("%s维度本期得分%.1f，对比期%.1f，变化为%.1f（%s）", name, aa, bb, dd, trend);
    }

    private String buildBasicSuggestion(Double a, Double b, Double delta, String name) {
        if (a == null) return name + "尚无足够的已复核证据";
        if (b == null) return name + "缺少可比较数据";
        double aa = a;
        if (aa < 60) {
            return String.format("%s偏弱，建议针对性训练与及时反馈。", name);
        }
        if (delta != null && delta < -5) {
            return String.format("%s较上期下降明显，建议复盘原因并调整学习策略。", name);
        }
        return String.format("%s保持良好趋势，建议继续巩固并拓展。", name);
    }

    private void validateOptionalDates(java.time.LocalDate start, java.time.LocalDate end) {
        // 放宽：任一为空则视为不启用时间过滤，不做校验
        if (start == null || end == null) return;
        // 仅当两者都存在时校验顺序
        if (end.isBefore(start)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
    }

    private Double safeIndex(List<Double> list, int i) {
        if (list == null || i < 0 || i >= list.size()) return null;
        return list.get(i);
    }

    @Override
    @Transactional
    public AbilityWeightsResponse updateWeights(UpdateAbilityWeightsRequest request, Long teacherId) {
        if (request == null || request.getCourseId() == null || request.getCourseId() <= 0) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER);
        }
        if (teacherId == null || teacherId <= 0) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }

        Map<String, Double> incoming = request.getWeights();
        try {
            CompetencyProfile.validate(incoming);
        } catch (IllegalArgumentException invalid) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "请提供五项有效权重，范围 0 至 10，不能全部为零");
        }
        var changes = new TreeMap<String, Double>();
        for (String code : CODES) changes.put(WEIGHT_PREFIX + code, incoming.get(code));
        if (!request.getCourseId().equals(analyticsMapper.lockWeightCourse(request.getCourseId(), teacherId))) {
            throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        }
        analyticsMapper.upsertCourseWeights(request.getCourseId(), changes);
        Map<String, Double> weights = loadWeightsOrDefault(request.getCourseId());
        return AbilityWeightsResponse.builder()
                .courseId(request.getCourseId())
                .weights(weights)
                .updatedAt(java.time.LocalDateTime.now())
                .build();
    }

    private Map<String, Double> loadWeightsOrDefault(Long courseId) {
        var weights = equalWeights();
        for (var row : analyticsMapper.selectCourseWeights(courseId)) {
            String code = String.valueOf(row.get("dimensionCode"));
            if (code.startsWith(WEIGHT_PREFIX) && weights.containsKey(code.substring(WEIGHT_PREFIX.length()))) {
                weights.put(code.substring(WEIGHT_PREFIX.length()), toDouble(row.get("weight")));
            }
        }
        CompetencyProfile.validate(weights);
        return weights;
    }

    private Double toDouble(Object v) {
        if (v == null) return null;
        if (v instanceof Number n) return n.doubleValue();
        try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return null; }
    }

    private Map<String, Double> extractDimensionPercentages(String rawJson) {
        Map<String, Double> result = new HashMap<>();
        if (rawJson == null || rawJson.isBlank()) {
            return result;
        }
        try {
            Object parsed = RADAR_JSON_READER.readValue(rawJson);
            Map<?, ?> dims = resolveDimensionMap(parsed);
            mergeDimensionEntries(result, dims);
        } catch (Exception ignored) {}
        return result;
    }

    private Map<?, ?> resolveDimensionMap(Object parsed) {
        if (!(parsed instanceof Map<?, ?> map)) {
            return null;
        }
        Object overall = map.get("overall");
        if (overall instanceof Map<?, ?> overallMap) {
            Object dm = overallMap.get("dimension_averages");
            if (dm instanceof Map<?, ?> dims) {
                return dims;
            }
        }
        Object direct = map.get("dimension_averages");
        if (direct instanceof Map<?, ?> dims) {
            return dims;
        }
        Object camel = map.get("dimensionAverages");
        if (camel instanceof Map<?, ?> dims) {
            return dims;
        }
        Object snake = map.get("dimension_scores");
        if (snake instanceof Map<?, ?> dims) {
            return dims;
        }
        Object camelScore = map.get("dimensionScores");
        if (camelScore instanceof Map<?, ?> dims) {
            return dims;
        }
        boolean looksLikeDim = map.keySet().stream().anyMatch(key -> normalizeDimensionKey(key) != null);
        return looksLikeDim ? map : null;
    }

    private void mergeDimensionEntries(Map<String, Double> target, Map<?, ?> dims) {
        if (dims == null || dims.isEmpty()) {
            return;
        }
        for (Map.Entry<?, ?> entry : dims.entrySet()) {
            String code = normalizeDimensionKey(entry.getKey());
            if (code == null) {
                continue;
            }
            Double rawValue = toDouble(entry.getValue());
            if (rawValue == null) {
                continue;
            }
            double percent = toPercentScale(rawValue);
            if (rawValue < 0 || !Double.isFinite(rawValue) || rawValue > 100) {
                continue;
            }
            double rounded = round(percent);
            target.merge(code, rounded, (prev, curr) -> prev.doubleValue() >= curr.doubleValue() ? prev : curr);
        }
    }

    private String normalizeDimensionKey(Object rawKey) {
        if (rawKey == null) {
            return null;
        }
        String key = String.valueOf(rawKey).trim();
        if (key.isEmpty()) {
            return null;
        }
        if ("道德认知".equals(key)) return "MORAL_COGNITION";
        if ("学习态度".equals(key)) return "LEARNING_ATTITUDE";
        if ("学习能力".equals(key)) return "LEARNING_ABILITY";
        if ("学习方法".equals(key)) return "LEARNING_METHOD";
        String upper = key.toUpperCase(java.util.Locale.ROOT);
        String ascii = RADAR_NON_ASCII_LETTERS.matcher(upper).replaceAll("");
        return switch (ascii) {
            case "MORALCOGNITION", "MORALREASONING", "MORALREASONINGSCORE", "MORALITY" -> "MORAL_COGNITION";
            case "LEARNINGATTITUDE", "ATTITUDE", "ATTITUDEDEVELOPMENT" -> "LEARNING_ATTITUDE";
            case "LEARNINGABILITY", "ABILITY", "ABILITYGROWTH" -> "LEARNING_ABILITY";
            case "LEARNINGMETHOD", "STRATEGY", "STRATEGYOPTIMIZATION" -> "LEARNING_METHOD";
            default -> null;
        };
    }

    private double toPercentScale(double raw) {
        if (Double.isNaN(raw)) {
            return 0.0;
        }
        double value = raw;
        double abs = Math.abs(value);
        if (abs <= 5.5) {
            value = value * 20.0;
        }
        if (value < 0) {
            value = 0;
        }
        if (value > 100) {
            value = 100;
        }
        return value;
    }
}
