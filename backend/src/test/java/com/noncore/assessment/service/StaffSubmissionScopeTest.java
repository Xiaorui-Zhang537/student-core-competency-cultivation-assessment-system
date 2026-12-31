package com.noncore.assessment.service;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.controller.SubmissionController;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.impl.SubmissionServiceImpl;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.ResultHandler;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.function.Executable;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import java.io.ByteArrayInputStream;
import java.lang.reflect.Proxy;
import java.util.zip.ZipInputStream;
import java.sql.Statement;
import java.util.List;
import java.util.Properties;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class StaffSubmissionScopeTest {
    @EnableMethodSecurity
    @EnableTransactionManagement
    static class Config {}

    @Intercepts(@Signature(type = StatementHandler.class, method = "query",
            args = {Statement.class, ResultHandler.class}))
    public static class QueryProbe implements Interceptor {
        int queries;
        Runnable afterFirst;

        public Object intercept(Invocation invocation) throws Throwable {
            Object result = invocation.proceed();
            if (++queries == 1 && afterFirst != null) afterFirst.run();
            return result;
        }
    }

    private final AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext();
    private final QueryProbe probe = new QueryProbe();
    private final UserService users = (UserService) Proxy.newProxyInstance(UserService.class.getClassLoader(),
            new Class<?>[]{UserService.class}, (proxy, method, args) -> {
                if (!"getUserProfile".equals(method.getName())) throw new AssertionError(method.getName());
                var user = new User();
                user.setId(Long.valueOf((String) args[0]));
                return user;
            });
    private final DriverManagerDataSource db = new DriverManagerDataSource();
    private final JdbcTemplate jdbc = new JdbcTemplate(db);
    private SubmissionController controller;
    private GradeMapper grades;
    private final boolean mysql = System.getenv("SCOPE_TEST_PORT") != null;

    @BeforeEach
    void setup() throws Exception {
        if (mysql) {
            assertEquals("true", System.getenv("CI"));
            String port = System.getenv("SCOPE_TEST_PORT");
            assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
            db.setUrl("jdbc:mysql://127.0.0.1:" + port + "/scope_test?sslMode=DISABLED&allowPublicKeyRetrieval=true");
            db.setUsername("scope_fixture");
            db.setPassword(System.getenv("SCOPE_TEST_PASSWORD"));
        } else {
            db.setUrl("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1");
        }
        jdbc.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,role VARCHAR(20),status VARCHAR(20),"
                + "deleted BOOLEAN DEFAULT FALSE,username VARCHAR(20),nickname VARCHAR(20),avatar VARCHAR(20))");
        jdbc.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY,teacher_id BIGINT,deleted BOOLEAN,title VARCHAR(20))");
        jdbc.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY,teacher_id BIGINT,course_id BIGINT,deleted BOOLEAN,title VARCHAR(20))");
        jdbc.execute("CREATE TABLE enrollments(course_id BIGINT,student_id BIGINT,status VARCHAR(20))");
        jdbc.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY,assignment_id BIGINT,student_id BIGINT,"
                + "content VARCHAR(50),file_name VARCHAR(20),file_path VARCHAR(20),attachment_ids TEXT,submission_count INT,status VARCHAR(20),"
                + "submitted_at TIMESTAMP NULL,is_late BOOLEAN,created_at TIMESTAMP NULL,updated_at TIMESTAMP NULL)");
        jdbc.execute("CREATE TABLE grades(id BIGINT,assignment_id BIGINT,student_id BIGINT,submission_id BIGINT,"
                + "status VARCHAR(20),resubmit_until TIMESTAMP NULL,score INT,max_score INT,percentage INT,"
                + "grade_level VARCHAR(8),feedback VARCHAR(80),updated_at TIMESTAMP NULL,"
                + "reviewed_submission_count INT,deleted BOOLEAN,grader_id BIGINT,strengths VARCHAR(80),"
                + "improvements VARCHAR(80),allow_resubmit BOOLEAN,rubric_json VARCHAR(100),regrade_reason VARCHAR(80),"
                + "created_at TIMESTAMP NULL,published_at TIMESTAMP NULL)");
        jdbc.execute("INSERT INTO courses VALUES(7,9,false,'course')");
        jdbc.execute("INSERT INTO assignments VALUES(1,9,7,false,'task'),(2,9,7,false,'empty')");
        jdbc.execute("INSERT INTO users(id,role,status) VALUES(9,'teacher','active'),(10,'teacher','active'),(11,'admin','active')");
        for (int i = 1; i <= 9; i++) {
            jdbc.update("INSERT INTO users(id,role,status,deleted) VALUES(?,'student','active',?)", 100+i, i==9);
            jdbc.update("INSERT INTO enrollments VALUES(7,?,?)", 100+i, switch (i) {
                case 2 -> "completed"; case 3 -> "failed"; case 8 -> "dropped"; default -> "active";
            });
            jdbc.update("INSERT INTO submissions(id,assignment_id,student_id,submission_count,status,submitted_at,created_at,content)"
                    + " VALUES(?,1,?,1,?,CASE WHEN ? THEN NULL ELSE NOW() END,'2026-01-01 12:00:00','fixture')",
                    i, 100+i, switch (i) {
                        case 2 -> "late"; case 3 -> "graded"; case 4 -> "returned";
                        case 5 -> "draft"; case 6 -> "rejected"; default -> "submitted";
                    }, i==7);
        }
        jdbc.execute("INSERT INTO enrollments VALUES(7,101,'completed')");
        var factory = new SqlSessionFactoryBean();
        factory.setDataSource(db);
        factory.setMapperLocations(new ClassPathResource("mapper/GradeMapper.xml"),
                new ClassPathResource("mapper/SubmissionMapper.xml"));
        var paging = new PageInterceptor();
        var settings = new Properties();
        settings.setProperty("helperDialect", "mysql");
        paging.setProperties(settings);
        factory.setPlugins(probe, paging);
        var template = new SqlSessionTemplate(factory.getObject());
        var mapper = template.getMapper(SubmissionMapper.class);
        grades = template.getMapper(GradeMapper.class);
        var files = (FileStorageService) Proxy.newProxyInstance(FileStorageService.class.getClassLoader(),
                new Class<?>[]{FileStorageService.class}, (proxy, method, args) -> {
                    if (!"getRelatedFiles".equals(method.getName())) throw new AssertionError(method.getName());
                    return List.of();
                });
        var reports = (AbilityReportMapper) Proxy.newProxyInstance(AbilityReportMapper.class.getClassLoader(),
                new Class<?>[]{AbilityReportMapper.class}, (proxy, method, args) -> {
                    if (!"selectLatestReportByContext".equals(method.getName())) throw new AssertionError(method.getName());
                    return null;
                });
        context.register(Config.class);
        context.registerBean(DataSourceTransactionManager.class, () -> new DataSourceTransactionManager(db));
        context.registerBean(SubmissionService.class, () ->
                new SubmissionServiceImpl(mapper, null, files, grades, reports, null, null));
        context.registerBean(SubmissionController.class, () ->
                new SubmissionController(context.getBean(SubmissionService.class), null, users));
        context.refresh();
        controller = context.getBean(SubmissionController.class);
    }

    @AfterEach
    void close() {
        SecurityContextHolder.clearContext();
        context.close();
    }

    private void login(long id, String role) {
        SecurityContextHolder.getContext().setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                Long.toString(id), null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    private void denied(Executable action) {
        assertEquals(ErrorCode.PERMISSION_DENIED.getCode(), assertThrows(BusinessException.class, action).getCode());
    }

    private String exportedGrade() throws Exception {
        byte[] bytes = controller.exportSubmission(3L).getBody();
        String grade = null;
        String submission = null;
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (var file = zip.getNextEntry(); file != null; file = zip.getNextEntry()) {
                String text = new String(zip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                if ("grade_result.txt".equals(file.getName())) grade = text;
                if ("submission.txt".equals(file.getName())) submission = text;
            }
        }
        assertNotNull(submission);
        assertTrue(submission.contains("fixture"));
        return grade;
    }

    private void checkAttachmentSelection() {
        jdbc.execute("CREATE TABLE file_records(id BIGINT PRIMARY KEY,original_name VARCHAR(40),file_size BIGINT,"
                + "file_type VARCHAR(30),mime_type VARCHAR(60),uploader_id BIGINT,related_type VARCHAR(32),"
                + "related_id BIGINT,download_count INT,created_at TIMESTAMP NULL)");
        jdbc.execute("INSERT INTO file_records(id,original_name,uploader_id,related_type,related_id) VALUES"
                + "(1,'old',103,'submission',3),(11,'new',103,'submission',3),"
                + "(12,'other',104,'submission',3),(13,'unrelated',103,'assignment',3)");
        var service = context.getBean(SubmissionService.class);
        assertEquals(2, service.getSubmissionFiles(3L, 9L, false, false).size());
        jdbc.execute("UPDATE submissions SET attachment_ids='11,12,13' WHERE id=3");
        var selected = service.getSubmissionFiles(3L, 103L, true, false);
        assertEquals(1, selected.size());
        assertEquals("new", selected.get(0).getOriginalName());
        assertNull(selected.get(0).getFilePath());
        assertEquals(1, service.getSubmissionFiles(3L, 9L, false, false).size());
        assertEquals(1, service.getSubmissionFiles(3L, 11L, false, true).size());
        assertTrue(service.getSubmissionFiles(3L, 104L, true, false).isEmpty());
        assertTrue(service.getSubmissionFiles(3L, 10L, false, false).isEmpty());
        assertTrue(service.getSubmissionFiles(3L, 9L, false, true).isEmpty());
        jdbc.execute("UPDATE submissions SET attachment_ids='' WHERE id=3");
        assertTrue(service.getSubmissionFiles(3L, 9L, false, false).isEmpty());
    }

    private void checkRevision() throws Exception {
        jdbc.update("INSERT INTO grades(id,assignment_id,student_id,submission_id,status,score,reviewed_submission_count,deleted,published_at)"
                + " VALUES(30,1,103,3,'published',75,1,false,NOW())");
        assertEquals(75, controller.getSubmissionGrade(3L).getBody().getData().get("score"));
        assertTrue(exportedGrade().contains("分数：75"));
        login(103, "STUDENT");
        assertEquals(75, controller.getSubmissionGrade(3L).getBody().getData().get("score"));
        assertEquals(75, controller.getMyGrades(1, 10).getBody().getData().getItems().get(0).get("score"));
        jdbc.update("UPDATE submissions SET submission_count=2 WHERE id=3");
        assertNull(controller.getSubmissionGrade(3L).getBody().getData().get("score"));
        assertNull(controller.getMyGrades(1, 10).getBody().getData().getItems().get(0).get("score"));
        login(9, "TEACHER");
        jdbc.update("UPDATE submissions SET status='submitted',submission_count=2 WHERE id=3");
        assertNull(controller.getSubmissionGrade(3L).getBody().getData().get("score"));
        assertNull(exportedGrade());
        jdbc.update("UPDATE grades SET status='draft',score=90,reviewed_submission_count=2 WHERE id=30");
        assertEquals(90, controller.getSubmissionGrade(3L).getBody().getData().get("score"));
        assertNull(grades.selectSubmissionExportGrade(103L, 1L, 3L, 1));
        assertTrue(exportedGrade().contains("分数：90"));
    }

    @Test
    void scopedPagesAndDirectReads() throws Exception {
        login(101, "STUDENT");
        assertThrows(AccessDeniedException.class, () -> controller.getAssignmentSubmissions(1L, 1, 2));
        login(9, "TEACHER");
        var first = controller.getAssignmentSubmissions(1L, 1, 2).getBody().getData();
        assertEquals(2, probe.queries);
        assertEquals(4L, first.getTotal());
        assertEquals(2, first.getTotalPages());
        assertEquals(List.of(4L, 3L), first.getItems().stream().map(Submission::getId).toList());
        var second = controller.getAssignmentSubmissions(1L, 2, 2).getBody().getData();
        assertEquals(List.of(2L, 1L), second.getItems().stream().map(Submission::getId).toList());
        assertEquals(0L, controller.getAssignmentSubmissions(2L, 1, 2).getBody().getData().getTotal());
        checkAttachmentSelection();
        checkRevision();
        for (long id : List.of(5L, 6L, 7L, 8L, 9L)) {
            denied(() -> controller.getSubmissionById(id));
            denied(() -> controller.getSubmissionGrade(id));
            denied(() -> controller.exportSubmission(id));
        }
        jdbc.update("UPDATE submissions SET submission_count=2,content='revision' WHERE id=1");
        assertEquals(2, controller.getSubmissionById(1L).getBody().getData().getSubmissionCount());
        jdbc.update("UPDATE submissions SET status='draft',submitted_at=NULL WHERE id=1");
        denied(() -> controller.getSubmissionById(1L));
        login(10, "TEACHER");
        denied(() -> controller.getAssignmentSubmissions(1L, 1, 2));
        login(9, "ADMIN");
        denied(() -> controller.getAssignmentSubmissions(1L, 1, 2));
        login(11, "ADMIN");
        assertEquals(4L, controller.getAssignmentSubmissions(1L, 1, 2).getBody().getData().getTotal());
        assertNotNull(controller.getSubmissionById(8L).getBody().getData());
        denied(() -> controller.exportSubmission(5L));
        jdbc.update("UPDATE users SET status='disabled' WHERE id=11");
        denied(() -> controller.getSubmissionById(8L));
        login(9, "TEACHER");
        if (mysql) {
            // Commit a roster change on another connection after PageHelper's count.
            probe.queries = 0;
            probe.afterFirst = () -> {
                try (var other = db.getConnection(); var statement = other.createStatement()) {
                    assertEquals(1, statement.executeUpdate("UPDATE enrollments SET status='dropped' WHERE student_id=104"));
                } catch (java.sql.SQLException error) {
                    throw new AssertionError(error);
                }
            };
            var during = controller.getAssignmentSubmissions(1L, 1, 10).getBody().getData();
            assertEquals(3L, during.getTotal());
            assertEquals(3, during.getItems().size());
            assertEquals(2L, controller.getAssignmentSubmissions(1L, 1, 10).getBody().getData().getTotal());
        }
        jdbc.update("UPDATE courses SET teacher_id=10");
        denied(() -> controller.getAssignmentSubmissions(1L, 1, 2));
        denied(() -> controller.getSubmissionById(2L));
        login(10, "TEACHER");
        denied(() -> controller.getSubmissionGrade(2L));
        jdbc.update("UPDATE assignments SET teacher_id=10");
        assertNotNull(controller.getSubmissionById(2L));
        jdbc.update("UPDATE users SET role='student' WHERE id=10");
        denied(() -> controller.getSubmissionById(2L));
        jdbc.update("UPDATE users SET status='active' WHERE id=11");
        login(11, "ADMIN");
        jdbc.update("UPDATE courses SET deleted=true");
        denied(() -> controller.getAssignmentSubmissions(1L, 1, 2));
    }
}
