package com.noncore.assessment.controller;

import com.fasterxml.jackson.databind.*;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.service.AiModelRegistryService;
import com.noncore.assessment.service.UserService;
import com.noncore.assessment.service.ability.LiteracyRubric;
import com.noncore.assessment.service.ability.LiteracyRubric.Item;
import com.noncore.assessment.service.ai.GradingModel;
import com.noncore.assessment.service.ai.GradingUsage;
import com.noncore.assessment.service.llm.LlmClient;
import com.noncore.assessment.service.llm.PromptLoader;
import com.noncore.assessment.util.ApiResponse;
import com.noncore.assessment.util.Jsons;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Objects;

@RestController
@RequestMapping("/ability/teacher/literacy/{submissionId}")
@PreAuthorize("hasRole('TEACHER')")
public class LiteracyReviewController extends BaseController {
    private static final ObjectMapper JSON = new ObjectMapper()
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private final JdbcTemplate jdbc;
    private final AiModelRegistryService models;
    private final LlmClient client;
    private final PromptLoader prompts;
    private final AiModelCallLimiter gradingCalls;

    public LiteracyReviewController(UserService users, JdbcTemplate jdbc, AiModelRegistryService models,
                                    LlmClient client, PromptLoader prompts) {
        this(users, jdbc, models, client, prompts, new AiModelCallLimiter(null));
    }

    @org.springframework.beans.factory.annotation.Autowired
    public LiteracyReviewController(UserService users, JdbcTemplate jdbc, AiModelRegistryService models,
                                    LlmClient client, PromptLoader prompts, AiModelCallLimiter gradingCalls) {
        super(users);
        this.jdbc = jdbc;
        this.models = models;
        this.client = client;
        this.prompts = prompts;
        this.gradingCalls = gradingCalls;
    }

    private record Work(String content, String digest, int revision, int version, String saved) {}
    public record Review(String digest, int revision, int version, List<Item> items) {}
    public record LoadedReview(String digest, int revision, int version, List<Item> items, String source) {}
    public record Preview(String digest, int revision, String model, Boolean thinking) {}

    private Work work(long id, long teacher, boolean lock) {
        var rows = jdbc.query("""
                SELECT s.content, SHA2(s.content,256), s.submission_count, r.version, r.items
                  FROM submissions s JOIN assignments a ON a.id=s.assignment_id
                  JOIN courses c ON c.id=a.course_id
                  LEFT JOIN ai_literacy_reviews r ON r.submission_id=s.id AND r.revision=s.submission_count
                       AND r.source_digest=SHA2(s.content,256)
                 WHERE s.id=? AND c.teacher_id=? AND s.status IN ('submitted','graded','late')
                   AND s.content IS NOT NULL AND s.submission_count IS NOT NULL
                """ + (lock ? " FOR UPDATE" : ""), (rs, n) -> new Work(rs.getString(1), rs.getString(2),
                        rs.getInt(3), rs.getInt(4), rs.getString(5)), id, teacher);
        if (rows.size() != 1 || rows.get(0).content().isBlank()) throw new BusinessException(ErrorCode.COURSE_ACCESS_DENIED);
        return rows.get(0);
    }

    private static void verify(Work work, String digest, int revision) {
        if (!Objects.equals(work.digest(), digest) || work.revision() != revision) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "提交已更新，请刷新后重新核对");
        }
    }

    private static List<Item> parse(String json, String source) {
        try {
            JsonNode items = JSON.readTree(json);
            if (items.isObject()) items = items.get("items");
            return LiteracyRubric.validate(source, List.of(JSON.treeToValue(items, Item[].class)));
        } catch (Exception invalid) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "量规或引文校验未通过，请人工核对");
        }
    }

    @GetMapping
    public ApiResponse<LoadedReview> load(@PathVariable long submissionId) {
        var w = work(submissionId, getCurrentUserId(), false);
        return ApiResponse.success(new LoadedReview(w.digest(), w.revision(), w.version(),
                w.saved() == null ? List.of() : parse(w.saved(), w.content()), w.content()));
    }

    @PostMapping("/preview")
    public ApiResponse<Map<String, Object>> preview(@PathVariable long submissionId, @RequestBody Preview request) {
        var w = work(submissionId, getCurrentUserId(), false);
        verify(w, request.digest(), request.revision());
        var model = GradingModel.require(models.requireTeacherGradingModel(request.model()));
        var usage = new GradingUsage(model, !Boolean.FALSE.equals(request.thinking()));
        String result = gradingCalls.call(() -> {
            String prompt = prompts.loadSystemPrompt("classpath:/prompts/ai_literacy_writing.txt");
            return client.gradeWriting(List.of(Map.of("role", "system", "content", prompt),
                    Map.of("role", "user", "content", w.content())), usage);
        });
        return ApiResponse.success(Map.of("items", parse(result, w.content()), "usage", usage.summary(1)));
    }

    @ExceptionHandler(AiStreamPool.Busy.class)
    public ResponseEntity<ApiResponse<Void>> busyGradingCall() {
        return ResponseEntity.status(503).header("Retry-After", "15")
                .body(ApiResponse.error(503, "当前 AI 批改请求较多，请稍后重试。"));
    }

    @PutMapping
    @Transactional
    public ApiResponse<Review> confirm(@PathVariable long submissionId, @RequestBody JsonNode request) {
        long teacher = getCurrentUserId();
        var w = work(submissionId, teacher, true);
        verify(w, request.path("digest").asText(), request.path("revision").asInt(-1));
        if (w.version() != request.path("version").asInt(-1)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "教师复核已更新，请刷新后重新核对");
        }
        List<Item> items = parse(request.path("items").toString(), w.content());
        String data = Jsons.toJson(items);
        int changed;
        if (w.version() == 0) {
            changed = jdbc.update("""
                    INSERT INTO ai_literacy_reviews
                    (teacher_id,rubric,items,a_score,b_score,c_score,d_score,e_score,submission_id,revision,source_digest)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?)
                    """, teacher, LiteracyRubric.VERSION, data, items.get(0).score(), items.get(1).score(),
                    items.get(2).score(), items.get(3).score(), items.get(4).score(), submissionId, w.revision(), w.digest());
        } else {
            changed = jdbc.update("""
                    UPDATE ai_literacy_reviews SET teacher_id=?,rubric=?,items=?,a_score=?,b_score=?,c_score=?,
                           d_score=?,e_score=?,version=version+1,reviewed_at=CURRENT_TIMESTAMP(6)
                    WHERE submission_id=? AND revision=? AND source_digest=? AND version=?
                    """, teacher, LiteracyRubric.VERSION, data, items.get(0).score(), items.get(1).score(),
                    items.get(2).score(), items.get(3).score(), items.get(4).score(), submissionId, w.revision(),
                    w.digest(), w.version());
        }
        if (changed != 1) throw new BusinessException(ErrorCode.INVALID_PARAMETER, "复核保存冲突");
        return ApiResponse.success(new Review(w.digest(), w.revision(), w.version() + 1, items));
    }
}
