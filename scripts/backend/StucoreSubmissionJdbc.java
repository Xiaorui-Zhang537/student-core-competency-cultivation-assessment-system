import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;

import com.noncore.assessment.dto.request.SubmissionRequest;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.service.CourseService;
import com.noncore.assessment.service.NotificationService;
import java.lang.reflect.Proxy;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.GradePublicationMapper;
import com.noncore.assessment.mapper.FileRecordMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.impl.SubmissionServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.FileSystemResource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.aop.framework.ProxyFactory;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.service.GradeService;

class StucoreSubmissionJdbc {
    static void eq(Object got, Object expected) {
        if (!java.util.Objects.equals(got, expected)) {
            throw new AssertionError("expected " + expected + ", got " + got);
        }
    }

    static SubmissionRequest request(String content) {
        var request = new SubmissionRequest();
        request.setContent(content);
        return request;
    }

    static DriverManagerDataSource createDataSource(boolean mysql) {
        var source = new DriverManagerDataSource();
        if (mysql) {
            int port = Integer.parseInt(System.getenv("STUCORE_MYSQL_PORT"));
            if (port < 1 || port > 65535) throw new IllegalArgumentException("invalid MySQL port");
            String password = System.getenv("STUCORE_MYSQL_PASSWORD");
            if (password == null || password.isBlank()) throw new IllegalArgumentException("missing test database password");
            source.setUrl("jdbc:mysql://127.0.0.1:" + port
                    + "/stucore_submission_smoke?sslMode=DISABLED&allowPublicKeyRetrieval=true");
            source.setUsername("stucore_smoke");
            source.setPassword(password);
        } else {
            source.setUrl("jdbc:h2:mem:stucore_submission;MODE=MySQL;LOCK_TIMEOUT=10000");
        }
        return source;
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 3 && "--restored-readback".equals(args[0])) {
            StucoreSubmissionRecovery.legacyReadback(Long.parseLong(args[1]), args[2]);
            return;
        }
        boolean mysql = java.util.Arrays.asList(args).contains("--mysql");
        boolean http = java.util.Arrays.asList(args).contains("--http");
        var standalone = createDataSource(mysql);
        boolean comparePools = "true".equals(System.getenv("STUCORE_HTTP_COMPARE_POOLS"));
        boolean mixed = "true".equals(System.getenv("STUCORE_HTTP_MIXED"));
        boolean paced = "true".equals(System.getenv("STUCORE_HTTP_MIXED_PACED"));
        if (paced && !mixed) throw new IllegalArgumentException("pacing comparison requires STUCORE_HTTP_MIXED=true");
        boolean attachmentLoad = StucoreSubmissionAttachments.loadEnabled();
        boolean restore = "true".equals(System.getenv("STUCORE_HTTP_RESTORE"));
        boolean login = "true".equals(System.getenv("STUCORE_HTTP_LOGIN_SMOKE"));
        if ("true".equals(System.getenv("STUCORE_HTTP_NOTIFICATION_SMOKE")) && !login) {
            throw new IllegalArgumentException("notification smoke requires STUCORE_HTTP_LOGIN_SMOKE=true");
        }
        if ((comparePools || mixed || attachmentLoad || restore || login) && !http) throw new IllegalArgumentException("HTTP benchmarks require --http");
        try (Connection keepDatabaseOpen = standalone.getConnection()) {
            var jdbc = new JdbcTemplate(standalone);
            if (mysql) {
                int tables = jdbc.queryForObject(
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()", Integer.class);
                if (tables != 0) {
                    throw new IllegalStateException("refusing to run against a non-empty MySQL schema");
                }
            }
            var db = keepDatabaseOpen.getMetaData();
            System.out.printf("Database: %s %s%n", db.getDatabaseProductName(), db.getDatabaseProductVersion());
            new ResourceDatabasePopulator(new FileSystemResource(args[0])).execute(standalone);

            var timings = new StucoreSubmissionTimings();
            try (var pool = http ? newPool(standalone, 50, 2, timings) : null) {
                runRegression(pool == null ? standalone : pool, http, timings);
            }

            if (restore) {
                StucoreSubmissionRecovery.run(jdbc, mysql, java.nio.file.Path.of(args[0]).getParent(),
                        StucoreSubmissionJdbc::recoveredReadback);
            }

            if (login) {
                var harness = createHarness(standalone, null, true);
                var service = harness.transactionalService();
                var grades = StucoreManualGrading.service(harness.grades(), harness.publications(), harness.assignmentMapper(),
                        service, harness.manager());
                StucoreSubmissionHttp.runNormalLogin(jdbc, service, harness.files(), grades);
            }

            if (comparePools) comparePools(standalone, jdbc);
            if (mixed) {
                var mixedTimings = new StucoreSubmissionTimings();
                try (var pool = newPool(standalone, 50, 2, mixedTimings)) {
                    var harness = createHarness(pool, mixedTimings, false);
                    StucoreSubmissionHttp.runMixed(jdbc, harness.transactionalService(), mixedTimings, pool);
                }
            }
            if (attachmentLoad) {
                var attachmentTimings = new StucoreSubmissionTimings();
                try (var pool = newPool(standalone, 50, 2, attachmentTimings)) {
                    var harness = createHarness(pool, attachmentTimings, true, true);
                    StucoreSubmissionHttp.runAttachmentLoad(jdbc, harness.transactionalService(), harness.files(), attachmentTimings);
                }
            }
        }
    }

