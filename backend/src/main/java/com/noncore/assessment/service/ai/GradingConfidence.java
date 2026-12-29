package com.noncore.assessment.service.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** Observable checks, not a calibrated probability of correctness. */
final class GradingConfidence {
    static final List<String> GROUPS = List.of(
            "moral_reasoning", "attitude_development", "ability_growth", "strategy_optimization");
    private static final Pattern SPACE = Pattern.compile("[\\s\\p{Z}]+");

    private GradingConfidence() {}

    static String normalizeText(String text) {
        return text == null ? "" : SPACE.matcher(text).replaceAll(" ").strip();
    }

    private static Map<?, ?> section(Map<String, Object> report, String group, String item) {
        if (report.get(group) instanceof Map<?, ?> sections && sections.get(item) instanceof Map<?, ?> s) {
            return s;
        }
        return Map.of();
    }

    // Every cited passage must appear verbatim, allowing only whitespace differences.
    private static boolean traceable(Map<?, ?> item, String source) {
        if (!(item.get("evidence") instanceof List<?> evidence) || evidence.isEmpty()) return false;
        for (Object entry : evidence) {
            if (!(entry instanceof Map<?, ?> e) || !(e.get("quote") instanceof String quote)) return false;
            String q = normalizeText(quote);
            if (q.length() < 8 || q.equalsIgnoreCase("no evidence found") || !source.contains(q)) return false;
        }
        return true;
    }

    static void describe(Map<String, Object> meta, Map<String, Object> first,
                         Map<String, Object> second, String source, boolean tied, boolean failed,
                         boolean truncated, boolean wideGap) {
        int total = 0, traced = 0, repeated = 0;
        List<String> unsupported = new ArrayList<>();
        List<String> conflicts = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        for (String group : GROUPS) {
            for (String key : AiGradingNormalizer.subKeysFor(group)) {
                total++;
                Map<?, ?> left = section(first, group, key);
                Map<?, ?> right = second == null ? left : section(second, group, key);
                if (!(left.get("score") instanceof Number x) || !(right.get("score") instanceof Number y)) {
                    missing.add(key);
                    continue;
                }
                double diff = Math.abs(x.doubleValue() - y.doubleValue());
                if (diff >= 2) conflicts.add(key);
                if (!traceable(left, source) || !traceable(right, source)) {
                    unsupported.add(key);
                    continue;
                }
                traced++;
                if (second != null && diff == 0) repeated++;
            }
        }
        int percent = (int) Math.round(100.0 * (traced + repeated) / (2 * total));
        List<String> reasons = new ArrayList<>();
        if (truncated) reasons.add("TRUNCATED");
        if (!missing.isEmpty()) reasons.add("MISSING");
        if (!conflicts.isEmpty()) reasons.add("CONFLICT");
        if (tied) reasons.add("TIED");
        if (wideGap) reasons.add("GAP");
        boolean manual = !reasons.isEmpty();
        if (failed) reasons.add("FAILED");
        if (second == null) reasons.add("SINGLE");
        if (!unsupported.isEmpty()) reasons.add("QUOTE");
        if (second != null && percent < 80) reasons.add("LOW");
        meta.put("version", "evidence-agreement-v2");
        meta.put("confidence", percent / 100.0);
        meta.put("confidencePercent", percent);
        meta.put("itemCount", total);
        meta.put("evidenceCount", traced);
        meta.put("agreementCount", second == null ? null : repeated);
        meta.put("missingItems", missing);
        meta.put("unmatchedItems", unsupported);
        meta.put("conflictingItems", conflicts);
        meta.put("reviewReasons", reasons);
        meta.put("reviewAction", manual ? "MANUAL" : reasons.isEmpty() ? "ROUTINE" : "RESCORE");
    }
}
