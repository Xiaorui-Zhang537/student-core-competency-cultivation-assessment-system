package com.noncore.assessment.service.ability;

import java.util.*;
import static com.noncore.assessment.service.ability.CompetencyProfile.*;

/** First reduce by student and assignment. Only then average students for the class series. */
public final class CourseProfiles {
    private static final class Work {
        final Map<String, Double> scores = new HashMap<>();
        final Map<String, Integer> evidence = new HashMap<>();
        Double grade;
    }

    private final Map<Long, Map<Long, Work>> students = new HashMap<>();
    public record Student(List<Double> values, Double grade, Score score, LiteracyRubric.Evidence evidence) {}
    public record Summary(Map<Long, Student> students, Student average, int complete, List<Integer> counts) {}

    private Work work(long student, long assignment) {
        return students.computeIfAbsent(student, k -> new HashMap<>()).computeIfAbsent(assignment, k -> new Work());
    }

    public void add(Map<String, Object> row) {
        long id = ((Number) row.get("studentId")).longValue();
        var tasks = students.computeIfAbsent(id, k -> new HashMap<>());
        if (!(row.get("assignmentId") instanceof Number assignment)) return;
        Work work = tasks.computeIfAbsent(assignment.longValue(), k -> new Work());
        if (row.get("gradePercent") instanceof Number grade) work.grade = grade.doubleValue();
        if (row.get("code") instanceof String code && CODES.subList(0, 4).contains(code)
                && row.get("score") instanceof Number score && row.get("maxScore") instanceof Number max
                && max.doubleValue() > 0 && score.doubleValue() >= 0 && score.doubleValue() <= max.doubleValue()) {
            work.scores.putIfAbsent(code, score.doubleValue() * 100 / max.doubleValue());
        }
        for (String code : LiteracyRubric.CODES) {
            if (row.get("item" + code) instanceof Number v && v.intValue() >= 0 && v.intValue() <= 4) {
                work.evidence.put(code, v.intValue());
            }
        }
    }

    /** Only published historical writing reports can fill gaps. Ignore old grades and AI self-reports. */
    public void supplement(long id, long assignment, Map<String, Double> scores) {
        if (!students.containsKey(id)) return;
        var target = work(id, assignment);
        for (String code : CODES.subList(0, 4)) {
            Double value = scores.get(code);
            if (value != null && value >= 0 && value <= 100) target.scores.putIfAbsent(code, value);
        }
    }

    private static final class Mean {
        private final DoubleSummaryStatistics stats = new DoubleSummaryStatistics();

        void add(Double value) {
            if (value != null) stats.accept(value);
        }

        int count() {
            return Math.toIntExact(stats.getCount());
        }

        Double value() {
            return count() == 0 ? null : round(stats.getAverage());
        }
    }

    private static Student summarizeStudent(Collection<Work> tasks, Map<String, Double> weights) {
        var evidence = new LiteracyRubric.Accumulator();
        var grades = new Mean();
        var dimensions = new Mean[4];
        Arrays.setAll(dimensions, i -> new Mean());
        for (Work task : tasks) {
            grades.add(task.grade);
            evidence.add(task.evidence);
            for (int i = 0; i < dimensions.length; i++) {
                dimensions[i].add(task.scores.get(CODES.get(i)));
            }
        }
        var ai = evidence.finish();
        var values = new ArrayList<Double>(CODES.size());
        for (Mean dimension : dimensions) values.add(dimension.value());
        values.add(ai.percent());
        return new Student(values, grades.value(), calculate(values, weights), ai);
    }

    public Summary summarize(Map<String, Double> weights) {
        // Each summary owns its student map, including when the same data is reweighted.
        var results = new HashMap<Long, Student>();
        students.forEach((id, tasks) -> results.put(id, summarizeStudent(tasks.values(), weights)));

        var grades = new Mean();
        var complete = new Mean();
        var dimensions = new Mean[CODES.size()];
        Arrays.setAll(dimensions, i -> new Mean());
        for (Student student : results.values()) {
            grades.add(student.grade());
            complete.add(student.score().official());
            for (int i = 0; i < dimensions.length; i++) {
                dimensions[i].add(student.values().get(i));
            }
        }
        var means = new ArrayList<Double>(dimensions.length);
        var counts = new ArrayList<Integer>(dimensions.length);
        for (Mean dimension : dimensions) {
            means.add(dimension.value());
            counts.add(dimension.count());
        }
        // Never fabricate a full profile by combining partial data from different students.
        var score = calculate(means, weights);
        return new Summary(results, new Student(means, grades.value(),
                new Score(score.provisional(), complete.value(), score.coverage(), score.missing()), null),
                complete.count(), counts);
    }
}
