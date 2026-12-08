import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.function.IntToLongFunction;
import java.util.function.IntUnaryOperator;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.dto.response.GradeListItem;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.GradeService;
import com.noncore.assessment.service.impl.GradeServiceImpl;
import com.noncore.assessment.util.PageResult;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.ResultHandler;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

public class StucoreGradePageBaseline {
    private static final LocalDateTime DAY = LocalDateTime.of(2026, 1, 1, 0, 0);
    private static final long COURSE = 7L;

    @Intercepts(@Signature(type = StatementHandler.class, method = "query", args = {Statement.class, ResultHandler.class}))
    public static class Reads implements Interceptor {
        int counts, pages, assignments, users;
        AfterPage afterPage;
        @Override public Object intercept(Invocation call) throws Throwable {
            if (!TransactionSynchronizationManager.isActualTransactionActive()) {
                throw new AssertionError("GradeService read did not enter a Spring-managed transaction");
            }
            var handler = (StatementHandler) call.getTarget();
            var sql = handler.getBoundSql().getSql().strip().toUpperCase(Locale.ROOT).replaceAll("\\s+", " ");
            if (!sql.startsWith("SELECT ")) throw new AssertionError("Unexpected non-read statement");
            if (sql.contains("FROM GRADES ")) {
                if (sql.matches("SELECT COUNT\\s*\\(.*")) counts++;
                else {
                    pages++;
                    var result = call.proceed();
                    var callback = afterPage;
                    afterPage = null;
                    if (callback != null) callback.run();
                    return result;
                }
            } else if (sql.contains("FROM ASSIGNMENTS A ")) assignments++;
            else if (sql.contains("FROM USERS ")) users++;
            else throw new AssertionError("Unexpected statement family: " + sql);
            return call.proceed();
        }
        List<Integer> snapshot() { return List.of(counts, pages, assignments, users); }
        void reset() { counts = pages = assignments = users = 0; }
    }

    @FunctionalInterface private interface AfterPage { void run() throws Exception; }

    // Trial-only: replace precisely two SELECT bodies from the packaged mapper, not application source.
    private static String rewrite(String xml, String id, String oldSql, String newSql) {
        String tag = "<select id=\"" + id + "\"";
        int from = xml.indexOf(tag);
        int to = from < 0 ? -1 : xml.indexOf("</select>", from);
        if (to < 0 || xml.indexOf(tag, from + tag.length()) >= 0) throw new AssertionError("Expected one " + id);
        String section = xml.substring(from, to);
        if (section.indexOf(oldSql) < 0 || section.indexOf(oldSql) != section.lastIndexOf(oldSql)) {
            throw new AssertionError("Unexpected packaged SELECT for " + id);
        }
        return xml.substring(0, from) + section.replace(oldSql, newSql) + xml.substring(to);
    }

    private static String project(String name, String xml) {
        return switch (name) {
            case "AssignmentMapper" -> rewrite(xml, "selectAssignmentById", """
                    SELECT <include refid="assignmentWithDetailsColumns"/>
                            FROM assignments a
                            LEFT JOIN courses c ON a.course_id = c.id
                            LEFT JOIN users u ON a.teacher_id = u.id
                            WHERE a.id = #{id} AND a.deleted = false""", """
                    SELECT a.id, a.course_id, a.teacher_id, a.title, c.title AS course_name
                            FROM assignments a
                            LEFT JOIN courses c ON a.course_id = c.id
                            WHERE a.id = #{id} AND a.deleted = false""");
            case "UserMapper" -> rewrite(xml, "selectUserById",
                    "SELECT <include refid=\"userColumns\"/>", "SELECT id, nickname, username");
            default -> xml;
        };
    }

