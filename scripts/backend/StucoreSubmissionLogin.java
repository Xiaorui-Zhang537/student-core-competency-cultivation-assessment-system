import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.config.JwtAccessDeniedHandler;
import com.noncore.assessment.config.JwtAuthenticationEntryPoint;
import com.noncore.assessment.config.SecurityConfig;
import com.noncore.assessment.config.SecurityProperties;
import com.noncore.assessment.controller.AuthController;
import com.noncore.assessment.controller.FileController;
import com.noncore.assessment.controller.GradeController;
import com.noncore.assessment.controller.NotificationStreamController;
import com.noncore.assessment.controller.SubmissionController;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.AuthService;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.service.GradeService;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.service.UserService;
import com.noncore.assessment.service.impl.AuthServiceImpl;
import com.noncore.assessment.util.JwtUtil;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.beans.factory.support.RootBeanDefinition;
import org.springframework.core.env.MapPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;

final class StucoreSubmissionLogin {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long ASSIGNMENT = 1058;
    private static final long STUDENT = 2002;
    private static final long TEACHER = 9;
    private static final String STUDENT_NAME = "synthetic graded student";
    private static final String TEACHER_NAME = "synthetic teacher";

    private final JdbcTemplate jdbc;
    private final UserMapper users;
    private final StucoreNotificationSmoke notifications = "true".equals(System.getenv("STUCORE_HTTP_NOTIFICATION_SMOKE"))
            ? new StucoreNotificationSmoke() : null;
    private final String studentPassword = random();
    private final String teacherPassword = random();

