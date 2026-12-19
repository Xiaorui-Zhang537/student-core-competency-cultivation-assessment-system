import java.io.ByteArrayInputStream;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.ZipInputStream;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;

class StucoreSubmissionAttachmentLoad {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int BATCH = 24;
    private static final long TEACHER = 9;
    private record Fixture(long student, String name, String text, byte[] digest) {}
    private record Uploaded(Fixture fixture, long file, long submission, long uploadNanos, long submitNanos) {}

    static void run(JdbcTemplate jdbc, int port) throws Exception {
        var http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5)).build();
        var identities = new ArrayList<Object[]>();
        for (long student = 2101; student < 2101 + BATCH; student++) {
            identities.add(new Object[]{student, "synthetic attachment student " + student});
        }
        jdbc.batchUpdate("INSERT INTO users (id, username) VALUES (?, ?)", identities);
        jdbc.batchUpdate("INSERT INTO enrollments (course_id, student_id, status) VALUES (7, ?, 'active')",
                identities.stream().map(row -> new Object[]{row[0]}).toList());
        long assignment = 1600;
        var small = fixtures(256 * 1024);
        batch(jdbc, port, http, assignment++, small.subList(0, 4), 4, "warmup");
        for (int bytes : new int[]{256 * 1024, 1024 * 1024}) {
            var files = bytes == 256 * 1024 ? small : fixtures(bytes);
            for (int workers : new int[]{4, 8, 8, 4}) {
                batch(jdbc, port, http, assignment++, files, workers, bytes / 1024 + " KiB / " + workers);
            }
        }
        System.out.println("PASS ordinary attachments: 192 submissions checked, excluding four warmup samples");
    }

    private static List<Fixture> fixtures(int bytes) throws Exception {
        var result = new ArrayList<Fixture>(BATCH);
        for (long student = 2101; student < 2101 + BATCH; student++) {
            // Repeatable printable synthetic text, not classwork or secrets.
            var random = new Random(student);
            var body = new byte[bytes];
            for (int i = 0; i < body.length; i++) body[i] = (byte) (32 + random.nextInt(95));
            result.add(new Fixture(student, "answer-" + student + ".txt",
                    new String(body, StandardCharsets.US_ASCII), hash(body)));
        }
        return result;
    }

    private static void batch(JdbcTemplate jdbc, int port, HttpClient http, long assignment,
                              List<Fixture> fixtures, int workers, String label) throws Exception {
        jdbc.update("""
                INSERT INTO assignments (id, course_id, teacher_id, title, allow_late, status, assignment_type)
                VALUES (?, 7, 9, 'Synthetic attachment workload', FALSE, 'published', 'normal')
                """, assignment);
        var pool = Executors.newFixedThreadPool(workers);
        var active = new AtomicInteger();
        var peak = new AtomicInteger();
        var uploaded = new ArrayList<Uploaded>();
        long gcBefore = gcCount();
        long start = System.nanoTime();
        try {
            var jobs = new ArrayList<Callable<Uploaded>>();
            for (Fixture f : fixtures) jobs.add(() -> {
                peak.accumulateAndGet(active.incrementAndGet(), Math::max);
                try {
                    return uploadAndSubmit(http, port, assignment, f);
                } finally {
                    active.decrementAndGet();
                }
            });
            for (var f : pool.invokeAll(jobs, 60, TimeUnit.SECONDS)) uploaded.add(f.get());
        } finally {
            pool.shutdownNow();
            if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new AssertionError("attachment workers still active");
        }
        double seconds = (System.nanoTime() - start) / 1e9;
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, fixtures.size());
        var downloads = new long[fixtures.size()];
        var zips = new long[fixtures.size()];
        for (int i = 0; i < uploaded.size(); i++) {
            Uploaded x = uploaded.get(i);
            checkStored(jdbc, x);
            downloads[i] = checkDownload(http, port, x);
            zips[i] = checkZip(http, port, x);
        }
        System.out.printf(Locale.ROOT, "ATTACH GC %s: process-wide collections=%d (test client and server share a JVM)%n",
                label, gcCount() - gcBefore);
        System.out.printf(Locale.ROOT, "PASS ATTACH %s: %d/%d peak=%d workflows, upload p95=%.1f ms, "
                        + "submit p95=%.1f ms, %.1f workflows/s, sequential teacher download/ZIP p95=%.1f/%.1f ms%n",
                label, uploaded.size(), fixtures.size(), peak.get(), p95(uploaded.stream().mapToLong(Uploaded::uploadNanos).toArray()),
                p95(uploaded.stream().mapToLong(Uploaded::submitNanos).toArray()), uploaded.size() / seconds,
                p95(downloads), p95(zips));
    }


    private static Uploaded uploadAndSubmit(HttpClient http, int port, long assignment, Fixture f) throws Exception {
        long start = System.nanoTime();
        var file = StucoreSubmissionAttachments.multipart(http, "/files/upload", port,
                Map.of("purpose", "submission", "relatedId", Long.toString(assignment)), f.name, f.text, f.student);
        long uploadNanos = System.nanoTime() - start;
        long fileId = file.path("id").asLong();
        if (fileId <= 0) throw new AssertionError("missing attachment id");
        StucoreSubmissionJdbc.eq(file.path("relatedId").asLong(), assignment);
        var request = StucoreSubmissionAttachments.request(port, "/assignments/" + assignment + "/submit", f.student)
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(
                        JSON.writeValueAsString(Map.of("content", "synthetic answer", "fileIds", List.of(fileId))))).build();
        start = System.nanoTime();
        var submission = StucoreSubmissionAttachments.data(http.send(request, HttpResponse.BodyHandlers.ofString()));
        long submitNanos = System.nanoTime() - start;
        StucoreSubmissionJdbc.eq(submission.path("assignmentId").asLong(), assignment);
        StucoreSubmissionJdbc.eq(submission.path("studentId").asLong(), f.student);
        StucoreSubmissionJdbc.eq(submission.path("submissionCount").asInt(), 1);
        StucoreSubmissionJdbc.eq(submission.path("status").asText(), "submitted");
        long id = submission.path("id").asLong();
        if (id <= 0) throw new AssertionError("missing submission id");
        return new Uploaded(f, fileId, id, uploadNanos, submitNanos);
    }

    private static void checkStored(JdbcTemplate jdbc, Uploaded x) throws Exception {
        Path stored = jdbc.queryForObject("""
                SELECT file_path FROM file_records
                WHERE id = ? AND related_type = 'submission' AND related_id = ? AND uploader_id = ?
                """, (row, n) -> Path.of(row.getString("file_path")), x.file, x.submission, x.fixture.student).toRealPath();
        if (!stored.startsWith(StucoreSubmissionAttachments.UPLOAD_ROOT.toRealPath())) {
            throw new AssertionError("not fixture storage");
        }
        checkDigest(x, Files.readAllBytes(stored));
    }

    private static long checkDownload(HttpClient http, int port, Uploaded x) throws Exception {
        var request = StucoreSubmissionAttachments.request(port, "/files/" + x.file + "/download", TEACHER).GET().build();
        long start = System.nanoTime();
        var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        long nanos = System.nanoTime() - start;
        StucoreSubmissionJdbc.eq(response.statusCode(), 200);
        checkDigest(x, response.body());
        return nanos;
    }

    private static long checkZip(HttpClient http, int port, Uploaded x) throws Exception {
        var request = StucoreSubmissionAttachments.request(port, "/submissions/" + x.submission + "/export", TEACHER)
                .GET().build();
        long start = System.nanoTime();
        var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        long nanos = System.nanoTime() - start;
        StucoreSubmissionJdbc.eq(response.statusCode(), 200);
        int files = 0;
        try (var zip = new ZipInputStream(new ByteArrayInputStream(response.body()))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                if (entry.isDirectory() || !entry.getName().startsWith("files/")) continue;
                StucoreSubmissionJdbc.eq(entry.getName(), "files/" + x.fixture.name);
                checkDigest(x, zip.readAllBytes());
                files++;
            }
        }
        StucoreSubmissionJdbc.eq(files, 1);
        return nanos;
    }

    private static byte[] hash(byte[] bytes) throws Exception { return MessageDigest.getInstance("SHA-256").digest(bytes); }

    private static void checkDigest(Uploaded x, byte[] bytes) throws Exception {
        StucoreSubmissionJdbc.eq(bytes.length, x.fixture.text.length());
        if (!Arrays.equals(x.fixture.digest, hash(bytes))) throw new AssertionError("attachment bytes changed");
    }

    private static long gcCount() {
        return ManagementFactory.getGarbageCollectorMXBeans().stream()
                .mapToLong(bean -> Math.max(0, bean.getCollectionCount())).sum();
    }

    private static double p95(long[] nanos) {
        Arrays.sort(nanos);
        return nanos[(int) Math.ceil(nanos.length * 0.95) - 1] / 1e6;
    }
}
