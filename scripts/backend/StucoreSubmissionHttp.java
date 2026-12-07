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
import com.noncore.assessment.entity.User;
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

    static void run(JdbcTemplate jdbc, SubmissionService service, StucoreSubmissionTimings timings) throws Exception {
        withServer(service, port -> runBatches(jdbc, port, timings));
    }

    @FunctionalInterface
    private interface ServerCase {
        void run(int port) throws Exception;
    }

    static void runPoolCase(JdbcTemplate jdbc, SubmissionService service, StucoreSubmissionTimings timings,
                            long warmupId, long measuredId, String label) throws Exception {
        withServer(service, port -> {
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

    private static void withServer(SubmissionService service, ServerCase scenario) throws Exception {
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
            mvc.register(Mvc.class);
            mvc.addBeanFactoryPostProcessor(factory -> factory.registerSingleton("submissionController",
                    new SubmissionController(service, null, users)));
            var servlet = Tomcat.addServlet(site, "submission", new DispatcherServlet(mvc));
            servlet.setLoadOnStartup(1);
            site.addServletMappingDecoded("/", "submission");

            // Fixed test identities, confined to this loopback-only synthetic harness.
            var filter = new FilterDef();
            filter.setFilterName("syntheticIdentity");
            filter.setFilter((Filter) (request, response, chain) -> {
                String id = ((HttpServletRequest) request).getHeader("X-Synthetic-Student");
                if (id == null || !id.matches("20[0-9]{2}|21[0-9]{2}|2200")) {
                    ((HttpServletResponse) response).sendError(400, "missing synthetic student");
                    return;
                }
                var context = SecurityContextHolder.createEmptyContext();
                context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                        id, null, List.of(new SimpleGrantedAuthority("ROLE_STUDENT"))));
                SecurityContextHolder.setContext(context);
                try {
                    chain.doFilter(request, response);
                } finally {
                    SecurityContextHolder.clearContext();
                }
            });
            site.addFilterDef(filter);
            var mapping = new FilterMap();
            mapping.setFilterName(filter.getFilterName());
            mapping.addURLPattern("/assignments/*");
            site.addFilterMap(mapping);
            tomcat.start();
            try {
                scenario.run(tomcat.getConnector().getLocalPort());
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
        checkRetryAndReadback(jdbc, port, client, json);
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

    private static URI target(int port, long assignment, String suffix) {
        return URI.create("http://127.0.0.1:" + port + "/assignments/" + assignment + "/" + suffix);
    }

    private static HttpRequest.Builder request(URI target, long student) {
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

    private static com.fasterxml.jackson.databind.JsonNode responseData(ObjectMapper json, HttpResponse<String> response)
            throws IOException {
        StucoreSubmissionJdbc.eq(response.statusCode(), 200);
        var body = json.readTree(response.body());
        StucoreSubmissionJdbc.eq(body.path("code").asInt(), 200);
        return body.path("data");
    }
}