    private static GradeService build(HikariDataSource db, Reads reads, boolean projected) throws Exception {
        var cfg = new Configuration(new Environment("grade-page-fixture", new SpringManagedTransactionFactory(), db));
        cfg.addInterceptor(reads);
        var pager = new PageInterceptor();
        var properties = new Properties();
        properties.setProperty("helperDialect", "mysql");
        properties.setProperty("reasonable", "true");
        properties.setProperty("supportMethodsArguments", "true");
        properties.setProperty("params", "count=countSql");
        pager.setProperties(properties);
        cfg.addInterceptor(pager);
        for (String name : List.of("GradeMapper", "AssignmentMapper", "UserMapper")) {
            String path = "mapper/" + name + ".xml";
            try (var xml = StucoreGradePageBaseline.class.getClassLoader().getResourceAsStream(path)) {
                if (xml == null) throw new IllegalStateException("Missing packaged mapper: " + path);
                var content = xml.readAllBytes();
                if (projected) content = project(name, new String(content, StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8);
                new XMLMapperBuilder(new ByteArrayInputStream(content), cfg, path, cfg.getSqlFragments()).parse();
            }
        }
        var sql = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(cfg));
        var impl = new GradeServiceImpl(sql.getMapper(GradeMapper.class), sql.getMapper(AssignmentMapper.class),
                null, null, sql.getMapper(UserMapper.class), null, null, null, null, null);
        var proxy = new ProxyFactory(impl);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(db),
                new AnnotationTransactionAttributeSource()));
        return (GradeService) proxy.getProxy();
    }

    private static void cohort(JdbcTemplate db, long student, long firstId, int n, int uniqueAssignments,
                               IntUnaryOperator teacher, int descriptionLength) {
        var assignments = new ArrayList<Object[]>();
        for (int i = 1; i <= uniqueAssignments; i++) {
            assignments.add(new Object[]{firstId + i, COURSE, teacher.applyAsInt(i), "Fixture assignment " + i,
                    "d".repeat(descriptionLength)});
        }
        db.batchUpdate("INSERT INTO assignments(id,course_id,teacher_id,title,description,status) VALUES (?,?,?,?,?,'published')", assignments);
        var grades = new ArrayList<Object[]>();
        for (int i = 1; i <= n; i++) {
            long aid = firstId + ((i - 1) % uniqueAssignments) + 1;
            grades.add(new Object[]{firstId + i, student, aid, firstId + i + 80000, new BigDecimal("83.25"),
                    DAY.plusSeconds(i), DAY.plusSeconds(i + 10000), DAY.plusSeconds(i + 20000)});
        }
        db.batchUpdate("""
                INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,percentage,grade_level,status,
                  created_at,updated_at,published_at,deleted) VALUES (?,?,?,?,?,100,83.25,'B','published',?,?,?,false)
                """, grades);
    }

    private static void seed(JdbcTemplate db) {
        var teachers = new ArrayList<Object[]>();
        for (int i = 1; i <= 24; i++) teachers.add(new Object[]{100 + i, "fixture-teacher-" + i, "Named " + i});
        db.batchUpdate("INSERT INTO users(id,username,nickname) VALUES (?,?,?)", teachers);
        cohort(db, 4001, 10000, 1, 1, i -> 101, 0);
        cohort(db, 4002, 20000, 24, 24, i -> 101, 0);
        cohort(db, 4003, 30000, 24, 24, i -> 100 + i, 0);
        cohort(db, 4004, 40000, 24, 3, i -> 101, 0);
        cohort(db, 4005, 50000, 1001, 1001, i -> 101, 0);
        cohort(db, 4006, 60000, 24, 24, i -> 101, 48 * 1024);
        db.update("INSERT INTO courses(id,title) VALUES (8,'Other fixture course')");
        db.update("INSERT INTO users(id,username,nickname,deleted) VALUES (201,'Fallback account',NULL,false),(202,'Removed account','Hidden name',true),(203,'Blank nickname account','',false)");
        db.update("""
                INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted) VALUES
                (70001,7,201,'Fallback assignment','published',false),
                (70002,7,202,'Deleted teacher assignment','published',false),
                (70003,7,201,'Soft-deleted assignment','published',true),
                (70004,7,203,'Blank nickname assignment','published',false),
                (70005,8,201,'Other course assignment','published',false),
                (70006,7,201,'Deleted grade assignment','published',false)
                """);
        for (int i = 1; i <= 7; i++) {
            db.update("""
                    INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,percentage,grade_level,status,
                      created_at,updated_at,published_at,deleted) VALUES (?,4007,?,?,68,100,68,'C',?,?,?,NULL,?)
                    """, 70000 + i, 70000 + i, 150000 + i, i == 2 ? "draft" : "returned", DAY.plusSeconds(i),
                    DAY.plusHours(i), i == 6);
        }
    }

    private static void eq(Object expected, Object actual) {
        if (!java.util.Objects.equals(expected, actual)) throw new AssertionError("expected " + expected + ", got " + actual);
    }

    private static long bytes(HikariDataSource db) throws Exception {
        try (var conn = db.getConnection(); var st = conn.createStatement();
             var rows = st.executeQuery("SHOW SESSION STATUS LIKE 'Bytes_sent'")) {
            if (!rows.next()) throw new AssertionError("Missing MySQL Bytes_sent");
            return rows.getLong(2);
        }
    }

    record Form(String name, long student, Long course, int page, int size, int total, int count,
                IntToLongFunction id, int assignmentReads, int teacherReads) {
        List<Integer> sql() { return List.of(1, count == 0 ? 0 : 1, assignmentReads, teacherReads); }
    }
    private static PageResult<GradeListItem> verify(GradeService service, Reads reads, Form f) {
        reads.reset();
        var result = service.getStudentGradesWithPagination(f.student, f.page, f.size, f.course);
        eq(f.sql(), reads.snapshot());
        eq((long) f.total, result.getTotal());
        eq(f.page, result.getPage());
        eq(f.size, result.getSize());
        eq((f.total + f.size - 1) / f.size, result.getTotalPages());
        eq(f.count, result.getItems().size());
        eq(f.page < result.getTotalPages(), result.isHasNext());
        eq(f.page > 1, result.isHasPrevious());
        for (int i = 0; i < f.count; i++) {
            var grade = result.getItems().get(i);
            eq(f.id.applyAsLong(i), grade.getId());
            eq(f.student, grade.getStudentId());
            if (f.student != 4007) {
                eq("synthetic course", grade.getCourseTitle());
                eq(new BigDecimal("83.25"), grade.getScore());
                eq(true, grade.getIsPublished());
            } else {
                verifyEdges(grade);
            }
        }
        return result;
    }

    private static void verifyEdges(GradeListItem grade) {
        int id = (int) (grade.getId() - 70000);
        eq(70000L + id, grade.getAssignmentId());
        eq(150000L + id, grade.getSubmissionId());
        eq(new BigDecimal("68.00"), grade.getScore());
        eq(DAY.plusHours(id), grade.getGradedAt());
        eq(id == 2 ? "draft" : "returned", grade.getStatus());
        eq(false, grade.getIsPublished());
        eq(id == 3 || id == 7 ? null : (id == 5 ? 8L : 7L), grade.getCourseId());
        eq(id == 3 || id == 7 ? null : (id == 5 ? "Other fixture course" : "synthetic course"), grade.getCourseTitle());
        eq(switch (id) {
            case 1, 5 -> "Fallback account";
            case 4 -> "";
            default -> null;
        }, grade.getTeacherName());
        eq(switch (id) {
            case 1 -> "Fallback assignment";
            case 2 -> "Deleted teacher assignment";
            case 4 -> "Blank nickname assignment";
            case 5 -> "Other course assignment";
            default -> null;
        }, grade.getAssignmentTitle());
    }

    private static void match(PageResult<GradeListItem> a, PageResult<GradeListItem> b) {
        eq(a.getItems(), b.getItems()); // Lombok DTO equality covers every result field and row order
        eq(a.getTotal(), b.getTotal());
        eq(a.getPage(), b.getPage());
        eq(a.getSize(), b.getSize());
        eq(a.getTotalPages(), b.getTotalPages());
        eq(a.isHasNext(), b.isHasNext());
        eq(a.isHasPrevious(), b.isHasPrevious());
    }

    private static void concurrentMetadata(HikariDataSource db, GradeService service, Reads reads, int isolation)
            throws Exception {
        var jdbc = new JdbcTemplate(db);
        var tx = new TransactionTemplate(new DataSourceTransactionManager(db));
        tx.setIsolationLevel(isolation);
        try {
            reads.reset();
            reads.afterPage = () -> {
                // Independent connection commits normal metadata edits after the page SQL and before lookup.
                try (var writer = DriverManager.getConnection(db.getJdbcUrl(), db.getUsername(), db.getPassword());
                     var st = writer.createStatement()) {
                    writer.setAutoCommit(false);
                    eq(1, st.executeUpdate("UPDATE assignments SET title='Updated fixture assignment' WHERE id=10001"));
                    eq(1, st.executeUpdate("UPDATE courses SET title='Updated fixture course' WHERE id=7"));
                    eq(1, st.executeUpdate("UPDATE users SET nickname='Updated fixture teacher' WHERE id=101"));
                    writer.commit();
                }
            };
            var row = tx.execute(status -> service.getStudentGradesWithPagination(4001L, 1, 500, COURSE).getItems().get(0));
            eq(null, reads.afterPage);
            eq(List.of(1, 1, 1, 1), reads.snapshot());
            boolean latest = isolation == TransactionDefinition.ISOLATION_READ_COMMITTED;
            eq(latest ? "Updated fixture assignment" : "Fixture assignment 1", row.getAssignmentTitle());
            eq(latest ? "Updated fixture course" : "synthetic course", row.getCourseTitle());
            eq(latest ? "Updated fixture teacher" : "Named 1", row.getTeacherName());
        } finally {
            reads.afterPage = null;
            jdbc.update("UPDATE assignments SET title='Fixture assignment 1' WHERE id=10001");
            jdbc.update("UPDATE courses SET title='synthetic course' WHERE id=7");
            jdbc.update("UPDATE users SET nickname='Named 1' WHERE id=101");
        }
    }

    public static void main(String[] args) throws Exception {
        boolean mysql = args.length == 2 && args[1].equals("--mysql");
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger("ROOT")).setLevel(ch.qos.logback.classic.Level.WARN);
        var cfg = new HikariConfig();
        cfg.setMaximumPoolSize(1);
        cfg.setMinimumIdle(1);
        if (mysql) {
            String port = System.getenv("STUCORE_MYSQL_PORT");
            if (port == null || !port.matches("[1-9][0-9]{0,4}")) throw new IllegalArgumentException("Invalid disposable MySQL port");
            cfg.setJdbcUrl("jdbc:mysql://127.0.0.1:" + port + "/stucore_grade_page_smoke?allowPublicKeyRetrieval=true&sslMode=DISABLED&connectionTimeZone=UTC");
            cfg.setUsername("stucore_smoke");
            cfg.setPassword(System.getenv("STUCORE_MYSQL_PASSWORD"));
        } else {
            cfg.setJdbcUrl("jdbc:h2:mem:stucore_grade_page_smoke;MODE=MySQL;DB_CLOSE_DELAY=-1");
            cfg.setUsername("sa");
        }
        try (var db = new HikariDataSource(cfg)) {
            var jdbc = new JdbcTemplate(db);
            var check = mysql ? "table_schema=DATABASE()" : "table_schema='PUBLIC'";
            eq(0, jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE " + check, Integer.class));
            new ResourceDatabasePopulator(new FileSystemResource(Path.of(args[0]))).execute(db);
            seed(jdbc);
            try (var cn = db.getConnection()) { System.out.println("Fixture engine: " + cn.getMetaData().getDatabaseProductVersion()); }
            var reads = new Reads();
            var trialReads = new Reads();
            var service = build(db, reads, false);
            var trial = build(db, trialReads, true);
            var forms = List.of(
                new Form("empty", 4000, COURSE, 1, 500, 0, 0, i -> 0, 0, 0),
                new Form("one", 4001, COURSE, 1, 500, 1, 1, i -> 10001, 1, 1),
                new Form("24-same-teacher", 4002, COURSE, 1, 500, 24, 24, i -> 20024 - i, 24, 1),
                new Form("24-distinct-teachers", 4003, COURSE, 1, 500, 24, 24, i -> 30024 - i, 24, 24),
                new Form("24-grades-3-assignments", 4004, COURSE, 1, 500, 24, 24, i -> 40024 - i, 3, 1),
                new Form("500-of-1001", 4005, COURSE, 1, 500, 1001, 500, i -> 51001 - i, 500, 1),
                new Form("1000-of-1001", 4005, COURSE, 1, 1000, 1001, 1000, i -> 51001 - i, 1000, 1),
                new Form("page-2-at-1000", 4005, COURSE, 2, 1000, 1001, 1, i -> 50001, 1, 1),
                new Form("24-long-assignments", 4006, COURSE, 1, 500, 24, 24, i -> 60024 - i, 24, 1),
                new Form("edge-filtered", 4007, COURSE, 1, 500, 4, 4, i -> 70004 - i, 4, 3),
                new Form("edge-all", 4007, null, 1, 500, 6, 6, i -> new long[]{70007,70005,70004,70003,70002,70001}[i], 6, 3)
            );
            for (Form f : forms) {
                match(verify(service, reads, f), verify(trial, trialReads, f));
                long[] baseline = new long[5], projected = new long[5];
                for (int i = 0; i < baseline.length; i++) {
                    if ((i & 1) == 1) projected[i] = timed(trial, trialReads, f);
                    baseline[i] = timed(service, reads, f);
                    if ((i & 1) == 0) projected[i] = timed(trial, trialReads, f);
                }
                Arrays.sort(baseline);
                Arrays.sort(projected);
                String traffic = "";
                if (mysql) {
                    long before = bytes(db);
                    verify(service, reads, f);
                    long middle = bytes(db);
                    verify(trial, trialReads, f);
                    long after = bytes(db);
                    traffic = " sessionBytesSentDelta=" + (middle - before) + "/" + (after - middle);
                    if (f.name.equals("24-long-assignments") && middle - before - (after - middle) < 24L * 48000) {
                        throw new AssertionError("Long assignment fixture did not show expected traffic reduction: " + traffic);
                    }
                }
                System.out.printf(Locale.ROOT, "PASS %s rows=%d total=%d count/page/assignment/user=%s old/projected medianLocalMs=%.3f/%.3f%s%n",
                        f.name, f.count, f.total, f.sql(), baseline[2] / 1_000_000.0, projected[2] / 1_000_000.0, traffic);
            }
            if (mysql) {
                for (int isolation : List.of(TransactionDefinition.ISOLATION_REPEATABLE_READ,
                        TransactionDefinition.ISOLATION_READ_COMMITTED)) {
                    concurrentMetadata(db, service, reads, isolation);
                    concurrentMetadata(db, trial, trialReads, isolation);
                    System.out.println("PASS concurrent metadata old/projected isolation=" + isolation);
                }
            }
        }
    }

    private static long timed(GradeService service, Reads reads, Form form) {
        long start = System.nanoTime();
        verify(service, reads, form);
        return System.nanoTime() - start;
    }
}
