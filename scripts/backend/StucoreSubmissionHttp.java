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
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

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

    static void run(JdbcTemplate jdbc, SubmissionService service) throws Exception {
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
                runBatches(jdbc, tomcat.getConnector().getLocalPort());
            } finally {
                tomcat.stop();
            }
        } finally {
            tomcat.destroy();
        }
    }

    private static void runBatches(JdbcTemplate jdbc, int port) throws Exception {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .version(HttpClient.Version.HTTP_1_1).build();
        var json = new ObjectMapper();
        var workers = Executors.newFixedThreadPool(16);
        try {
            for (int size : new int[]{24, 50, 100, 200}) {
                long assignmentId = 1000L + size;
                var destination = URI.create("http://127.0.0.1:" + port + "/assignments/" + assignmentId + "/submit");
                var jobs = new ArrayList<Callable<Long>>();
                for (long id = 2001; id <= 2000 + size; id++) {
                    long studentId = id;
                    jobs.add(() -> submit(client, json, destination, studentId, assignmentId));
                }
                long batchStart = System.nanoTime();
                var results = workers.invokeAll(jobs, 60, TimeUnit.SECONDS);
                double elapsed = (System.nanoTime() - batchStart) / 1e9;
                var latency = new long[size];
                for (int i = 0; i < size; i++) latency[i] = results.get(i).get();
                Arrays.sort(latency);
                StucoreSubmissionJdbc.checkCounts(jdbc, assignmentId, size);
                if (size == 24) {
                    System.out.println("PASS HTTP warmup 24/24");
                } else {
                    long p95 = latency[(int) Math.ceil(size * 0.95) - 1];
                    System.out.printf("PASS HTTP %d/%d (up to 16 in flight), p95=%.1f ms, %.1f req/s%n",
                            size, size, p95 / 1e6, size / elapsed);
                }
            }
        } finally {
            workers.shutdownNow();
            if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("HTTP workers still active");
        }
    }

    private static long submit(HttpClient client, ObjectMapper json, URI target, long studentId, long assignmentId)
            throws IOException, InterruptedException {
        String content = "synthetic " + studentId;
        var request = HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json").header("X-Synthetic-Student", Long.toString(studentId))
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(java.util.Map.of("content", content))))
                .build();
        long start = System.nanoTime();
        var response = client.send(request, HttpResponse.BodyHandlers.ofString());
        long duration = System.nanoTime() - start;
        StucoreSubmissionJdbc.eq(response.statusCode(), 200);
        var body = json.readTree(response.body());
        StucoreSubmissionJdbc.eq(body.path("code").asInt(), 200);
        var data = body.path("data");
        StucoreSubmissionJdbc.eq(data.path("assignmentId").asLong(), assignmentId);
        StucoreSubmissionJdbc.eq(data.path("studentId").asLong(), studentId);
        StucoreSubmissionJdbc.eq(data.path("submissionCount").asInt(), 1);
        StucoreSubmissionJdbc.eq(data.path("content").asText(), content);
        if (data.path("id").asLong() <= 0) throw new AssertionError("missing submission ID");
        return duration;
    }
}
