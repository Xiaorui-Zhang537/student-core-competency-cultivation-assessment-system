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
    private final Map<Long, Student> results = new HashMap<>();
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

    private static Double mean(Collection<Double> values) {
        var avg = values.stream().filter(Objects::nonNull).mapToDouble(Double::doubleValue).average();
        return avg.isPresent() ? round(avg.getAsDouble()) : null;
    }

    public Summary summarize(Map<String, Double> weights) {
        students.forEach((student, tasks) -> {
            var evidence = new HashMap<Long, Map<String, Integer>>();
            tasks.forEach((id, task) -> evidence.put(id, task.evidence));
            var ai = LiteracyRubric.aggregate(evidence);
            var values = new ArrayList<Double>();
            for (String code : CODES.subList(0, 4)) values.add(mean(tasks.values().stream().map(w -> w.scores.get(code)).toList()));
            values.add(ai.percent());
            results.put(student, new Student(values, mean(tasks.values().stream().map(w -> w.grade).toList()),
                    calculate(values, weights), ai));
        });
        var means = new ArrayList<Double>();
        var counts = new ArrayList<Integer>();
        for (int i = 0; i < CODES.size(); i++) {
            int pos = i;
            var observations = results.values().stream().map(r -> r.values().get(pos)).filter(Objects::nonNull).toList();
            counts.add(observations.size());
            means.add(mean(observations));
        }
        var complete = results.values().stream().map(r -> r.score().official()).filter(Objects::nonNull).toList();
        // Never fabricate a full profile by combining partial data from different students.
        var score = calculate(means, weights);
        return new Summary(results, new Student(means, mean(results.values().stream().map(Student::grade).toList()),
                new Score(score.provisional(), mean(complete), score.coverage(), score.missing()), null),
                complete.size(), counts);
    }
}
