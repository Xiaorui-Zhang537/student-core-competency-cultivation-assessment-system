package com.noncore.assessment.controller;

import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.dto.request.AiChatRequest;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.service.AiModelRegistryService;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.ClassPathBeanDefinitionScanner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class AiModelCallLimiterTest {
    private static final String MODEL = "volc/doubao-seed-2.1-pro";

    private AiConfigProperties config(int limit) {
        var config = new AiConfigProperties();
        config.setGradingStreamLimit(limit);
        return config;
    }

    @Test
    void springDiscoversOneSharedLimiterAndClosesIt() {
        AiModelCallLimiter limiter;
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(AiConfigProperties.class, () -> config(1));
            var scanner = new ClassPathBeanDefinitionScanner(context);
            scanner.addExcludeFilter((metadata, factory) -> !metadata.getClassMetadata().getClassName()
                    .equals(AiModelCallLimiter.class.getName()));
            scanner.scan(AiModelCallLimiter.class.getPackageName());
            context.refresh();
            limiter = context.getBean(AiModelCallLimiter.class);
            assertSame(limiter, context.getBean(AiModelCallLimiter.class));
            limiter.call(() -> assertThrows(AiStreamPool.Busy.class, () -> limiter.call(() -> "unexpected")));
        }
        assertThrows(AiStreamPool.Busy.class, () -> limiter.call(() -> "closed"));
    }

    @Test
    void rejectsWholeRequestsBeforeReadingFilesStartingSamplesOrOpeningStreams() {
        var config = config(1);
        var models = new AiModelRegistryService(config, null) {
            @Override public String requireTeacherGradingModel(String requested) { return MODEL; }
        };
        try (var limiter = new AiModelCallLimiter(config)) {
            var controller = new AiController(null, null, null, null, null, null, models, null,
                    null, null, config, null, limiter) {
                @Override protected Long getCurrentUserId() { return 7L; }
            };
            var jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID())) {
                @Override public <T> List<T> query(String sql, RowMapper<T> mapper, Object... args) {
                    assertArrayEquals(new Object[]{1L, 7L}, args);
                    return super.query("SELECT 'synthetic', 'digest', 2, 0, NULL", mapper);
                }
            };
            var literacy = new LiteracyReviewController(null, jdbc, models, null, null, limiter) {
                @Override protected Long getCurrentUserId() { return 7L; }
            };
            try {
                limiter.call(() -> {
                    var request = new AiChatRequest();
                    request.setSamples(3);
                    assertThrows(AiStreamPool.Busy.class, () -> controller.gradeByFiles(Map.of("fileIds", List.of(1L))));
                    assertThrows(AiStreamPool.Busy.class, () -> controller.gradeEssay(request));
                    assertThrows(AiStreamPool.Busy.class, () -> controller.gradeEssayBatch(List.of(request, request)));
                    assertThrows(AiStreamPool.Busy.class, () -> controller.gradeEssayStream(request));
                    assertThrows(BusinessException.class, () -> literacy.preview(1L,
                            new LiteracyReviewController.Preview("digest", 1, MODEL, false)));
                    assertThrows(AiStreamPool.Busy.class, () -> literacy.preview(1L,
                            new LiteracyReviewController.Preview("digest", 2, MODEL, false)));
                    return null;
                });
                for (var response : List.of(controller.busyStream(), literacy.busyGradingCall())) {
                    assertEquals(503, response.getStatusCode().value());
                    assertEquals("15", response.getHeaders().getFirst("Retry-After"));
                }
            } finally {
                controller.stopStreams();
            }
        }
    }

    @Test
    void runningStreamBlocksSynchronousWork() throws InterruptedException {
        var started = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        try (var limiter = new AiModelCallLimiter(config(1))) {
            limiter.open(() -> (emitter, stopped) -> {
                started.countDown();
                try {
                    finish.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
            });
            try {
                assertTrue(started.await(5, TimeUnit.SECONDS));
                assertThrows(AiStreamPool.Busy.class, () -> limiter.call(() -> "unexpected"));
            } finally {
                finish.countDown();
            }
        }
    }

    @Test
    void failureReleasesCapacityAndInvalidLimitsFailFast() {
        try (var limiter = new AiModelCallLimiter(config(1))) {
            assertThrows(IllegalStateException.class, () -> limiter.call(() -> { throw new IllegalStateException(); }));
            assertEquals("recovered", limiter.call(() -> "recovered"));
        }
        for (int limit : List.of(0, 257)) {
            assertThrows(IllegalArgumentException.class, () -> new AiModelCallLimiter(config(limit)));
        }
    }
}
