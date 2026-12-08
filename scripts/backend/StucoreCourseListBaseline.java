import java.math.BigDecimal;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLSyntaxErrorException;
import java.sql.SQLTransactionRollbackException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import javax.sql.DataSource;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.controller.StudentController;
import com.noncore.assessment.dto.response.StudentCourseResponse;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.EnrollmentService;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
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
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

public class StucoreCourseListBaseline {
    private static final LocalDateTime OLD = LocalDateTime.of(2000, 1, 1, 0, 0);
    private static final List<Integer> COURSE_COUNTS = List.of(0, 1, 12, 24);
    private static final int PAGE_SIZE = 12;

    static void eq(Object expected, Object actual) {
        if (!java.util.Objects.equals(expected, actual)) {
            throw new AssertionError("expected " + expected + ", got " + actual);
        }
    }

    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare",
            args = {Connection.class, Integer.class}))
    public static class Counter implements Interceptor {
        int reads, updates, groupedReads, singleReads;
        String groupFault;
        Long skipCourse;
        Runnable beforeFirstUpdate;
        @Override public Object intercept(Invocation invocation) throws Throwable {
            var statement = (StatementHandler) invocation.getTarget();
            var text = statement.getBoundSql().getSql().stripLeading().toUpperCase(Locale.ROOT);
            if (text.startsWith("SELECT")) {
                reads++;
                if (text.contains("GROUP BY L.COURSE_ID")) {
                    groupedReads++;
                    if ("syntax".equals(groupFault)) {
                        throw new SQLSyntaxErrorException("fixture statement failure", "42000", 1146);
                    }
                    if ("rollback".equals(groupFault)) {
                        throw new SQLTransactionRollbackException("fixture invalid transaction", "40001", 1213);
                    }
                } else if (text.contains("AS COMPLETION_RATE")) {
                    singleReads++;
                    if (skipCourse != null && statement.getBoundSql().getParameterObject() instanceof Map<?, ?> params
                            && skipCourse.equals(params.get("courseId"))) {
                        throw new SQLSyntaxErrorException("fixture single-course failure", "42000", 1146);
                    }
                }
            } else if (text.startsWith("UPDATE ENROLLMENTS")) {
                updates++;
                if (beforeFirstUpdate != null) {
                    var action = beforeFirstUpdate;
                    beforeFirstUpdate = null;
                    action.run();
                }
            } else {
                throw new AssertionError("Unexpected SQL type in course list");
            }
            return invocation.proceed();
        }
        void reset() { reads = updates = groupedReads = singleReads = 0; }
    }

    private static EnrollmentService service(DataSource db, Counter counter, boolean grouped) throws Exception {
        var configuration = new Configuration(new Environment("course-list-fixture",
                new SpringManagedTransactionFactory(), db));
        configuration.addInterceptor(counter);
        var pager = new PageInterceptor();
        var settings = new Properties();
        settings.setProperty("helperDialect", "mysql");
        settings.setProperty("reasonable", "true");
        settings.setProperty("supportMethodsArguments", "true");
        settings.setProperty("params", "count=countSql");
        pager.setProperties(settings);
        configuration.addInterceptor(pager);
        for (String name : List.of("CourseMapper", "EnrollmentMapper", "LessonProgressMapper")) {
            String location = "mapper/" + name + ".xml";
            try (var xml = StucoreCourseListBaseline.class.getClassLoader().getResourceAsStream(location)) {
                if (xml == null) throw new IllegalStateException("missing " + location);
                new XMLMapperBuilder(xml, configuration, location, configuration.getSqlFragments()).parse();
            }
        }
        if (grouped) configuration.addMapper(StucoreCourseListGrouped.Rates.class);
        var session = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(configuration));
        var enroll = session.getMapper(EnrollmentMapper.class);
        var courses = session.getMapper(CourseMapper.class);
        var lessons = session.getMapper(LessonProgressMapper.class);
        EnrollmentServiceImpl impl = grouped
                ? new StucoreCourseListGrouped(enroll, courses, lessons,
                        session.getMapper(StucoreCourseListGrouped.Rates.class))
                : new EnrollmentServiceImpl(enroll, courses, null, lessons, null, null);
        var proxy = new ProxyFactory(impl);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(db),
                new AnnotationTransactionAttributeSource()));
        return (EnrollmentService) proxy.getProxy();
    }

    private static long student(int n) { return 100L + n; }
    private static LocalDateTime enrolled(int c) { return OLD.plusDays(c); }
    private static String title(int c) { return "Fixture-" + String.format(Locale.ROOT, "%02d", c); }
    private static double progress(int c) {
        return switch (c % 4) {
            case 1 -> 50.0;    // explicit completed lesson, incomplete second lesson
            case 2 -> 100.0;   // submitted and graded course-bound work
            default -> 0.0;   // zero progress rows, or draft/deleted/non-course-bound work only
        };
    }

    private static void seed(JdbcTemplate jdbc) {
        jdbc.update("""
                INSERT INTO users (id,username,email,password,role,nickname,first_name,last_name)
                VALUES (1,'fixture-instructor-one','one@example.invalid','unused','teacher','not-used','Ming','Li'),
                       (2,'fixture-instructor-two','two@example.invalid','unused','teacher','Fixture teacher',NULL,NULL)
                """);
        for (int c = 1; c <= 24; c++) {
            jdbc.update("""
                    INSERT INTO courses (id,title,description,category,cover_image,teacher_id,status)
                    VALUES (?,?,?,?,?,?,'published')
                    """, c, title(c), "Fixture course", "Fixture category", "/fixture.png", c % 2 == 1 ? 1 : 2);
            for (int lesson = 1; lesson <= 2; lesson++) {
                jdbc.update("INSERT INTO lessons (id,course_id,title,order_index) VALUES (?,?,?,?)",
                        c * 10 + lesson, c, "Fixture lesson", lesson);
            }
            for (int n : COURSE_COUNTS) {
                if (c > n) continue;
                jdbc.update("""
                        INSERT INTO enrollments (student_id,course_id,status,enrolled_at,progress)
                        VALUES (?,?,?,?,?)
                        """, student(n), c, c % 3 == 0 ? "completed" : "active", enrolled(c), progress(c));
                if (c % 4 == 0) continue;
                for (int lesson = 1; lesson <= 2; lesson++) {
                    int lessonId = c * 10 + lesson;
                    boolean completed = c % 4 == 1 && lesson == 1;
                    jdbc.update("INSERT INTO lesson_progress (student_id,lesson_id,course_id,progress,completed) VALUES (?,?,?,?,?)",
                            student(n), lessonId, c, completed ? 100 : 33, completed);
                }
            }
            if (c % 4 == 2 || c % 4 == 3) {
                boolean valid = c % 4 == 2;
                for (int a = 1; a <= (valid ? 2 : 3); a++) {
                    int assignment = c * 10 + a;
                    int lesson = a == 3 ? 2 : a;
                    jdbc.update("""
                            INSERT INTO assignments (id,course_id,teacher_id,title,lesson_id,status,assignment_type,deleted)
                            VALUES (?,?,1,'Fixture assignment',?,'published',?,?)
                            """, assignment, c, c * 10 + lesson, a == 3 ? "normal" : "course_bound", !valid && a == 2);
                    for (int n : COURSE_COUNTS) {
                        if (c > n) continue;
                        String status = valid ? (a == 1 ? "submitted" : "graded") : (a == 1 ? "draft" : "submitted");
                        jdbc.update("INSERT INTO submissions (assignment_id,student_id,status) VALUES (?,?,?)",
                                assignment, student(n), status);
                    }
                }
            }
        }
    }

    private static PageResult<StudentCourseResponse> invoke(EnrollmentService enrollment, int n, int page, String q) {
        // Call the actual controller and proxy-backed service. The synthetic identity
        // adapter is the sole substitution in this path; this is not an auth/HTTP test.
        var controller = new StudentController(null, null, enrollment, null, null, null, null, null) {
            @Override protected Long getCurrentUserId() { return student(n); }
        };
        var result = controller.getMyCoursesPaged(page, PAGE_SIZE, q);
        eq(200, result.getStatusCode().value());
        return result.getBody().getData();
    }

    private static List<Integer> matching(int n, String keyword) {
        var ids = new ArrayList<Integer>();
        for (int c = n; c >= 1; c--) if (keyword == null || title(c).contains(keyword.trim())) ids.add(c);
        return ids;
    }

    private static void verifyPage(PageResult<StudentCourseResponse> result, int n, int page, String q) {
        var ids = matching(n, q);
        int offset = Math.min(ids.size(), (page - 1) * PAGE_SIZE);
        var expected = ids.subList(offset, Math.min(ids.size(), offset + PAGE_SIZE)).stream().map(c ->
                StudentCourseResponse.builder().id(c.longValue()).title(title(c)).description("Fixture course")
                        .category("Fixture category").coverImageUrl("/fixture.png")
                        .teacherName(c % 2 == 1 ? "LiMing" : "Fixture teacher")
                        .progress(progress(c)).enrolledAt(enrolled(c)).build()).toList();
        int pages = (ids.size() + PAGE_SIZE - 1) / PAGE_SIZE;
        eq(page, result.getPage());
        eq(PAGE_SIZE, result.getSize());
        eq((long) ids.size(), result.getTotal());
        eq(pages, result.getTotalPages());
        eq(page < pages, result.isHasNext());
        eq(page > 1, result.isHasPrevious());
        eq(expected, result.getItems());
    }

    private static double run(JdbcTemplate jdbc, EnrollmentService service, Counter counter,
                              int n, int page, String q, boolean stale, boolean grouped) {
        jdbc.update("""
                UPDATE enrollments SET last_access_time=?,updated_at=?
                WHERE student_id=?
                """, OLD, OLD, student(n));
        if (stale) jdbc.update("""
                UPDATE enrollments SET progress=37,updated_at=?
                WHERE student_id=?
                """, OLD, student(n));
        var before = jdbc.queryForList("""
                SELECT progress FROM enrollments WHERE student_id=? ORDER BY course_id
                """, BigDecimal.class, student(n));
        counter.reset();
        long start = System.nanoTime();
        var result = invoke(service, n, page, q);
        double millis = (System.nanoTime() - start) / 1e6;
        verifyPage(result, n, page, q);
        eq(n, counter.updates);
        boolean groupUsed = grouped && n > 1;
        eq((groupUsed ? 1 : n) + (result.getTotal() == 0 ? 2 : 3), counter.reads);
        eq(groupUsed ? 1 : 0, counter.groupedReads);
        eq(groupUsed ? 0 : n, counter.singleReads);
        eq(n, jdbc.queryForObject("""
                SELECT COUNT(*) FROM enrollments WHERE student_id=? AND last_access_time>? AND updated_at>?
                """, Integer.class, student(n), OLD, OLD));
        var after = jdbc.queryForList("""
                SELECT progress FROM enrollments WHERE student_id=? ORDER BY course_id
                """, BigDecimal.class, student(n));
        eq(n, after.size());
        int numericChanges = 0;
        for (int i = 0; i < n; i++) {
            eq(progress(i + 1), after.get(i).doubleValue());
            if (before.get(i).compareTo(after.get(i)) != 0) numericChanges++;
        }
        eq(stale ? n : 0, numericChanges);
        return millis;
    }

    private static double percentile(List<Double> values, double fraction) {
        var sorted = values.stream().sorted().toList();
        return sorted.get((int) Math.ceil(fraction * sorted.size()) - 1);
    }

    private static void compare(JdbcTemplate jdbc, EnrollmentService baseline, EnrollmentService grouped,
                                Counter a, Counter b) {
        for (int n : COURSE_COUNTS) {
            for (boolean stale : List.of(false, true)) {
                var old = new ArrayList<Double>();
                var trial = new ArrayList<Double>();
                var pairedDelta = new ArrayList<Double>();
                for (int i = 0; i < 25; i++) {
                    double x, y;
                    if (i % 2 == 0) {
                        x = run(jdbc, baseline, a, n, 1, null, stale, false);
                        y = run(jdbc, grouped, b, n, 1, null, stale, true);
                    } else {
                        y = run(jdbc, grouped, b, n, 1, null, stale, true);
                        x = run(jdbc, baseline, a, n, 1, null, stale, false);
                    }
                    if (i >= 4) {
                        old.add(x);
                        trial.add(y);
                        pairedDelta.add(x - y);
                    }
                }
                System.out.printf(Locale.ROOT,
                        "GROUPED_AB enrollments=%d stale=%s pairs=%d SELECT=%d->%d UPDATE=%d->%d " +
                        "p50Ms=%.3f->%.3f p95Ms=%.3f->%.3f pairedMedianSavedMs=%.3f%n",
                        n, stale, old.size(), a.reads, b.reads, a.updates, b.updates,
                        percentile(old, .5), percentile(trial, .5),
                        percentile(old, .95), percentile(trial, .95), percentile(pairedDelta, .5));
            }
        }
        for (var s : List.of(baseline, grouped)) {
            boolean candidate = s == grouped;
            var counter = candidate ? b : a;
            run(jdbc, s, counter, 24, 2, null, true, candidate);
            run(jdbc, s, counter, 24, 1, "  Fixture-2  ", false, candidate);
            run(jdbc, s, counter, 24, 1, "No matching fixture", true, candidate);
        }
    }

    private static void edgeCases(JdbcTemplate jdbc, EnrollmentService baseline, EnrollmentService grouped,
                                  Counter a, Counter b) {
        long id = student(77);
        jdbc.update("""
                INSERT INTO courses (id,title,teacher_id,status,deleted)
                VALUES (27,'Fixture deleted',1,'published',TRUE)
                """);
        jdbc.update("INSERT INTO lessons (id,course_id,title,order_index) VALUES (13,1,'Fixture third lesson',3)");
        int[][] enrollmentRows = {{1,1}, {1,2}, {2,2}, {4,1}, {6,3}, {8,1}, {27,1}};
        for (int i = 0; i < enrollmentRows.length; i++) {
            int[] pair = enrollmentRows[i];
            var status = List.of("active", "dropped", "completed").get(pair[1] - 1);
            jdbc.update("""
                    INSERT INTO enrollments (student_id,course_id,status,enrolled_at,progress)
                    VALUES (?,?,?,?,37)
                    """, id, pair[0], status, enrolled(40 + i));
        }
        jdbc.update("""
                INSERT INTO lesson_progress (student_id,lesson_id,course_id,progress,completed)
                VALUES (?,11,1,100,TRUE),(?,12,1,12,FALSE),(?,13,1,27,FALSE),(?,81,404,55,FALSE)
                """, id, id, id, id);
        jdbc.update("""
                INSERT INTO assignments (id,course_id,teacher_id,title,lesson_id,status,assignment_type,deleted)
                VALUES (81,8,1,'Fixture unrelated submission',81,'published','course_bound',FALSE)
                """);
        jdbc.update("INSERT INTO submissions (assignment_id,student_id,status) VALUES (81,999,'graded')");

        List<?> firstRows = List.of();
        List<?> firstPage = List.of();
        for (var svc : List.of(baseline, grouped)) {
            var counter = svc == grouped ? b : a;
            jdbc.update("""
                    UPDATE enrollments SET progress=37,last_access_time=?,updated_at=? WHERE student_id=?
                    """, OLD, OLD, id);
            var unrelatedBefore = jdbc.queryForList("""
                    SELECT id,progress,last_access_time,updated_at FROM enrollments
                    WHERE student_id<>? ORDER BY id
                    """, id);
            counter.reset();
            var result = invoke(svc, 77, 1, null);
            var rows = jdbc.queryForList("""
                    SELECT course_id,progress,IF(last_access_time>'2000-01-01',1,0) AS accessed,
                           IF(updated_at>'2000-01-01',1,0) AS updated
                    FROM enrollments WHERE student_id=? ORDER BY id
                    """, id);
            eq(unrelatedBefore, jdbc.queryForList("""
                    SELECT id,progress,last_access_time,updated_at FROM enrollments
                    WHERE student_id<>? ORDER BY id
                    """, id));
            eq(4, counter.updates); // only the four selected course rows trigger the same individual UPDATE
            eq(svc == grouped ? 4 : 7, counter.reads);
            eq(7L, result.getTotal());
            eq(7, result.getItems().size());
            eq(List.of(27L,8L,6L,4L,2L,1L,1L), result.getItems().stream().map(StudentCourseResponse::getId).toList());
            eq(List.of(37.0,0.0,0.0,0.0,37.0,33.33,33.33),
                    result.getItems().stream().map(StudentCourseResponse::getProgress).toList());
            int[] expectedTouched = {1,1,0,1,1,1,0};
            for (int i = 0; i < expectedTouched.length; i++) {
                var row = rows.get(i);
                eq(expectedTouched[i], ((Number) row.get("accessed")).intValue());
                eq(expectedTouched[i], ((Number) row.get("updated")).intValue());
            }
            if (svc == baseline) {
                firstRows = rows;
                firstPage = result.getItems();
            } else {
                eq(firstRows, rows);
                eq(firstPage, result.getItems());
            }
        }
        System.out.println("PASS grouped comparator: fraction, duplicates, dropped/deleted rows, missing progress, other-student submission and timestamps");
    }

    private static void resetCourseState(JdbcTemplate jdbc, long id) {
        jdbc.update("""
                UPDATE enrollments SET progress=37,last_access_time=?,updated_at=? WHERE student_id=?
                """, OLD, OLD, id);
    }

    private static int touched(JdbcTemplate jdbc, long id) {
        return jdbc.queryForObject("""
                SELECT COUNT(*) FROM enrollments WHERE student_id=? AND last_access_time>? AND updated_at>?
                """, Integer.class, id, OLD, OLD);
    }

    private static void faultPaths(JdbcTemplate jdbc, EnrollmentService grouped, Counter counter) {
        long id = student(12);
        resetCourseState(jdbc, id);
        counter.reset();
        counter.groupFault = "syntax";
        var recovered = invoke(grouped, 12, 1, null);
        verifyPage(recovered, 12, 1, null);
        eq(1, counter.groupedReads);
        eq(12, counter.singleReads);
        eq(12, counter.updates);
        eq(12, touched(jdbc, id));

        resetCourseState(jdbc, id);
        counter.reset();
        counter.skipCourse = 2L;
        var partial = invoke(grouped, 12, 1, null);
        eq(12L, partial.getTotal());
        eq(1, counter.groupedReads);
        eq(12, counter.singleReads);
        eq(11, counter.updates);
        eq(11, touched(jdbc, id));
        for (var row : partial.getItems()) {
            eq(row.getId() == 2L ? 37.0 : progress(row.getId().intValue()), row.getProgress());
        }
        counter.skipCourse = null;

        resetCourseState(jdbc, id);
        counter.reset();
        counter.groupFault = "rollback";
        var stale = invoke(grouped, 12, 1, null);
        eq(1, counter.groupedReads);
        eq(0, counter.singleReads);
        eq(0, counter.updates);
        eq(0, touched(jdbc, id));
        eq(List.of(37.0), stale.getItems().stream().map(StudentCourseResponse::getProgress).distinct().toList());
        counter.groupFault = null;
        System.out.println("PASS grouped fault probe: statement-only error falls back, one legacy failure stays local, transaction error stops sync");
    }

    private static void snapshotProbe(DataSource db, boolean repeatable) throws Exception {
        var jdbc = new JdbcTemplate(db);
        String iso = jdbc.queryForObject("SELECT @@session.transaction_isolation", String.class);
        eq(repeatable ? "REPEATABLE-READ" : "READ-COMMITTED", iso);
        long id = student(88);
        var independent = new TransactionTemplate(new DataSourceTransactionManager(db));
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        for (boolean grouped : List.of(false, true)) {
            resetCourseState(jdbc, id);
            jdbc.update("UPDATE lesson_progress SET completed=FALSE WHERE student_id=? AND lesson_id=11", id);
            var counter = new Counter();
            var runner = service(db, counter, grouped);
            counter.beforeFirstUpdate = () -> independent.executeWithoutResult(tx -> eq(1, jdbc.update("""
                    UPDATE lesson_progress SET completed=TRUE WHERE student_id=? AND lesson_id=11
                    """, id)));
            var page = invoke(runner, 88, 1, null);
            eq(null, counter.beforeFirstUpdate);
            eq(2, counter.updates);
            eq(2, touched(jdbc, id));
            var result = page.getItems().stream().filter(c -> c.getId() == 1L).findFirst().orElseThrow().getProgress();
            eq(!repeatable && !grouped ? 100.0 : 0.0, result);
            System.out.printf(Locale.ROOT,
                    "COURSE_SNAPSHOT isolation=%s grouped=%s concurrentEarlierLessonCompletion=100 pageProgress=%.2f%n",
                    iso, grouped, result);
        }
    }

    private static HikariConfig pool(int port, String password) {
        var pool = new HikariConfig();
        pool.setJdbcUrl("jdbc:mysql://127.0.0.1:" + port
                + "/stucore_course_list_smoke?sslMode=DISABLED&allowPublicKeyRetrieval=true&connectionTimeZone=UTC");
        pool.setUsername("stucore_smoke");
        pool.setPassword(password);
        pool.setMaximumPoolSize(2);
        pool.setMinimumIdle(1);
        return pool;
    }

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(System.getenv("STUCORE_MYSQL_PORT"));
        String password = System.getenv("STUCORE_MYSQL_PASSWORD");
        if (args.length != 1 || port < 1 || port > 65535 || password == null || password.isBlank()) {
            throw new IllegalArgumentException("provide the fixture schema file and the disposable MySQL port/password");
        }
        var repeatable = pool(port, password);
        repeatable.setTransactionIsolation("TRANSACTION_REPEATABLE_READ");
        try (var db = new HikariDataSource(repeatable)) {
            var jdbc = new JdbcTemplate(db);
            eq(0, jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()", Integer.class));
            System.out.println("Course-list baseline engine: " + jdbc.queryForObject("SELECT VERSION()", String.class));
            new ResourceDatabasePopulator(new FileSystemResource(Path.of(args[0]))).execute(db);
            seed(jdbc);
            var a = new Counter();
            var b = new Counter();
            var baseline = service(db, a, false);
            var grouped = service(db, b, true);
            compare(jdbc, baseline, grouped, a, b);
            edgeCases(jdbc, baseline, grouped, a, b);
            faultPaths(jdbc, grouped, b);
            long id = student(88);
            jdbc.update("""
                    INSERT INTO enrollments (student_id,course_id,status,enrolled_at,progress)
                    VALUES (?,1,'active',?,37),(?,2,'active',?,37)
                    """, id, enrolled(1), id, enrolled(2));
            jdbc.update("INSERT INTO lesson_progress (student_id,lesson_id,course_id,progress,completed) VALUES (?,11,1,0,FALSE)", id);
            snapshotProbe(db, true);
        }
        var readCommitted = pool(port, password);
        readCommitted.setTransactionIsolation("TRANSACTION_READ_COMMITTED");
        try (var db = new HikariDataSource(readCommitted)) {
            snapshotProbe(db, false);
        }
        System.out.println("PASS course list A/B, fault fallback, and isolation boundary (fixture only)");
    }
}
