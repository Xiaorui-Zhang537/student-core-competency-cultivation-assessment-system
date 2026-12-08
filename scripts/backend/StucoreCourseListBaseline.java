import java.math.BigDecimal;
import java.nio.file.Path;
import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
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
        int reads, updates;
        @Override public Object intercept(Invocation invocation) throws Throwable {
            var statement = (StatementHandler) invocation.getTarget();
            var text = statement.getBoundSql().getSql().stripLeading().toUpperCase(Locale.ROOT);
            if (text.startsWith("SELECT")) reads++;
            else if (text.startsWith("UPDATE ENROLLMENTS")) updates++;
            else throw new AssertionError("Unexpected SQL type in course list");
            return invocation.proceed();
        }
        void reset() { reads = updates = 0; }
    }

    private static EnrollmentService service(DataSource db, Counter counter) throws Exception {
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
        var session = new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(configuration));
        var impl = new EnrollmentServiceImpl(session.getMapper(EnrollmentMapper.class),
                session.getMapper(CourseMapper.class), null, session.getMapper(LessonProgressMapper.class), null, null);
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
                              int n, int page, String q, boolean stale) {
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
        eq(n + (result.getTotal() == 0 ? 2 : 3), counter.reads);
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

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(System.getenv("STUCORE_MYSQL_PORT"));
        String password = System.getenv("STUCORE_MYSQL_PASSWORD");
        if (args.length != 1 || port < 1 || port > 65535 || password == null || password.isBlank()) {
            throw new IllegalArgumentException("provide the fixture schema file and the disposable MySQL port/password");
        }
        var pool = new HikariConfig();
        pool.setJdbcUrl("jdbc:mysql://127.0.0.1:" + port
                + "/stucore_course_list_smoke?sslMode=DISABLED&allowPublicKeyRetrieval=true&connectionTimeZone=UTC");
        pool.setUsername("stucore_smoke");
        pool.setPassword(password);
        pool.setMaximumPoolSize(2);
        pool.setMinimumIdle(1);
        try (var db = new HikariDataSource(pool)) {
            var jdbc = new JdbcTemplate(db);
            eq(0, jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()", Integer.class));
            System.out.println("Course-list baseline engine: " + jdbc.queryForObject("SELECT VERSION()", String.class));
            new ResourceDatabasePopulator(new FileSystemResource(Path.of(args[0]))).execute(db);
            seed(jdbc);
            var counter = new Counter();
            var enrollment = service(db, counter);
            for (int n : COURSE_COUNTS) {
                for (int i = 0; i < 4; i++) run(jdbc, enrollment, counter, n, 1, null, i % 2 == 0);
                for (boolean stale : List.of(false, true)) {
                    var ms = new ArrayList<Double>();
                    for (int i = 0; i < 15; i++) ms.add(run(jdbc, enrollment, counter, n, 1, null, stale));
                    ms.sort(Double::compareTo);
                    System.out.printf(Locale.ROOT,
                            "COURSE_LIST enrollments=%d stale=%s SELECT=%d UPDATE=%d timestampRows=%d numericRows=%d medianMs=%.3f%n",
                            n, stale, counter.reads, counter.updates, n, stale ? n : 0, ms.get(7));
                }
            }
            run(jdbc, enrollment, counter, 24, 2, null, true);
            run(jdbc, enrollment, counter, 24, 1, "  Fixture-2  ", false);
            run(jdbc, enrollment, counter, 24, 1, "No matching fixture", true);
            System.out.println("PASS course list: 0/1/12/24 enrollments, current/stale progress, page 2, keyword, and no matches");
        }
    }
}
