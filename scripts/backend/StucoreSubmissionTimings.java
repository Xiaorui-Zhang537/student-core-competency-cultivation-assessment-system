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

    private static final class Batch {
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
                if (b != null) b.acquire.add(nanos);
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
        active = new Batch();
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
