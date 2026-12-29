package com.noncore.assessment.service;

import org.springframework.jdbc.core.JdbcTemplate;
import com.noncore.assessment.service.ai.GradingModel;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static com.noncore.assessment.service.AiModelRegistryService.*;

/** Reads existing visibility policy; never writes or treats a missing row as permission. */
@Service
public class AiModelCatalogReader {
    private static final List<String> SURFACES = List.of(SURFACE_ASSISTANT, SURFACE_VOICE, SURFACE_GRADING);
    private static final List<String> AUDIENCES = List.of(AUDIENCE_STUDENT, AUDIENCE_TEACHER);
    private static final Map<String, String> LABELS = Map.ofEntries(
            Map.entry("volc/doubao-seed-2.0-lite", "Doubao Seed 2.0 Lite"),
            Map.entry("volc/doubao-seed-2.0-mini", "Doubao Seed 2.0 Mini"),
            Map.entry("volc/doubao-seed-2.0-pro", "Doubao Seed 2.0 Pro"),
            Map.entry("google/gemini-2.5-pro", "Gemini 2.5 Pro"),
            Map.entry("google/gemini-2.5-flash", "Gemini 2.5 Flash"),
            Map.entry("google/gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite"),
            Map.entry("volc/voice-realtime", "Volc Realtime Voice"));

    private final JdbcTemplate jdbc;
    private final AiModelRegistryService registry;

    public AiModelCatalogReader(JdbcTemplate jdbc, AiModelRegistryService registry) {
        this.jdbc = jdbc;
        this.registry = registry;
    }

    public boolean supportsSurface(String surface) {
        return surface != null && SURFACES.contains(surface);
    }

    public Catalog read(String surface, String audience) {
        if (!supportsSurface(surface) || audience == null || !AUDIENCES.contains(audience)) {
            throw new IllegalArgumentException("Unsupported AI catalog surface or audience");
        }
        var policies = policyMap(jdbc.query("""
                SELECT surface, audience, model_id, visible, default_model
                FROM ai_model_visibility WHERE surface = ? AND audience = ?
                """, (rs, row) -> new Row(new Key(rs.getString(1), rs.getString(2), rs.getString(3)),
                        rs.getBoolean(4), rs.getBoolean(5)), surface, audience));
        var enabled = registry.catalogModelIds(surface).stream().sorted()
                .filter(id -> policies.getOrDefault(new Key(surface, audience, id), Policy.HIDDEN).visible())
                .toList();
        var explicit = enabled.stream()
                .filter(id -> policies.get(new Key(surface, audience, id)).preferred())
                .toList();
        String configured = registry.catalogConfiguredDefault(surface);
        String selected = explicit.size() == 1 ? explicit.get(0)
                : enabled.contains(configured) ? configured
                : enabled.isEmpty() ? "" : enabled.get(0);
        List<Model> models = enabled.stream().map(id -> new Model(id, label(id), provider(id), surface,
                capabilities(surface, id), true, id.equals(selected))).toList();
        return new Catalog(surface, audience, selected, models, models.size() > 1);
    }

    public AdminCatalog readAdmin() {
        var policies = policyMap(jdbc.query("""
                SELECT surface, audience, model_id, visible, default_model FROM ai_model_visibility
                """, (rs, row) -> new Row(new Key(rs.getString(1), rs.getString(2), rs.getString(3)),
                        rs.getBoolean(4), rs.getBoolean(5))));
        var items = new ArrayList<AdminItem>();
        for (String surface : SURFACES) {
            for (String audience : AUDIENCES) {
                for (String id : registry.catalogModelIds(surface).stream().sorted().toList()) {
                    var policy = policies.getOrDefault(new Key(surface, audience, id), Policy.HIDDEN);
                    items.add(new AdminItem(surface, audience, id, label(id), provider(id),
                            capabilities(surface, id), policy.visible(), policy.visible() && policy.preferred()));
                }
            }
        }
        return new AdminCatalog(List.copyOf(items));
    }

    private static Map<Key, Policy> policyMap(List<Row> rows) {
        var policies = new HashMap<Key, Policy>();
        for (Row row : rows) {
            // The database has a unique key. If a malformed copy lacks it, duplicates fail closed.
            policies.merge(row.key(), new Policy(row.visible(), row.preferred()), (a, b) -> Policy.HIDDEN);
        }
        return policies;
    }

    private static String label(String id) {
        if (GradingModel.IDS.contains(id)) return GradingModel.require(id).label;
        return LABELS.getOrDefault(id, id);
    }

    private String provider(String id) {
        if (id.startsWith("qwen/")) return "qwen";
        if (registry.isGoogleModel(id)) return "google";
        if (registry.isVolcModel(id)) return "volc";
        return "glm";
    }

    private List<String> capabilities(String surface, String id) {
        if (SURFACE_VOICE.equals(surface)) return List.of("voice", "realtime");
        if (SURFACE_GRADING.equals(surface)) return List.of("json", "thinking");
        return registry.isGoogleModel(id) ? List.of("chat", "json", "attachments") : List.of("chat", "json");
    }

    private record Key(String surface, String audience, String id) {}
    private record Row(Key key, boolean visible, boolean preferred) {}
    private record Policy(boolean visible, boolean preferred) {
        private static final Policy HIDDEN = new Policy(false, false);
    }

    public record Model(String id, String label, String provider, String surface, List<String> capabilities,
                        boolean visible, boolean defaultModel) {}
    public record Catalog(String surface, String audience, String defaultModel, List<Model> models, boolean showSelector) {}
    public record AdminItem(String surface, String audience, String modelId, String label, String provider,
                            List<String> capabilities, boolean visible, boolean defaultModel) {}
    public record AdminCatalog(List<AdminItem> items) {}
}
