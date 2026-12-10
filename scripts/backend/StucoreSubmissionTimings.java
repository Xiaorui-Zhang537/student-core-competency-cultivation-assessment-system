import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import com.zaxxer.hikari.metrics.IMetricsTracker;
import com.zaxxer.hikari.metrics.MetricsTrackerFactory;
import org.apache.ibatis.executor.Executor;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Signature;

@Intercepts(@Signature(type = Executor.class, method = "update", args = {MappedStatement.class, Object.class}))
class StucoreSubmissionTimings implements Interceptor {
    private static final String MAPPERS = "com.noncore.assessment.mapper.";
    private volatile Batch active;
    private final ThreadLocal<Boolean> mixedWrite = new ThreadLocal<>();

    void enterHttp(String method) {
        Batch b = active;
        if (b != null && b.mixed) mixedWrite.set("POST".equals(method));
    }

    void leaveHttp() {
        mixedWrite.remove();
    }

    private static final class Batch {
        final boolean mixed;
        final ConcurrentLinkedQueue<Long> reads = new ConcurrentLinkedQueue<>();
        final ConcurrentLinkedQueue<Long> writes = new ConcurrentLinkedQueue<>();

        Batch(boolean mixed) { this.mixed = mixed; }

        final ConcurrentLinkedQueue<Long> acquire = new ConcurrentLinkedQueue<>();
        final ConcurrentLinkedQueue<Long> hold = new ConcurrentLinkedQueue<>();
        final ConcurrentLinkedQueue<Long> counter = new ConcurrentLinkedQueue<>();
        final ConcurrentLinkedQueue<Long> insert = new ConcurrentLinkedQueue<>();
        final AtomicInteger timeouts = new AtomicInteger();
    }

    MetricsTrackerFactory poolMetrics() {
        return (name, stats) -> new IMetricsTracker() {
            @Override
            public void recordConnectionAcquiredNanos(long nanos) {
                Batch b = active;
                if (b == null) return;
                b.acquire.add(nanos);
                if (b.mixed) {
                    Boolean write = mixedWrite.get();
                    if (write != null) (write ? b.writes : b.reads).add(nanos);
                }
            }

            @Override
            public void recordConnectionUsageMillis(long millis) {
                Batch b = active;
                if (b != null) b.hold.add(TimeUnit.MILLISECONDS.toNanos(millis));
            }

            @Override
            public void recordConnectionTimeout() {
                Batch b = active;
                if (b != null) b.timeouts.incrementAndGet();
            }
        };
    }

    @Override
    public Object intercept(Invocation invocation) throws Throwable {
        Batch b = active;
        if (b == null) return invocation.proceed();
        String mapper = ((MappedStatement) invocation.getArgs()[0]).getId();
        ConcurrentLinkedQueue<Long> metric = switch (mapper) {
            case MAPPERS + "AssignmentMapper.updateSubmissionCount" -> b.counter;
            case MAPPERS + "SubmissionMapper.insertSubmission" -> b.insert;
            default -> null;
        };
        if (metric == null) return invocation.proceed();
        long start = System.nanoTime();
        try {
            return invocation.proceed();
        } finally {
            metric.add(System.nanoTime() - start);
        }
    }

    void start() {
        if (active != null) throw new IllegalStateException("a batch is already being measured");
        active = new Batch(false);
    }

    void startMixed() {
        if (active != null) throw new IllegalStateException("a batch is already being measured");
        active = new Batch(true);
    }

    void finishMixed(int reads, int writes, String label) {
        Batch b = active;
        active = null;
        if (b == null || !b.mixed) throw new IllegalStateException("no active mixed measurement");
        StucoreSubmissionJdbc.eq(b.acquire.size(), b.reads.size() + b.writes.size());
        StucoreSubmissionJdbc.eq(b.reads.size(), reads);
        StucoreSubmissionJdbc.eq(b.writes.size(), writes);
        StucoreSubmissionJdbc.eq(b.counter.size(), writes);
        StucoreSubmissionJdbc.eq(b.insert.size(), writes);
        StucoreSubmissionJdbc.eq(b.timeouts.get(), 0);
        System.out.printf("POOL %s: read acquire p95=%s, write acquire p95=%s, timeouts=%d%n",
                label, formatP95(b.reads), formatP95(b.writes), b.timeouts.get());
    }

    private static String formatP95(ConcurrentLinkedQueue<Long> values) {
        return values.isEmpty() ? "n/a" : String.format(java.util.Locale.ROOT, "%.1f ms", p95(values));
    }

    void finish(int size, String label) {
        Batch b = active;
        active = null;
        if (b == null) throw new IllegalStateException("no active measurement");
        StucoreSubmissionJdbc.eq(b.acquire.size(), size);
        StucoreSubmissionJdbc.eq(b.hold.size(), size);
        StucoreSubmissionJdbc.eq(b.counter.size(), size);
        StucoreSubmissionJdbc.eq(b.insert.size(), size);
        StucoreSubmissionJdbc.eq(b.timeouts.get(), 0);
        System.out.printf("TIMING %s (%d): pool acquire p95=%.1f ms, connection held p95=%.1f ms, "
                        + "counter SQL p95=%.1f ms, insert SQL p95=%.1f ms, pool timeouts=%d%n",
                label, size, p95(b.acquire), p95(b.hold), p95(b.counter), p95(b.insert), b.timeouts.get());
    }

    private static double p95(ConcurrentLinkedQueue<Long> values) {
        long[] nanos = values.stream().mapToLong(Long::longValue).sorted().toArray();
        return nanos[(int) Math.ceil(nanos.length * 0.95) - 1] / 1e6;
    }
}
