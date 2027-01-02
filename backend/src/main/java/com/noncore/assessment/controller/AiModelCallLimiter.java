package com.noncore.assessment.controller;

import com.noncore.assessment.config.AiConfigProperties;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;
import java.util.function.Supplier;

/** One grading permit per request, including all sequential samples and batch items. */
@Component
final class AiModelCallLimiter implements AutoCloseable {
    private final AiStreamPool pool;

    AiModelCallLimiter(AiConfigProperties config) {
        var limits = config == null ? new AiConfigProperties() : config;
        pool = new AiStreamPool("grading", limits.getGradingStreamLimit());
    }

    <T> T call(Supplier<T> operation) {
        return pool.call(operation);
    }

    SseEmitter open(Supplier<BiConsumer<SseEmitter, AtomicBoolean>> prepare) {
        return pool.open(prepare);
    }

    @Override
    public void close() {
        pool.close();
    }
}
