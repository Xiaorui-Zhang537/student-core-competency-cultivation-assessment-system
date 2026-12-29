package com.noncore.assessment.service.ai;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Aggregate normalized writing scores and derive teacher-facing review indicators. */
public final class AiGradingEnsembler {

    private AiGradingEnsembler() {}

    public static boolean exceedsThreshold(double a, double b, double threshold) {
        // Normalized grades have one decimal place. Compare integer tenths to avoid 4.2 - 3.4 > 0.8.
        return Math.abs(Math.round(a * 10) - Math.round(b * 10)) / 10.0 > threshold;
    }

    public static Map<String, Object> ensemble(List<Map<String, Object>> runs, int requested, double threshold) {
        return ensemble(runs, requested, threshold, "", java.util.stream.IntStream
                .rangeClosed(1, runs.size()).boxed().toList(), runs.size(), false);
    }

    public static Map<String, Object> ensemble(List<Map<String, Object>> runs, int requested, double threshold,
                                               String essay, List<Integer> indices, int attempts, boolean truncated) {
        if (runs.isEmpty() || runs.size() > 3 || runs.size() != indices.size()) {
            throw new IllegalArgumentException("Expected one to three valid reports");
        }
        List<Double> scores = scoreRuns(runs);
        int a = 0, b = 0;
        long best = Long.MAX_VALUE;
        boolean tied = false;
        for (int i = 0; i < runs.size(); i++) {
            for (int j = i + 1; j < runs.size(); j++) {
                long gap = Math.abs(Math.round(scores.get(i) * 10) - Math.round(scores.get(j) * 10));
                if (gap < best) {
                    best = gap;
                    a = i;
                    b = j;
                    tied = false;
                } else if (gap == best && gap > 0) {
                    tied = true;
                }
            }
        }
        boolean single = runs.size() == 1;
        var left = runs.get(a);
        var right = single ? null : runs.get(b);
        var result = single ? new HashMap<>(left) : mergePair(left, right);
        Map<String, Object> meta = new HashMap<>();
        meta.put("samplesRequested", requested);
        meta.put("diffThreshold", threshold);
        meta.put("triggeredThird", attempts == 3);
        meta.put("attempts", attempts);
        meta.put("method", single ? "single" : runs.size() == 3 ? "closest2of3" : "mean2");
        if (!single) {
            meta.put("chosenPair", List.of(indices.get(a), indices.get(b)));
            meta.put("pairDiff", best / 10.0);
        }
        String source = GradingConfidence.normalizeText(essay);
        var samples = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < runs.size(); i++) {
            samples.add(sample(indices.get(i), runs.get(i), source));
        }
        meta.put("runs", samples);
        GradingConfidence.describe(meta, left, right, source, tied, attempts > runs.size(),
                truncated, !single && best / 10.0 > threshold);
        result.put("meta", Map.of("ensemble", meta));
        return result;
    }

    public static Map<String, Object> sample(int index, Map<String, Object> report, String source) {
        Map<String, Object> checks = new HashMap<>();
        GradingConfidence.describe(checks, report, null, GradingConfidence.normalizeText(source),
                false, false, false, false);
        return Map.of("index", index, "finalScore", AiGradingNormalizer.extractFinalScore05(report),
                "confidencePercent", checks.get("confidencePercent"), "evidenceCount", checks.get("evidenceCount"));
    }

    // -------------------- pair merge --------------------

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mergePair(Map<String, Object> a, Map<String, Object> b) {
        Map<String, Object> out = new HashMap<>();
        // 维度与子项
        for (String group : GradingConfidence.GROUPS) {
            mergeGroup(out, a, b, group, AiGradingNormalizer.subKeysFor(group));
        }

        AiGradingNormalizer.ensureOverall(out);
        return out;
    }

    @SuppressWarnings("unchecked")
    private static void mergeGroup(Map<String, Object> out, Map<String, Object> a, Map<String, Object> b, String groupKey, List<String> subKeys) {
        Map<String, Object> ga = asMap(a.get(groupKey));
        Map<String, Object> gb = asMap(b.get(groupKey));
        Map<String, Object> gOut = new HashMap<>();
        for (String sk : subKeys) {
            Map<String, Object> sa = asMap(ga.get(sk));
            Map<String, Object> sb = asMap(gb.get(sk));
            gOut.put(sk, mergeSection(sa, sb));
        }
        out.put(groupKey, gOut);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mergeSection(Map<String, Object> a, Map<String, Object> b) {
        // A missing score in either report cannot be converted to a zero or an agreement.
        Double score = a.get("score") instanceof Number x && b.get("score") instanceof Number y
                ? round1((x.doubleValue() + y.doubleValue()) / 2.0) : null;

        List<Map<String, Object>> ev = mergeEvidence(asEvidence(a.get("evidence")), asEvidence(b.get("evidence")), 3);
        List<String> sug = mergeSuggestions(asStrings(a.get("suggestions")), asStrings(b.get("suggestions")), 5);

        Map<String, Object> out = new HashMap<>();
        out.put("score", score);
        out.put("evidence", ev);
        out.put("suggestions", sug);
        return out;
    }

    // -------------------- evidence/suggestions merge --------------------

    private static List<Map<String, Object>> mergeEvidence(List<Map<String, Object>> a, List<Map<String, Object>> b, int limit) {
        Map<String, Map<String, Object>> byQuote = new HashMap<>();
        mergeEvidenceInto(byQuote, a);
        mergeEvidenceInto(byQuote, b);

        List<Map<String, Object>> out = new ArrayList<>(byQuote.values());
        out.sort(Comparator.comparingInt(o -> -String.valueOf(o.getOrDefault("quote", "")).length()));
        if (limit > 0 && out.size() > limit) return out.subList(0, limit);
        return out;
    }

    private static void mergeEvidenceInto(Map<String, Map<String, Object>> byQuote, List<Map<String, Object>> list) {
        if (list == null) return;
        for (Map<String, Object> e : list) {
            if (e == null) continue;
            String quote = String.valueOf(e.getOrDefault("quote", "")).trim();
            String key = normalizeTextKey(quote);
            if (key.isEmpty()) key = normalizeTextKey(String.valueOf(e));

            Map<String, Object> existing = byQuote.get(key);
            if (existing == null) {
                byQuote.put(key, new HashMap<>(e));
                continue;
            }
            // 合并缺失字段：优先保留更“完整”的内容
            fillIfBlank(existing, "quote", quote);
            fillIfBlank(existing, "reasoning", String.valueOf(e.getOrDefault("reasoning", "")));
            fillIfBlank(existing, "conclusion", String.valueOf(e.getOrDefault("conclusion", "")));
            fillIfBlank(existing, "explanation", String.valueOf(e.getOrDefault("explanation", "")));
        }
    }

    private static List<String> mergeSuggestions(List<String> a, List<String> b, int limit) {
        Set<String> seen = new LinkedHashSet<>();
        addSuggestions(seen, a);
        addSuggestions(seen, b);
        List<String> out = new ArrayList<>(seen);
        if (limit > 0 && out.size() > limit) return out.subList(0, limit);
        return out;
    }

    private static void addSuggestions(Set<String> seen, List<String> list) {
        if (list == null) return;
        for (String s : list) {
            String v = String.valueOf(s == null ? "" : s).trim();
            if (v.isEmpty()) continue;
            // 以“弱规范化”去重，避免大小写/空格差异导致重复
            String key = normalizeTextKey(v);
            if (!key.isEmpty()) seen.add(v);
        }
    }

    // -------------------- meta.ensemble --------------------

    private static List<Double> scoreRuns(List<Map<String, Object>> runs) {
        List<Double> out = new ArrayList<>();
        for (Map<String, Object> r : runs) {
            double s = AiGradingNormalizer.extractFinalScore05(r);
            out.add(s);
        }
        return out;
    }

    // -------------------- misc helpers --------------------

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object v) {
        if (v instanceof Map<?, ?> m) return (Map<String, Object>) m;
        return new HashMap<>();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> asEvidence(Object v) {
        if (v instanceof List<?> list) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Object o : list) {
                if (o instanceof Map<?, ?> m) out.add(new HashMap<>((Map<String, Object>) m));
            }
            return out;
        }
        return new ArrayList<>();
    }

    private static List<String> asStrings(Object v) {
        if (v instanceof List<?> list) {
            List<String> out = new ArrayList<>();
            for (Object o : list) {
                if (o == null) continue;
                String s = String.valueOf(o).trim();
                if (!s.isEmpty()) out.add(s);
            }
            return out;
        }
        return new ArrayList<>();
    }

    private static double round1(double v) { return Math.round(v * 10.0) / 10.0; }
    private static String normalizeTextKey(String s) {
        String v = String.valueOf(s == null ? "" : s).trim().toLowerCase(Locale.ROOT);
        v = v.replaceAll("\\s+", " ");
        return v;
    }

    private static void fillIfBlank(Map<String, Object> target, String key, String value) {
        if (target == null) return;
        Object existing = target.get(key);
        String ev = existing == null ? "" : String.valueOf(existing).trim();
        String nv = value == null ? "" : value.trim();
        if (ev.isEmpty() && !nv.isEmpty()) {
            target.put(key, nv);
        }
    }
}
