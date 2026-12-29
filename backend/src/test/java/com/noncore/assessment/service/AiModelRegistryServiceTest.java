package com.noncore.assessment.service;

import com.noncore.assessment.config.AiConfigProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.junit.jupiter.api.AfterEach;

import static org.junit.jupiter.api.Assertions.*;

class AiModelRegistryServiceTest {
    private AiConfigProperties config;
    private EmbeddedDatabase db;
    private JdbcTemplate jdbc;
    private AiModelRegistryService registry;

    @BeforeEach
    void setUp() {
        config = new AiConfigProperties();
        db = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        jdbc = new JdbcTemplate(db);
        registry = new AiModelRegistryService(config, jdbc);
    }

    @AfterEach
    void release() { db.shutdown(); }

    @Test
    void usesSeparateConfiguredDefaults() {
        assertEquals(config.getDefaultModel(), registry.normalizeModel(null));
        assertEquals(config.getGradingModel(), registry.normalizeGradingModel(null));
        assertEquals(config.getVoice().getDefaultModel(), registry.normalizeVoiceModel(null, "both"));
        config.setDefaultModel("glm-4.6");
        config.getVoice().setDefaultModel("gemini-live-2.5-flash-preview");
        assertEquals("glm-4.6", registry.defaultAssistantModel());
        assertEquals("google/gemini-live-2.5-flash-preview", registry.normalizeVoiceModel(null, "text"));
    }

    @Test
    void handlesKnownLegacyAliases() {
        assertEquals("google/gemini-2.5-pro", registry.normalizeModel(" gemini-3-pro "));
        assertEquals("glm-4.5-air", registry.normalizeModel("z-ai/glm-4.5-air:free"));
        assertTrue(registry.isGoogleModel("gemini-2.5-pro"));
        assertTrue(registry.isGlmModel("glm-4.6"));
    }

    @Test
    void mapsOnlyKnownDoubaoIdsToConfiguredUpstream() {
        config.getModels().setDoubaoSeed20Lite("test-upstream-lite");
        assertTrue(registry.isVolcModel("volc/doubao-seed-2.0-lite"));
        assertEquals("test-upstream-lite", registry.resolveUpstreamModel("volc/doubao-seed-2.0-lite"));
        assertEquals("google/gemini-2.5-pro", registry.resolveUpstreamModel("google/gemini-2.5-pro"));
    }

    @Test
    void visibilityKeepsAudienceAndSurfaceSeparate() {
        jdbc.execute("create table ai_model_visibility (surface varchar(32), audience varchar(32), model_id varchar(128), visible boolean)");
        jdbc.update("insert into ai_model_visibility values (?, ?, ?, ?)",
                "assistant", "teacher", "google/gemini-2.5-pro", true);
        jdbc.update("insert into ai_model_visibility values (?, ?, ?, ?)",
                "assistant", "student", "google/gemini-2.5-pro", false);
        assertTrue(registry.isVisibleFor("gemini-2.5-pro", "assistant", "teacher"));
        assertFalse(registry.isVisibleFor("gemini-2.5-pro", "assistant", "student"));
        assertFalse(registry.isVisibleFor("gemini-2.5-pro", "voice", "teacher"));
        assertFalse(registry.isVisibleFor("glm-4.6", "assistant", "teacher"));
    }

    @Test
    void missingPolicyDoesNotOpenModelAccess() {
        assertFalse(registry.isVisibleFor(config.getDefaultModel(), "assistant", "student"));
    }

    @Test
    void gradingUsesTheVisibleTeacherCatalogAndNeverSubstitutesAChatModel() {
        String id = "qwen/qwen3.7-plus";
        var error = com.noncore.assessment.exception.BusinessException.class;
        assertThrows(error, () -> registry.requireTeacherGradingModel(id));
        jdbc.execute("create table ai_model_visibility (surface varchar(32), audience varchar(32), model_id varchar(128), visible boolean, default_model boolean)");
        jdbc.update("insert into ai_model_visibility values ('grading','teacher',?,true,true)", id);
        var catalog = new AiModelCatalogReader(jdbc, registry).read("grading", "teacher");
        assertEquals(id, catalog.defaultModel());
        assertEquals("qwen", catalog.models().get(0).provider());
        assertTrue(catalog.models().get(0).capabilities().contains("thinking"));
        assertEquals(id, registry.requireTeacherGradingModel(id));
        assertFalse(registry.isVisibleFor(id, "assistant", "teacher"));
        assertFalse(registry.isVisibleFor(id, "grading", "student"));
        assertThrows(error, () -> registry.requireTeacherGradingModel("unknown"));
        assertThrows(error, () -> registry.requireTeacherGradingModel("volc/doubao-seed-2.1-pro"));
        jdbc.update("update ai_model_visibility set visible=false");
        assertThrows(error, () -> registry.requireTeacherGradingModel(id));
    }
}
