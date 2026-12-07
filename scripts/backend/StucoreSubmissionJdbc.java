import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;

import com.noncore.assessment.dto.request.SubmissionRequest;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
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
        boolean mysql = java.util.Arrays.asList(args).contains("--mysql");
        boolean http = java.util.Arrays.asList(args).contains("--http");
        var standalone = createDataSource(mysql);
        var timings = new StucoreSubmissionTimings();
        var poolConfig = new HikariConfig();
        poolConfig.setDataSource(standalone);
        poolConfig.setMaximumPoolSize(50);
        poolConfig.setMinimumIdle(2);
        poolConfig.setConnectionTimeout(10_000);
        poolConfig.setMetricsTrackerFactory(timings.poolMetrics());
        try (var pool = http ? new HikariDataSource(poolConfig) : null) {
            run(args, mysql, http, pool == null ? standalone : pool, timings);
        }
    }

    private static void run(String[] args, boolean mysql, boolean http, javax.sql.DataSource source,
                            StucoreSubmissionTimings timings) throws Exception {
        try (Connection keepDatabaseOpen = source.getConnection()) {
            var jdbc = new JdbcTemplate(source);
            if (mysql) {
                int tables = jdbc.queryForObject(
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()", Integer.class);
                if (tables != 0) {
                    throw new IllegalStateException("refusing to run against a non-empty MySQL schema");
                }
            }
            var db = keepDatabaseOpen.getMetaData();
            System.out.printf("Database: %s %s%n", db.getDatabaseProductName(), db.getDatabaseProductVersion());
            new ResourceDatabasePopulator(new FileSystemResource(args[0])).execute(source);
            var config = new Configuration(new Environment("isolated", new SpringManagedTransactionFactory(), source));
            if (http) config.addInterceptor(timings);
            for (String mapper : List.of("SubmissionMapper", "AssignmentMapper", "GradeMapper")) {
                String resource = "mapper/" + mapper + ".xml";
                try (var xml = StucoreSubmissionJdbc.class.getClassLoader().getResourceAsStream(resource)) {
                    if (xml == null) throw new IllegalStateException("missing production mapper " + resource);
                    new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
                }
            }
            var session = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(config));
            var assignments = session.getMapper(AssignmentMapper.class);
            var submissions = session.getMapper(SubmissionMapper.class);
            var grades = session.getMapper(GradeMapper.class);
            var service = new SubmissionServiceImpl(submissions, assignments, null, grades, null, null, null);
            var manager = new DataSourceTransactionManager(source);
            var tx = new TransactionTemplate(manager);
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
                checkCounts(jdbc, 1L, 1);
            } finally {
                workers.shutdownNow();
                if (!workers.awaitTermination(15, TimeUnit.SECONDS)) throw new AssertionError("workers still active");
            }
            if (http) {
                var proxy = new ProxyFactory(service);
                proxy.addAdvice(new TransactionInterceptor(manager, new AnnotationTransactionAttributeSource()));
                StucoreSubmissionHttp.run(jdbc, (SubmissionService) proxy.getProxy(), timings);
            }
        }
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
