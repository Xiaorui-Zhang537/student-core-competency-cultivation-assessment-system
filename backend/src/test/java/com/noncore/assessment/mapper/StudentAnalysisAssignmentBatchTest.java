package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.service.impl.StudentAnalysisServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import java.lang.reflect.Proxy;
import java.util.function.BiFunction;

class StudentAnalysisAssignmentBatchTest {
    private static <T> T standIn(Class<T> type, BiFunction<String, Object[], Object> response) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> response.apply(method.getName(), args)));
    }

    private static StudentAnalysisServiceImpl service(SubmissionMapper subs, AssignmentMapper assignments, CourseMapper courses) {
        return new StudentAnalysisServiceImpl(
                standIn(GradeMapper.class, (name, args) -> name.equals("calculateAverageScore") ? null : List.of()),
                standIn(LessonProgressMapper.class, (name, args) -> List.of()), subs,
                standIn(StudentAbilityMapper.class, (name, args) -> List.of()), assignments, courses);
    }

    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        final List<String> prepared = new ArrayList<>();
        public Object intercept(Invocation invocation) throws Throwable {
            prepared.add(((StatementHandler) invocation.getTarget()).getBoundSql().getSql());
            return invocation.proceed();
        }
    }

    @Test
    void studentOverviewKeepsCompletionMetricsAndBoundsAssignmentReads() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(student_id BIGINT, course_id BIGINT, status VARCHAR, enrolled_at DATE)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, status VARCHAR, deleted BOOLEAN, created_at TIMESTAMP, due_date TIMESTAMP)");
            sql.execute("INSERT INTO courses SELECT X, X=203 FROM SYSTEM_RANGE(1,205)");
            sql.execute("""
                    INSERT INTO enrollments SELECT 7, X, CASE WHEN X=202 THEN 'dropped' WHEN MOD(X,2)=0 THEN 'completed' ELSE 'active' END, DATE '2026-01-01'
                    FROM SYSTEM_RANGE(1,203)
                    """);
            sql.execute("INSERT INTO enrollments VALUES(7,1,'active','2026-02-01'),(8,204,'active','2026-02-01')");
            sql.execute("INSERT INTO assignments SELECT X, X, 'published', FALSE, NULL, NULL FROM SYSTEM_RANGE(1,205)");
            sql.execute("""
                    INSERT INTO assignments VALUES (901,1,'draft',FALSE,NULL,NULL),(902,1,'published',TRUE,NULL,NULL),
                    (903,1,'published',FALSE,'2099-01-01',NULL),(904,1,'published',FALSE,NULL,'1999-01-01')
                    """);

            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            for (var xml : List.of("mapper/CourseMapper.xml", "mapper/AssignmentMapper.xml")) {
                try (var stream = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(stream, config, xml, config.getSqlFragments()).parse();
                }
            }

            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var today = LocalDateTime.now();
                var subs = standIn(SubmissionMapper.class, (name, args) -> Long.valueOf(7).equals(args[0])
                        ? List.of(Submission.builder().assignmentId(1L).submittedAt(today).build()) : List.of());
                var service = service(subs, session.getMapper(AssignmentMapper.class), session.getMapper(CourseMapper.class));
                var overview = service.getStudentAnalysis(7L, "7d");
                // Duplicate course 1 contributes twice to the KPI; daily submissions are distinct.
                assertEquals(200.0 / 202, overview.getKpi().getCompletionRate(), 1e-10);
                var points = overview.getTrends().getCompletion();
                assertEquals(8, points.size());
                assertEquals(100.0 / 202, points.stream().filter(p -> p.getX().equals(today.toLocalDate().toString())).findFirst().orElseThrow().getY(), 1e-10);
                assertEquals(3, reads.prepared.stream().filter(s -> s.contains("FROM assignments")).count());
                assertEquals(4, reads.prepared.size());
                assertTrue(reads.prepared.stream().allMatch(s -> s.chars().filter(c -> c=='?').count() <= 100));
                reads.prepared.clear();
                assertEquals(0.0, service.getStudentAnalysis(9L, "7d").getKpi().getCompletionRate());
                assertEquals(1, reads.prepared.size()); // No enrolled courses: no assignment lookup.
                reads.prepared.clear();
                assertEquals(0.0, service.getStudentAnalysis(8L, "7d").getKpi().getCompletionRate());
                assertEquals(2, reads.prepared.size()); // Single course remains a single narrow lookup.
            }
        }
    }
    @Test
    void failedBatchPreservesThePrefixUntilTheFirstUnavailableCourse() {
        List<Long> attempted = new ArrayList<>();
        var assignments = standIn(AssignmentMapper.class, (name, args) -> {
            if (name.equals("selectAnalysisAssignmentsByCourseIds")) throw new IllegalStateException("batch unavailable");
            assertEquals("selectAnalysisAssignmentsByCourseId", name);
            Long id = (Long) args[0];
            attempted.add(id);
            if (id == 30L) throw new IllegalStateException("course unavailable");
            return List.of(Assignment.builder().id(id).status("published").build());
        });
        var courses = standIn(CourseMapper.class, (name, args) -> java.util.Arrays.asList(10L, null, 20L, 30L, 40L));
        var subs = standIn(SubmissionMapper.class, (name, args) -> List.of(Submission.builder().assignmentId(10L).build()));
        var service = service(subs, assignments, courses);
        assertEquals(50.0, service.getStudentAnalysis(7L, "7d").getKpi().getCompletionRate());
        assertEquals(List.of(10L, 20L, 30L), attempted);
    }

}
