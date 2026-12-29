package com.noncore.assessment.service.ability;

import org.junit.jupiter.api.Test;

import java.util.*;

import static com.noncore.assessment.service.ability.CompetencyProfile.*;
import static org.junit.jupiter.api.Assertions.*;

class CompetencyProfileTest {
    private Score profile(Double ai, Map<String,Double> weights) {
        return calculate(Arrays.asList(80d,75d,85d,70d,ai), weights);
    }

    @Test void incompleteProfileDoesNotRankOrImpute() {
        var partial = profile(null, equalWeights());
        assertNull(partial.official());
        assertEquals(77.5, partial.provisional());
        assertEquals(80.0, partial.coverage());
        assertEquals(List.of("AI_LITERACY"), partial.missing());
        assertNull(calculate(Collections.nCopies(5,null),equalWeights()).provisional());
        assertNull(delta(null, 75d));
        assertEquals(80d, profile(90d, equalWeights()).official());
        assertEquals(62d, profile(0d, equalWeights()).official());
    }

    @Test void weightsDoNotCarryOverFromGrade() {
        var weights = equalWeights();
        weights.replaceAll((code, v) -> code.equals("AI_LITERACY") ? 1d : 2.25);
        assertEquals(78.75, profile(90d, weights).official());
        weights.put("ACADEMIC_GRADE", weights.remove("AI_LITERACY"));
        assertThrows(IllegalArgumentException.class, () -> profile(90d, weights));
        for (double invalid : List.of(-1d, 10.1, Double.NaN, 0.001, 0d)) {
            weights.clear();
            CODES.forEach(code -> weights.put(code,invalid));
            assertThrows(IllegalArgumentException.class, () -> profile(90d, weights));
        }
    }

    @Test void gradeCannotChangeCompetencyOrClassStudentWeight() {
        for (double grade : List.of(88d,50d)) {
            var data = new CourseProfiles();
            for (long task : List.of(1L,2L)) {
                for (String code : CODES.subList(0,4)) {
                    var row = new HashMap<String,Object>();
                    row.put("studentId",1L);
                    row.put("assignmentId",task);
                    row.put("code",code);
                    row.put("score",4);
                    row.put("maxScore",5);
                    row.put("gradePercent",grade);
                    for (String item : LiteracyRubric.CODES) row.put("item"+item,0);
                    data.add(row);
                }
            }
            data.add(Map.of("studentId",2L,"assignmentId",3L,"score",2,"maxScore",5,"code",CODES.get(0)));
            var result = data.summarize(equalWeights());
            assertEquals(grade,result.students().get(1L).grade());
            assertEquals(64d,result.students().get(1L).score().official());
            assertEquals(60d,result.average().values().get(0));
            assertEquals(64d,result.average().score().official());
            assertEquals(1,result.complete());
            assertEquals(List.of(2,1,1,1,1),result.counts());
        }
    }

    @Test void evidenceMustSpanTwoDistinctTasks() {
        var items = Map.of("A",4,"B",4,"C",4,"D",2,"E",4);
        assertNull(LiteracyRubric.aggregate(Map.of(1L,items)).percent());
        assertNull(LiteracyRubric.aggregate(Map.of(1L,items,2L,Map.of())).percent());
        assertNull(LiteracyRubric.aggregate(Map.of(1L,Map.of("A",0),2L,Map.of("C",3))).percent());
        assertEquals(90d, LiteracyRubric.aggregate(Map.of(1L,items,2L,Map.of("A",4))).percent());
    }

    @Test void rejectUnsupportedZeroDuplicateAndMissingComparison() {
        String source = "I rejected the advice because the source says confidence, not grades.";
        var items = new ArrayList<LiteracyRubric.Item>();
        for (String code : LiteracyRubric.CODES)
            items.add(new LiteracyRubric.Item(code,"insufficient",null,"","","",""));
        assertEquals(5,LiteracyRubric.validate(source,items).size());
        items.set(2,new LiteracyRubric.Item("C","scored",0,"I rejected the advice","","reason",""));
        assertThrows(IllegalArgumentException.class, () -> LiteracyRubric.validate(source,items));
        items.set(2,new LiteracyRubric.Item("C","scored",3,"I rejected the advice","the source says confidence","reason",""));
        assertEquals(3,LiteracyRubric.validate(source,items).get(2).score());
        items.set(0,items.get(2));
        assertThrows(IllegalArgumentException.class, () -> LiteracyRubric.validate(source,items));
        items.set(0,new LiteracyRubric.Item("A","insufficient",0,"","","",""));
        assertThrows(IllegalArgumentException.class, () -> LiteracyRubric.validate(source,items));
    }
}
