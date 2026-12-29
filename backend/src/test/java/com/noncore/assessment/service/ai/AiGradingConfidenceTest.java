package com.noncore.assessment.service.ai;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AiGradingConfidenceTest {
    private static final String SOURCE = "We need to verify the\n original source before citing it.";
    private static final String QUOTE = "verify the original source";

    private Map<String, Object> report(int score, String quote, Map<String, Integer> overrides) {
        Map<String, Object> raw = new HashMap<>();
        for (String group : GradingConfidence.GROUPS) {
            Map<String, Object> sections = new HashMap<>();
            for (String item : AiGradingNormalizer.subKeysFor(group)) {
                sections.put(item, Map.of("score", overrides.getOrDefault(item, score),
                        "evidence", List.of(Map.of("quote", quote))));
            }
            raw.put(group, sections);
        }
        return AiGradingNormalizer.normalize(raw);
    }

    private Map<String, Object> report(int score) {
        return report(score, QUOTE, Map.of());
    }

    private Map<?, ?> meta(Map<String, Object> result) {
        return (Map<?, ?>) ((Map<?, ?>) result.get("meta")).get("ensemble");
    }

    private Map<?, ?> pair(Map<String, Object> a, Map<String, Object> b) {
        return meta(AiGradingEnsembler.ensemble(List.of(a, b), 2, 0.8, SOURCE, List.of(1, 2), 2, false));
    }

    @Test void singleRunNeverInventsAgreement() {
        var result = AiGradingEnsembler.ensemble(List.of(report(4)), 2, 0.8, SOURCE, List.of(2), 2, false);
        var info = meta(result);
        assertEquals(50, info.get("confidencePercent"));
        assertEquals("RESCORE", info.get("reviewAction"));
        assertEquals(List.of("FAILED", "SINGLE"), info.get("reviewReasons"));
        assertNull(info.get("chosenPair"));
        assertNull(info.get("agreementCount"));
        assertEquals(2, ((Map<?, ?>) ((List<?>) info.get("runs")).get(0)).get("index"));
        assertFalse(result.get("overall").toString().contains("总体评分：0.0"));
    }

    @Test void verifiedAgreementPassesBothChecks() {
        var info = pair(report(4), report(4));
        assertEquals(12, info.get("agreementCount"));
        assertEquals(100, info.get("confidencePercent"));
        assertEquals("ROUTINE", info.get("reviewAction"));
    }

    @Test void dimensionScoreCannotStandInForThreeObservations() {
        var summary = Map.of("score", 5, "evidence", Map.of("quotes", List.of(QUOTE)));
        assertFalse(AiGradingNormalizer.isRenderable(AiGradingNormalizer.normalize(
                Map.of("moral_reasoning", summary))));
        assertFalse(AiGradingNormalizer.isRenderable(AiGradingNormalizer.normalize(
                Map.of("evaluation", Map.of("1) Moral Reasoning Maturity", summary)))));
    }

    @Test void gradingPromptShapeKeepsMissingItemsAndChecksEveryQuote() {
        var section = Map.of("score", 4, "evidence", Map.of("quotes", List.of(QUOTE, "untraceable")));
        var partial = AiGradingNormalizer.normalize(Map.of("evaluation", Map.of(
                "1) Moral Reasoning Maturity", Map.of("1A. Stage Level Identification", section))));
        assertTrue(AiGradingNormalizer.isRenderable(partial));
        var info = pair(partial, partial);
        assertEquals(0, info.get("confidencePercent"));
        assertEquals(List.of("stage_level"), info.get("unmatchedItems"));
        assertEquals(11, ((List<?>) info.get("missingItems")).size());
    }

    @Test void untraceableQuotesCannotConfirmScores() {
        for (var quote : List.of("invented quote", "verify")) {
            var info = pair(report(4), report(4, quote, Map.of()));
            assertEquals(0, info.get("confidencePercent"));
            assertEquals("RESCORE", info.get("reviewAction"));
            assertEquals(List.of("QUOTE", "LOW"), info.get("reviewReasons"));
        }
    }

    @Test void oppositeItemChangesCannotCancelOut() {
        var info = pair(report(3), report(3, QUOTE, Map.of("stage_level", 1, "argument_chain", 5)));
        assertEquals(0.0, info.get("pairDiff"));
        assertEquals(92, info.get("confidencePercent"));
        assertEquals("MANUAL", info.get("reviewAction"));
        assertEquals(List.of("CONFLICT"), info.get("reviewReasons"));
    }

    @Test void thresholdIsStrictAndThirdCanBeOutlier() {
        assertFalse(AiGradingEnsembler.exceedsThreshold(4.2, 3.4, 0.8));
        assertTrue(AiGradingEnsembler.exceedsThreshold(4.3, 3.4, 0.8));
        var result = AiGradingEnsembler.ensemble(List.of(report(2), report(3), report(5)), 2, 0.8,
                SOURCE, List.of(1, 2, 3), 3, false);
        assertEquals(List.of(1, 2), meta(result).get("chosenPair"));
        assertEquals(2.5, AiGradingNormalizer.extractFinalScore05(result));
        assertTrue(((List<?>) meta(result).get("reviewReasons")).contains("GAP"));
    }

    @Test void tiedPairsRequireManualReview() {
        var info = meta(AiGradingEnsembler.ensemble(List.of(report(1), report(3), report(5)), 2, 0.8));
        assertEquals("MANUAL", info.get("reviewAction"));
        assertTrue(((List<?>) info.get("reviewReasons")).contains("TIED"));
    }

    @Test void incompleteSourceOverridesHighPercentage() {
        var info = meta(AiGradingEnsembler.ensemble(List.of(report(4), report(4)), 2, 0.8,
                SOURCE, List.of(1, 2), 2, true));
        assertEquals(100, info.get("confidencePercent"));
        assertEquals("MANUAL", info.get("reviewAction"));
        assertEquals(List.of("TRUNCATED"), info.get("reviewReasons"));
    }

    @Test void thirdFailurePreservesWarningAndOriginalIndices() {
        var info = meta(AiGradingEnsembler.ensemble(List.of(report(2), report(4)), 2, 0.8,
                SOURCE, List.of(1, 2), 3, false));
        assertEquals(true, info.get("triggeredThird"));
        assertTrue(((List<?>) info.get("reviewReasons")).contains("FAILED"));
        assertEquals("MANUAL", info.get("reviewAction"));
    }

    @Test void invalidAndMissingItemsDoNotCountAsZeros() {
        for (int score : List.of(0, -1, 6)) {
            assertThrows(IllegalArgumentException.class, () -> report(4, QUOTE, Map.of("stage_level", score)));
        }
        var incomplete = report(4);
        incomplete.remove("moral_reasoning");
        var result = AiGradingEnsembler.ensemble(List.of(AiGradingNormalizer.normalize(incomplete), report(4)), 2, 0.8,
                SOURCE, List.of(1, 2), 2, false);
        var overall = (Map<?, ?>) result.get("overall");
        assertNull(((Map<?, ?>) overall.get("dimension_averages")).get("moral_reasoning"));
        assertEquals(4.0, AiGradingNormalizer.extractFinalScore05(result));
        assertEquals(75, meta(result).get("confidencePercent"));
        assertEquals("MANUAL", meta(result).get("reviewAction"));
        assertFalse(AiGradingNormalizer.isRenderable(report(4, "no evidence found", Map.of())));
        assertFalse(AiGradingNormalizer.isRenderable(AiGradingNormalizer.normalize(Map.of("unknown", 4))));
    }
}
