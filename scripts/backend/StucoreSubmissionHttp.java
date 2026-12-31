import java.io.IOException;
import java.lang.reflect.Proxy;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.controller.SubmissionController;
import com.noncore.assessment.controller.FileController;
import com.noncore.assessment.controller.GradeController;
import com.noncore.assessment.service.GradeService;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.exception.GlobalExceptionHandler;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.service.UserService;
import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.catalina.startup.Tomcat;
import org.apache.tomcat.util.descriptor.web.FilterDef;
import org.apache.tomcat.util.descriptor.web.FilterMap;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.DispatcherServlet;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

class StucoreSubmissionHttp {
    @Configuration(proxyBeanMethods = false)
    @EnableWebMvc
    static class Mvc {}

    static void run(JdbcTemplate jdbc, SubmissionService service, StucoreSubmissionTimings timings,
                    FileStorageService files, GradeService grades) throws Exception {
        withServer(service, files, grades, timings, false, port -> {
            StucoreSubmissionAttachments.check(jdbc, port);
            StucoreManualGrading.check(jdbc, port);
            runBatches(jdbc, port, timings);
        });
    }

    static void runRecoveredReadback(SubmissionService service, FileStorageService files, GradeService grades,
                                     long submission, String filename, String content) throws Exception {
        withServer(service, files, grades, new StucoreSubmissionTimings(), false, port -> {
            var http = HttpClient.newHttpClient();
            StucoreSubmissionAttachments.checkTeacherReadback(http, port, submission,
                    java.util.Map.of(filename, content));
            StucoreManualGrading.readRestoredGrade(http, port);
        });
    }

    static void runMixed(JdbcTemplate jdbc, SubmissionService service, StucoreSubmissionTimings timings,
                         javax.sql.DataSource pool) throws Exception {
        withServer(service, null, null, timings, false, port -> StucoreSubmissionMixed.run(jdbc, port, timings, pool));
    }

    static void runAttachmentLoad(JdbcTemplate jdbc, SubmissionService service, FileStorageService files,
                                  StucoreSubmissionTimings timings) throws Exception {
        withServer(service, files, null, timings, true, port -> StucoreSubmissionAttachmentLoad.run(jdbc, port));
    }

    @FunctionalInterface
    private interface ServerCase {
        void run(int port) throws Exception;
    }

    static void runPoolCase(JdbcTemplate jdbc, SubmissionService service, StucoreSubmissionTimings timings,
                            long warmupId, long measuredId, String label) throws Exception {
        withServer(service, null, null, timings, false, port -> {
            var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                    .version(HttpClient.Version.HTTP_1_1).build();
            var workers = Executors.newFixedThreadPool(200);
            try {
                var json = new ObjectMapper();
                runBatch(jdbc, port, client, json, workers, 200, 24, new long[]{warmupId},
                        label + " warmup", false, timings);
                runBatch(jdbc, port, client, json, workers, 200, 200, new long[]{measuredId},
                        label, true, timings);
            } finally {
                workers.shutdownNow();
                if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("HTTP workers still active");
            }
        });
    }

    static void runNormalLogin(JdbcTemplate jdbc, SubmissionService service, FileStorageService files,
                               GradeService grades) throws Exception {
        withServer(service, files, grades, new StucoreSubmissionTimings(), false,
                new StucoreSubmissionLogin(jdbc), null);
    }

    private static void withServer(SubmissionService service, FileStorageService files, GradeService grades,
                                  StucoreSubmissionTimings timings, boolean largeFixture, ServerCase scenario) throws Exception {
        withServer(service, files, grades, timings, largeFixture, null, scenario);
    }