    static void recoveredReadback(DriverManagerDataSource target, long submission,
                                  String filename, String content) throws Exception {
        var restored = createHarness(target, null, true);
        var submissions = restored.transactionalService();
        var grades = StucoreManualGrading.service(restored.grades(), restored.publications(), restored.assignmentMapper(),
                submissions, restored.manager());
        StucoreSubmissionHttp.runRecoveredReadback(submissions, restored.files(), grades, submission, filename, content);
    }

    private static HikariDataSource newPool(javax.sql.DataSource source, int cap, int minIdle,
                                             StucoreSubmissionTimings timings) {
        var config = new HikariConfig();
        config.setDataSource(source);
        config.setMaximumPoolSize(cap);
        config.setMinimumIdle(minIdle);
        config.setConnectionTimeout(10_000);
        config.setMetricsTrackerFactory(timings.poolMetrics());
        return new HikariDataSource(config);
    }

    private record Harness(SubmissionServiceImpl service, DataSourceTransactionManager manager,
                           SubmissionMapper submissions, GradeMapper grades, GradePublicationMapper publications, FileStorageService files,
                           AssignmentMapper assignmentMapper) {
        SubmissionService transactionalService() {
            var proxy = new ProxyFactory(service);
            proxy.addAdvice(new TransactionInterceptor(manager, new AnnotationTransactionAttributeSource()));
            return (SubmissionService) proxy.getProxy();
        }
    }

    private static Harness createHarness(javax.sql.DataSource source, StucoreSubmissionTimings timings, boolean withFiles)
            throws Exception {
        return createHarness(source, timings, withFiles, false);
    }

