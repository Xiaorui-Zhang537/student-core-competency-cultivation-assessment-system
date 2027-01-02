package com.noncore.assessment.controller;

import com.noncore.assessment.dto.request.AiChatRequest;
import com.noncore.assessment.dto.request.AiVoiceTurnRequest;
import com.noncore.assessment.dto.response.AiChatResponse;
import com.noncore.assessment.dto.response.AiVoiceTurnResponse;
import com.noncore.assessment.dto.request.CreateConversationRequest;
import com.noncore.assessment.dto.request.UpdateConversationRequest;
import com.noncore.assessment.dto.request.UpdateMemoryRequest;
import com.noncore.assessment.entity.AiConversation;
import com.noncore.assessment.entity.AiMessage;
import com.noncore.assessment.entity.AiMemory;
import com.noncore.assessment.entity.AiVoiceTurn;
import com.noncore.assessment.service.AiConversationService;
import com.noncore.assessment.service.AiMemoryService;
import com.noncore.assessment.service.AiModelRegistryService;
import com.noncore.assessment.service.AiQuotaService;
import com.noncore.assessment.service.AiVoicePracticeService;
import com.noncore.assessment.util.PageResult;
import com.noncore.assessment.util.ApiResponse;
import com.noncore.assessment.behavior.BehaviorEventRecorder;
import com.noncore.assessment.behavior.BehaviorEventType;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.service.AiService;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.service.file.DocumentTextExtractor;
import com.noncore.assessment.service.ai.AiGradingEnsembler;
import com.noncore.assessment.service.ai.GradingModel;
import com.noncore.assessment.service.ai.GradingUsage;
import com.noncore.assessment.service.ai.AiGradingNormalizer;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import com.noncore.assessment.service.UserService;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.concurrent.atomic.AtomicBoolean;

@RestController
@RequestMapping("/ai")
public class AiController extends BaseController {

    private final AiService aiService;
    private final AiConversationService conversationService;
    private final AiMemoryService memoryService;
    private final AiQuotaService quotaService;
    private final AiVoicePracticeService voicePracticeService;
    private final AiModelRegistryService modelRegistry;
    private final FileStorageService fileStorageService;
    private final DocumentTextExtractor documentTextExtractor;
    private final com.noncore.assessment.config.AiConfigProperties aiConfigProperties;
    private final BehaviorEventRecorder behaviorEventRecorder;

    public AiController(AiService aiService, UserService userService,
                        AiConversationService conversationService,
                        AiMemoryService memoryService,
                        AiQuotaService quotaService,
                        AiVoicePracticeService voicePracticeService,
                        AiModelRegistryService modelRegistry,
                        FileStorageService fileStorageService,
                        DocumentTextExtractor documentTextExtractor,
                        com.noncore.assessment.service.AiGradingHistoryService historyService,
                        com.noncore.assessment.config.AiConfigProperties aiConfigProperties,
                        BehaviorEventRecorder behaviorEventRecorder) {
        this(aiService, userService, conversationService, memoryService, quotaService, voicePracticeService,
                modelRegistry, fileStorageService, documentTextExtractor, historyService, aiConfigProperties,
                behaviorEventRecorder, new AiModelCallLimiter(aiConfigProperties));
    }

    @org.springframework.beans.factory.annotation.Autowired
    public AiController(AiService aiService, UserService userService,
                        AiConversationService conversationService,
                        AiMemoryService memoryService,
                        AiQuotaService quotaService,
                        AiVoicePracticeService voicePracticeService,
                        AiModelRegistryService modelRegistry,
                        FileStorageService fileStorageService,
                        DocumentTextExtractor documentTextExtractor,
                        com.noncore.assessment.service.AiGradingHistoryService historyService,
                        com.noncore.assessment.config.AiConfigProperties aiConfigProperties,
                        BehaviorEventRecorder behaviorEventRecorder,
                        AiModelCallLimiter gradingCalls) {
        super(userService);
        this.aiService = aiService;
        this.conversationService = conversationService;
        this.memoryService = memoryService;
        this.quotaService = quotaService;
        this.voicePracticeService = voicePracticeService;
        this.modelRegistry = modelRegistry;
        this.fileStorageService = fileStorageService;
        this.documentTextExtractor = documentTextExtractor;
        this.historyService = historyService;
        this.aiConfigProperties = aiConfigProperties;
        var limits = aiConfigProperties == null ? new com.noncore.assessment.config.AiConfigProperties() : aiConfigProperties;
        this.chatStreams = new AiStreamPool("chat", limits.getChatStreamLimit());
        this.gradingCalls = gradingCalls;
        this.behaviorEventRecorder = behaviorEventRecorder;
    }

    private final com.noncore.assessment.service.AiGradingHistoryService historyService;

    private final AiStreamPool chatStreams;
    private final AiModelCallLimiter gradingCalls;

    @jakarta.annotation.PreDestroy
    void stopStreams() {
        chatStreams.close();
    }

    @ExceptionHandler(AiStreamPool.Busy.class)
    public ResponseEntity<ApiResponse<Void>> busyStream() {
        return ResponseEntity.status(503).contentType(MediaType.APPLICATION_JSON).header("Retry-After", "15")
                .body(ApiResponse.error(503, "当前 AI 请求较多，请稍后重试。"));
    }

    private static final int GRADING_FILE_TEXT_MAX_CHARS = 12000;

