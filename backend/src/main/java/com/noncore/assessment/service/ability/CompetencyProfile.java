package com.noncore.assessment.service.ability;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

/** Course analytics in percentages. Never accepts assignment grades as a competency. */
public final class CompetencyProfile {
    public static final String VERSION = "competencies-v2";
    public static final List<String> CODES = List.of("MORAL_COGNITION", "LEARNING_ATTITUDE",
            "LEARNING_ABILITY", "LEARNING_METHOD", "AI_LITERACY");
    public static final List<String> NAMES = List.of("道德认知", "学习态度", "学习能力", "学习方法", "AI 素养");

    private CompetencyProfile() {}

    public record Score(Double provisional, Double official, double coverage, List<String> missing) {}

    public static Map<String, Double> equalWeights() {
        Map<String, Double> weights = new LinkedHashMap<>();
        CODES.forEach(code -> weights.put(code, 1.0));
        return weights;
    }

    public static void validate(Map<String, Double> weights) {
        if (weights == null || weights.size() != CODES.size() || !weights.keySet().containsAll(CODES)) {
            throw new IllegalArgumentException("Expected five V2 weights");
        }
        for (Double weight : weights.values()) {
            if (weight == null || !Double.isFinite(weight) || weight < 0 || weight > 10
                    || BigDecimal.valueOf(weight).stripTrailingZeros().scale() > 2) {
                throw new IllegalArgumentException("Invalid course weight");
            }
        }
        if (weights.values().stream().noneMatch(w -> w > 0)) throw new IllegalArgumentException("Empty weights");
    }

    public static Score calculate(List<Double> values, Map<String, Double> weights) {
        validate(weights);
        if (values.size() != CODES.size()) throw new IllegalArgumentException("Unexpected competency count");
        var missing = new ArrayList<String>();
        double sum = 0, used = 0, total = 0;
        for (int i = 0; i < CODES.size(); i++) {
            double weight = weights.get(CODES.get(i));
            total += weight;
            Double value = values.get(i);
            if (value == null) {
                missing.add(CODES.get(i));
                continue;
            }
            if (!Double.isFinite(value) || value < 0 || value > 100) throw new IllegalArgumentException("Invalid competency");
            sum += weight * value;
            used += weight;
        }
        Double partial = used == 0 ? null : round(sum / used);
        return new Score(partial, missing.isEmpty() ? partial : null, round(100 * used / total), List.copyOf(missing));
    }

    public static Double delta(Double a, Double b) {
        return a == null || b == null ? null : round(a - b);
    }

    public static double round(double value) {
        return BigDecimal.valueOf(value).setScale(2, RoundingMode.HALF_UP).doubleValue();
    }
}
