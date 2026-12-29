package com.noncore.assessment.controller;

import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

class AiStreamPoolTest {
    private static class Client extends SseEmitter {
        Runnable timeout;
        @Override public void onTimeout(Runnable handler) { timeout = handler; }
    }

    @Test
    void disconnectDoesNotFreeCapacityUntilTheProviderExits() throws Exception {
        var started = new CountDownLatch(1);
        var interrupted = new CountDownLatch(1);
        var exit = new CountDownLatch(1);
        var client = new Client();
        var prepared = new AtomicBoolean();
        try (var pool = new AiStreamPool("test", 1)) {
            pool.open(client, () -> (emitter, closed) -> {
                started.countDown();
                try {
                    exit.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException expected) {
                    if (closed.get()) interrupted.countDown();
                    try { exit.await(5, TimeUnit.SECONDS); } catch (InterruptedException ignored) {}
                }
            });
            assertTrue(started.await(3, TimeUnit.SECONDS));
            client.timeout.run();
            client.timeout.run();
            assertTrue(interrupted.await(3, TimeUnit.SECONDS));
            assertThrows(AiStreamPool.Busy.class, () -> pool.open(() -> {
                prepared.set(true);
                return (emitter, closed) -> {};
            }));
            assertFalse(prepared.get());
            exit.countDown();
            var next = new CountDownLatch(1);
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (true) {
                try {
                    pool.open(() -> (emitter, closed) -> next.countDown());
                    break;
                } catch (AiStreamPool.Busy busy) {
                    if (System.nanoTime() > until) fail("The completed stream kept its permit");
                    Thread.sleep(5);
                }
            }
            assertTrue(next.await(3, TimeUnit.SECONDS));
        } finally {
            exit.countDown();
        }
    }

    @Test
    void setupFailureAndShutdownNeverAcceptUnboundedWork() throws Exception {
        assertThrows(IllegalArgumentException.class, () -> new AiStreamPool("bad", 0));
        var pool = new AiStreamPool("test", 1);
        try (pool) {
            assertThrows(IllegalArgumentException.class, () -> pool.open(() -> { throw new IllegalArgumentException(); }));
            var ready = new CountDownLatch(1);
            var emitter = pool.open(() -> (out, closed) -> ready.countDown());
            assertEquals(1_200_000L, emitter.getTimeout());
            assertTrue(ready.await(3, TimeUnit.SECONDS));
        }
        assertThrows(AiStreamPool.Busy.class, () -> pool.open(() -> fail("setup after shutdown")));
    }
}
