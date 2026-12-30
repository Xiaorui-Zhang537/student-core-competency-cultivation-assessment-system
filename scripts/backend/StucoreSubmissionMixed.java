import java.net.URI;
import java.sql.Connection;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;
import javax.sql.DataSource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;

class StucoreSubmissionMixed {
    private static final long GRADED_ASSIGNMENT = 1500;
    private static final int CLASS_SIZE = 200;
    private static final ObjectMapper JSON = new ObjectMapper();
    private enum Mode { READ_ONLY, WRITE_ONLY, MIXED }
    private record Read(long student, long submission, long grade, int offset) {}
    private record Result(long id, long nanos, long dispatched) {}
    private record Job(long student, Read read, String content, HttpRequest request) {}

    static void run(JdbcTemplate jdbc, int port, StucoreSubmissionTimings timings, DataSource pool) throws Exception {
        var reads = fixtures(jdbc);
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .version(HttpClient.Version.HTTP_1_1).build();
        var workers = Executors.newFixedThreadPool(CLASS_SIZE);
        try {
            System.out.println("MIX benchmark: same 50-cap pool, reference batches match each mixed component's request count");
            batch(jdbc, port, client, workers, timings, reads, 1501, 24, Mode.MIXED, "warmup", 0);
            long assignment = 1502;
            for (int size : new int[]{50, 100, 200}) {
                Mode[] modes = Mode.values();
                for (int round = 0; round < modes.length; round++) {
                    for (int step = 0; step < modes.length; step++) {
                        Mode mode = modes[(round + step) % modes.length];
                        batch(jdbc, port, client, workers, timings, reads, assignment++, size, mode,
                                "n=" + size + " round=" + (round + 1) + " " + mode, 0);
                    }
                }
            }
            System.out.println("PASS mixed HTTP: all 27 measured batches verified");
            if ("true".equals(System.getenv("STUCORE_HTTP_MIXED_PACED"))) {
                runPacingComparison(jdbc, port, client, workers, timings, reads, pool);
            }
        } finally {
            workers.shutdownNow();
            if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("mixed workers still active");
        }
    }

    private static void runPacingComparison(JdbcTemplate jdbc, int port, HttpClient client, ExecutorService workers,
                                            StucoreSubmissionTimings timings, List<Read> fixtures, DataSource pool)
            throws Exception {
        // Borrow all 50 simultaneously, then release them before each comparison.
        // This keeps connection setup out of the isolated request timing.
        warmPool(pool);
        batch(jdbc, port, client, workers, timings, fixtures, 1550, 24, Mode.MIXED, "PACE warmup", 0);
        long assignment = 1551;
        for (int round = 1; round <= 3; round++) {
            for (int step = 0; step < 2; step++) {
                boolean paced = ((round + step) % 2 == 0);
                warmPool(pool);
                batch(jdbc, port, client, workers, timings, fixtures, assignment++, CLASS_SIZE, Mode.MIXED,
                        "PACE round=" + round + (paced ? " EVEN" : " BURST"),
                        paced ? TimeUnit.MILLISECONDS.toNanos(5) : 0);
            }
        }
        System.out.println("PASS pacing HTTP: all six equal-load batches verified");
    }

    private static void warmPool(DataSource pool) throws Exception {
        var opened = new ArrayList<Connection>(50);
        try {
            for (int i = 0; i < 50; i++) opened.add(pool.getConnection());
        } finally {
            // Try every close even if one fails, while preserving a failure for the caller.
            java.sql.SQLException failure = null;
            for (var connection : opened) {
                try {
                    connection.close();
                } catch (java.sql.SQLException e) {
                    if (failure == null) failure = e;
                    else failure.addSuppressed(e);
                }
            }
            if (failure != null) throw failure;
        }
    }

    private static void waitUntil(long target) throws InterruptedException {
        for (long left; (left = target - System.nanoTime()) > 0; ) {
            if (Thread.interrupted()) throw new InterruptedException("dispatch interrupted");
            LockSupport.parkNanos(left);
        }
    }

