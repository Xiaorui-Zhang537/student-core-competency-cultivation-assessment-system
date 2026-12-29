package com.noncore.assessment.service.llm;

import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.exception.BusinessException;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class LlmClientResponseTest {
    private final LlmClient client = new LlmClient(new AiConfigProperties());

    private String answer(String reason, Map<String, Object> message) {
        return client.parseSuccessfulResponse(ResponseEntity.ok(Map.of(
                "choices", List.of(Map.of("finish_reason", reason, "message", message)))));
    }

    @Test void returnsOnlyTheFinalAnswer() {
        assertEquals("final", answer("stop", Map.of("content", List.of(
                Map.of("type", "thinking", "text", "draft"),
                Map.of("type", "text", "text", "fin"),
                Map.of("type", "output_text", "text", "al")))));
        assertEquals("final", answer("stop", Map.of("content", "final", "reasoning_content", "draft")));
        assertThrows(BusinessException.class, () -> answer("stop", Map.of("reasoning_content", "draft")));
        assertThrows(BusinessException.class, () -> answer("stop", Map.of("reasoningcontent", "draft")));
    }

    @Test void incompleteOrRefusedAnswersAreNotGrades() {
        assertThrows(BusinessException.class, () -> answer("length", Map.of("content", "{}")));
        assertThrows(BusinessException.class, () -> answer("content_filter", Map.of("content", "{}")));
        assertThrows(BusinessException.class, () -> answer("stop", Map.of("refusal", "unavailable", "content", "{}")));
    }

    @Test void unknownWrapperIsNeverReturnedAsAnAnswer() {
        assertThrows(BusinessException.class, () ->
                client.parseSuccessfulResponse(ResponseEntity.ok(Map.of("request_id", "123"))));
    }
}