    private static Harness createHarness(javax.sql.DataSource source, StucoreSubmissionTimings timings, boolean withFiles,
                                         boolean largeFixture) throws Exception {
        var config = new Configuration(new Environment("isolated", new SpringManagedTransactionFactory(), source));
        try (var connection = source.getConnection()) {
            if ("H2".equals(connection.getMetaData().getDatabaseProductName())) config.setDatabaseId("h2");
        }
        config.addMapper(GradePublicationMapper.class);
        if (timings != null) config.addInterceptor(timings);
        var mappers = new ArrayList<>(List.of("SubmissionMapper", "AssignmentMapper", "GradeMapper"));
        if (withFiles) {
            mappers.add("FileRecordMapper");
            var pager = new com.github.pagehelper.PageInterceptor();
            var paging = new java.util.Properties();
            paging.setProperty("helperDialect", "mysql");
            paging.setProperty("reasonable", "true");
            paging.setProperty("supportMethodsArguments", "true");
            paging.setProperty("params", "count=countSql");
            pager.setProperties(paging);
            config.addInterceptor(pager);
        }
        for (String mapper : mappers) {
            String resource = "mapper/" + mapper + ".xml";
            try (var xml = StucoreSubmissionJdbc.class.getClassLoader().getResourceAsStream(resource)) {
                if (xml == null) throw new IllegalStateException("missing production mapper " + resource);
                new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
            }
        }
        var session = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(config));
        var submissions = session.getMapper(SubmissionMapper.class);
        var grades = session.getMapper(GradeMapper.class);
        var manager = new DataSourceTransactionManager(source);
        var files = withFiles ? StucoreSubmissionAttachments.storage(session.getMapper(FileRecordMapper.class), manager, largeFixture)
                : null;
        AbilityReportMapper noReports = withFiles ? (AbilityReportMapper) java.lang.reflect.Proxy.newProxyInstance(
                AbilityReportMapper.class.getClassLoader(), new Class<?>[]{AbilityReportMapper.class}, (p, method, args) -> {
                    if ("selectLatestReportByContext".equals(method.getName())) return null;
                    throw new AssertionError(method.getName());
                }) : null;
        var assignments = session.getMapper(AssignmentMapper.class);
        CourseService courses = (CourseService) Proxy.newProxyInstance(CourseService.class.getClassLoader(),
                new Class<?>[]{CourseService.class}, (proxy, method, args) -> {
                    eq(method.getName(), "getCourseById");
                    eq(args[0], 7L);
                    var course = new Course();
                    course.setTeacherId(9L);
                    return course;
                });
        NotificationService notifications = (NotificationService) Proxy.newProxyInstance(
                NotificationService.class.getClassLoader(), new Class<?>[]{NotificationService.class}, (proxy, method, args) -> {
                    eq(method.getName(), "sendNotification");
                    eq(args[0], 9L);
                    eq(args[4], "assignment");
                    eq(args[7], "assignment");
                    return null;
                });
        var service = new SubmissionServiceImpl(submissions, assignments, files, grades, noReports, notifications, courses);
        return new Harness(service, manager, submissions, grades, session.getMapper(GradePublicationMapper.class), files, assignments);
    }

    private static void comparePools(javax.sql.DataSource source, JdbcTemplate fixtures) throws Exception {
        int[] order = {16, 32, 50, 50, 32, 16};
        for (int index = 0; index < order.length; index++) {
            int cap = order[index];
            long warmupId = 1400L + 2L * index;
            long measuredId = warmupId + 1;
            for (long id : new long[]{warmupId, measuredId}) {
                fixtures.update("""
                        INSERT INTO assignments (id, course_id, teacher_id, title, allow_late, status, assignment_type)
                        VALUES (?, 7, 9, 'HTTP pool comparison', FALSE, 'published', 'normal')
                        """, id);
            }

            var timings = new StucoreSubmissionTimings();
            try (var pool = newPool(source, cap, 2, timings)) {
                // Pre-open all connections so creating them doesn't skew the measured burst.
                var opened = new ArrayList<Connection>();
                try {
                    for (int i = 0; i < cap; i++) opened.add(pool.getConnection());
                    eq(pool.getHikariPoolMXBean().getActiveConnections(), cap);
                } finally {
                    for (var connection : opened) connection.close();
                }
                var harness = createHarness(pool, timings, false);
                String label = "POOL " + (index < 3 ? "A" : "B") + " cap=" + cap;
                StucoreSubmissionHttp.runPoolCase(new JdbcTemplate(pool), harness.transactionalService(), timings,
                        warmupId, measuredId, label);
            }
        }
    }

    private static void runRegression(javax.sql.DataSource source, boolean http, StucoreSubmissionTimings timings)
            throws Exception {
        var jdbc = new JdbcTemplate(source);
        var harness = createHarness(source, http ? timings : null, http);
        var service = harness.service();
        var grades = harness.grades();
        var submissions = harness.submissions();
        var tx = new TransactionTemplate(harness.manager());
        eq(grades.selectByStudentAndAssignment(101L, 1L), null);
        var first = tx.execute(status -> service.submitAssignment(1L, 101L, request("first")));
        if (first == null || first.getId() == null) throw new AssertionError("no generated submission ID");
        var next = tx.execute(status -> service.submitAssignment(1L, 101L, request("revised")));
        eq(next.getId(), first.getId());
        var saved = submissions.selectByAssignmentAndStudent(1L, 101L);
        eq(saved.getSubmissionCount(), 2);
        eq(saved.getContent(), "revised");
        checkCounts(jdbc, 1L, 1);
        tx.executeWithoutResult(status -> {
            service.submitAssignment(1L, 102L, request("rolled back"));
            checkCounts(jdbc, 1L, 2);
            status.setRollbackOnly();
        });
        checkCounts(jdbc, 1L, 1);
        eq(submissions.selectByAssignmentAndStudent(1L, 102L), null);
        System.out.println("PASS insert, resubmission and rollback through production SQL");

        var draft = tx.execute(status -> service.saveDraft(2L, 101L, "original draft"));
        tx.executeWithoutResult(status -> {
            var promoted = service.submitAssignment(2L, 101L, request("rolled back formal submission"));
            eq(promoted.getId(), draft.getId());
            checkCounts(jdbc, 2L, 1);
            status.setRollbackOnly();
        });
        var original = submissions.selectByAssignmentAndStudent(2L, 101L);
        eq(original.getId(), draft.getId());
        eq(original.getStatus(), "draft");
        eq(original.getContent(), "original draft");
        eq(original.getSubmissionCount(), 0);
        eq(jdbc.queryForObject("SELECT submission_count FROM assignments WHERE id = 2", Integer.class), 0);
        System.out.println("PASS draft promotion rollback restores the original draft and counter");

        var workers = Executors.newFixedThreadPool(16);
        try {
            for (int size : new int[]{50, 100, 200}) {
                long assignmentId = size;
                var jobs = new ArrayList<java.util.concurrent.Callable<Submission>>();
                for (long id = 1; id <= size; id++) {
                    long studentId = 1000 + id;
                    jobs.add(() -> tx.execute(status ->
                            service.submitAssignment(assignmentId, studentId, request("batch " + studentId))));
                }
                var results = workers.invokeAll(jobs, 45, TimeUnit.SECONDS);
                for (int i = 0; i < results.size(); i++) {
                    var result = results.get(i).get();
                    eq(result.getStudentId(), 1001L + i);
                    eq(result.getSubmissionCount(), 1);
                }
                checkCounts(jdbc, assignmentId, size);
                eq(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM submissions WHERE assignment_id = ? AND submission_count = 1",
                        Integer.class, assignmentId), size);
                System.out.printf("PASS %d distinct students, up to 16 workers: stored rows and counters match%n", size);
            }
            checkFirstWrites(harness, jdbc, workers);
            // 多个请求更新同一份已提交的作业，每个事务必须得到独立的版本号。
            var sameStudent = new ArrayList<java.util.concurrent.Callable<Submission>>();
            for (int n = 0; n < 16; n++) {
                String text = "concurrent revision " + n;
                sameStudent.add(() -> tx.execute(status -> service.submitAssignment(50L, 1001L, request(text))));
            }
            var versions = new java.util.TreeMap<Integer, String>();
            for (var future : workers.invokeAll(sameStudent, 45, TimeUnit.SECONDS)) {
                var revision = future.get();
                eq(versions.put(revision.getSubmissionCount(), revision.getContent()), null);
            }
            eq(new ArrayList<>(versions.keySet()), java.util.stream.IntStream.rangeClosed(2, 17).boxed().toList());
            var latest = submissions.selectByAssignmentAndStudent(50L, 1001L);
            eq(latest.getSubmissionCount(), 17);
            eq(latest.getContent(), versions.get(17));
            checkCounts(jdbc, 50L, 50);
            System.out.println("PASS 16 same-student revisions without lost updates or duplicate initial counts");
            checkCounts(jdbc, 1L, 1);
        } finally {
            workers.shutdownNow();
            if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("workers still active");
        }
        if (http) {
            var submissionService = harness.transactionalService();
            GradeService gradeService = StucoreManualGrading.service(harness.grades(), harness.publications(), harness.assignmentMapper(),
                    submissionService, harness.manager());
            StucoreSubmissionHttp.run(jdbc, submissionService, timings, harness.files(), gradeService);
        }
    }

    private static SubmissionServiceImpl afterEmptyRead(Harness harness, java.util.function.LongConsumer afterRead) {
        var firstReads = (SubmissionMapper) Proxy.newProxyInstance(SubmissionMapper.class.getClassLoader(),
                new Class<?>[]{SubmissionMapper.class}, (proxy, method, args) -> {
                    Object result;
                    try {
                        result = method.invoke(harness.submissions(), args);
                    } catch (java.lang.reflect.InvocationTargetException e) {
                        throw e.getCause();
                    }
                    if ("selectByAssignmentAndStudent".equals(method.getName())) {
                        eq(result, null);
                        afterRead.accept((Long) args[1]);
                    }
                    return result;
                });
        return new SubmissionServiceImpl(firstReads, harness.assignmentMapper(), null, harness.grades(),
                null, null, null);
    }

    private static void checkFirstWrites(Harness harness, JdbcTemplate jdbc,
                                         java.util.concurrent.ExecutorService workers) throws Exception {
        // 暂停第一次查询，确保每个事务确实都读到了空记录。其余操作执行原始 Mapper。
        var tx = new TransactionTemplate(harness.manager());
        long assignment = 5200;
        jdbc.update("""
                INSERT INTO assignments (id, course_id, teacher_id, title, allow_late, status, assignment_type)
                VALUES (?, 7, 9, 'Concurrent first writes', FALSE, 'published', 'normal')
                """, assignment);
        var barrier = new java.util.concurrent.CyclicBarrier(16);
        var service = afterEmptyRead(harness, student -> {
            try {
                barrier.await(10, TimeUnit.SECONDS);
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        });
        var jobs = new ArrayList<java.util.concurrent.Callable<Submission>>();
        for (int n = 0; n < 16; n++) {
            String body = "first answer " + n;
            jobs.add(() -> {
                try {
                    return tx.execute(status -> service.submitAssignment(assignment, 1001L, request(body)));
                } catch (BusinessException conflict) {
                    eq(conflict.getCode(), ErrorCode.ASSIGNMENT_ALREADY_SUBMITTED.getCode());
                    return null;
                }
            });
        }
        var accepted = new ArrayList<Submission>();
        for (var future : workers.invokeAll(jobs, 45, TimeUnit.SECONDS)) {
            var result = future.get();
            if (result != null) accepted.add(result);
        }
        eq(accepted.size(), 1);
        var stored = harness.submissions().selectByAssignmentAndStudent(assignment, 1001L);
        eq(stored.getId(), accepted.get(0).getId());
        eq(stored.getContent(), accepted.get(0).getContent());
        eq(stored.getSubmissionCount(), 1);
        checkCounts(jdbc, assignment, 1);
        System.out.println("PASS 16 concurrent first submissions: one winner, 15 conflicts rolled back");

        // 模拟首次读取后，另一事务先完成草稿或正式提交。独立事务提交后再恢复原请求。
        var independent = new TransactionTemplate(harness.manager());
        independent.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        var mixed = afterEmptyRead(harness, student -> independent.executeWithoutResult(status -> {
            if (student == 1002L) harness.service().saveDraft(assignment, student, "autosave");
            else harness.service().submitAssignment(assignment, student, request("final"));
        }));
        var promoted = tx.execute(status -> mixed.submitAssignment(assignment, 1002L, request("official")));
        var readback = harness.submissions().selectByAssignmentAndStudent(assignment, 1002L);
        eq(readback.getId(), promoted.getId());
        eq(readback.getContent(), "official");
        eq(readback.getSubmissionCount(), 1);
        eq(readback.getStatus(), "submitted");
        try {
            tx.executeWithoutResult(status -> mixed.saveDraft(assignment, 1003L, "stale"));
            throw new AssertionError("stale first draft accepted");
        } catch (BusinessException conflict) {
            eq(conflict.getCode(), ErrorCode.OPERATION_FAILED.getCode());
        }
        var kept = harness.submissions().selectByAssignmentAndStudent(assignment, 1003L);
        eq(kept.getContent(), "final");
        eq(kept.getStatus(), "submitted");
        eq(kept.getSubmissionCount(), 1);
        checkCounts(jdbc, assignment, 3);
        System.out.println("PASS concurrent draft and first submission in both commit orders");
    }

    static void checkCounts(JdbcTemplate jdbc, long assignmentId, int expected) {
        eq(jdbc.queryForObject("SELECT COUNT(*) FROM submissions WHERE assignment_id = ?", Integer.class, assignmentId),
                expected);
        eq(jdbc.queryForObject("SELECT COUNT(DISTINCT student_id) FROM submissions WHERE assignment_id = ?",
                Integer.class, assignmentId), expected);
        eq(jdbc.queryForObject("SELECT submission_count FROM assignments WHERE id = ?", Integer.class, assignmentId),
                expected);
    }
}
