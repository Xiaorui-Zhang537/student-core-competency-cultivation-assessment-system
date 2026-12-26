package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.projection.CourseRosterUser;
import com.noncore.assessment.service.AbilityAnalyticsService;
import com.noncore.assessment.service.impl.AnalyticsQueryServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.resultset.ResultSetHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.sql.Statement;
import java.util.*;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class ReportAssignmentIdsTest {
    @Intercepts(@Signature(type=ResultSetHandler.class, method="handleResultSets", args=Statement.class))
    public static class Columns implements Interceptor {
        final List<List<String>> reads = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            var metadata = ((Statement) call.getArgs()[0]).getResultSet().getMetaData();
            var names = new ArrayList<String>();
            for (int i = 1; i <= metadata.getColumnCount(); i++) {
                names.add(metadata.getColumnLabel(i).toUpperCase(Locale.ROOT));
            }
            reads.add(names);
            return call.proceed();
        }
    }

    private static <T> T stub(Class<T> type, Function<String, Object> answers) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (p, method, args) -> answers.apply(method.getName())));
    }

    @Test
    void readsOnlyIdsWithoutChangingLastSubmissionOrFallbackGrade() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            // The old decoration joins were optional: no matching course/teacher rows in SQL.
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR)");
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("""
                    CREATE TABLE assignments (id BIGINT PRIMARY KEY, course_id BIGINT, teacher_id BIGINT,
                        title VARCHAR, description VARCHAR, requirements VARCHAR, max_score DECIMAL(8, 2),
                        due_date TIMESTAMP, allow_late BOOLEAN, max_attempts INT, file_types VARCHAR,
                        status VARCHAR, assignment_type VARCHAR, lesson_id BIGINT, submission_count INT,
                        created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            sql.execute("""
                    INSERT INTO assignments (id, course_id, teacher_id, status, description, requirements, deleted)
                    SELECT X,20,9,CASE WHEN X=1 THEN 'draft' WHEN X=501 THEN 'closed' ELSE 'published' END,
                        REPEAT('x', 4096), REPEAT('y', 2048), FALSE FROM SYSTEM_RANGE(1, 501)
                    """);
            sql.execute("INSERT INTO assignments (id,course_id,deleted) VALUES (502,20,TRUE),(503,21,FALSE)");
            sql.execute("CREATE TABLE grades(student_id BIGINT, assignment_id BIGINT, score DECIMAL(8,2), deleted BOOLEAN)");
            sql.execute("INSERT INTO grades VALUES (1,1,80.50,FALSE),(1,501,60.25,FALSE),(1,502,0,FALSE),(1,503,0,FALSE)");
            sql.execute("CREATE TABLE submissions(student_id BIGINT, assignment_id BIGINT, submitted_at TIMESTAMP)");
            sql.execute("INSERT INTO submissions VALUES (1,1,'2020-01-01'),(1,501,'2021-02-03'),(1,502,'2024-01-01'),(1,503,'2025-01-01')");

            var config = new Configuration(new Environment("test", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var cols = new Columns();
            config.addInterceptor(cols);
            for (String mapper : List.of("Assignment", "Grade", "Submission")) {
                String xml = "mapper/"+mapper+"Mapper.xml";
                try (var in = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var assignments = session.getMapper(AssignmentMapper.class);
                var student = new CourseRosterUser(1L, "synthetic", null, null, null, null, null);
                var service = new AnalyticsQueryServiceImpl(
                        stub(UserMapper.class, m -> switch (m) {
                            case "selectAnalyticsCourseRosterUsers" -> List.of(student);
                            case "selectUserById" -> null;
                            default -> throw new AssertionError(m);
                        }),
                        stub(CourseMapper.class, m -> Course.builder().id(20L).teacherId(9L).build()),
                        assignments, session.getMapper(GradeMapper.class),
                        stub(LessonProgressMapper.class, m -> List.of()), stub(LessonMapper.class, m -> 0),
                        stub(EnrollmentMapper.class, m -> List.of()), session.getMapper(SubmissionMapper.class),
                        stub(AbilityAnalyticsService.class, m -> null));
                // Check that the fixture really carries the wide fields in the unchanged general list.
                var general = assignments.selectAssignmentsByCourseId(20L);
                assertEquals(501, general.size());
                var ids = assignments.selectReportAssignmentIds(20L);
                assertEquals(general.size(), ids.size());
                assertEquals(new HashSet<>(general.stream().map(a -> a.getId()).toList()), new HashSet<>(ids));
                assertEquals(3_078_144L, general.stream().mapToLong(a -> a.getDescription().length()+a.getRequirements().length()).sum());
                cols.reads.clear();

                var report = service.getCourseStudentPerformance(9L, 20L, 1, 10, null, null, null, null, null, false);
                assertEquals(1, report.getItems().size());
                assertEquals(70.38, report.getItems().get(0).getAverageGrade());
                assertEquals("2021-02-03T00:00", report.getItems().get(0).getLastActiveAt());
                assertEquals(5, cols.reads.size(), "one assignment read and two bounded reads each for grades and submissions");
                assertEquals(List.of("ID"), cols.reads.get(0));
                cols.reads.clear();
                sql.execute("UPDATE assignments SET deleted=TRUE WHERE course_id=20");
                var empty = service.getCourseStudentPerformance(9L, 20L, 1, 10, null, null, null, null, null, false);
                assertEquals(0.0, empty.getItems().get(0).getAverageGrade());
                assertNull(empty.getItems().get(0).getLastActiveAt());
                assertEquals(1, cols.reads.size(), "empty assignment set must not query grades/submissions");
            }
        }
    }
}
