package com.noncore.assessment.service.ability;

import java.util.*;

/** Only evidence confirmed for the current submission can enter the course profile. */
public final class LiteracyRubric {
    public static final String VERSION = "writing-ai-v1";
    public static final List<String> CODES = List.of("A", "B", "C", "D", "E");
    private static final List<Integer> WEIGHTS = List.of(20, 20, 30, 20, 10);
    private static final Set<String> STATES = Set.of("scored", "not_applicable", "insufficient", "review");

    private LiteracyRubric() {}

    public record Item(String code, String status, Integer score, String quote, String reference,
                       String rationale, String nextStep) {}

    private static String text(String value, int max) {
        String s = value == null ? "" : value.strip();
        if (s.length() > max) throw new IllegalArgumentException("Evidence field too long");
        return s;
    }

    public static List<Item> validate(String source, List<Item> items) {
        if (items == null || items.size() != 5) throw new IllegalArgumentException("Five criteria required");
        Map<String, Item> byCode = new LinkedHashMap<>();
        for (Item item : items) {
            if (item == null || item.code == null || !CODES.contains(item.code) || byCode.containsKey(item.code)
                    || item.status == null || !STATES.contains(item.status)) {
                throw new IllegalArgumentException("Unknown or duplicate criterion");
            }
            String quote = text(item.quote, 600), reference = text(item.reference, 600);
            String rationale = text(item.rationale, 800), next = text(item.nextStep, 600);
            if ("scored".equals(item.status)) {
                if (item.score == null || item.score < 0 || item.score > 4 || quote.length() < 8
                        || source == null || !source.contains(quote) || rationale.isBlank()) {
                    throw new IllegalArgumentException("Missing direct evidence");
                }
                // C must identify the comparison material. D needs the proposal being revised.
                if (("C".equals(item.code) || "D".equals(item.code))
                        && (reference.length() < 8 || reference.equals(quote) || !source.contains(reference))) {
                    throw new IllegalArgumentException("Missing reference passage");
                }
            } else if (item.score != null) {
                throw new IllegalArgumentException("Unobserved items must have a null score");
            }
            byCode.put(item.code, new Item(item.code, item.status, item.score, quote, reference, rationale, next));
        }
        return CODES.stream().map(byCode::get).toList();
    }

    public record Evidence(int tasks, List<String> covered, Double percent) {}

    /** Each assignment contributes at most once. A genuine zero is evidence. */
    public static Evidence aggregate(Map<Long, Map<String, Integer>> tasks) {
        var evidence = new Accumulator();
        tasks.values().forEach(evidence::add);
        return evidence.finish();
    }

    /** Input is already grouped by assignment. Missing criteria have separate denominators. */
    static final class Accumulator {
        private final long[] sums = new long[CODES.size()];
        private final int[] counts = new int[CODES.size()];
        private int tasks;

        void add(Map<String, Integer> task) {
            if (task.isEmpty()) return;
            tasks++;
            for (int i = 0; i < CODES.size(); i++) {
                Integer value = task.get(CODES.get(i));
                if (value == null) continue;
                if (value < 0 || value > 4) throw new IllegalArgumentException("Invalid AI literacy score");
                sums[i] += value;
                counts[i]++;
            }
        }

        Evidence finish() {
            var covered = new ArrayList<String>(CODES.size());
            double total = 0;
            for (int i = 0; i < CODES.size(); i++) {
                if (counts[i] == 0) continue;
                covered.add(CODES.get(i));
                total += (double) sums[i] / counts[i] * WEIGHTS.get(i) / 4.0;
            }
            return new Evidence(tasks, List.copyOf(covered), tasks >= 2 && covered.size() == CODES.size()
                    ? CompetencyProfile.round(total) : null);
        }
    }
}
