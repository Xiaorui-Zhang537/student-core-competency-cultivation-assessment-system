package com.noncore.assessment.service.ai;

import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

/** Pinned mainland text grading snapshots. Rates in CNY per million tokens, before discounts. */
public enum GradingModel {
    SEED_20_PRO("volc/doubao-seed-2.0-pro", "doubao-seed-2-0-pro-260215", "Doubao Seed 2.0 Pro", 32, "3.2", "16"),
    SEED_PRO("volc/doubao-seed-2.1-pro", "doubao-seed-2-1-pro-260915", "Doubao Seed 2.1 Pro", 1024, "6", "30"),
    SEED_LITE("volc/doubao-seed-2.1-lite", "doubao-seed-2-1-lite-260915", "Doubao Seed 2.1 Lite", 1024, "0.8", "2.7"),
    QWEN_PLUS("qwen/qwen3.7-plus", "qwen3.7-plus-2026-05-26", "Qwen3.7 Plus", 256, "2", "8"),
    QWEN_FLASH("qwen/qwen3.7-flash", "qwen3.7-flash-2026-07-15", "Qwen3.7 Flash", 32, "0.2", "0.8");

    public static final Set<String> IDS = Arrays.stream(values()).map(m -> m.id).collect(Collectors.toUnmodifiableSet());
    public final String id;
    public final String snapshot;
    public final String label;
    private final int inputLimit;
    private final BigDecimal inputRate;
    private final BigDecimal outputRate;

    GradingModel(String id, String snapshot, String label, int limitK, String inputRate, String outputRate) {
        this.id = id;
        this.snapshot = snapshot;
        this.label = label;
        this.inputLimit = limitK * 1024;
        this.inputRate = new BigDecimal(inputRate);
        this.outputRate = new BigDecimal(outputRate);
    }

    public boolean isQwen() { return id.startsWith("qwen/"); }

    public static GradingModel require(String id) {
        for (GradingModel model : values()) if (model.id.equals(id)) return model;
        throw new BusinessException(ErrorCode.INVALID_PARAMETER, "未知的批改模型，请刷新模型列表");
    }

    /** Only the verified first text price tier. Unknown or higher tiers must not look free. */
    public BigDecimal listCost(long input, long output) {
        if (input <= 0 || input > inputLimit || output < 0) return null;
        return inputRate.multiply(BigDecimal.valueOf(input))
                .add(outputRate.multiply(BigDecimal.valueOf(output))).movePointLeft(6);
    }
}
