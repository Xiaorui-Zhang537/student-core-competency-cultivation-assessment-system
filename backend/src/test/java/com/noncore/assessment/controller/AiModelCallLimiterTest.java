package com.noncore.assessment.controller;

import com.noncore.assessment.config.AiConfigProperties;
import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class AiModelCallLimiterTest {
    @Test
    void rejectsWhenAllSlotsAreBusyAndReleasesAfterCompletion() throws Exception {
        var config = new AiConfigProperties();
        config.setGradingCallLimit(1);
        var limiter = new AiModelCallLimiter(config);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var worker = Executors.newSingleThreadExecutor();
        try {
            var future = worker.submit(() -> limiter.call(() -> {
                entered.countDown();
                try {
                    release.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    fail(e);
                }
                return "done";
            }));
            assertTrue(entered.await(2, TimeUnit.SECONDS));
            assertThrows(AiModelCallLimiter.Busy.class, () -> limiter.call(() -> "unexpected"));
            release.countDown();
            assertEquals("done", future.get(2, TimeUnit.SECONDS));
            assertEquals("after-release", limiter.call(() -> "after-release"));
        } finally {
            release.countDown();
            worker.shutdownNow();
        }
    }

    @Test
    void releasesSlotWhenProviderFails() {
        var limiter = new AiModelCallLimiter(null);
        assertThrows(IllegalStateException.class,
                () -> limiter.call(() -> { throw new IllegalStateException("provider"); }));
        assertEquals("recovered", limiter.call(() -> "recovered"));
    }

    @Test
    void rejectsInvalidLimits() {
        var config = new AiConfigProperties();
        config.setGradingCallLimit(0);
        assertThrows(IllegalArgumentException.class, () -> new AiModelCallLimiter(config));
    }
}
