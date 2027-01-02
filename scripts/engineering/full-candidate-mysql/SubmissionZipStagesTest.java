package com.noncore.assessment.service.impl;

import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.FileStorageService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import com.sun.management.ThreadMXBean;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.function.ToLongFunction;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Opt-in diagnostic. Copy only to a disposable composite backend test tree.
 * One warm local file, one thread, no SQL/HTTP. Never used as a timing gate.
 */
class SubmissionZipStagesTest {
    private static final int WARMUP = 6, SAMPLES = 24;
    private static final String CONTENT = "Synthetic first submission";
    private static final String META = """
            {"submissionId":41,"assignmentId":2421,"studentId":31001,"assignmentTitle":"","studentName":"","courseName":"","submittedAt":"","status":"submitted"}""";
    private static final ThreadMXBean MX = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);

    @Test
    void measure(@TempDir Path dir) throws IOException {
        assertNotNull(MX, "Use HotSpot JDK 17");
        assertTrue(MX.isCurrentThreadCpuTimeSupported() && MX.isThreadCpuTimeEnabled(),
                "Use a JDK with thread CPU timing enabled");
        assertTrue(MX.isThreadAllocatedMemorySupported() && MX.isThreadAllocatedMemoryEnabled(),
                "Use a JDK with thread allocation tracking enabled");
        System.out.printf("zip-stages JDK=%s warmup=%d n=%d (per case/level) times=ms p50/p95%n",
                Runtime.version(), WARMUP, SAMPLES);
        for (int kib : new int[]{256, 1024}) {
            for (String kind : List.of("base64", "csv", "zlib")) {
                byte[] body = fixture(kind, kib * 1024);
                assertEquals(kib * 1024, body.length);
                Path file = Files.write(dir.resolve("answer.txt"), body);
                // Check the real, unmodified service once per fixture before timing its JDK stages.
                byte[] original = service(file).exportSubmissionZip(41L);
                checkArchive(original, body);
                List<Sample> normal = new ArrayList<>(), control = new ArrayList<>();
                for (int round = -WARMUP; round < SAMPLES; round++) {
                    for (int position = 0; position < 2; position++) {
                        boolean zero = ((round + position) & 1) != 0;
                        Sample sample = profile(file, body, zero);
                        if (!zero) assertEquals(original.length, sample.bytes);
                        if (round >= 0) (zero ? control : normal).add(sample);
                    }
                }
                report(kib, kind, "default", normal);
                report(kib, kind, "level0", control);
            }
        }
    }

    private static byte[] fixture(String kind, int size) throws IOException {
        Random random = new Random(91_221L + size);
        if ("base64".equals(kind)) {
            // Same printable distribution as profile_attachment_overlap.py, not its Python RNG bytes.
            byte[] raw = new byte[size / 4 * 3];
            random.nextBytes(raw);
            return Base64.getEncoder().encode(raw);
        }
        if ("csv".equals(kind)) {
            StringBuilder rows = new StringBuilder(size);
            for (int i = 0; i < size / 32; i++) {
                rows.append(String.format(Locale.ROOT, "student-%08d,exercise-%02d,%02d\n",
                        i / 10, i % 10, random.nextInt(100)));
            }
            return rows.toString().getBytes(UTF_8);
        }
        // A pre-compressed, high-entropy control. Adjust the input, never truncate the stream.
        byte[] raw = new byte[size];
        random.nextBytes(raw);
        int n = size;
        for (int attempt = 0; attempt < 6; attempt++) {
            var out = new ByteArrayOutputStream();
            try (var z = new DeflaterOutputStream(out)) { z.write(raw, 0, n); }
            if (out.size() == size) return out.toByteArray();
            n += size - out.size();
        }
        throw new AssertionError("Could not size zlib fixture");
    }

    private static <T> T stub(Class<T> type, String expected, Object value) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> {
                    assertEquals(expected, method.getName());
                    return value;
                }));
    }

    private static SubmissionServiceImpl service(Path path) {
        var submission = Submission.builder().id(41L).assignmentId(2421L).studentId(31001L)
                .status("submitted").content(CONTENT).build();
        var file = FileRecord.builder().originalName("answer.txt").filePath(path.toString()).build();
        return new SubmissionServiceImpl(
                stub(SubmissionMapper.class, "selectSubmissionById", submission),
                stub(AssignmentMapper.class, "selectAssignmentById", null),
                stub(FileStorageService.class, "getRelatedFiles", List.of(file)),
                stub(GradeMapper.class, "selectByStudentAndAssignment", null),
                stub(AbilityReportMapper.class, "selectLatestReportByContext", null), null, null);
    }

    private static void checkArchive(byte[] archive, byte[] body) throws IOException {
        try (var zip = new ZipInputStream(new ByteArrayInputStream(archive))) {
            checkEntry(zip, "meta.json", META.getBytes(UTF_8));
            checkEntry(zip, "submission.txt", CONTENT.getBytes(UTF_8));
            checkEntry(zip, "files/answer.txt", body);
            assertNull(zip.getNextEntry());
        }
    }

    private static void checkEntry(ZipInputStream zip, String name, byte[] expected) throws IOException {
        ZipEntry entry = zip.getNextEntry();
        assertNotNull(entry);
        assertEquals(name, entry.getName());
        assertEquals(ZipEntry.DEFLATED, entry.getMethod());
        assertArrayEquals(expected, zip.readAllBytes());
    }

    private record Sample(int bytes, long read, long writeClose, long cpuWriteClose,
                          long finish, long copy, long total,
                          long readB, long writeB, long copyB, long totalB) {}

    private static Sample profile(Path file, byte[] expected, boolean zero) throws IOException {
        Sample sample;
        byte[] archive;
        long startB = MX.getCurrentThreadAllocatedBytes();
        long start = System.nanoTime();
        try (var out = new ByteArrayOutputStream(); var zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("meta.json"));
            zip.write(META.getBytes(UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("submission.txt"));
            zip.write(CONTENT.getBytes(UTF_8));
            zip.closeEntry();
            if (zero) zip.setLevel(Deflater.NO_COMPRESSION); // attachment only; NOT STORED
            zip.putNextEntry(new ZipEntry("files/answer.txt"));
            long a = System.nanoTime();
            long aB = MX.getCurrentThreadAllocatedBytes();
            byte[] bytes = Files.readAllBytes(file);
            long b = System.nanoTime();
            long bB = MX.getCurrentThreadAllocatedBytes();
            long cpu = MX.getCurrentThreadCpuTime();
            zip.write(bytes);
            zip.closeEntry();
            long cpuElapsed = MX.getCurrentThreadCpuTime() - cpu;
            long c = System.nanoTime();
            long cB = MX.getCurrentThreadAllocatedBytes();
            zip.finish();
            long d = System.nanoTime();
            long dB = MX.getCurrentThreadAllocatedBytes();
            archive = out.toByteArray();
            long e = System.nanoTime();
            long eB = MX.getCurrentThreadAllocatedBytes();
            sample = new Sample(archive.length, b - a, c - b, cpuElapsed, d - c, e - d, e - start,
                    bB - aB, cB - bB, eB - dB, eB - startB);
        }
        checkArchive(archive, expected); // Outside timers; keep samples free of retained archives.
        return sample;
    }

    private static String pair(List<Sample> rows, ToLongFunction<Sample> field) {
        long[] ns = rows.stream().mapToLong(field).sorted().toArray();
        double p50 = (ns[ns.length / 2 - 1] + ns[ns.length / 2]) / 2.0;
        long p95 = ns[(int) Math.ceil(ns.length * 0.95) - 1];
        return String.format(Locale.ROOT, "%.4f/%.4f", p50 / 1e6, p95 / 1e6);
    }

    private static long alloc(List<Sample> rows, ToLongFunction<Sample> field) {
        long[] bytes = rows.stream().mapToLong(field).sorted().toArray();
        assertTrue(bytes[0] > 0);
        return (bytes[bytes.length / 2 - 1] + bytes[bytes.length / 2]) / 2;
    }

    private static void report(int kib, String kind, String mode, List<Sample> rows) {
        assertEquals(SAMPLES, rows.size());
        assertEquals(1L, rows.stream().mapToInt(Sample::bytes).distinct().count());
        System.out.printf(Locale.ROOT,
                "zip-stages %d %s %s zipBytes=%d read=%s writeClose=%s cpuWriteClose=%s finish=%s copy=%s total=%s "
                        + "allocP50Bytes(read,writeClose,copy,total)=%d,%d,%d,%d%n",
                kib, kind, mode, rows.get(0).bytes, pair(rows, Sample::read), pair(rows, Sample::writeClose),
                pair(rows, Sample::cpuWriteClose), pair(rows, Sample::finish),
                pair(rows, Sample::copy), pair(rows, Sample::total),
                alloc(rows, Sample::readB), alloc(rows, Sample::writeB),
                alloc(rows, Sample::copyB), alloc(rows, Sample::totalB));
    }
}
