package com.noncore.assessment.service;

import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.service.ai.GradingModel;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.Set;

/** Reconstructed from the model IDs, defaults, aliases and SQL schema in the repository. */
@Service
public class AiModelRegistryService {
    public static final String AUDIENCE_TEACHER = "teacher";
    public static final String AUDIENCE_STUDENT = "student";
    public static final String SURFACE_ASSISTANT = "assistant";
    public static final String SURFACE_VOICE = "voice";
    public static final String SURFACE_GRADING = "grading";

    private static final String LITE = "volc/doubao-seed-2.0-lite";
    private static final String MINI = "volc/doubao-seed-2.0-mini";
    private static final String PRO = "volc/doubao-seed-2.0-pro";
    private static final String VOLC_VOICE = "volc/voice-realtime";
    private static final String GOOGLE_TEXT_VOICE = "google/gemini-live-2.5-flash-preview";
    private static final String GOOGLE_AUDIO_VOICE = "google/gemini-2.5-flash-native-audio-preview-12-2025";
    private static final Set<String> CHAT_MODELS = Set.of(LITE, MINI, PRO,
            "google/gemini-2.5-pro", "google/gemini-2.5-flash", "google/gemini-2.5-flash-lite",
            "glm-4.5-air", "glm-4.6", "glm-4.6v");
    private static final Set<String> VOICE_MODELS = Set.of(VOLC_VOICE, GOOGLE_AUDIO_VOICE, GOOGLE_TEXT_VOICE);
    private static final Map<String, String> ALIASES = Map.of(
            "z-ai/glm-4.5-air", "glm-4.5-air",
            "z-ai/glm-4.5-air:free", "glm-4.5-air",
            "gemini-3-pro", "google/gemini-2.5-pro",
            "google/gemini-3-pro", "google/gemini-2.5-pro");

    private final AiConfigProperties configuration;
    private final JdbcTemplate jdbc;

    public AiModelRegistryService(AiConfigProperties configuration, JdbcTemplate jdbc) {
        this.configuration = configuration;
        this.jdbc = jdbc;
    }

    public String defaultAssistantModel() {
        return defaultFor(configuration.getDefaultModel(), CHAT_MODELS, LITE);
    }

    public String normalizeModel(String requested) {
        return defaultFor(requested, CHAT_MODELS, defaultAssistantModel());
    }

    public String normalizeGradingModel(String requested) {
        String id = requested == null || requested.isBlank() ? configuration.getGradingModel() : requested;
        return GradingModel.require(canonical(id)).id;
    }

    public String requireTeacherGradingModel(String requested) {
        String id = normalizeGradingModel(requested);
        if (!isVisibleFor(id, SURFACE_GRADING, AUDIENCE_TEACHER)) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED, "批改模型未启用或授权配置不可用");
        }
        return id;
    }

    public String normalizeVoiceModel(String requested, String mode) {
        return defaultFor(requested, VOICE_MODELS, defaultFor(configuration.getVoice().getDefaultModel(), VOICE_MODELS, VOLC_VOICE));
    }

    public boolean isVisibleFor(String model, String surface, String audience) {
        String id = canonical(model);
        if (!AUDIENCE_TEACHER.equals(audience) && !AUDIENCE_STUDENT.equals(audience)) return false;
        if (SURFACE_ASSISTANT.equals(surface)) {
            if (!CHAT_MODELS.contains(id)) return false;
        } else if (SURFACE_VOICE.equals(surface)) {
            if (!VOICE_MODELS.contains(id)) return false;
        } else if (SURFACE_GRADING.equals(surface)) {
            if (!AUDIENCE_TEACHER.equals(audience) || !GradingModel.IDS.contains(id)) return false;
        } else {
            return false;
        }

        try {
            return jdbc.query("select visible from ai_model_visibility where surface = ? and audience = ? and model_id = ?",
                    rs -> rs.next() && rs.getBoolean(1) && !rs.next(), surface, audience, id);
        } catch (DataAccessException ex) {
            // Missing or unavailable policy is not permission to send data upstream.
            return false;
        }
    }

    public boolean isGoogleModel(String model) { return canonical(model).startsWith("google/"); }
    public boolean isGlmModel(String model) { return canonical(model).startsWith("glm-"); }
    public boolean isVolcModel(String model) { return canonical(model).startsWith("volc/"); }

    public String resolveUpstreamModel(String model) {
        return switch (canonical(model)) {
            case LITE -> configuration.getModels().getDoubaoSeed20Lite();
            case MINI -> configuration.getModels().getDoubaoSeed20Mini();
            case PRO -> configuration.getModels().getDoubaoSeed20Pro();
            default -> model;
        };
    }

    Set<String> catalogModelIds(String surface) {
        return switch (surface) {
            case SURFACE_ASSISTANT -> CHAT_MODELS;
            case SURFACE_VOICE -> VOICE_MODELS;
            case SURFACE_GRADING -> GradingModel.IDS;
            default -> throw new IllegalArgumentException("Unsupported AI surface");
        };
    }

    String catalogConfiguredDefault(String surface) {
        return switch (surface) {
            case SURFACE_ASSISTANT -> defaultAssistantModel();
            case SURFACE_VOICE -> normalizeVoiceModel(null, null);
            case SURFACE_GRADING -> normalizeGradingModel(null);
            default -> throw new IllegalArgumentException("Unsupported AI surface");
        };
    }

    private static String defaultFor(String requested, Set<String> supported, String fallback) {
        String id = canonical(requested);
        return supported.contains(id) ? id : fallback;
    }

    private static String canonical(String model) {
        if (model == null) return "";
        String id = model.strip();
        id = ALIASES.getOrDefault(id, id);
        if (id.startsWith("models/gemini-")) id = id.substring("models/".length());
        return id.startsWith("gemini-") ? "google/" + id : id;
    }
}