    private static List<Read> fixtures(JdbcTemplate jdbc) {
        assignment(jdbc, GRADED_ASSIGNMENT);
        var enrollment = new ArrayList<Object[]>();
        var submissions = new ArrayList<Object[]>();
        var grades = new ArrayList<Object[]>();
        for (int i = 0; i < CLASS_SIZE; i++) {
            long student = 2001 + i, submission = 50001 + i, grade = 60001 + i;
            // The shared fixture already enrolls both attachment and grading test accounts.
            if (student != 2001 && student != 2002) enrollment.add(new Object[]{7L, student});
            submissions.add(new Object[]{submission, GRADED_ASSIGNMENT, student, "graded answer " + i});
            grades.add(new Object[]{grade, student, GRADED_ASSIGNMENT, submission, score(i), "synthetic feedback " + i});
        }
        // No requests reference these rows. They model unrelated completed grading history.
        for (int i = 0; i < 4000; i++) {
            grades.add(new Object[]{61001L + i, 8001L + i, 3000L + i / 200,
                    70001L + i, score(i), "synthetic unrelated"});
            enrollment.add(new Object[]{3000L + i / 200, 8001L + i});
        }
        jdbc.batchUpdate("INSERT INTO enrollments (course_id, student_id, status) VALUES (?, ?, 'active')", enrollment);
        jdbc.batchUpdate("""
                INSERT INTO submissions (id, assignment_id, student_id, content, status, submission_count, submitted_at)
                VALUES (?, ?, ?, ?, 'graded', 1, NOW())
                """, submissions);
        jdbc.batchUpdate("""
                INSERT INTO grades (id, student_id, assignment_id, submission_id, score, feedback, max_score, status, deleted, reviewed_submission_count, published_at)
                VALUES (?, ?, ?, ?, ?, ?, 100, 'published', FALSE, 1, NOW())
                """, grades);
        jdbc.update("UPDATE assignments SET submission_count = ? WHERE id = ?", CLASS_SIZE, GRADED_ASSIGNMENT);
        var result = new ArrayList<Read>();
        for (int i = 0; i < CLASS_SIZE; i++) result.add(new Read(2001L + i, 50001L + i, 60001L + i, i));
        return result;
    }

    private static int score(int i) { return 99 - i % 40; }

    private static void assignment(JdbcTemplate jdbc, long id) {
        jdbc.update("""
                INSERT INTO assignments (id, course_id, teacher_id, title, allow_late, status, assignment_type)
                VALUES (?, 7, 9, 'Synthetic mixed-load assignment', FALSE, 'published', 'normal')
                """, id);
    }

