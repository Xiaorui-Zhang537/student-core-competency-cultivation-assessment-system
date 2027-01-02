package com.noncore.assessment.controller;

import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.Map;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Supplier;

/** Reserve capacity before charging quota or creating messages. Model calls can outlive a disconnect. */
final class AiStreamPool implements AutoCloseable {
    static final class Busy extends RuntimeException {}

    private final Semaphore slots;
    private final ThreadPoolExecutor workers;
    private final ScheduledThreadPoolExecutor timer;

    AiStreamPool(String name, int limit) {
        if (limit < 1 || limit > 256) throw new IllegalArgumentException("Invalid stream limit for " + name);
        slots = new Semaphore(limit);
        var sequence = new AtomicInteger();
        ThreadFactory threads = runnable -> {
            var thread = new Thread(runnable, "ai-" + name + "-" + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
        workers = new ThreadPoolExecutor(limit, limit, 60, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(limit), threads);
        workers.allowCoreThreadTimeOut(true);
        timer = new ScheduledThreadPoolExecutor(1, threads);
        timer.setRemoveOnCancelPolicy(true);
    }

    private void acquire() {
        if (workers.isShutdown() || !slots.tryAcquire()) throw new Busy();
    }

    <T> T call(Supplier<T> operation) {
        acquire();
        try {
            return operation.get();
        } finally {
            slots.release();
        }
    }

    SseEmitter open(Supplier<BiConsumer<SseEmitter, AtomicBoolean>> prepare) {
        return open(new SseEmitter(TimeUnit.MINUTES.toMillis(20)), prepare);
    }

    SseEmitter open(SseEmitter emitter, Supplier<BiConsumer<SseEmitter, AtomicBoolean>> prepare) {
        acquire();
        boolean submitted = false;
        try {
            var work = prepare.get();
            var stopped = new AtomicBoolean();
            var task = new FutureTask<Void>(() -> {
                if (!stopped.get()) work.accept(emitter, stopped);
                return null;
            });
            Runnable disconnect = () -> {
                if (stopped.compareAndSet(false, true)) task.cancel(true);
            };
            emitter.onCompletion(disconnect);
            emitter.onTimeout(disconnect);
            emitter.onError(error -> disconnect.run());
            workers.execute(() -> {
                ScheduledFuture<?> heartbeat = null;
                try {
                    heartbeat = timer.scheduleWithFixedDelay(() -> {
                        if (stopped.get()) return;
                        try {
                            emitter.send(SseEmitter.event().name("ping").data(Map.of("ts", System.currentTimeMillis())));
                        } catch (Exception error) {
                            disconnect.run();
                        }
                    }, 15, 15, TimeUnit.SECONDS);
                    task.run();
                    if (!task.isCancelled()) task.get();
                } catch (CancellationException ignored) {
                    // The client closed the stream.
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                } catch (ExecutionException | RejectedExecutionException failure) {
                    emitter.completeWithError(failure);
                } finally {
                    stopped.set(true);
                    if (heartbeat != null) heartbeat.cancel(false);
                    // Only release when work exits, including providers that ignore interruption.
                    slots.release();
                }
            });
            submitted = true;
            return emitter;
        } catch (RejectedExecutionException rejected) {
            throw new Busy();
        } finally {
            if (!submitted) slots.release();
        }
    }

    @Override public void close() {
        workers.shutdownNow();
        timer.shutdownNow();
    }
}
