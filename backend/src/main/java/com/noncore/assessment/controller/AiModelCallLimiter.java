package com.noncore.assessment.controller;

import com.noncore.assessment.config.AiConfigProperties;

import java.util.Objects;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;

/**
 * Bounds synchronous model calls as well as calls made inside the SSE worker.
 * A rejected call fails fast so request threads do not accumulate behind a slow provider.
 */
public final class AiModelCallLimiter {
    public static final class Busy extends RuntimeException {
        public Busy() {
            super("AI grading capacity exhausted");
        }
    }

    private final Semaphore slots;

    public AiModelCallLimiter(AiConfigProperties config) {
        int limit = config == null ? 8 : config.getGradingCallLimit();
        if (limit < 1 || limit > 256) {
            throw new IllegalArgumentException("Invalid grading call limit");
        }
        this.slots = new Semaphore(limit, true);
    }

    public <T> T call(Supplier<T> operation) {
        Objects.requireNonNull(operation, "operation");
        if (!slots.tryAcquire()) throw new Busy();
        try {
            return operation.get();
        } finally {
            slots.release();
        }
    }
}
