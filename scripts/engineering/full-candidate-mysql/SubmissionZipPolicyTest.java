package com.noncore.assessment.service.impl;

import com.noncore.assessment.controller.SubmissionController;
import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.FileStorageService;
import com.sun.management.ThreadMXBean;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.management.ManagementFactory;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.function.ToLongFunction;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;

/** Opt-in, disposable JDK 17 diagnostic. No server, real account, database or model. */
class SubmissionZipPolicyTest {
    private static final int WARMUP = 8, N = 24;
    private static final int[] LEVELS = {Deflater.DEFAULT_COMPRESSION, 1, 3, 0};
    private static final ThreadMXBean MX = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
    private static final byte[] META = """
            {"submissionId":41,"assignmentId":2421,"studentId":31001,"assignmentTitle":"","studentName":"","courseName":"","submittedAt":"","status":"submitted"}""".getBytes(UTF_8);
    private static final String TEXT = "Synthetic first submission";

    private record Part(String name, byte[] body) {}

    private static <T> T stub(Class<T> type, String expected, Object result) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> {
                    assertEquals(expected, method.getName());
                    return result;
                }));
    }

    private static FileRecord file(String name, Path path) {
        return FileRecord.builder().originalName(name).filePath(path.toString()).build();
    }

    // Direct calls only: no web container, Spring interceptors, authentication or HTTP timing.
    private static byte[] original(List<FileRecord> files, FileRecord legacy) {
        var submission = Submission.builder().id(41L).assignmentId(2421L).studentId(31001L)
                .status("submitted").content(TEXT).build();
        if (legacy != null) {
            submission.setFileName(legacy.getOriginalName());
            submission.setFilePath(legacy.getFilePath());
        }
        var service = new SubmissionServiceImpl(
                stub(SubmissionMapper.class, "selectSubmissionById", submission),
                stub(AssignmentMapper.class, "selectAssignmentById", null),
                stub(FileStorageService.class, "getRelatedFiles", files),
                stub(GradeMapper.class, "selectByStudentAndAssignment", null),
                stub(AbilityReportMapper.class, "selectLatestReportByContext", null), null, null);
        var response = new SubmissionController(service, null, null).exportSubmission(41L);
        assertEquals(200, response.getStatusCode().value());
        assertEquals(MediaType.APPLICATION_OCTET_STREAM, response.getHeaders().getContentType());
        assertEquals("attachment; filename=\"submission_41.zip\"",
                response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION));
        byte[] archive = response.getBody();
        assertNotNull(archive);
        assertEquals(archive.length, response.getHeaders().getContentLength());
        return archive;
    }

    private static void check(byte[] archive, Part... attachments) throws IOException {
        try (var in = new ZipInputStream(new ByteArrayInputStream(archive))) {
            checkEntry(in, "meta.json", META);
            checkEntry(in, "submission.txt", TEXT.getBytes(UTF_8));
            for (var part : attachments) checkEntry(in, "files/" + part.name, part.body);
            assertNull(in.getNextEntry());
        }
    }

    private static void checkEntry(ZipInputStream in, String name, byte[] bytes) throws IOException {
        ZipEntry entry = in.getNextEntry();
        assertNotNull(entry);
        assertEquals(name, entry.getName());
        assertEquals(ZipEntry.DEFLATED, entry.getMethod());
        assertArrayEquals(bytes, in.readAllBytes()); // also reads through CRC verification
    }

    @Test
    void characterizeLinkedAndLegacy(@TempDir Path dir) throws IOException {
        var a = file("answer.txt", Files.writeString(dir.resolve("a.txt"), "first"));
        var b = file("answer.txt", Files.writeString(dir.resolve("b.txt"), "second"));
        var other = file("other.txt", Files.writeString(dir.resolve("other.txt"), "other"));
        var legacy = file("legacy.txt", Files.writeString(dir.resolve("legacy.txt"), "old"));
        var first = new Part("answer.txt", "first".getBytes(UTF_8));
        var second = new Part("answer.txt(1)", "second".getBytes(UTF_8));
        var old = new Part("legacy.txt", "old".getBytes(UTF_8));
        check(original(List.of(a, b), legacy), first, second, old);
        check(original(List.of(a), b), first); // duplicate legacy entry does not replace linked bytes
        var missing = file("answer.txt", dir.resolve("missing.txt"));
        check(original(List.of(missing, b, other), null), second, new Part("other.txt", "other".getBytes(UTF_8)));
        // An existing but unreadable-as-a-file path fails after putNextEntry. One warning is expected.
        Path unavailable = Files.createDirectory(dir.resolve("unavailable"));
        assertThrows(IOException.class, () -> Files.readAllBytes(unavailable));
        var bad = file("unavailable.txt", unavailable);
        var empty = new Part("unavailable.txt", new byte[0]);
        check(original(List.of(a, bad, other), legacy), first, empty, old);
        check(original(List.of(a), bad), first, empty);
    }

    private static void write(ZipOutputStream out, String name, byte[] payload) throws IOException {
        out.putNextEntry(new ZipEntry(name));
        out.write(payload);
        out.closeEntry();
    }

    private static void header(ZipOutputStream zip) throws IOException {
        write(zip, "meta.json", META);
        write(zip, "submission.txt", TEXT.getBytes(UTF_8));
    }

    @Test
    void midReadFailureIsNotEquivalent() throws IOException {
        // Local JDK analogue only. No filesystem or service fault injection.
        byte[] prefix = "already read".getBytes(UTF_8);
        for (boolean copy : new boolean[]{false, true}) {
            var input = new InputStream() {
                int count;
                @Override public int read() throws IOException {
                    if (count == prefix.length) throw new IOException("synthetic read interruption");
                    return prefix[count++] & 255;
                }
            };
            var bytes = new ByteArrayOutputStream();
            try (var zip = new ZipOutputStream(bytes)) {
                header(zip);
                zip.putNextEntry(new ZipEntry("files/answer.txt"));
                var error = assertThrows(IOException.class, () -> {
                    if (copy) input.transferTo(zip);
                    else zip.write(input.readAllBytes());
                });
                assertEquals("synthetic read interruption", error.getMessage());
                assertEquals(prefix.length, input.count);
                write(zip, "files/legacy.txt", prefix); // next entry closes the unfinished one
                zip.finish();
            }
            check(bytes.toByteArray(), new Part("answer.txt", copy ? prefix : new byte[0]),
                    new Part("legacy.txt", prefix));
        }
    }

    private static byte[] jpeg(boolean tiled) throws IOException {
        var image = new BufferedImage(1280, 1280, BufferedImage.TYPE_INT_RGB);
        var random = new Random(51002);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                image.setRGB(x, y, tiled ? (((x / 40 + y / 40) & 1) == 0 ? 0x32563b : 0xf7fafb)
                        : random.nextInt());
            }
        }
        var out = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(image, "jpeg", out));
        byte[] bytes = out.toByteArray();
        assertEquals(1280, ImageIO.read(new ByteArrayInputStream(bytes)).getWidth());
        return bytes;
    }

    private static void xml(ZipOutputStream out, String name, String xml) throws IOException {
        var entry = new ZipEntry(name);
        entry.setTimeLocal(LocalDateTime.of(2020, 1, 1, 0, 0));
        out.putNextEntry(entry);
        out.write(xml.getBytes(UTF_8));
        out.closeEntry();
    }

    private static byte[] docx() throws IOException {
        // Fixed ZIP timestamps; random hex strings are synthetic exercise identifiers, not natural prose.
        var out = new ByteArrayOutputStream();
        var random = new Random(51003);
        byte[] row = new byte[1024];
        StringBuilder text = new StringBuilder();
        try (var zip = new ZipOutputStream(out)) {
            xml(zip, "[Content_Types].xml", """
                    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
                    </Types>""");
            xml(zip, "_rels/.rels", """
                    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
                    </Relationships>""");
            text.append("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>");
            for (int i = 0; i < 768; i++) {
                random.nextBytes(row);
                text.append("<w:p><w:r><w:t>Exercise ").append(i).append(": ")
                        .append(HexFormat.of().formatHex(row)).append("</w:t></w:r></w:p>");
            }
            xml(zip, "word/document.xml", text.append("</w:body></w:document>").toString());
        }
        byte[] body = out.toByteArray();
        try (var doc = new XWPFDocument(new ByteArrayInputStream(body))) {
            assertEquals(768, doc.getParagraphs().size());
            assertTrue(doc.getParagraphs().get(767).getText().startsWith("Exercise 767: "));
        }
        return body;
    }

    private static List<Part> fixtures() throws IOException {
        var random = new Random(91_221L + 1_048_576);
        byte[] bin = new byte[786_432];
        random.nextBytes(bin);
        random.setSeed(91_221L + 1_048_576);
        var csv = new StringBuilder();
        for (int i = 0; i < 32_768; i++) {
            csv.append(String.format(Locale.ROOT, "student-%08d,exercise-%02d,%02d\n",
                    i / 10, i % 10, random.nextInt(100)));
        }
        return List.of(new Part("base64.txt", Base64.getEncoder().encode(bin)),
                new Part("rows.txt", csv.toString().getBytes(UTF_8)),
                new Part("noise.jpg", jpeg(false)), new Part("tiles.jpg", jpeg(true)),
                new Part("report.docx", docx()));
    }

    private record Sample(long wall, long cpu, long allocated, int size) {}

    private static Sample measure(Part part, Path path, int level) throws IOException {
        long start = MX.getCurrentThreadAllocatedBytes();
        long wall, cpu;
        byte[] archive;
        try (var out = new ByteArrayOutputStream(); var zip = new ZipOutputStream(out)) {
            header(zip);
            if (level != Deflater.DEFAULT_COMPRESSION) zip.setLevel(level);
            zip.putNextEntry(new ZipEntry("files/" + part.name));
            byte[] payload = Files.readAllBytes(path);
            long t = System.nanoTime();
            long c = MX.getCurrentThreadCpuTime();
            zip.write(payload);
            zip.closeEntry();
            cpu = MX.getCurrentThreadCpuTime() - c;
            wall = System.nanoTime() - t;
            zip.finish();
            archive = out.toByteArray();
        }
        long allocated = MX.getCurrentThreadAllocatedBytes() - start;
        check(archive, part);
        return new Sample(wall, cpu, allocated, archive.length);
    }

    private static double median(List<Sample> rows, ToLongFunction<Sample> field) {
        long[] sorted = rows.stream().mapToLong(field).sorted().toArray();
        assertEquals(N, sorted.length);
        return (sorted[N / 2 - 1] + sorted[N / 2]) / 2.0;
    }

    @Test
    void compareLevels(@TempDir Path dir) throws Exception {
        assertNotNull(MX);
        assertTrue(MX.isCurrentThreadCpuTimeSupported() && MX.isThreadCpuTimeEnabled());
        assertTrue(MX.isThreadAllocatedMemorySupported() && MX.isThreadAllocatedMemoryEnabled());
        System.out.printf("zip-policy jdk=%s warmup=%d samples=%d%n", Runtime.version(), WARMUP, N);
        for (var part : fixtures()) {
            Path path = Files.write(dir.resolve(part.name), part.body);
            byte[] reference = original(List.of(file(part.name, path)), null);
            check(reference, part);
            String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(part.body));
            System.out.printf("zip-policy %s input=%d sha256=%s%n", part.name, part.body.length, digest);
            List<List<Sample>> rows = new ArrayList<>();
            for (int ignored : LEVELS) rows.add(new ArrayList<>());
            for (int round = 0; round < WARMUP + N; round++) {
                for (int order = 0; order < LEVELS.length; order++) {
                    int k = (round + order) % LEVELS.length;
                    Sample sample = measure(part, path, LEVELS[k]);
                    if (LEVELS[k] == Deflater.DEFAULT_COMPRESSION) assertEquals(reference.length, sample.size);
                    if (round >= WARMUP) rows.get(k).add(sample);
                }
            }
            for (int k = 0; k < LEVELS.length; k++) {
                var samples = rows.get(k);
                assertEquals(1L, samples.stream().mapToInt(Sample::size).distinct().count());
                System.out.printf(Locale.ROOT, "zip-policy %s level=%d bytes=%d wallMs=%.4f cpuMs=%.4f allocBytes=%.0f%n",
                        part.name, LEVELS[k], samples.get(0).size, median(samples, Sample::wall) / 1e6,
                        median(samples, Sample::cpu) / 1e6, median(samples, Sample::allocated));
            }
        }
    }
}
