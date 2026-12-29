package com.noncore.assessment.service.ability;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static com.noncore.assessment.service.ability.CompetencyProfile.*;
import static org.junit.jupiter.api.Assertions.*;

class CourseProfilesTest {
    private static CourseProfiles sample() {
        var data = new CourseProfiles();
        var first = Map.<String, Object>of("studentId", 7L, "assignmentId", 1L,
                "gradePercent", 90, "itemA", 0, "itemB", 2, "itemC", 4);
        data.add(first);
        data.add(first);
        data.add(Map.of("studentId", 7L, "assignmentId", 2L, "gradePercent", 50,
                "itemA", 4, "itemD", 3, "itemE", 2));
        data.supplement(7, 1, Map.of(CODES.get(0), 100d, CODES.get(1), 80d,
                CODES.get(2), 60d, CODES.get(3), 40d));
        return data;
    }

    @Test void newRowsAndWeightsCannotRewriteAnEarlierSummary() {
        var data = sample();
        var first = data.summarize(equalWeights());
        data.add(Map.of("studentId", 8L, "assignmentId", 1L, "gradePercent", 0,
                "code", CODES.get(0), "score", 0, "maxScore", 10));
        var weights = equalWeights();
        weights.put(CODES.get(0), 0d);
        var second = data.summarize(weights);

        assertEquals(1, first.students().size());
        var original = first.students().get(7L);
        assertEquals(List.of(100d, 80d, 60d, 40d, 70d), original.values());
        assertEquals(2, original.evidence().tasks());
        assertEquals(70d, original.score().official());
        assertEquals(70d, first.average().grade());
        assertEquals(35d, second.average().grade());
        assertEquals(62.5d, second.students().get(7L).score().official());
        assertNull(second.students().get(8L).score().official());
        assertEquals(62.5d, second.average().score().official());
        assertEquals(1, second.complete());
        assertEquals(List.of(2, 1, 1, 1, 1), second.counts());
    }

    @Test void incompleteEvidenceCannotBeCombinedAcrossStudents() {
        var data = new CourseProfiles();
        data.add(Map.of("studentId", 1L, "assignmentId", 3L, "itemA", 0, "itemB", 4));
        data.add(Map.of("studentId", 2L, "assignmentId", 3L, "itemC", 4, "itemD", 4, "itemE", 4));
        data.add(Map.of("studentId", 3L));
        var summary = data.summarize(equalWeights());
        assertEquals(3, summary.students().size());
        assertEquals(0, summary.students().get(3L).evidence().tasks());
        assertEquals(List.of(0, 0, 0, 0, 0), summary.counts());
        assertNull(summary.average().grade());
        assertNull(summary.average().score().official());
        assertThrows(IllegalArgumentException.class,
                () -> LiteracyRubric.aggregate(Map.of(1L, Map.of("A", 5))));
    }

    @Test void concurrentReadersKeepTheirOwnWeightsAfterCollection() throws Exception {
        var data = sample();
        var weights = equalWeights();
        weights.put(CODES.get(0), 0d);
        var pool = Executors.newFixedThreadPool(4);
        try {
            for (int round = 0; round < 50; round++) {
                var left = pool.submit(() -> data.summarize(equalWeights()));
                var right = pool.submit(() -> data.summarize(weights));
                var a = left.get(5, TimeUnit.SECONDS);
                var b = right.get(5, TimeUnit.SECONDS);
                assertEquals(70d, a.students().get(7L).score().official());
                assertEquals(62.5d, b.students().get(7L).score().official());
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