    StucoreSubmissionLogin(JdbcTemplate jdbc) throws Exception {
        this.jdbc = jdbc;
        var config = new Configuration(new Environment("login-fixture", new SpringManagedTransactionFactory(),
                java.util.Objects.requireNonNull(jdbc.getDataSource())));
        String resource = "mapper/UserMapper.xml";
        try (InputStream xml = StucoreSubmissionLogin.class.getClassLoader().getResourceAsStream(resource)) {
            if (xml == null) throw new AssertionError("missing application UserMapper");
            new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
        }
        users = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(config)).getMapper(UserMapper.class);
        PasswordEncoder encoder = new BCryptPasswordEncoder();
        seed(encoder, STUDENT, STUDENT_NAME, "STUDENT", studentPassword);
        seed(encoder, TEACHER, TEACHER_NAME, "TEACHER", teacherPassword);
    }

    private void seed(PasswordEncoder encoder, long id, String username, String role, String password) {
        eq(jdbc.update("UPDATE users SET password = ?, role = ?, status = 'active', email_verified = TRUE "
                + "WHERE id = ? AND username = ?", encoder.encode(password), role, id, username), 1);
    }

    void register(AnnotationConfigWebApplicationContext mvc, SubmissionService submissions,
                  FileStorageService files, GradeService grades) {
        mvc.getEnvironment().getPropertySources().addFirst(new MapPropertySource("synthetic-login",
                Map.of("jwt.secret", random(), "jwt.expiration", "180000", "jwt.refresh-expiration", "180000")));
        mvc.register(SecurityConfig.class, JwtAccessDeniedHandler.class, JwtAuthenticationEntryPoint.class, JwtUtil.class);
        UserService profiles = (UserService) java.lang.reflect.Proxy.newProxyInstance(UserService.class.getClassLoader(),
                new Class<?>[]{UserService.class}, (p, method, args) -> {
                    if (!"getUserProfile".equals(method.getName())) throw new AssertionError(method.getName());
                    return users.selectUserByUsername((String) args[0]);
                });
        mvc.addBeanFactoryPostProcessor(factory -> {
            factory.registerSingleton("fixtureUserMapper", users);
            factory.registerSingleton("fixtureUserProfiles", profiles);
            var properties = new SecurityProperties();
            var jwt = new SecurityProperties.Jwt();
            jwt.setPublicUrls(List.of());
            properties.setJwt(jwt);
            factory.registerSingleton("fixtureSecurityProperties", properties);
            // Definitions (not prebuilt controller singletons) allow Spring method-security post-processors to run.
            var registry = (BeanDefinitionRegistry) factory;
            registry.registerBeanDefinition("authService", new RootBeanDefinition(AuthServiceImpl.class,
                    () -> new AuthServiceImpl(users, factory.getBean(PasswordEncoder.class),
                            factory.getBean(JwtUtil.class), null, profiles)));
            registry.registerBeanDefinition("authController", new RootBeanDefinition(AuthController.class,
                    () -> new AuthController(factory.getBean(AuthService.class), profiles)));
            registry.registerBeanDefinition("submissionController", new RootBeanDefinition(SubmissionController.class,
                    () -> new SubmissionController(submissions, null, profiles)));
            registry.registerBeanDefinition("fileController", new RootBeanDefinition(FileController.class,
                    () -> new FileController(files, null, profiles, submissions)));
            registry.registerBeanDefinition("gradeController", new RootBeanDefinition(GradeController.class,
                    () -> new GradeController(grades, profiles)));
            if (notifications != null) {
                registry.registerBeanDefinition("notificationStreamController", new RootBeanDefinition(
                        NotificationStreamController.class, () -> new NotificationStreamController(
                                notifications, factory.getBean(JwtUtil.class))));
            }
        });
    }

    void check(AnnotationConfigWebApplicationContext mvc, int port) throws Exception {
        for (Class<?> type : List.of(SubmissionController.class, FileController.class, GradeController.class)) {
            if (!AopUtils.isAopProxy(mvc.getBean(type))) throw new AssertionError("missing method-security proxy: " + type);
        }
        if (notifications != null && !AopUtils.isAopProxy(mvc.getBean(NotificationStreamController.class))) {
            throw new AssertionError("missing notification method-security proxy");
        }
        new AccountSessions(port).check();
    }

    private final class AccountSessions {
        private final int port;
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

        AccountSessions(int port) {
            this.port = port;
        }

        private String login(String username, String password, long id, String role) throws Exception {
            var session = json("/auth/login", null, Map.of("username", username, "password", password));
            eq(session.path("user").path("id").asLong(), id);
            eq(session.path("user").path("role").asText(), role);
            String token = session.path("accessToken").asText();
            if (token.isBlank()) throw new AssertionError("normal login returned no access token");
            return token;
        }

        void check() throws Exception {
            String student = login(STUDENT_NAME, studentPassword, STUDENT, "STUDENT");
            String teacher = login(TEACHER_NAME, teacherPassword, TEACHER, "TEACHER");
            String answer = "ordinary authenticated student submission";
            String filename = "role-check.txt";
            String attachment = "synthetic authenticated attachment\n";
            String boundary = "fixture-normal-file";
            String upload = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\nsubmission\r\n"
                    + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"relatedId\"\r\n\r\n" + ASSIGNMENT + "\r\n"
                    + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + filename + "\"\r\n"
                    + "Content-Type: text/plain\r\n\r\n" + attachment + "\r\n--" + boundary + "--\r\n";
            long file = data("/files/upload", http.send(request("/files/upload", student)
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .POST(HttpRequest.BodyPublishers.ofString(upload)).build(), HttpResponse.BodyHandlers.ofString()))
                    .path("id").asLong();
            if (file <= 0) throw new AssertionError("missing authenticated upload ID");

            String assignment = "/assignments/" + ASSIGNMENT;
            long submission = json(assignment + "/submit", student, Map.of("content", answer, "fileIds", List.of(file)))
                    .path("id").asLong();
            if (submission <= 0) throw new AssertionError("missing authenticated submission ID");
            var own = json(assignment + "/submission", student, null);
            eq(own.path("id").asLong(), submission);
            eq(own.path("studentId").asLong(), STUDENT);
            eq(own.path("content").asText(), answer);
            StucoreSubmissionJdbc.checkCounts(jdbc, ASSIGNMENT, 1);
            eq(jdbc.queryForObject("SELECT related_id FROM file_records WHERE id = ?", Long.class, file), submission);

            String filePath = "/files/" + file + "/download";
            var downloaded = http.send(request(filePath, teacher).GET().build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            eq(downloaded.statusCode(), 200);
            eq(downloaded.body(), attachment);

            var response = json("/grades", teacher, Map.of("studentId", STUDENT, "assignmentId", ASSIGNMENT,
                    "submissionId", submission, "score", 88, "maxScore", 100, "status", "draft",
                    "feedback", "Synthetic classroom feedback"));
            long grade = response.path("id").asLong();
            if (grade <= 0) throw new AssertionError("missing authenticated grade ID");
            eq(response.path("graderId").asLong(), TEACHER);
            json("/grades/" + grade + "/publish", teacher, Map.of());
            var published = json("/grades/student/" + STUDENT + "/assignment/" + ASSIGNMENT, student, null);
            eq(published.path("id").asLong(), grade);
            eq(published.path("status").asText(), "published");
            eq(published.path("graderId").asLong(), TEACHER);
            eq(published.path("submissionId").asLong(), submission);
            eq(published.path("score").asInt(), 88);
            eq(published.path("feedback").asText(), "Synthetic classroom feedback");
            eq(json(assignment + "/submission", student, null).path("status").asText(), "graded");
            eq(jdbc.queryForObject("SELECT COUNT(*) FROM grades WHERE assignment_id = ? AND student_id = ?",
                    Integer.class, ASSIGNMENT, STUDENT), 1);
            System.out.println("PASS normal sign-in: Student submit/read, course Teacher download/grade/publish, Student published readback");
            if (notifications != null) notifications.check(http, port, STUDENT, student);
        }

        private HttpRequest.Builder request(String route, String token) {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + route))
                    .timeout(Duration.ofSeconds(15));
            if (token != null) request.header("Authorization", "Bearer " + token);
            return request;
        }

        private JsonNode json(String route, String token, Map<String, ?> body) throws Exception {
            var req = request(route, token);
            if (body == null) req.GET();
            else req.header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
            return data(route, http.send(req.build(), HttpResponse.BodyHandlers.ofString()));
        }

        private JsonNode data(String route, HttpResponse<String> response) throws Exception {
            if (response.statusCode() != 200) throw new AssertionError(route + ": HTTP " + response.statusCode());
            var node = JSON.readTree(response.body());
            if (node.path("code").asInt() != 200) throw new AssertionError(route + ": non-success application code");
            return node.path("data");
        }

    }

    private static void eq(Object got, Object expected) {
        StucoreSubmissionJdbc.eq(got, expected);
    }

    private static String random() {
        byte[] entropy = new byte[32];
        new SecureRandom().nextBytes(entropy);
        return HexFormat.of().formatHex(entropy);
    }
}