    @PostMapping("/chat")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "AI聊天", description = "基于课程与学生上下文的AI聊天（非流式）")
    public ResponseEntity<ApiResponse<AiChatResponse>> chat(@Valid @RequestBody AiChatRequest request) {
        if (request.getStudentIds() != null && request.getStudentIds().size() > 5) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "最多选择 5 名学生");
        }
        Long userId = getCurrentUserId();
        String targetModel = resolveModel(request, userId);
        enforceAssistantModelVisibility(request, targetModel);

        enforceStudentAiChatQuota(userId, targetModel, false);
        // 确定会话
        Long convId = request.getConversationId();
        if (convId == null) {
            String title = null;
            if (request.getMessages() != null && !request.getMessages().isEmpty()) {
                var last = request.getMessages().get(request.getMessages().size() - 1);
                if (last != null && last.getContent() != null) {
                    String c = last.getContent().trim();
                    title = c.length() > 20 ? c.substring(0, 20) : c;
                }
            }
            var created = conversationService.createConversation(userId, title, targetModel, request.getProvider());
            convId = created.getId();
        } else {
            // 校验会话归属
            conversationService.getConversation(userId, convId);
        }

        if (request.getMessages() != null && !request.getMessages().isEmpty()) {
            var last = request.getMessages().get(request.getMessages().size() - 1);
            if (last != null && last.getContent() != null) {
                // 关键：判定“首次提问/追问”不能依赖 request.conversationId（前端通常总会携带 conversationId）
                long msgCountBefore = 0;
                try {
                    msgCountBefore = conversationService.countMessages(userId, convId);
                } catch (Exception ignored) { }
                var m = conversationService.appendMessage(userId, convId, last.getRole(), last.getContent(), request.getAttachmentFileIds());
                // 行为记录：AI 提问/追问（仅记录事实，不评价，不算分）
                try {
                    if (hasRole("STUDENT") && "user".equalsIgnoreCase(last.getRole())) {
                        boolean isFirstTurn = msgCountBefore <= 0;
                        java.util.Map<String, Object> meta = new java.util.HashMap<>();
                        meta.put("messageId", m != null ? m.getId() : null);
                        meta.put("provider", request.getProvider());
                        meta.put("model", request.getModel());
                        behaviorEventRecorder.record(
                                userId,
                                request.getCourseId(),
                                isFirstTurn ? BehaviorEventType.AI_QUESTION : BehaviorEventType.AI_FOLLOW_UP,
                                "ai_conversation",
                                convId,
                                meta
                        );
                    }
                } catch (Exception ignored) {}
            }
        }

        // 生成答案
        String answer = aiService.generateAnswer(request, userId);

        if (answer == null || answer.trim().isEmpty()) {
            // 保护：无有效文本不写入 assistant 消息，也不计入配额统计（按 assistant 消息计次）
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "大模型未返回有效文本，请稍后重试");
        }

        // 记录助手消息
        var assistant = conversationService.appendMessage(userId, convId, "assistant", answer, null);

        return ResponseEntity.ok(ApiResponse.success(new AiChatResponse(answer, convId, assistant.getId())));
    }

    /**
     * AI 聊天（SSE 流式）：后端调用 LLM 后通过 SSE 分句推送，前端逐句渲染打字机效果。
     *
     * 事件约定：
     * meta  -> { conversationId, model }
     * token -> { text }
     * done  -> { messageId, fullText }
     * error -> { message }
     */
    @PostMapping(value = "/chat/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "AI 聊天（SSE 流式）", description = "与 /chat 相同逻辑，通过 SSE 推送回答")
    public SseEmitter chatStream(@Valid @RequestBody AiChatRequest request) {
        if (request.getStudentIds() != null && request.getStudentIds().size() > 5) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "最多选择 5 名学生");
        }
        Long userId = getCurrentUserId();
        String targetModel = resolveModel(request, userId);
        enforceAssistantModelVisibility(request, targetModel);

        return chatStreams.open(() -> {
            Long fConvId = prepareChatStream(request, userId, targetModel);
            return (emitter, aborted) -> sendChatStream(request, userId, fConvId, targetModel, emitter, aborted);
        });
    }

    private Long prepareChatStream(AiChatRequest request, Long userId, String targetModel) {
        enforceStudentAiChatQuota(userId, targetModel, true);

        Long convId = request.getConversationId();
        if (convId == null) {
            String title = null;
            if (request.getMessages() != null && !request.getMessages().isEmpty()) {
                var last = request.getMessages().get(request.getMessages().size() - 1);
                if (last != null && last.getContent() != null) {
                    String c = last.getContent().trim();
                    title = c.length() > 20 ? c.substring(0, 20) : c;
                }
            }
            var created = conversationService.createConversation(userId, title, targetModel, request.getProvider());
            convId = created.getId();
        } else {
            conversationService.getConversation(userId, convId);
        }

        if (request.getMessages() != null && !request.getMessages().isEmpty()) {
            var last = request.getMessages().get(request.getMessages().size() - 1);
            if (last != null && last.getContent() != null) {
                long msgCountBefore = 0;
                try { msgCountBefore = conversationService.countMessages(userId, convId); } catch (Exception ignored) {}
                var m = conversationService.appendMessage(userId, convId, last.getRole(), last.getContent(), request.getAttachmentFileIds());
                try {
                    if (hasRole("STUDENT") && "user".equalsIgnoreCase(last.getRole())) {
                        boolean isFirstTurn = msgCountBefore <= 0;
                        java.util.Map<String, Object> meta = new java.util.HashMap<>();
                        meta.put("messageId", m != null ? m.getId() : null);
                        behaviorEventRecorder.record(userId, request.getCourseId(),
                                isFirstTurn ? BehaviorEventType.AI_QUESTION : BehaviorEventType.AI_FOLLOW_UP,
                                "ai_conversation", convId, meta);
                    }
                } catch (Exception ignored) {}
            }
        }
        return convId;
    }

    private void sendChatStream(AiChatRequest request, Long userId, Long fConvId, String fModel,
                                SseEmitter emitter, AtomicBoolean aborted) {
        try {
            emitter.send(SseEmitter.event().name("meta").data(java.util.Map.of(
                    "conversationId", fConvId, "model", fModel != null ? fModel : "")));

            String answer = aiService.generateAnswer(request, userId);

            if (answer == null || answer.trim().isEmpty()) {
                emitter.send(SseEmitter.event().name("error").data(java.util.Map.of("message", "大模型未返回有效文本")));
                emitter.complete();
                return;
            }

            // 分句推送（不做 sleep，让前端控制打字机节奏）
            String[] paragraphs = answer.split("(?<=\\n)");
            for (String para : paragraphs) {
                if (aborted.get()) break;
                String[] sentences = para.split("(?<=[。！？；.!?;\\n])");
                for (String s : sentences) {
                    if (aborted.get()) break;
                    if (s.isEmpty()) continue;
                    emitter.send(SseEmitter.event().name("token").data(java.util.Map.of("text", s)));
                }
            }

            if (aborted.get()) return;
            var assistantMsg = conversationService.appendMessage(userId, fConvId, "assistant", answer, null);
            emitter.send(SseEmitter.event().name("done").data(java.util.Map.of(
                    "messageId", assistantMsg != null ? assistantMsg.getId() : 0, "fullText", answer)));
            emitter.complete();
        } catch (Exception e) {
            try { emitter.send(SseEmitter.event().name("error").data(java.util.Map.of("message", "AI 请求未完成，请稍后重试。"))); } catch (Exception ignored) {}
            try { emitter.complete(); } catch (Exception ignored) {}
        }
    }

    /**
     * 口语训练：将一次“用户转写/音频 + AI 回复文本/音频”写入 AI 会话消息中。
     * <p>
     * 说明：音频文件需先通过 /files/upload 上传，获得 fileId 后再绑定到本接口。
     */
    @PostMapping("/voice/turns")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "口语训练回合入库", description = "将语音训练的一次回合（转写+音频附件）写入独立的语音记录（不写入 AI 聊天会话）")
    public ResponseEntity<ApiResponse<AiVoiceTurnResponse>> saveVoiceTurn(@Valid @RequestBody AiVoiceTurnRequest req) {
        Long userId = getCurrentUserId();
        Long sessionId = req.getSessionId();
        if (sessionId == null) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "sessionId 不能为空");
        }
        if (hasRole("STUDENT")) {
            java.time.LocalDateTime startOfWeek = startOfCurrentWeek();
            long used = voicePracticeService.countTurnsByUserSince(userId, startOfWeek);
            int bonus = 0;
            try { bonus = Math.max(0, quotaService.getVoiceChatBonusWeekly(userId)); } catch (Exception ignored) {}
            int limit = AiQuotaService.BASE_VOICE_WEEKLY_LIMIT + bonus;
            if (used >= limit) {
                throw new BusinessException(ErrorCode.PERMISSION_DENIED, "本周口语训练调用次数已达上限（" + limit + "次），请下周再试");
            }
        }
        AiVoiceTurn turn = voicePracticeService.appendTurn(
                userId,
                sessionId,
                modelRegistry.normalizeVoiceModel(req.getModel(), null),
                req.getUserTranscript(),
                req.getAssistantText(),
                req.getUserAudioFileId(),
                req.getAssistantAudioFileId(),
                req.getLocale(),
                req.getScenario()
        );

        // 行为记录：口语训练回合（仅记录事实，不评价，不算分）
        try {
            if (hasRole("STUDENT")) {
                java.util.Map<String, Object> meta = new java.util.HashMap<>();
                meta.put("sessionId", sessionId);
                meta.put("turnId", turn != null ? turn.getId() : null);
                meta.put("model", req.getModel());
                meta.put("locale", req.getLocale());
                meta.put("scenario", req.getScenario());
                meta.put("hasUserAudio", req.getUserAudioFileId() != null);
                meta.put("hasAssistantAudio", req.getAssistantAudioFileId() != null);
                String ut = req.getUserTranscript() == null ? "" : req.getUserTranscript().trim();
                String at = req.getAssistantText() == null ? "" : req.getAssistantText().trim();
                meta.put("userTranscriptChars", ut.length());
                meta.put("assistantTextChars", at.length());
                behaviorEventRecorder.record(
                        userId,
                        null, // 按约定：语音证据不绑定 courseId（全局学习行为）
                        BehaviorEventType.VOICE_PRACTICE_TURN,
                        "ai_voice_session",
                        sessionId,
                        meta
                );
            }
        } catch (Exception ignored) { }

        AiVoiceTurnResponse resp = new AiVoiceTurnResponse(sessionId, sessionId, turn != null ? turn.getId() : null);
        return ResponseEntity.ok(ApiResponse.success(resp));
    }

    private String resolveModel(AiChatRequest request, Long userId) {
        String defaultModel = modelRegistry.defaultAssistantModel();
        if (request.getConversationId() != null) {
            try {
                AiConversation conv = conversationService.getConversation(userId, request.getConversationId());
                if (conv != null) {
                    return conversationService.normalizeModel(conv.getModel());
                }
            } catch (Exception ignored) { }
        }
        String requested = request.getModel();
        if (requested == null || requested.isBlank()) return defaultModel;
        return conversationService.normalizeModel(requested);
    }

    private void enforceAssistantModelVisibility(AiChatRequest request, String targetModel) {
        if (hasRole("ADMIN")) return;
        // 已有会话保留原模型，避免管理员后续隐藏模型导致历史对话中断。
        if (request != null && request.getConversationId() != null) return;
        String audience = hasRole("TEACHER") ? AiModelRegistryService.AUDIENCE_TEACHER : AiModelRegistryService.AUDIENCE_STUDENT;
        if (!modelRegistry.isVisibleFor(targetModel, AiModelRegistryService.SURFACE_ASSISTANT, audience)) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED, "当前端侧未开放该 AI 模型");
        }
    }

    private java.time.LocalDateTime startOfCurrentWeek() {
        java.time.LocalDate today = java.time.LocalDate.now();
        java.time.LocalDate monday = today.with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY));
        return monday.atStartOfDay();
    }

    private void enforceStudentAiChatQuota(Long userId, String targetModel, boolean streamMode) {
        if (!hasRole("STUDENT")) return;
        String model = targetModel == null ? "" : targetModel;
        java.time.LocalDateTime startOfWeek = startOfCurrentWeek();
        int bonus = 0;
        try { bonus = Math.max(0, quotaService.getAiChatBonusWeekly(userId)); } catch (Exception ignored) {}
        if (model.startsWith("google/")) {
            long used = conversationService.countAssistantMessagesByModelSince(userId, "google/gemini", startOfWeek);
            int limit = AiQuotaService.BASE_GEMINI_WEEKLY_LIMIT + bonus;
            if (used >= limit) {
                String msg = streamMode
                        ? ("本周 Gemini 使用次数已达上限（" + limit + "次）")
                        : ("本周 Gemini 使用次数已达上限（" + limit + "次），请切换其它模型或下周再试");
                throw new BusinessException(ErrorCode.PERMISSION_DENIED, msg);
            }
            return;
        }
        if (model.startsWith("glm-")) {
            long used = conversationService.countAssistantMessagesByModelSince(userId, "glm-", startOfWeek);
            int limit = AiQuotaService.BASE_GLM_WEEKLY_LIMIT + bonus;
            if (used >= limit) {
                String msg = streamMode
                        ? ("本周 GLM 使用次数已达上限（" + limit + "次）")
                        : ("本周 GLM 使用次数已达上限（" + limit + "次），请下周再试");
                throw new BusinessException(ErrorCode.PERMISSION_DENIED, msg);
            }
            return;
        }
        if (model.startsWith("volc/doubao-")) {
            int doubaoBonus = 0;
            try { doubaoBonus = Math.max(0, quotaService.getDoubaoChatBonusWeekly(userId)); } catch (Exception ignored) {}
            long used = conversationService.countAssistantMessagesByModelSince(userId, "volc/doubao-", startOfWeek);
            int limit = AiQuotaService.BASE_DOUBAO_WEEKLY_LIMIT + doubaoBonus;
            if (used >= limit) {
                String msg = streamMode
                        ? ("本周豆包使用次数已达上限（" + limit + "次）")
                        : ("本周豆包使用次数已达上限（" + limit + "次），请下周再试");
                throw new BusinessException(ErrorCode.PERMISSION_DENIED, msg);
            }
        }
    }

    @PostMapping("/grade/files")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改（按文件ID批量）", description = "从文件存储读取文本（支持 docx/pdf/txt），使用作文批改 Prompt，可选 JSON-only 输出")
    public ResponseEntity<ApiResponse<java.util.Map<String, Object>>> gradeByFiles(@RequestBody java.util.Map<String, Object> body) {
        return gradingCalls.call(() -> gradeByFilesWithCapacity(body));
    }

    private ResponseEntity<ApiResponse<java.util.Map<String, Object>>> gradeByFilesWithCapacity(java.util.Map<String, Object> body) {
        Long userId = getCurrentUserId();
        java.util.List<Integer> ids = (java.util.List<Integer>) body.getOrDefault("fileIds", java.util.List.of());
        java.util.List<Long> fileIds = ids.stream().map(Integer::longValue).toList();
        String model = modelRegistry.requireTeacherGradingModel((String) body.get("model"));
        // 批改场景：默认强制 JSON-only
        if (Boolean.FALSE.equals(body.get("jsonOnly")) || Boolean.FALSE.equals(body.get("useGradingPrompt"))) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "文件批改必须使用评分量规与 JSON 格式");
        }
        if (body.get("thinking") != null && !(body.get("thinking") instanceof Boolean)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "thinking 必须为布尔值");
        }
        int samplesRequested = toInt(body.get("samples"), 1);
        if (samplesRequested < 1) samplesRequested = 1;
        if (samplesRequested > 3) samplesRequested = 3;
        double diffThreshold = toDouble(body.get("diffThreshold"), 0.8);
        if (diffThreshold < 0) diffThreshold = 0;
        if (diffThreshold > 5) diffThreshold = 5;

        java.util.List<java.util.Map<String, Object>> results = new java.util.ArrayList<>();
        for (Long fid : fileIds) {
            try {
                var info = fileStorageService.getFileInfo(fid);
                String fileName = info != null ? (info.getOriginalName() != null ? info.getOriginalName() : info.getStoredName()) : ("#" + fid);
                byte[] bytes = fileStorageService.downloadFile(fid, userId);
                String text = documentTextExtractor.extractText(new java.io.ByteArrayInputStream(bytes), fileName, info != null ? info.getMimeType() : null);
                if (text == null || text.trim().isEmpty()) {
                    throw new IllegalArgumentException("无法从文件中提取可批改文本，请上传可复制文本的 PDF/DOCX/TXT，或改用文本内容批改");
                }
                text = trimGradingInputText(text, fileName);
                // 组装请求（使用 setter 而非全参构造）
                var req = new com.noncore.assessment.dto.request.AiChatRequest();
                req.setMessages(java.util.List.of(new com.noncore.assessment.dto.request.AiChatRequest.Message("user", text)));
                req.setModel(model);
                req.setThinking((Boolean) body.get("thinking"));
                var parsed = gradeSamples(req, userId, samplesRequested, diffThreshold, null);
                String respText = com.noncore.assessment.util.Jsons.toJson(parsed);
                double finalScore = AiGradingNormalizer.extractFinalScore05(parsed);
                var rec = new com.noncore.assessment.entity.AiGradingHistory();
                rec.setTeacherId(userId);
                rec.setFileId(fid);
                rec.setFileName(fileName);
                rec.setModel(model);
                rec.setFinalScore(finalScore);
                rec.setRawJson(respText);
                rec.setCreatedAt(java.time.LocalDateTime.now());
                historyService.save(rec);
                java.util.Map<String, Object> row = new java.util.HashMap<>();
                row.put("fileId", fid);
                row.put("fileName", fileName);
                row.put("result", parsed);
                row.put("historyId", rec.getId());
                results.add(row);
            } catch (Exception e) {
                String fileNameFallback = null;
                try {
                    var info = fileStorageService.getFileInfo(fid);
                    fileNameFallback = info != null ? (info.getOriginalName() != null ? info.getOriginalName() : info.getStoredName()) : ("#" + fid);
                } catch (Exception ignored) {}
                results.add(java.util.Map.of(
                        "fileId", fid,
                        "fileName", fileNameFallback != null ? fileNameFallback : String.valueOf(fid),
                        "error", "文件批改失败，请核对文件内容和格式后重试"
                ));
            }
        }
        return ResponseEntity.ok(ApiResponse.success(java.util.Map.of("results", results)));
    }

    @PostMapping("/grade/essay")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改单篇作文（强制 JSON 输出）")
    public ResponseEntity<ApiResponse<java.util.Map<String, Object>>> gradeEssay(@Valid @RequestBody AiChatRequest request) {
        return gradingCalls.call(() -> gradeEssayWithCapacity(request));
    }

    private ResponseEntity<ApiResponse<java.util.Map<String, Object>>> gradeEssayWithCapacity(AiChatRequest request) {
        Long userId = getCurrentUserId();
        // 稳定化参数：默认保持旧行为（samples=1）
        int samplesRequested = request.getSamples() == null ? 1 : request.getSamples();
        if (samplesRequested < 1) samplesRequested = 1;
        if (samplesRequested > 3) samplesRequested = 3;
        double diffThreshold = request.getDiffThreshold() == null ? 0.8 : request.getDiffThreshold();
        if (diffThreshold < 0) diffThreshold = 0;
        if (diffThreshold > 5) diffThreshold = 5;

        // 强制 JSON-only（与接口语义一致）
        request.setJsonOnly(Boolean.TRUE);
        request.setModel(modelRegistry.requireTeacherGradingModel(request.getModel()));

        String json = "";
        java.util.Map<String, Object> parsed;
        try {
            parsed = gradeSamples(request, userId, samplesRequested, diffThreshold, null);
            json = com.noncore.assessment.util.Jsons.toJson(parsed);
            // 写入 AI 批改历史（essay 无文件ID）
            try {
                Double finalScore = null;
                finalScore = AiGradingNormalizer.extractFinalScore05(parsed);
                var rec = new com.noncore.assessment.entity.AiGradingHistory();
                rec.setTeacherId(userId);
                rec.setFileId(null);
                rec.setFileName(null);
                rec.setModel(request.getModel());
                rec.setFinalScore(finalScore);
                rec.setRawJson(json);
                rec.setCreatedAt(java.time.LocalDateTime.now());
                historyService.save(rec);
                java.util.Map<String,Object> out = new java.util.HashMap<>(parsed);
                out.put("historyId", rec.getId());
                return ResponseEntity.ok(ApiResponse.success(out));
            } catch (Exception ignore) {
                return ResponseEntity.ok(ApiResponse.success(parsed));
            }
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.badRequest().body(ApiResponse.error(
                    400,
                    "未收到完整、可评分的报告，请核对原文后重试。", java.util.Map.of()
            ));
        }
    }

    /**
     * AI 批改单篇作文（SSE 流式：逐次取样）。
     * <p>
     * 用于解决稳定化算法（多次取样）导致的“前端等待超时”问题：
     * 后端每完成一次 run 就通过 SSE 推送该次分数，让前端弹窗逐次展示；最后推送聚合后的最终结果，并仅落库 1 条历史记录。
     * <p>
     * 事件约定：\n
     * - event: meta -> { samplesRequested, diffThreshold }\n
     * - event: run -> { index, ok, finalScore05?, error? }\n
     * - event: diff -> { s1, s2, diff12, threshold, triggeredThird }\n
     * - event: final -> { result: <mergedNormalized>, historyId }\n
     * - event: error -> { message }\n
     */
    @PostMapping(value = "/grade/essay/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改单篇作文（SSE 流式：逐次取样）")
    public SseEmitter gradeEssayStream(@Valid @RequestBody AiChatRequest request) {
        Long userId = getCurrentUserId();

        // 稳定化参数：允许 1~3；默认沿用旧行为（samples=1）
        int samplesRequested = request.getSamples() == null ? 1 : request.getSamples();
        if (samplesRequested < 1) samplesRequested = 1;
        if (samplesRequested > 3) samplesRequested = 3;
        int req = Math.max(1, Math.min(samplesRequested, 3));

        double diffThreshold = request.getDiffThreshold() == null ? 0.8 : request.getDiffThreshold();
        if (diffThreshold < 0) diffThreshold = 0;
        if (diffThreshold > 5) diffThreshold = 5;

        // Java lambda 要求捕获变量为 final/有效 final：将可能被修正过的局部变量固化为 final 副本
        final int reqFinal = req;
        final double diffThresholdFinal = diffThreshold;

        // 强制 JSON-only（与批改接口语义一致）
        request.setJsonOnly(Boolean.TRUE);
        request.setModel(modelRegistry.requireTeacherGradingModel(request.getModel()));

        return gradingCalls.open(() -> (emitter, done) -> {
            try {
                // meta
                emitter.send(SseEmitter.event().name("meta").data(java.util.Map.of(
                        "samplesRequested", reqFinal,
                        "diffThreshold", diffThresholdFinal
                )));

                var merged = gradeSamples(request, userId, reqFinal, diffThresholdFinal, (event, data) -> {
                    if (done.get()) throw new IllegalStateException("Stream closed");
                    try {
                        emitter.send(SseEmitter.event().name(event).data(data));
                    } catch (java.io.IOException failure) {
                        throw new java.io.UncheckedIOException(failure);
                    }
                });

                if (done.get()) return;
                // 仅最终落库历史（避免 run1/run2 也落库导致历史污染）
                String rawJson = com.noncore.assessment.util.Jsons.toJson(merged);
                Double finalScore = null;
                try { finalScore = AiGradingNormalizer.extractFinalScore05(merged); } catch (Exception ignored) {}
                Long historyId = null;
                try {
                    var rec = new com.noncore.assessment.entity.AiGradingHistory();
                    rec.setTeacherId(userId);
                    rec.setFileId(null);
                    rec.setFileName(null);
                    rec.setModel(request.getModel());
                    rec.setFinalScore(finalScore);
                    rec.setRawJson(rawJson);
                    rec.setCreatedAt(java.time.LocalDateTime.now());
                    historyService.save(rec);
                    historyId = rec.getId();
                } catch (Exception ignored) {}

                java.util.Map<String, Object> out = new java.util.HashMap<>(merged);
                if (historyId != null) out.put("historyId", historyId);

                java.util.Map<String, Object> event = new java.util.HashMap<>();
                event.put("result", out);
                if (historyId != null) event.put("historyId", historyId);
                emitter.send(SseEmitter.event().name("final").data(event));
                emitter.complete();
            } catch (Exception e) {
                try {
                    emitter.send(SseEmitter.event().name("error").data(java.util.Map.of(
                            "message", "未收到完整、可评分的报告，请核对原文后重试。"
                    )));
                } catch (Exception ignored) {}
                try { emitter.complete(); } catch (Exception ignored) {}
            }
        });
    }

    // All grading endpoints use the same sampling, validation and review metadata.
    java.util.Map<String, Object> gradeSamples(AiChatRequest request, Long userId,
            int requested, double threshold,
            java.util.function.BiConsumer<String, java.util.Map<String, Object>> progress) {
        if (request.getMessages() == null || request.getMessages().isEmpty()) {
            throw new IllegalArgumentException("Missing grading input");
        }
        String source = request.getMessages().stream()
                .filter(m -> "user".equals(m.getRole()) && m.getContent() != null)
                .reduce((first, last) -> last).map(AiChatRequest.Message::getContent).orElse("");
        int marker = source.lastIndexOf("\n\n[系统提示：文件 ");
        boolean truncated = marker >= 0 && source.endsWith("不要因为截断而等待更多文本。]");
        if (truncated) source = source.substring(0, marker);
        if (!Double.isFinite(threshold)) threshold = 0.8;
        var runs = new java.util.ArrayList<java.util.Map<String, Object>>();
        var indices = new java.util.ArrayList<Integer>();
        var usage = new GradingUsage(GradingModel.require(request.getModel()), !Boolean.FALSE.equals(request.getThinking()));
        int attempts = Math.min(2, requested);
        for (int index = 1; index <= attempts; index++) {
            if (Thread.currentThread().isInterrupted()) throw new java.util.concurrent.CancellationException();
            var event = new java.util.HashMap<String, Object>();
            event.put("index", index);
            try {
                String json = aiService.gradeWriting(request, usage);
                var report = normalizeRenderableGrading(com.noncore.assessment.util.Jsons.parseObject(json));
                if (progress != null) {
                    event.putAll(AiGradingEnsembler.sample(index, report, source));
                    event.put("finalScore05", event.get("finalScore"));
                }
                event.put("ok", true);
                runs.add(report);
                indices.add(index);
            } catch (RuntimeException failure) {
                if (runs.isEmpty() && !(failure instanceof IllegalArgumentException)) throw failure;
                event.put("ok", false);
                event.put("error", failure instanceof IllegalArgumentException ? "INVALID_JSON" : "UPSTREAM_ERROR");
                event.put("message", "未收到完整、可评分的报告");
            }
            if (progress != null) progress.accept("run", event);
            if (index == 2 && runs.size() == 2) {
                double first = AiGradingNormalizer.extractFinalScore05(runs.get(0));
                double second = AiGradingNormalizer.extractFinalScore05(runs.get(1));
                boolean third = AiGradingEnsembler.exceedsThreshold(first, second, threshold);
                if (third) attempts = 3;
                if (progress != null) progress.accept("diff", java.util.Map.of(
                        "s1", first, "s2", second, "diff12", Math.round(Math.abs(first - second) * 10) / 10.0,
                        "threshold", threshold, "triggeredThird", third));
            }
        }
        if (runs.isEmpty()) throw new IllegalArgumentException("No valid grading sample");
        var result = AiGradingEnsembler.ensemble(runs, requested, threshold, source, indices, attempts, truncated);
        if (!AiGradingNormalizer.isRenderable(result)) throw new IllegalArgumentException("No comparable scores");
        result.put("usage", usage.summary(attempts));
        return result;
    }

    private int toInt(Object v, int def) {
        if (v == null) return def;
        try {
            if (v instanceof Number n) return n.intValue();
            return Integer.parseInt(String.valueOf(v));
        } catch (Exception ignored) {
            return def;
        }
    }

    private double toDouble(Object v, double def) {
        if (v == null) return def;
        try {
            if (v instanceof Number n) return n.doubleValue();
            return Double.parseDouble(String.valueOf(v));
        } catch (Exception ignored) {
            return def;
        }
    }

    private java.util.Map<String, Object> normalizeRenderableGrading(java.util.Map<String, Object> raw) {
        java.util.Map<String, Object> normalized = AiGradingNormalizer.normalize(raw);
        if (!AiGradingNormalizer.isRenderable(normalized)) {
            throw new IllegalArgumentException("Invalid grading JSON shape returned by model");
        }
        return normalized;
    }

    private String trimGradingInputText(String text, String fileName) {
        if (text == null) return "";
        String normalized = text.replace("\u0000", " ")
                .replaceAll("\\r\\n?", "\n")
                .replaceAll("\\n{4,}", "\n\n\n")
                .trim();
        if (normalized.length() <= GRADING_FILE_TEXT_MAX_CHARS) {
            return normalized;
        }
        String head = normalized.substring(0, Math.min(normalized.length(), GRADING_FILE_TEXT_MAX_CHARS));
        return head + "\n\n[系统提示：文件 " + (fileName == null ? "" : fileName)
                + " 的可提取文本较长，本次已截取前 " + GRADING_FILE_TEXT_MAX_CHARS
                + " 个字符用于 AI 批改。请基于以上内容完成报告，不要因为截断而等待更多文本。]";
    }

    @PostMapping("/grade/essay/batch")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批量批改作文（强制 JSON 输出）")
    public ResponseEntity<ApiResponse<java.util.List<java.util.Map<String, Object>>>> gradeEssayBatch(@Valid @RequestBody java.util.List<AiChatRequest> requests) {
        return gradingCalls.call(() -> gradeEssayBatchWithCapacity(requests));
    }

    private ResponseEntity<ApiResponse<java.util.List<java.util.Map<String, Object>>>> gradeEssayBatchWithCapacity(java.util.List<AiChatRequest> requests) {
        Long userId = getCurrentUserId();
        java.util.List<java.util.Map<String, Object>> results = new java.util.ArrayList<>();
        for (AiChatRequest req : requests) {
            // 稳定化参数：默认保持旧行为（samples=1）
            int samplesRequested = req.getSamples() == null ? 1 : req.getSamples();
            if (samplesRequested < 1) samplesRequested = 1;
            if (samplesRequested > 3) samplesRequested = 3;
            double diffThreshold = req.getDiffThreshold() == null ? 0.8 : req.getDiffThreshold();
            if (diffThreshold < 0) diffThreshold = 0;
            if (diffThreshold > 5) diffThreshold = 5;

            req.setJsonOnly(Boolean.TRUE);
            req.setModel(modelRegistry.requireTeacherGradingModel(req.getModel()));

            String json = "";
            java.util.Map<String, Object> parsed;
            try {
                parsed = gradeSamples(req, userId, samplesRequested, diffThreshold, null);
                json = com.noncore.assessment.util.Jsons.toJson(parsed);
                results.add(parsed);
                // history
                Double finalScore = null;
                try {
                    finalScore = AiGradingNormalizer.extractFinalScore05(parsed);
                } catch (Exception ignored) {}
                var rec = new com.noncore.assessment.entity.AiGradingHistory();
                rec.setTeacherId(userId);
                rec.setFileId(null);
                rec.setFileName(null);
                rec.setModel(req.getModel());
                rec.setFinalScore(finalScore);
                rec.setRawJson(json);
                rec.setCreatedAt(java.time.LocalDateTime.now());
                historyService.save(rec);
            } catch (IllegalArgumentException ex) {
                results.add(java.util.Map.of(
                        "error", "INVALID_JSON",
                        "message", "未收到完整、可评分的报告"
                ));
            }
        }
        return ResponseEntity.ok(ApiResponse.success(results));
    }

    @GetMapping("/grade/history")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改历史-分页")
    public ResponseEntity<ApiResponse<com.noncore.assessment.util.PageResult<com.noncore.assessment.entity.AiGradingHistory>>> history(
            @RequestParam(required = false) String q,
            @RequestParam(defaultValue = "1") Integer page,
            @RequestParam(defaultValue = "20") Integer size) {
        var res = historyService.list(getCurrentUserId(), q, page, size);
        return ResponseEntity.ok(ApiResponse.success(res));
    }

    @GetMapping("/grade/history/{id}")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改历史-详情")
    public ResponseEntity<ApiResponse<com.noncore.assessment.entity.AiGradingHistory>> historyDetail(@PathVariable Long id) {
        var rec = historyService.get(getCurrentUserId(), id);
        return ResponseEntity.ok(ApiResponse.success(rec));
    }

    @DeleteMapping("/grade/history/{id}")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改历史-删除")
    public ResponseEntity<ApiResponse<Void>> deleteHistory(@PathVariable Long id) {
        historyService.delete(getCurrentUserId(), id);
        return ResponseEntity.ok(ApiResponse.success());
    }

    // 兼容某些环境禁用 DELETE 的情况，提供 POST 兜底
    @PostMapping("/grade/history/{id}/delete")
    @PreAuthorize("hasRole('TEACHER')")
    @Operation(summary = "AI 批改历史-删除(POST 兼容)")
    public ResponseEntity<ApiResponse<Void>> deleteHistoryPost(@PathVariable Long id) {
        historyService.delete(getCurrentUserId(), id);
        return ResponseEntity.ok(ApiResponse.success());
    }

    // 会话管理
    @PostMapping("/conversations")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "新建会话")
    public ResponseEntity<ApiResponse<AiConversation>> createConversation(@RequestBody CreateConversationRequest req) {
        String model = conversationService.normalizeModel(req.getModel());
        if (!hasRole("ADMIN")) {
            String audience = hasRole("TEACHER") ? AiModelRegistryService.AUDIENCE_TEACHER : AiModelRegistryService.AUDIENCE_STUDENT;
            if (!modelRegistry.isVisibleFor(model, AiModelRegistryService.SURFACE_ASSISTANT, audience)) {
                throw new BusinessException(ErrorCode.PERMISSION_DENIED, "当前端侧未开放该 AI 模型");
            }
        }
        AiConversation c = conversationService.createConversation(getCurrentUserId(),
                req.getTitle(), model, req.getProvider());
        return ResponseEntity.ok(ApiResponse.success(c));
    }

    @GetMapping("/conversations")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "会话列表")
    public ResponseEntity<ApiResponse<PageResult<AiConversation>>> listConversations(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) Boolean pinned,
            @RequestParam(required = false) Boolean archived,
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false) Integer size) {
        PageResult<AiConversation> res = conversationService.listConversations(getCurrentUserId(), q, pinned, archived, page, size);
        return ResponseEntity.ok(ApiResponse.success(res));
    }

    @PutMapping("/conversations/{id}")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "更新会话")
    public ResponseEntity<ApiResponse<Void>> updateConversation(@PathVariable Long id, @RequestBody UpdateConversationRequest req) {
        if (req.getModel() != null && !req.getModel().isBlank()) {
            String model = conversationService.normalizeModel(req.getModel());
            if (!hasRole("ADMIN")) {
                String audience = hasRole("TEACHER") ? AiModelRegistryService.AUDIENCE_TEACHER : AiModelRegistryService.AUDIENCE_STUDENT;
                if (!modelRegistry.isVisibleFor(model, AiModelRegistryService.SURFACE_ASSISTANT, audience)) {
                    throw new BusinessException(ErrorCode.PERMISSION_DENIED, "当前端侧未开放该 AI 模型");
                }
            }
            conversationService.updateConversationModel(getCurrentUserId(), id, model);
        }
        conversationService.updateConversation(getCurrentUserId(), id, req.getTitle(), req.getPinned(), req.getArchived());
        return ResponseEntity.ok(ApiResponse.success());
    }

    @DeleteMapping("/conversations/{id}")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "删除会话")
    public ResponseEntity<ApiResponse<Void>> deleteConversation(@PathVariable Long id) {
        conversationService.deleteConversation(getCurrentUserId(), id);
        return ResponseEntity.ok(ApiResponse.success());
    }

    @GetMapping("/conversations/{id}/messages")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "会话消息列表（默认最多100条）")
    public ResponseEntity<ApiResponse<PageResult<AiMessage>>> listMessages(@PathVariable Long id,
                                                                          @RequestParam(required = false) Integer page,
                                                                          @RequestParam(required = false) Integer size) {
        PageResult<AiMessage> res = conversationService.listMessages(getCurrentUserId(), id, page, size);
        return ResponseEntity.ok(ApiResponse.success(res));
    }

    // 用户长期记忆
    @GetMapping("/memory")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "获取用户记忆")
    public ResponseEntity<ApiResponse<AiMemory>> getMemory() {
        return ResponseEntity.ok(ApiResponse.success(memoryService.getMemory(getCurrentUserId())));
    }

    @PutMapping("/memory")
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "更新用户记忆")
    public ResponseEntity<ApiResponse<AiMemory>> updateMemory(@RequestBody UpdateMemoryRequest req) {
        AiMemory m = memoryService.updateMemory(getCurrentUserId(), req.getEnabled(), req.getContent());
        return ResponseEntity.ok(ApiResponse.success(m));
    }
}
