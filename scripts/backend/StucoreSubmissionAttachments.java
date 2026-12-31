import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipInputStream;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.FileRecordMapper;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.service.impl.FileStorageServiceImpl;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.util.ReflectionUtils;

class StucoreSubmissionAttachments {
    private static final long STUDENT = 2001;
    private static final long TEACHER = 9;
    private static final ObjectMapper JSON = new ObjectMapper();
    static final Path UPLOAD_ROOT = Path.of("fixture-uploads").toAbsolutePath();

    static boolean loadEnabled() {
        return "true".equals(System.getenv("STUCORE_HTTP_ATTACHMENT_LOAD"));
    }

    static FileStorageService storage(FileRecordMapper records, DataSourceTransactionManager tx, boolean largeFixture) {
        var service = new FileStorageServiceImpl(records, null);
        Map.of("uploadPath", UPLOAD_ROOT.toString(), "maxFileSizeStr", largeFixture ? "2MB" : "64KB",
                "allowedExtensionsCsv", "txt", "purposeMaxSizesCsv", "").forEach((name, value) -> {
            var field = java.util.Objects.requireNonNull(ReflectionUtils.findField(FileStorageServiceImpl.class, name));
            ReflectionUtils.makeAccessible(field);
            ReflectionUtils.setField(field, service, value);
        });
        service.initUploadConfig();
        var proxy = new ProxyFactory(service);
        proxy.addAdvice(new TransactionInterceptor(tx, new AnnotationTransactionAttributeSource()));
        return (FileStorageService) proxy.getProxy();
    }

