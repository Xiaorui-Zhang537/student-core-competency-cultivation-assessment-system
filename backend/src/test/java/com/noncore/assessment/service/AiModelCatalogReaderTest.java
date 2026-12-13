package com.noncore.assessment.service;

import com.noncore.assessment.config.AiConfigProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class AiModelCatalogReaderTest {
    private static final String LITE = "volc/doubao-seed-2.0-lite";
    private static final String PRO = "volc/doubao-seed-2.0-pro";
    private static final String VOICE = "volc/voice-realtime";
    private EmbeddedDatabase database;
    private JdbcTemplate jdbc;
    private AiModelCatalogReader reader;

    @BeforeEach
    void init() {
        database = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        jdbc = new JdbcTemplate(database);
        jdbc.execute("""
                CREATE TABLE ai_model_visibility (
                  surface VARCHAR(32), audience VARCHAR(32), model_id VARCHAR(128),
                  visible BOOLEAN NOT NULL, default_model BOOLEAN NOT NULL
                )
                """);
        reader = new AiModelCatalogReader(jdbc, new AiModelRegistryService(new AiConfigProperties(), jdbc));
    }

    @AfterEach
    void clean() { database.shutdown(); }

    @Test
    void separateCatalogsUseOnlyTheirOwnVisibilityRows() {
        row("assistant", "student", LITE, true, false);
        row("assistant", "teacher", PRO, true, true);
        row("voice", "student", VOICE, true, true);
        row("assistant", "student", "unsupported/model", true, true);
        assertEquals(List.of(LITE), ids(reader.read("assistant", "student")));
        assertEquals(List.of(PRO), ids(reader.read("assistant", "teacher")));
        assertEquals(List.of(VOICE), ids(reader.read("voice", "student")));
        assertTrue(reader.read("grading", "teacher").models().isEmpty());
    }

    @Test
    void onlyVisibleModelsCanBeSelectedAsDefault() {
        row("assistant", "student", LITE, true, false);
        row("assistant", "student", PRO, true, true);
        var catalog = reader.read("assistant", "student");
        assertEquals(PRO, catalog.defaultModel());
        assertTrue(catalog.showSelector());
        assertEquals(1, catalog.models().stream().filter(AiModelCatalogReader.Model::defaultModel).count());
        jdbc.update("UPDATE ai_model_visibility SET visible = FALSE WHERE model_id = ?", PRO);
        catalog = reader.read("assistant", "student");
        assertEquals(LITE, catalog.defaultModel());
        assertFalse(catalog.showSelector());
    }

    @Test
    void emptyAndUnavailableAreDifferent() {
        var empty = reader.read("voice", "student");
        assertEquals("", empty.defaultModel());
        assertTrue(empty.models().isEmpty());
        assertFalse(empty.showSelector());
        jdbc.execute("DROP TABLE ai_model_visibility");
        assertThrows(DataAccessException.class, () -> reader.read("voice", "student"));
    }

    @Test
    void adminReadShowsMissingRowsAsHiddenAndDoesNotCreateThem() {
        row("assistant", "teacher", PRO, true, true);
        var catalog = reader.readAdmin();
        var teacher = catalog.items().stream().filter(i ->
                i.surface().equals("assistant") && i.audience().equals("teacher") && i.modelId().equals(PRO)).findFirst().orElseThrow();
        var student = catalog.items().stream().filter(i ->
                i.surface().equals("assistant") && i.audience().equals("student") && i.modelId().equals(PRO)).findFirst().orElseThrow();
        assertTrue(teacher.visible());
        assertTrue(teacher.defaultModel());
        assertFalse(student.visible());
        assertFalse(student.defaultModel());
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM ai_model_visibility", Integer.class));
    }

    @Test
    void duplicateRowsNeverEnableTheModel() {
        row("assistant", "student", PRO, true, true);
        row("assistant", "student", PRO, true, true);
        assertTrue(reader.read("assistant", "student").models().isEmpty());
    }

    private void row(String surface, String audience, String model, boolean visible, boolean preferred) {
        jdbc.update("INSERT INTO ai_model_visibility VALUES (?, ?, ?, ?, ?)", surface, audience, model, visible, preferred);
    }

    private static List<String> ids(AiModelCatalogReader.Catalog c) {
        return c.models().stream().map(AiModelCatalogReader.Model::id).toList();
    }
}
