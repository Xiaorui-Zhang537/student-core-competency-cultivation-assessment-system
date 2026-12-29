package com.noncore.assessment.controller;

import com.noncore.assessment.dto.request.AiChatRequest;
import com.noncore.assessment.service.AiService;
import org.junit.jupiter.api.Test;
import java.lang.reflect.Proxy;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AiGradingSamplingTest {
    private final ArrayDeque<Object> responses = new ArrayDeque<>();
    private final AiService aiService = (AiService) Proxy.newProxyInstance(
            AiService.class.getClassLoader(), new Class<?>[]{AiService.class}, (service, method, args) -> {
                assertEquals("gradeWriting", method.getName());
                var usage = (com.noncore.assessment.service.ai.GradingUsage) args[1];
                usage.record(Map.of("model", usage.model().snapshot,
                        "usage", Map.of("prompt_tokens", 100, "completion_tokens", 200)), 25);
                Object next = responses.remove();
                if (next instanceof RuntimeException failure) throw failure;
                return next;
            });
    private final AiController controller = new AiController(aiService, null, null, null, null, null,
            null, null, null, null, null, null);

    private final AiChatRequest request = new AiChatRequest();

    private String answer(int score) {
        return """
                {"moral_reasoning":{"stage_level":{"score":%d,"evidence":[{"quote":"Original text"}]}}}
                """.formatted(score);
    }

    private Map<?, ?> sample(List<Map<String, Object>> events) {
        request.setModel("volc/doubao-seed-2.1-pro");
        request.setMessages(List.of(new AiChatRequest.Message("user", "Original text for the test.")));
        var result = controller.gradeSamples(request, 7L, 2, 0.8, (type, data) -> events.add(data));
        var usage = (Map<?, ?>) result.get("usage");
        assertEquals(true, usage.get("complete"));
        assertEquals(!Boolean.FALSE.equals(request.getThinking()), usage.get("thinkingRequested"));
        assertEquals(events.stream().filter(e -> e.containsKey("index")).count(), ((List<?>) usage.get("runs")).size());
        return (Map<?, ?>) ((Map<?, ?>) result.get("meta")).get("ensemble");
    }

    @Test void failedSampleDoesNotBecomeASecondVote() {
        responses.addAll(List.of("{}", answer(3)));
        var events = new ArrayList<Map<String, Object>>();
        var meta = sample(events);
        assertEquals("single", meta.get("method"));
        assertEquals(2, events.size());
        assertEquals(false, events.get(0).get("ok"));
        assertEquals(4, events.get(1).get("confidencePercent"));
        assertEquals(2, events.get(1).get("index"));
        assertNull(meta.get("chosenPair"));
        assertTrue(responses.isEmpty());
    }

    @Test void thirdRunMatchesFinalHistoryAndProgress() {
        request.setThinking(false);
        responses.addAll(List.of(answer(2), answer(3), answer(5)));
        var events = new ArrayList<Map<String, Object>>();
        var meta = sample(events);
        assertEquals(List.of(1, 2), meta.get("chosenPair"));
        assertEquals(4, events.size());
        assertEquals(true, events.get(2).get("triggeredThird"));
        assertEquals(3, events.get(3).get("index"));
        assertEquals(3, meta.get("attempts"));
    }

    @Test void errorCannotLeakUpstreamContentIntoProgress() {
        responses.add(answer(3));
        responses.add(new IllegalArgumentException("private upstream data"));
        var events = new ArrayList<Map<String, Object>>();
        var meta = sample(events);
        assertEquals("single", meta.get("method"));
        assertFalse(events.toString().contains("private upstream data"));
        assertTrue(((List<?>) meta.get("reviewReasons")).contains("FAILED"));
    }
}
