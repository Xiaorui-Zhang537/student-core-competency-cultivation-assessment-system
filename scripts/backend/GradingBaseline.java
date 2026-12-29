import com.noncore.assessment.service.ai.AiGradingEnsembler;
import com.noncore.assessment.service.ai.AiGradingNormalizer;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Offline characterization of V2 scoring. No network, model credentials or student data. */
public final class GradingBaseline {
    private static final Map<String, List<String>> GROUPS = Map.of(
        "moral_reasoning", List.of("stage_level", "foundations_balance", "argument_chain"),
        "attitude_development", List.of("emotional_engagement", "resilience", "focus_flow"),
        "ability_growth", List.of("blooms_level", "metacognition", "transfer"),
        "strategy_optimization", List.of("diversity", "depth", "self_regulation"));

    private static Map<String, Object> report(int score) {
        Map<String, Object> raw = new HashMap<>();
        GROUPS.forEach((group, keys) -> {
            Map<String, Object> items = new HashMap<>();
            keys.forEach(key -> items.put(key, Map.of("score", score)));
            raw.put(group, items);
        });
        return AiGradingNormalizer.normalize(raw);
    }

    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static void checkRun(List<Map<String, Object>> runs, List<Integer> pair, double expected) {
        var merged = AiGradingEnsembler.ensemble(runs, 2, 0.8);
        var meta = (Map<?, ?>) merged.get("meta");
        var ensemble = (Map<?, ?>) meta.get("ensemble");
        Object actual = ensemble.containsKey("chosenPair") ? ensemble.get("chosenPair") : List.of();
        double score = AiGradingNormalizer.extractFinalScore05(merged);
        check(pair.equals(actual), "expected " + pair + ", got " + actual);
        check(Math.abs(expected - score) < 1e-8, "expected " + expected + ", got " + score);
        System.out.printf("V2 pair=%s, score=%.1f, confidence=%s%n", actual, score, ensemble.get("confidence"));
    }

    public static void main(String[] args) {
        check(!AiGradingNormalizer.isRenderable(AiGradingNormalizer.normalize(Map.of())),
              "empty report must not render");
        checkRun(List.of(report(4)), List.of(), 4);
        checkRun(List.of(report(3), report(3)), List.of(1, 2), 3);
        checkRun(List.of(report(1), report(4), report(5)), List.of(2, 3), 4.5);
        checkRun(List.of(report(1), report(5), report(2)), List.of(1, 3), 1.5);
        // V1 used the third result even when it was the outlier.
        checkRun(List.of(report(2), report(3), report(5)), List.of(1, 2), 2.5);
        System.out.println("V2 grading baseline passed (6 cases)");
    }
}
