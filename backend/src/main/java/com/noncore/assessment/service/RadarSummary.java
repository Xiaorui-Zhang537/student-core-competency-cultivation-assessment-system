package com.noncore.assessment.service;

import java.util.Map;

/** 能力面积和成绩交叉分类是两个独立指标。调用方负责区分缺项和零分。 */
public record RadarSummary(double area, String classification) {
    public static RadarSummary from(Map<String, Double> scores) {
        return of(scores.get("MORAL_COGNITION"), scores.get("LEARNING_ATTITUDE"),
                scores.get("LEARNING_ABILITY"), scores.get("LEARNING_METHOD"), scores.get("ACADEMIC_GRADE"));
    }

    public static RadarSummary of(Double moral, Double attitude, Double ability, Double strategy, Double grade) {
        // 现有四条能力轴的相邻乘积之和 = 两组对角线端点和之积，满分面积归一化为 100。
        double first = value(moral) + value(ability);
        double second = value(attitude) + value(strategy);
        double area = Math.round(Math.min(100.0, Math.max(0.0, first * second / 400.0)) * 10.0) / 10.0;

        // 保留既有 A–D 的业务含义，成绩仅参与交叉分类，不参与能力面积和默认排序。
        boolean abilityHigh = (first + second) / 4 >= 75;
        boolean gradeHigh = value(grade) >= 75;
        String classification = abilityHigh ? (gradeHigh ? "A" : "B") : (gradeHigh ? "C" : "D");
        return new RadarSummary(area, classification);
    }

    private static double value(Double score) {
        return score == null || !Double.isFinite(score) ? 0 : score;
    }
}
