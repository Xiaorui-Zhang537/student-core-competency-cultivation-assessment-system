package com.noncore.assessment.service.ai;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Scoped to one submission. Never retain upstream messages, reasoning or credentials. */
public final class GradingUsage {
    public static final String PRICE_VERSION = "cn-text-list-2026-12-22";
    private final GradingModel model;
    private final boolean thinking;
    private final List<Map<String, Object>> runs = new ArrayList<>();
    private BigDecimal cost = BigDecimal.ZERO;
    private String promptVersion;

    public GradingUsage(GradingModel model, boolean thinking) {
        this.model = model;
        this.thinking = thinking;
    }

    public GradingModel model() { return model; }
    public boolean thinking() { return thinking; }

    /** Compare the actual system instructions, never the user's writing. */
    public void verifyPrompt(String instructions) {
        String version;
        try {
            version = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(instructions.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
        if (promptVersion != null && !promptVersion.equals(version)) {
            throw new IllegalStateException("Grading instructions changed between samples");
        }
        promptVersion = version;
    }

    private static Long tokens(Object raw) {
        if (!(raw instanceof Number n)) return null;
        try {
            long value = new BigDecimal(n.toString()).longValueExact();
            return value >= 0 && value <= Integer.MAX_VALUE ? value : null;
        } catch (ArithmeticException | NumberFormatException invalid) {
            return null;
        }
    }

    /** Record before parsing the grade. Malformed responses may still incur cost. */
    public void record(Map<?, ?> body, long elapsedMs) {
        var row = new LinkedHashMap<String, Object>();
        row.put("index", runs.size() + 1);
        row.put("elapsedMs", elapsedMs);
        runs.add(row);
        if (body == null) {
            row.put("status", "NO_RESPONSE");
            return;
        }
        if (!model.snapshot.equals(body.get("model"))) {
            row.put("status", "MODEL_UNVERIFIED");
            throw new IllegalArgumentException("Unexpected or missing grading snapshot");
        }
        Map<?, ?> usage = body.get("usage") instanceof Map<?, ?> u ? u : Map.of();
        Long input = tokens(usage.get("prompt_tokens"));
        Long output = tokens(usage.get("completion_tokens"));
        if (input == null || input == 0 || output == null) {
            row.put("status", "USAGE_UNKNOWN");
            return;
        }
        row.put("inputTokens", input);
        row.put("outputTokens", output);
        if (usage.get("completion_tokens_details") instanceof Map<?, ?> details) {
            Long reasoning = tokens(details.get("reasoning_tokens"));
            if (reasoning != null && reasoning <= output) row.put("reasoningTokens", reasoning);
        }
        // completion_tokens already includes reasoning. Do not add it a second time.
        BigDecimal estimate = model.listCost(input, output);
        if (estimate == null) {
            row.put("status", "TIER_UNKNOWN");
            return;
        }
        cost = cost.add(estimate);
        row.put("estimatedCny", estimate);
        row.put("status", "ESTIMATED");
    }

    public Map<String, Object> summary(int attempts) {
        var result = new LinkedHashMap<String, Object>();
        result.put("modelId", model.id);
        result.put("snapshot", model.snapshot);
        result.put("thinkingRequested", thinking);
        result.put("priceVersion", PRICE_VERSION);
        if (promptVersion != null) result.put("promptVersion", promptVersion);
        result.put("runs", List.copyOf(runs));
        boolean complete = attempts > 0 && runs.size() == attempts
                && runs.stream().allMatch(r -> r.containsKey("estimatedCny"));
        result.put("complete", complete);
        if (complete) result.put("estimatedCny", cost);
        return result;
    }
}
