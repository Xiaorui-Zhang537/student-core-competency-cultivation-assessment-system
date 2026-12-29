package com.noncore.assessment.service.llm;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.service.ai.GradingModel;
import com.noncore.assessment.service.ai.GradingUsage;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static com.noncore.assessment.service.ai.GradingModel.*;
import static org.junit.jupiter.api.Assertions.*;

class GradingProviderTest {
    private final AiConfigProperties config = new AiConfigProperties();
    private final LlmClient client = new LlmClient(config);
    private final List<Map<String, Object>> messages = List.of(Map.of("role", "user", "content", "Synthetic essay"));

    @Test void sendsOnlyProviderSpecificThinkingParameters() {
        var mapper = new ObjectMapper();
        for (var model : GradingModel.values()) {
            for (boolean thinking : List.of(true, false)) {
                var request = mapper.valueToTree(client.gradingBody(messages, new GradingUsage(model, thinking)));
                assertEquals(model.snapshot, request.get("model").asText());
                assertFalse(request.has("reasoning") || request.has("temperature") || request.has("response_format"));
                assertEquals("system", request.get("messages").get(0).get("role").asText());
                if (model.isQwen()) {
                    assertEquals(thinking, request.get("enable_thinking").booleanValue());
                    assertTrue(request.has("max_tokens"));
                    assertFalse(request.has("thinking") || request.has("max_completion_tokens"));
                } else {
                    assertEquals(thinking ? "enabled" : "disabled", request.get("thinking").get("type").asText());
                    assertTrue(request.has("max_completion_tokens"));
                    assertFalse(request.has("enable_thinking") || request.has("max_tokens"));
                }
            }
        }
        assertEquals(1, messages.size());
    }

    private ResponseEntity<Map<String, Object>> response(GradingModel model, String finish) {
        return ResponseEntity.ok(Map.of("model", model.snapshot, "usage", Map.of(
                "prompt_tokens", 6000, "completion_tokens", 6000,
                "completion_tokens_details", Map.of("reasoning_tokens", 4000)),
                "choices", List.of(Map.of("finish_reason", finish, "message", Map.of(
                        "content", "{}", "reasoning_content", "private draft")))));
    }

    @Test void chargesAllReturnedTokensOnceIncludingIncompleteAttempts() {
        var usage = new GradingUsage(QWEN_PLUS, true);
        assertThrows(IllegalArgumentException.class, () -> client.parseGradingResponse(response(QWEN_PLUS, "length"), usage, 15));
        assertEquals("{}", client.parseGradingResponse(response(QWEN_PLUS, "stop"), usage, 20));
        var summary = usage.summary(2);
        assertEquals(true, summary.get("complete"));
        assertEquals(0, new BigDecimal("0.12").compareTo((BigDecimal) summary.get("estimatedCny")));
        assertFalse(summary.toString().contains("private draft"));
        assertTrue(summary.toString().contains("reasoningTokens=4000"));
    }

    @Test void costComparisonUsesSameInputAndOutputAssumptions() {
        Map.of(SEED_PRO, "0.216", SEED_LITE, "0.021", QWEN_PLUS, "0.060", QWEN_FLASH, "0.006")
                .forEach((model, price) -> assertEquals(0, new BigDecimal(price).compareTo(model.listCost(6000, 6000))));
    }

    @Test void unknownOrInvalidUsageNeverBecomesFree() {
        for (Map<?, ?> details : List.of(Map.of(), Map.of("prompt_tokens", 1.5, "completion_tokens", 1),
                Map.of("prompt_tokens", 10, "completion_tokens", -1),
                Map.of("prompt_tokens", 32769, "completion_tokens", 2))) {
            var usage = new GradingUsage(QWEN_FLASH, false);
            usage.record(Map.of("model", QWEN_FLASH.snapshot, "usage", details), 10);
            assertEquals(false, usage.summary(1).get("complete"));
            assertFalse(usage.summary(1).containsKey("estimatedCny"));
        }
    }

    @Test void unverifiedSnapshotAndTimeoutPreventPartialTotals() {
        var usage = new GradingUsage(SEED_PRO, true);
        assertThrows(IllegalArgumentException.class, () -> client.parseGradingResponse(response(SEED_LITE, "stop"), usage, 1));
        usage.record(null, 20);
        client.parseGradingResponse(response(SEED_PRO, "stop"), usage, 3);
        assertFalse(usage.summary(3).containsKey("estimatedCny"));
    }

    @Test void missingCredentialsAndWrongRegionStopBeforeNetwork() {
        var usage = new GradingUsage(QWEN_PLUS, true);
        assertThrows(BusinessException.class, () -> client.gradeWriting(messages, usage));
        config.getProviders().getQwen().setApiKey("test-only");
        config.getProviders().getQwen().setBaseUrl("https://example.invalid/compatible-mode/v1");
        assertThrows(BusinessException.class, () -> client.gradeWriting(messages, usage));
        assertEquals(List.of(), usage.summary(0).get("runs"));
    }

    @Test void rubricChangeStopsFurtherSamplingWithoutSavingPromptText() {
        var usage = new GradingUsage(QWEN_PLUS, true);
        client.gradingBody(messages, usage);
        var summary = usage.summary(0);
        assertEquals(64, summary.get("promptVersion").toString().length());
        assertFalse(summary.toString().contains("Synthetic essay"));
        assertThrows(IllegalStateException.class, () -> client.gradingBody(List.of(
                Map.of("role", "system", "content", "A different rubric")), usage));
    }
}