    static void check(JdbcTemplate jdbc, int port) throws Exception {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        long assignment = 1055;
        var text = Map.of("essay.txt", "synthetic first answer\n", "notes.txt", "synthetic supplemental notes\n");
        var a = multipart(http, "/files/upload", port, Map.of("purpose", "submission", "relatedId", "1055"),
                "essay.txt", text.get("essay.txt"));
        var b = multipart(http, "/files/upload", port, Map.of("purpose", "submission", "relatedId", "1055"),
                "notes.txt", text.get("notes.txt"));
        long first = a.path("id").asLong();
        long second = b.path("id").asLong();
        if (first <= 0 || second <= 0 || first == second) throw new AssertionError("missing file IDs");
        eq(a.path("relatedId").asLong(), assignment);
        eq(b.path("relatedId").asLong(), assignment);
        fileOnDisk(jdbc, first, text.get("essay.txt"));
        fileOnDisk(jdbc, second, text.get("notes.txt"));

        if ("true".equals(System.getenv("STUCORE_HTTP_ATTACHMENT_ROLLBACK"))) {
            // A bad secondary attachment fails after insert. Neither the submission nor its count may survive.
            for (var ids : List.of(List.of(first, second, second), List.of(first, Long.MAX_VALUE))) {
                var bad = request(port, "/assignments/" + assignment + "/submit", STUDENT)
                        .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(
                                JSON.writeValueAsString(Map.of("content", "not committed", "fileIds", ids)))).build();
                var rejected = http.send(bad, HttpResponse.BodyHandlers.ofString());
                eq(rejected.statusCode(), 400);
                eq(JSON.readTree(rejected.body()).path("code").asInt(), ErrorCode.INVALID_PARAMETER.getCode());
                StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 0);
            }
            var other = request(port, "/assignments/" + assignment + "/submit", 2002)
                    .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(
                            JSON.writeValueAsString(Map.of("content", "wrong owner", "fileIds", List.of(first))))).build();
            var denied = http.send(other, HttpResponse.BodyHandlers.ofString());
            eq(denied.statusCode(), 400);
            eq(JSON.readTree(denied.body()).path("code").asInt(), ErrorCode.FILE_PERMISSION_DENIED.getCode());
            StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 0);
            System.out.println("PASS duplicate, missing secondary and other-owner attachments roll back before retry");
        }

        var request = request(port, "/assignments/" + assignment + "/submit", STUDENT)
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(
                        JSON.writeValueAsString(Map.of("content", "synthetic homework", "fileIds", List.of(first, second)))))
                .build();
        long submission = data(http.send(request, HttpResponse.BodyHandlers.ofString())).path("id").asLong();
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        eq(related(http, port, assignment, STUDENT), Map.of());
        eq(related(http, port, submission, STUDENT), Map.of("essay.txt", first, "notes.txt", second));
        checkTeacherReadback(http, port, submission, text);
        System.out.println("PASS attachment JSON pre-upload, disk contents, student/teacher list, downloads and ZIP");

        var next = multipart(http, "/files/upload", port, Map.of("purpose", "submission", "relatedId", "1055"),
                "revised.txt", "new revision");
        long replacement = next.path("id").asLong();
        for (int revision = 2; revision <= 4; revision++) {
            var payload = new HashMap<String, Object>();
            payload.put("content", "revision " + revision);
            if (revision == 2) payload.put("fileIds", List.of(replacement));
            if (revision == 4) payload.put("fileIds", List.of());
            var retry = request(port, "/assignments/" + assignment + "/submit", STUDENT)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(payload))).build();
            var saved = data(http.send(retry, HttpResponse.BodyHandlers.ofString()));
            eq(saved.path("id").asLong(), submission);
            eq(saved.path("submissionCount").asInt(), revision);
            var expected = revision == 4 ? Map.<String, Long>of() : Map.of("revised.txt", replacement);
            eq(related(http, port, submission, STUDENT), expected);
            eq(related(http, port, submission, TEACHER), expected);
            eq(related(http, port, submission, 2002), Map.of());
            checkZip(http, port, submission, revision == 4 ? Map.of() : Map.of("revised.txt", "new revision"));
            StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        }
        fileOnDisk(jdbc, first, text.get("essay.txt"));
        fileOnDisk(jdbc, second, text.get("notes.txt"));
        fileOnDisk(jdbc, replacement, "new revision");
        System.out.println("PASS ZIP replacement, omitted list, explicit removal and retained history");

        // Also cover the controller's supported one-step multipart submission with an attachment.
        long multipartAssignment = 1056;
        var one = Map.of("direct.txt", "synthetic multipart answer\n");
        var record = multipart(http, "/assignments/" + multipartAssignment + "/submit", port,
                Map.of("content", "synthetic multipart homework"), "direct.txt", one.get("direct.txt"));
        long direct = record.path("id").asLong();
        StucoreSubmissionJdbc.checkCounts(jdbc, multipartAssignment, 1);
        checkTeacherReadback(http, port, direct, one);
        var ownFiles = related(http, port, direct, STUDENT);
        eq(ownFiles.keySet(), one.keySet());
        eq(related(http, port, multipartAssignment, STUDENT), Map.of());
        fileOnDisk(jdbc, ownFiles.get("direct.txt"), one.get("direct.txt"));
        System.out.println("PASS attachment multipart disk contents, student/teacher list, downloads and ZIP");
        checkRejectedThenRetried(jdbc, http, port);
    }

    private static void checkRejectedThenRetried(JdbcTemplate jdbc, HttpClient http, int port) throws Exception {
        long assignment = StucoreSubmissionRecovery.ASSIGNMENT;
        String filename = StucoreSubmissionRecovery.FILENAME;
        var fields = Map.of("purpose", "submission", "relatedId", Long.toString(assignment));
        var rejected = sendMultipart(http, "/files/upload", port, fields, filename, "", STUDENT);
        eq(rejected.statusCode(), 400);
        var error = JSON.readTree(rejected.body());
        eq(error.path("code").asInt(), ErrorCode.FILE_EMPTY.getCode());
        if (error.path("data").hasNonNull("id")) throw new AssertionError("rejected upload returned a file ID");
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 0);
        eq(related(http, port, assignment, STUDENT), Map.of());

        String text = "re-saved synthetic attachment\n";
        long file = multipart(http, "/files/upload", port, fields, filename, text).path("id").asLong();
        if (file <= 0) throw new AssertionError("retry has no file ID");
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 0);
        eq(related(http, port, assignment, STUDENT), Map.of(filename, file));
        eq(related(http, port, assignment, TEACHER), Map.of());
        eq(related(http, port, assignment, 2002), Map.of());
        var submit = request(port, "/assignments/" + assignment + "/submit", STUDENT)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(
                        Map.of("content", "synthetic retry homework", "fileIds", List.of(file))))).build();
        long submission = data(http.send(submit, HttpResponse.BodyHandlers.ofString())).path("id").asLong();
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        eq(related(http, port, assignment, STUDENT), Map.of());
        eq(related(http, port, submission, STUDENT), Map.of(filename, file));
        fileOnDisk(jdbc, file, text);
        checkTeacherReadback(http, port, submission, Map.of(filename, text));
        System.out.println("PASS attachment rejection writes no formal submission; corrected retry saves one and reads back");
    }

    private static void fileOnDisk(JdbcTemplate jdbc, long id, String expected) throws Exception {
        Path path = Path.of(jdbc.queryForObject("SELECT file_path FROM file_records WHERE id = ?", String.class, id));
        if (!path.toRealPath().startsWith(UPLOAD_ROOT.toRealPath())) throw new AssertionError("not fixture storage");
        eq(Files.readString(path), expected);
    }

    static void checkTeacherReadback(HttpClient http, int port, long submission, Map<String, String> text)
            throws Exception {
        var files = related(http, port, submission, TEACHER);
        eq(files.keySet(), text.keySet());
        for (var entry : files.entrySet()) {
            var downloaded = http.send(request(port, "/files/" + entry.getValue() + "/download", TEACHER).GET().build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            eq(downloaded.statusCode(), 200);
            eq(downloaded.body(), text.get(entry.getKey()));
        }
        checkZip(http, port, submission, text);
    }

    private static void checkZip(HttpClient http, int port, long submission, Map<String, String> text)
            throws Exception {
        var response = http.send(request(port, "/submissions/" + submission + "/export", TEACHER).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray());
        eq(response.statusCode(), 200);
        var extracted = new HashMap<String, String>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(response.body()))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                if (entry.getName().startsWith("files/")) {
                    eq(extracted.put(entry.getName().substring(6),
                            new String(zip.readAllBytes(), StandardCharsets.UTF_8)), null);
                }
            }
        }
        eq(extracted, text);
    }

    private static Map<String, Long> related(HttpClient http, int port, long id, long user) throws Exception {
        var result = data(http.send(request(port, "/files/related?purpose=submission&relatedId=" + id, user)
                .GET().build(), HttpResponse.BodyHandlers.ofString()));
        if (!result.isArray()) throw new AssertionError("missing file list");
        var files = new HashMap<String, Long>();
        for (var item : result) {
            eq(item.path("relatedId").asLong(), id);
            eq(item.path("uploaderId").asLong(), STUDENT);
            eq(files.put(item.path("originalName").asText(), item.path("id").asLong()), null);
        }
        return files;
    }

    private static JsonNode multipart(HttpClient http, String path, int port, Map<String, String> fields,
                                      String filename, String content) throws Exception {
        return multipart(http, path, port, fields, filename, content, STUDENT);
    }

    static JsonNode multipart(HttpClient http, String path, int port, Map<String, String> fields,
                              String filename, String content, long student) throws Exception {
        return data(sendMultipart(http, path, port, fields, filename, content, student));
    }

    private static HttpResponse<String> sendMultipart(HttpClient http, String path, int port,
            Map<String, String> fields, String filename, String content, long student) throws Exception {
        String boundary = "stucore-boundary";
        var body = new StringBuilder();
        fields.forEach((name, value) -> body.append("--").append(boundary)
                .append("\r\nContent-Disposition: form-data; name=\"").append(name)
                .append("\"\r\n\r\n").append(value).append("\r\n"));
        body.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"file\"; filename=\"")
                .append(filename).append("\"\r\nContent-Type: text/plain\r\n\r\n").append(content)
                .append("\r\n--").append(boundary).append("--\r\n");
        return http.send(request(port, path, student)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofString(body.toString())).build(), HttpResponse.BodyHandlers.ofString());
    }

    static HttpRequest.Builder request(int port, String path, long user) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(15)).header("X-Synthetic-Student", Long.toString(user));
    }

    static JsonNode data(HttpResponse<String> response) throws Exception {
        eq(response.statusCode(), 200);
        var body = JSON.readTree(response.body());
        eq(body.path("code").asInt(), 200);
        return body.path("data");
    }

    private static void eq(Object actual, Object expected) {
        StucoreSubmissionJdbc.eq(actual, expected);
    }
}