    private static void withServer(SubmissionService service, FileStorageService files, GradeService grades,
                                  StucoreSubmissionTimings timings, boolean largeFixture,
                                  StucoreSubmissionLogin login, ServerCase scenario) throws Exception {
        var users = (UserService) Proxy.newProxyInstance(UserService.class.getClassLoader(),
                new Class<?>[]{UserService.class}, (proxy, method, args) -> {
                    if (!"getUserProfile".equals(method.getName())) throw new AssertionError(method.getName());
                    var user = new User();
                    user.setId(Long.parseLong((String) args[0]));
                    return user;
                });
        var tomcat = new Tomcat();
        String root = Path.of("http-fixture").toAbsolutePath().toString();
        java.nio.file.Files.createDirectories(Path.of(root));
        tomcat.setBaseDir(root);
        tomcat.setPort(0);
        ((org.apache.coyote.AbstractProtocol<?>) tomcat.getConnector().getProtocolHandler())
                .setAddress(InetAddress.getByName("127.0.0.1"));
        ((org.apache.coyote.AbstractProtocol<?>) tomcat.getConnector().getProtocolHandler()).setMaxThreads(200);
        var site = tomcat.addContext("", root);
        try (var mvc = new AnnotationConfigWebApplicationContext()) {
            mvc.register(Mvc.class, GlobalExceptionHandler.class);
            if (login != null) login.register(mvc, service, files, grades);
            mvc.addBeanFactoryPostProcessor(factory -> {
                if (login == null) {
                    factory.registerSingleton("submissionController", new SubmissionController(service, null, users));
                    if (grades != null) factory.registerSingleton("gradeController", new GradeController(grades, users));
                    if (files != null) factory.registerSingleton("fileController", new FileController(files, null, users, service));
                }
                if (files != null) factory.registerSingleton("multipartResolver",
                        new org.springframework.web.multipart.support.StandardServletMultipartResolver());
            });
            var servlet = Tomcat.addServlet(site, "submission", new DispatcherServlet(mvc));
            servlet.setLoadOnStartup(1);
            if (login != null) servlet.setAsyncSupported(true);
            if (files != null) servlet.setMultipartConfigElement(new jakarta.servlet.MultipartConfigElement(
                    root, largeFixture ? 2_097_152 : 65_536,
                    largeFixture ? 2_228_224 : 131_072, 0));
            site.addServletMappingDecoded("/", "submission");

            if (login != null) {
                var realSecurity = new FilterDef();
                realSecurity.setFilterName("applicationSecurity");
                realSecurity.setAsyncSupported("true");
                realSecurity.setFilter((Filter) (request, response, chain) ->
                        mvc.getBean("springSecurityFilterChain", Filter.class).doFilter(request, response, chain));
                site.addFilterDef(realSecurity);
                var mapping = new FilterMap();
                mapping.setFilterName(realSecurity.getFilterName());
                mapping.addURLPattern("/*");
                site.addFilterMap(mapping);
            } else {
                // Fixed test identities, confined to this loopback-only synthetic harness.
                var filter = new FilterDef();
                filter.setFilterName("syntheticIdentity");
                filter.setFilter((Filter) (request, response, chain) -> {
                    String id = ((HttpServletRequest) request).getHeader("X-Synthetic-Student");
                    boolean teacher = files != null && "9".equals(id);
                    if (!teacher && (id == null || !id.matches("20[0-9]{2}|21[0-9]{2}|2200"))) {
                        ((HttpServletResponse) response).sendError(400, "missing synthetic student");
                        return;
                    }
                    var context = SecurityContextHolder.createEmptyContext();
                    context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                            id, null, List.of(new SimpleGrantedAuthority(teacher ? "ROLE_TEACHER" : "ROLE_STUDENT"))));
                    SecurityContextHolder.setContext(context);
                    try {
                        timings.enterHttp(((HttpServletRequest) request).getMethod());
                        chain.doFilter(request, response);
                    } finally {
                        timings.leaveHttp();
                        SecurityContextHolder.clearContext();
                    }
                });
                site.addFilterDef(filter);
                var mapping = new FilterMap();
                mapping.setFilterName(filter.getFilterName());
                mapping.addURLPattern("/assignments/*");
                mapping.addURLPattern("/submissions/*");
                if (files != null) mapping.addURLPattern("/files/*");
                site.addFilterMap(mapping);
                if (grades != null) mapping.addURLPattern("/grades/*");
            }
            tomcat.start();
            try {
                int port = tomcat.getConnector().getLocalPort();
                if (login == null) scenario.run(port);
                else login.check(mvc, port);
            } finally {
                tomcat.stop();
            }
        } finally {
            tomcat.destroy();
        }
    }

    private static void runBatches(JdbcTemplate jdbc, int port, StucoreSubmissionTimings timings) throws Exception {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .version(HttpClient.Version.HTTP_1_1).build();
        var json = new ObjectMapper();
        int limit = Integer.parseInt(System.getenv().getOrDefault("STUCORE_HTTP_MAX_IN_FLIGHT", "16"));
        if (limit < 1 || limit > 200) throw new IllegalArgumentException("HTTP concurrency must be 1–200");
        checkStudentGradePages(jdbc, port, client, json);
        checkRetryAndReadback(jdbc, port, client, json);
        checkDraftPromotion(jdbc, port, client, json, 1052, true);
        checkDraftPromotion(jdbc, port, client, json, 1053, false);
        checkOverlappingDraftRetry(jdbc, port, client, json);
        var workers = Executors.newFixedThreadPool(limit);
        try {
            for (int size : new int[]{24, 50, 100, 200}) {
                runBatch(jdbc, port, client, json, workers, limit, size, new long[]{1000L + size},
                        "HTTP", size != 24, timings);
            }
            // Alternate order so neither grouping always benefits from being later in the same run.
            runBatch(jdbc, port, client, json, workers, limit, 200, new long[]{1300},
                    "COMPARE A same", true, timings);
            runBatch(jdbc, port, client, json, workers, limit, 200, new long[]{1301, 1302, 1303, 1304},
                    "COMPARE A spread", true, timings);
            runBatch(jdbc, port, client, json, workers, limit, 200, new long[]{1311, 1312, 1313, 1314},
                    "COMPARE B spread", true, timings);
            runBatch(jdbc, port, client, json, workers, limit, 200, new long[]{1310},
                    "COMPARE B same", true, timings);
        } finally {
            workers.shutdownNow();
            if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("HTTP workers still active");
        }
    }

    private static void runBatch(JdbcTemplate jdbc, int port, HttpClient client, ObjectMapper json,
                                 java.util.concurrent.ExecutorService workers, int limit, int size, long[] assignments,
                                 String label, boolean measure, StucoreSubmissionTimings timings) throws Exception {
        var jobs = new ArrayList<java.util.concurrent.Future<Long>>();
        var ready = new CountDownLatch(Math.min(limit, size));
        var startGate = new CountDownLatch(1);
        var inFlight = new AtomicInteger();
        var peak = new AtomicInteger();
        for (int i = 0; i < size; i++) {
            long studentId = 2001L + i;
            long assignmentId = assignments[i % assignments.length];
            var destination = target(port, assignmentId, "submit");
            jobs.add(workers.submit(() -> {
                ready.countDown();
                if (!startGate.await(10, TimeUnit.SECONDS)) throw new AssertionError("HTTP start timed out");
                return submit(client, json, destination, studentId, assignmentId, "synthetic " + studentId,
                        1, inFlight, peak).duration();
            }));
        }
        if (!ready.await(10, TimeUnit.SECONDS)) throw new AssertionError("HTTP workers not ready");
        if (measure) timings.start();
        long batchStart = System.nanoTime();
        startGate.countDown();
        var latency = new long[size];
        for (int i = 0; i < size; i++) latency[i] = jobs.get(i).get(30, TimeUnit.SECONDS);
        double elapsed = (System.nanoTime() - batchStart) / 1e9;
        if (measure) timings.finish(size, label);
        Arrays.sort(latency);
        for (int i = 0; i < assignments.length; i++) {
            StucoreSubmissionJdbc.checkCounts(jdbc, assignments[i],
                    size / assignments.length + (i < size % assignments.length ? 1 : 0));
        }
        if (measure) {
            long p95 = latency[(int) Math.ceil(size * 0.95) - 1];
            System.out.printf("PASS %s: %d/%d, peak in flight=%d, p95=%.1f ms, %.1f req/s%n",
                    label, size, size, peak.get(), p95 / 1e6, size / elapsed);
        } else {
            System.out.printf("PASS %s: %d/%d warmup%n", label, size, size);
        }
    }

    private static void checkStudentGradePages(JdbcTemplate jdbc, int port, HttpClient client, ObjectMapper json)
            throws Exception {
        long student = 2200;
        for (long assignment = 1061; assignment <= 1065; assignment++) {
            jdbc.update("""
                    INSERT INTO assignments (id, course_id, teacher_id, title, status, assignment_type)
                    VALUES (?, 7, 9, 'Grade page sample', 'published', 'normal')
                    """, assignment);
            jdbc.update("""
                    INSERT INTO submissions (assignment_id, student_id, content, status, submission_count, created_at)
                    VALUES (?, ?, 'Grade page sample', 'submitted', 1, '2026-01-01 00:00:00')
                    """, assignment, student);
        }
        var expected = List.of(List.of(1065L, 1064L), List.of(1063L, 1062L), List.of(1061L));
        for (int page = 1; page <= expected.size(); page++) {
            var uri = URI.create("http://127.0.0.1:" + port + "/submissions/my/grades?page=" + page + "&size=2");
            var data = responseData(json, client.send(request(uri, student).GET().build(),
                    HttpResponse.BodyHandlers.ofString()));
            StucoreSubmissionJdbc.eq(data.path("total").asLong(), 5L);
            StucoreSubmissionJdbc.eq(data.path("totalPages").asInt(), 3);
            StucoreSubmissionJdbc.eq(data.path("page").asInt(), page);
            StucoreSubmissionJdbc.eq(data.path("hasNext").asBoolean(), page < 3);
            var assignments = new ArrayList<Long>();
            for (var row : data.path("items")) {
                assignments.add(row.has("assignment_id") ? row.path("assignment_id").asLong()
                        : row.path("ASSIGNMENT_ID").asLong());
            }
            StucoreSubmissionJdbc.eq(assignments, expected.get(page - 1));
        }
        System.out.println("PASS HTTP student grade pages: exact order, five distinct rows across three pages");
    }

    private static void checkRetryAndReadback(JdbcTemplate jdbc, int port, HttpClient client, ObjectMapper json)
            throws Exception {
        long assignment = 1051;
        long student = 2001;
        var write = target(port, assignment, "submit");
        var first = submit(client, json, write, student, assignment, "first", 1, null, null);
        var retry = submit(client, json, write, student, assignment, "first", 2, null, null);
        var revision = submit(client, json, write, student, assignment, "revised", 3, null, null);
        StucoreSubmissionJdbc.eq(retry.id(), first.id());
        StucoreSubmissionJdbc.eq(revision.id(), first.id());
        var read = request(target(port, assignment, "submission"), student).GET().build();
        var data = responseData(json, client.send(read, HttpResponse.BodyHandlers.ofString()));
        StucoreSubmissionJdbc.eq(data.path("id").asLong(), first.id());
        StucoreSubmissionJdbc.eq(data.path("submissionCount").asInt(), 3);
        StucoreSubmissionJdbc.eq(data.path("content").asText(), "revised");
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        System.out.println("PASS HTTP same-student retry, revision and readback");
    }

    private static void checkDraftPromotion(JdbcTemplate jdbc, int port, HttpClient client, ObjectMapper json,
                                             long assignment, boolean jsonSubmit) throws Exception {
        long student = 2001;
        var draftUrl = target(port, assignment, "draft");
        var readUrl = target(port, assignment, "submission");
        var writeUrl = target(port, assignment, "submit");
        var draft = postText(client, json, draftUrl, student, "initial draft");
        var edited = postText(client, json, draftUrl, student, "edited draft");
        long id = draft.path("id").asLong();
        if (id <= 0) throw new AssertionError("missing draft ID");
        StucoreSubmissionJdbc.eq(edited.path("id").asLong(), id);
        checkState(readBack(client, json, readUrl, student), id, "draft", "edited draft", 0);
        StucoreSubmissionJdbc.eq(assignmentCounter(jdbc, assignment), 0);

        if (jsonSubmit) {
            StucoreSubmissionJdbc.eq(submit(client, json, writeUrl, student, assignment,
                    "first formal", 1, null, null).id(), id);
        } else {
            checkState(postText(client, json, writeUrl, student, "first formal"), id, "submitted", "first formal", 1);
        }
        checkState(readBack(client, json, readUrl, student), id, "submitted", "first formal", 1);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        StucoreSubmissionJdbc.eq(submit(client, json, writeUrl, student, assignment,
                "first formal", 2, null, null).id(), id);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);

        // The teacher returning already submitted work does not create a second first submission.
        jdbc.update("INSERT INTO grades (id, student_id, assignment_id, submission_id, status, deleted)"
                + " VALUES (?, ?, ?, ?, 'returned', FALSE)", assignment, student, assignment, id);
        checkState(postText(client, json, draftUrl, student, "returned draft"), id, "draft", "returned draft", 2);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        StucoreSubmissionJdbc.eq(submit(client, json, writeUrl, student, assignment,
                "resubmitted", 3, null, null).id(), id);
        checkState(readBack(client, json, readUrl, student), id, "submitted", "resubmitted", 3);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        System.out.println("PASS HTTP draft promotion, retry and returned draft ("
                + (jsonSubmit ? "JSON" : "form") + ")");
    }

    private static void checkOverlappingDraftRetry(JdbcTemplate jdbc, int port, HttpClient client, ObjectMapper json)
            throws Exception {
        long assignment = 1054;
        long student = 2001;
        var draft = postText(client, json, target(port, assignment, "draft"), student, "retry draft");
        long id = draft.path("id").asLong();
        var write = target(port, assignment, "submit");
        var ready = new CountDownLatch(2);
        var send = new CountDownLatch(1);
        var worker = Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<com.fasterxml.jackson.databind.JsonNode> attempt = () -> {
                ready.countDown();
                if (!send.await(5, TimeUnit.SECONDS)) throw new AssertionError("retry start timed out");
                return postText(client, json, write, student, "retry content");
            };
            var first = worker.submit(attempt);
            var second = worker.submit(attempt);
            if (!ready.await(5, TimeUnit.SECONDS)) throw new AssertionError("retry workers not ready");
            send.countDown();
            var a = first.get(20, TimeUnit.SECONDS);
            var b = second.get(20, TimeUnit.SECONDS);
            int left = a.path("submissionCount").asInt();
            int right = b.path("submissionCount").asInt();
            StucoreSubmissionJdbc.eq(Math.min(left, right), 1);
            StucoreSubmissionJdbc.eq(Math.max(left, right), 2);
            checkState(a, id, "submitted", "retry content", left);
            checkState(b, id, "submitted", "retry content", right);
            checkState(readBack(client, json, target(port, assignment, "submission"), student),
                    id, "submitted", "retry content", 2);
            StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
            System.out.println("PASS HTTP overlapping retry of an existing first draft");
        } finally {
            worker.shutdownNow();
            if (!worker.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("retry workers still active");
        }
    }

    private static int assignmentCounter(JdbcTemplate jdbc, long assignment) {
        return jdbc.queryForObject("SELECT submission_count FROM assignments WHERE id = ?", Integer.class, assignment);
    }

    private static void checkState(com.fasterxml.jackson.databind.JsonNode data, long id, String status,
                                   String content, int attempts) {
        StucoreSubmissionJdbc.eq(data.path("id").asLong(), id);
        StucoreSubmissionJdbc.eq(data.path("status").asText(), status);
        StucoreSubmissionJdbc.eq(data.path("content").asText(), content);
        StucoreSubmissionJdbc.eq(data.path("submissionCount").asInt(), attempts);
    }

    private static com.fasterxml.jackson.databind.JsonNode readBack(HttpClient client, ObjectMapper json, URI readUrl,
                                                                     long student) throws Exception {
        return responseData(json, client.send(request(readUrl, student).GET().build(),
                HttpResponse.BodyHandlers.ofString()));
    }

    private static com.fasterxml.jackson.databind.JsonNode postText(HttpClient client, ObjectMapper json, URI url,
                                                                     long student, String content) throws Exception {
        var form = "content=" + java.net.URLEncoder.encode(content, java.nio.charset.StandardCharsets.UTF_8);
        var post = request(url, student).header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form)).build();
        return responseData(json, client.send(post, HttpResponse.BodyHandlers.ofString()));
    }

    static URI target(int port, long assignment, String suffix) {
        return URI.create("http://127.0.0.1:" + port + "/assignments/" + assignment + "/" + suffix);
    }

    static HttpRequest.Builder request(URI target, long student) {
        return HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(15))
                .header("X-Synthetic-Student", Long.toString(student));
    }

    private record Result(long id, long duration) {}

    private static Result submit(HttpClient client, ObjectMapper json, URI target, long studentId, long assignmentId,
                                 String content, int attempt, AtomicInteger inFlight, AtomicInteger peak)
            throws IOException, InterruptedException {
        var request = request(target, studentId).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(java.util.Map.of("content", content))))
                .build();
        if (peak != null) peak.accumulateAndGet(inFlight.incrementAndGet(), Math::max);
        long start = System.nanoTime();
        HttpResponse<String> response;
        try {
            response = client.send(request, HttpResponse.BodyHandlers.ofString());
        } finally {
            if (inFlight != null) inFlight.decrementAndGet();
        }
        long duration = System.nanoTime() - start;
        var data = responseData(json, response);
        StucoreSubmissionJdbc.eq(data.path("assignmentId").asLong(), assignmentId);
        StucoreSubmissionJdbc.eq(data.path("studentId").asLong(), studentId);
        StucoreSubmissionJdbc.eq(data.path("submissionCount").asInt(), attempt);
        StucoreSubmissionJdbc.eq(data.path("content").asText(), content);
        long id = data.path("id").asLong();
        if (id <= 0) throw new AssertionError("missing submission ID");
        return new Result(id, duration);
    }

    static com.fasterxml.jackson.databind.JsonNode responseData(ObjectMapper json, HttpResponse<String> response)
            throws IOException {
        StucoreSubmissionJdbc.eq(response.statusCode(), 200);
        var body = json.readTree(response.body());
        StucoreSubmissionJdbc.eq(body.path("code").asInt(), 200);
        return body.path("data");
    }
}