    private static void batch(JdbcTemplate jdbc, int port, HttpClient client, ExecutorService workers,
                              StucoreSubmissionTimings timings, List<Read> fixtures, long assignment, int size,
                              Mode mode, String label, long intervalNanos) throws Exception {
        int readShare = (size * 7 + 5) / 10;
        int nReads = mode == Mode.WRITE_ONLY ? 0 : readShare;
        int nWrites = mode == Mode.READ_ONLY ? 0 : size - readShare;
        if (nWrites != 0) assignment(jdbc, assignment);
        var jobs = new ArrayList<Job>();
        URI target = StucoreSubmissionHttp.target(port, assignment, "submit");
        for (int i = 0, nr = 0, nw = 0; i < nReads + nWrites; i++) {
            // Interleave the two operation types for the mixed batch.
            if (nr < nReads && (nw >= nWrites || nr * nWrites <= nw * nReads)) {
                Read r = fixtures.get(nr++);
                var uri = URI.create("http://127.0.0.1:" + port + "/submissions/" + r.submission + "/grade");
                jobs.add(new Job(r.student, r, null, StucoreSubmissionHttp.request(uri, r.student).GET().build()));
            } else {
                long student = 2001L + readShare + nw++;
                String content = "synthetic mixed write " + student;
                var request = StucoreSubmissionHttp.request(target, student).header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(Map.of("content", content)))).build();
                jobs.add(new Job(student, null, content, request));
            }
        }
        var ready = new CountDownLatch(jobs.size());
        var start = new CountDownLatch(1);
        var inFlight = new AtomicInteger();
        var peak = new AtomicInteger();
        var futures = new ArrayList<Future<Result>>();
        // CountDownLatch establishes visibility for the common monotonic start time.
        long[] epoch = new long[1];
        for (int i = 0; i < jobs.size(); i++) {
            Job job = jobs.get(i);
            long offsetNanos = i * intervalNanos;
            futures.add(workers.submit(() -> {
                ready.countDown();
                if (!start.await(15, TimeUnit.SECONDS)) throw new AssertionError("mixed start timeout");
                if (offsetNanos != 0) waitUntil(epoch[0] + offsetNanos);
                peak.accumulateAndGet(inFlight.incrementAndGet(), Math::max);
                long before = System.nanoTime();
                HttpResponse<String> response;
                try {
                    response = client.send(job.request, HttpResponse.BodyHandlers.ofString());
                } finally {
                    inFlight.decrementAndGet();
                }
                long nanos = System.nanoTime() - before;
                var data = StucoreSubmissionHttp.responseData(JSON, response);
                if (job.read != null) {
                    checkRead(job.read, data);
                    return new Result(job.read.submission, nanos, before);
                }
                StucoreSubmissionJdbc.eq(data.path("assignmentId").asLong(), assignment);
                StucoreSubmissionJdbc.eq(data.path("studentId").asLong(), job.student);
                StucoreSubmissionJdbc.eq(data.path("submissionCount").asInt(), 1);
                StucoreSubmissionJdbc.eq(data.path("status").asText(), "submitted");
                StucoreSubmissionJdbc.eq(data.path("content").asText(), job.content);
                long id = data.path("id").asLong();
                if (id <= 0) throw new AssertionError("missing mixed submission ID");
                return new Result(id, nanos, before);
            }));
        }
        if (!ready.await(15, TimeUnit.SECONDS)) throw new AssertionError("mixed workers not ready");
        timings.startMixed();
        long begin = System.nanoTime();
        epoch[0] = begin;
        start.countDown();
        var readNanos = new long[nReads];
        var writeNanos = new long[nWrites];
        var written = new java.util.HashMap<Long, Job>();
        var dispatch = new long[jobs.size()];
        var dispatchDelay = new long[jobs.size()];
        for (int i = 0, r = 0, w = 0; i < jobs.size(); i++) {
            Job job = jobs.get(i);
            Result result = futures.get(i).get(30, TimeUnit.SECONDS);
            dispatch[i] = result.dispatched;
            dispatchDelay[i] = Math.max(0, result.dispatched - begin - i * intervalNanos);
            if (job.read != null) readNanos[r++] = result.nanos;
            else {
                writeNanos[w++] = result.nanos;
                if (written.put(result.id, job) != null) throw new AssertionError("duplicate mixed submission ID");
            }
        }
        double seconds = (System.nanoTime() - begin) / 1e9;
        timings.finishMixed(nReads, nWrites, label);
        if (!written.isEmpty()) checkWrites(jdbc, assignment, written);
        if (label.startsWith("PACE")) {
            Arrays.sort(dispatch);
            Arrays.sort(dispatchDelay);
            System.out.printf(Locale.ROOT, "DISPATCH %s: planned=%.1f ms, actual=%.1f ms, lateness p95=%.1f ms%n",
                    label, (jobs.size() - 1) * intervalNanos / 1e6,
                    (dispatch[dispatch.length - 1] - dispatch[0]) / 1e6, percentile(dispatchDelay, 0.95));
        }
        System.out.printf(Locale.ROOT, "PASS MIX %s: peak=%d, %s, %s, errors=0%n",
                label, peak.get(), stats("read", readNanos, seconds), stats("write", writeNanos, seconds));
    }

    private static void checkRead(Read r, JsonNode data) {
        StucoreSubmissionJdbc.eq(field(data, "submission_id").asLong(), r.submission);
        StucoreSubmissionJdbc.eq(field(data, "assignment_id").asLong(), GRADED_ASSIGNMENT);
        StucoreSubmissionJdbc.eq(field(data, "grade_id").asLong(), r.grade);
        StucoreSubmissionJdbc.eq(field(data, "grade_status").asText(), "published");
        StucoreSubmissionJdbc.eq(field(data, "score").asInt(), score(r.offset));
        StucoreSubmissionJdbc.eq(field(data, "feedback").asText(), "synthetic feedback " + r.offset);
        StucoreSubmissionJdbc.eq(field(data, "student_rank").asInt(), 1 + 5 * (r.offset % 40));
        StucoreSubmissionJdbc.eq(field(data, "total_students").asInt(), CLASS_SIZE);
    }

    private static JsonNode field(JsonNode data, String key) {
        return data.has(key) ? data.path(key) : data.path(key.toUpperCase(Locale.ROOT));
    }

    private static void checkWrites(JdbcTemplate jdbc, long assignment, Map<Long, Job> expected) {
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, expected.size());
        jdbc.query("""
                SELECT id, student_id, content, status, submission_count FROM submissions WHERE assignment_id = ?
                """, row -> {
            Job job = expected.remove(row.getLong("id"));
            if (job == null) throw new AssertionError("unexpected persisted mixed submission");
            StucoreSubmissionJdbc.eq(row.getLong("student_id"), job.student);
            StucoreSubmissionJdbc.eq(row.getString("content"), job.content);
            StucoreSubmissionJdbc.eq(row.getString("status"), "submitted");
            StucoreSubmissionJdbc.eq(row.getInt("submission_count"), 1);
        }, assignment);
        StucoreSubmissionJdbc.eq(expected.size(), 0);
    }

    private static String stats(String kind, long[] nanos, double seconds) {
        if (nanos.length == 0) return kind + "=n/a";
        Arrays.sort(nanos);
        return String.format(Locale.ROOT, "%s=%d p50/p95/p99=%.1f/%.1f/%.1f ms %.1f req/s",
                kind, nanos.length, percentile(nanos, 0.50), percentile(nanos, 0.95),
                percentile(nanos, 0.99), nanos.length / seconds);
    }

    private static double percentile(long[] sorted, double p) {
        return sorted[(int) Math.ceil(sorted.length * p) - 1] / 1e6;
    }
}
